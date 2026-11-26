import { type NextRequest, NextResponse } from 'next/server'
import { stripe, dkkToOre } from '@/lib/stripe'
import { writeClient } from '@/sanity/lib/writeClient'
import {
  attachPaymentIntentToReservation,
  releaseSlotReservation,
  reserveSlot,
} from '@/lib/slot-reservations'

export const runtime = 'nodejs'

type CreatePaymentIntentRequest = {
  email: string
  name: string
  phone: string
  piercingIds: string[] // IDs of piercing types being booked
  slotId: string // TimeSlot ID
  message?: string
}

/**
 * Creates a Stripe PaymentIntent for a piercing booking.
 * This endpoint:
 * 1. Validates the booking data
 * 2. Calculates tax using Stripe Tax API
 * 3. Creates a PaymentIntent with the total amount (including tax)
 * 4. Returns the client secret and amount details
 */
export async function POST(req: NextRequest) {
  let reservation: { slotId: string; reservationId: string } | undefined
  let customerId: string | undefined
  let paymentIntentId: string | undefined

  try {
    const body = (await req.json()) as CreatePaymentIntentRequest

    // Validate required fields
    const email = body.email?.trim().toLowerCase()
    const name = body.name?.trim()
    const phone = body.phone?.trim()
    const piercingIds = Array.isArray(body.piercingIds)
      ? [...new Set(body.piercingIds.filter((id) => typeof id === 'string' && id.length > 0))]
      : []

    if (
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !name ||
      !phone ||
      piercingIds.length === 0 ||
      piercingIds.length > 2 ||
      !body.slotId
    ) {
      return NextResponse.json(
        { error: 'Manglende påkrævede felter' },
        { status: 400 }
      )
    }

    const [piercings, siteSettings] = await Promise.all([
      writeClient.fetch<{ _id: string; name: string; price: number }[]>(
        '*[_type == "piercingType" && _id in $piercingIds && active == true]{ _id, name, price }',
        { piercingIds },
      ),
      writeClient.fetch<{
        paymentSettings?: {
          prepaymentRequired?: boolean
          prepaymentPercentage?: number
        }
      } | null>('*[_type == "siteSettings"][0]{ paymentSettings }'),
    ])

    if (piercings.length !== piercingIds.length) {
      return NextResponse.json({ error: 'En eller flere piercinger findes ikke' }, { status: 400 })
    }
    if (siteSettings?.paymentSettings?.prepaymentRequired === false) {
      return NextResponse.json(
        { error: 'Forudbetaling er ikke påkrævet for denne booking' },
        { status: 409 },
      )
    }
    if (piercings.some((piercing) => !Number.isFinite(piercing.price) || piercing.price < 0)) {
      return NextResponse.json({ error: 'Ugyldig pris på en piercing' }, { status: 500 })
    }

    const fullPriceDKK = piercings.reduce((total, piercing) => total + piercing.price, 0)
    const prepaymentPercentage = siteSettings?.paymentSettings?.prepaymentPercentage ?? 50
    if (!Number.isFinite(prepaymentPercentage) || prepaymentPercentage <= 0 || prepaymentPercentage > 100) {
      return NextResponse.json({ error: 'Ugyldig forudbetalingsprocent' }, { status: 500 })
    }
    const subtotalDKK = Math.round((fullPriceDKK * prepaymentPercentage) / 100 * 100) / 100

    if (subtotalDKK <= 0) {
      return NextResponse.json(
        { error: 'Beløb skal være større end 0' },
        { status: 400 }
      )
    }

    const amountOre = dkkToOre(subtotalDKK)
    const reservationResult = await reserveSlot(body.slotId)
    if ('error' in reservationResult) {
      const status = reservationResult.error === 'not-found' ? 404 : 409
      return NextResponse.json(
        { error: reservationResult.error === 'not-found' ? 'Tiden findes ikke' : 'Tiden er ikke længere ledig' },
        { status },
      )
    }
    reservation = { slotId: body.slotId, reservationId: reservationResult.reservationId }

    // Create customer in Stripe (or retrieve if exists)
    const customer = await stripe.customers.create({
      email,
      name,
      phone,
      metadata: {
        piercingIds: piercingIds.join(','),
        slotId: body.slotId,
      },
    })
    customerId = customer.id

    // Calculate tax using Stripe Tax API (Denmark VAT)
    // https://stripe.com/docs/tax/how-it-works
    const taxCalculation = await stripe.tax.calculations.create({
      currency: 'dkk',
      customer_details: {
        address: {
          country: 'DK',
          line1: 'Unknown', // Required when address is provided
        },
        address_source: 'billing', // Required when address is provided
      } as Parameters<typeof stripe.tax.calculations.create>[0]['customer_details'],
      line_items: [
        {
          amount: amountOre,
          reference: 'piercing_service',
          tax_code: 'txcd_20030000', // General - Services (valid Stripe tax code)
        },
      ],
    })

    // Extract tax amount from calculation
    const taxOre = taxCalculation.tax_amount_exclusive

    // Total amount = base amount + tax
    const totalOre = amountOre + taxOre

    // Create PaymentIntent with total amount
    const paymentIntent = await stripe.paymentIntents.create({
      amount: totalOre,
      currency: 'dkk',
      customer: customer.id,
      description: `Gulddal Piercings - ${name}`,
      metadata: {
        email,
        name,
        phone,
        piercingIds: piercingIds.join(','),
        slotId: body.slotId,
        message: body.message || '',
        reservationId: reservation.reservationId,
        baseAmountOre: amountOre.toString(),
        taxAmountOre: taxOre.toString(),
      },
      automatic_payment_methods: {
        enabled: true,
      },
      statement_descriptor_suffix: 'PIERCINGS',
    })
    paymentIntentId = paymentIntent.id
    await attachPaymentIntentToReservation(
      body.slotId,
      reservation.reservationId,
      paymentIntent.id,
    )

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      customerId: customer.id,
      amountDKK: subtotalDKK,
      taxDKK: taxOre / 100,
      totalDKK: totalOre / 100,
      amountOre,
      taxOre,
      totalOre,
    })
  } catch (error) {
    let safeToReleaseReservation = true
    if (paymentIntentId) {
      try {
        await stripe.paymentIntents.cancel(paymentIntentId)
      } catch {
        safeToReleaseReservation = false
      }
    }
    if (customerId) {
      try {
        await stripe.customers.del(customerId)
      } catch {
        console.error('Unable to remove temporary Stripe customer')
      }
    }
    if (reservation && safeToReleaseReservation) {
      await releaseSlotReservation(reservation.slotId, reservation.reservationId)
    }

    console.error('Payment Intent Creation Error:', error)

    if (error instanceof Error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500 }
      )
    }

    return NextResponse.json(
      { error: 'Der opstod en fejl ved oprettelse af betaling' },
      { status: 500 }
    )
  }
}
