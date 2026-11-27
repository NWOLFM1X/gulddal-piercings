import { type NextRequest, NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { getStripe } from '@/lib/stripe'
import { writeClient } from '@/sanity/lib/writeClient'
import {
  sendBookingConfirmationEmail,
  sendOwnerBookingNotification,
} from '@/lib/email'
import { releaseSlotReservation } from '@/lib/slot-reservations'
import type Stripe from 'stripe'

export const runtime = 'nodejs'

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

/**
 * Stripe Webhook Handler
 * Listens for payment events and updates bookings accordingly.
 * Required events:
 * - payment_intent.succeeded: Payment completed
 * - payment_intent.payment_failed: Payment failed
 * - charge.refunded: Refund issued
 */
export async function POST(req: NextRequest) {
  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET is not set')
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 500 }
    )
  }

  try {
    // Get the raw body for signature verification
    const body = await req.text()
    const headersList = await headers()
    const signature = headersList.get('stripe-signature')

    if (!signature) {
      return NextResponse.json(
        { error: 'Missing Stripe signature' },
        { status: 400 }
      )
    }

    // Verify webhook signature
    let event: Stripe.Event
    try {
      event = getStripe().webhooks.constructEvent(body, signature, webhookSecret)
    } catch (err) {
      console.error('Webhook signature verification failed:', err)
      return NextResponse.json(
        { error: 'Invalid signature' },
        { status: 400 }
      )
    }

    // Handle different event types
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentSucceeded(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.payment_failed':
        await handlePaymentFailed(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.canceled':
        await handlePaymentCanceled(event.data.object as Stripe.PaymentIntent)
        break

      case 'charge.refunded':
        await handleChargeRefunded(event.data.object as Stripe.Charge)
        break

      default:
        // Log unhandled events for monitoring
        console.log(`Unhandled event type: ${event.type}`)
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('Webhook processing error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * Handle successful payment
 */
async function handlePaymentSucceeded(paymentIntent: Stripe.PaymentIntent) {
  try {
    console.log(`Payment succeeded: ${paymentIntent.id}`)

    const metadata = paymentIntent.metadata
    const {
      email,
      name,
      phone,
      piercingIds,
      slotId,
      reservationId,
      message,
      baseAmountOre,
      taxAmountOre,
    } = metadata

    if (!email || !name || !phone || !piercingIds || !slotId || !reservationId) {
      throw new Error(`PaymentIntent ${paymentIntent.id} is missing booking metadata`)
    }

    const existingBooking = await writeClient.fetch<{ _id: string } | null>(
      '*[_type == "booking" && stripePaymentIntentId == $paymentIntentId][0]{ _id }',
      { paymentIntentId: paymentIntent.id },
    )

    if (existingBooking) {
      console.log(`Booking already exists for payment: ${paymentIntent.id}`)
      return
    }

    const slot = await writeClient.fetch<{
      _id: string
      _rev: string
      status: string
      reservationId?: string
      paymentIntentId?: string
      startsAt: string
    } | null>(
      '*[_type == "timeSlot" && _id == $slotId][0]{ _id, _rev, status, reservationId, paymentIntentId, startsAt }',
      { slotId },
    )
    if (
      !slot ||
      slot.status !== 'reserved' ||
      slot.reservationId !== reservationId ||
      slot.paymentIntentId !== paymentIntent.id
    ) {
      throw new Error(`PaymentIntent ${paymentIntent.id} no longer owns its slot reservation`)
    }

    const piercingIdArray = piercingIds.split(',').filter(Boolean)

    const bookingId = `stripe-${paymentIntent.id}`
    try {
      await writeClient
        .transaction()
        .patch(slotId, (patch) =>
          patch
            .ifRevisionId(slot._rev)
            .set({ status: 'booked' })
            .unset(['reservationId', 'reservationExpiresAt', 'paymentIntentId']),
        )
        .create({
          _id: bookingId,
          _type: 'booking',
          name,
          email,
          phone,
          message: message || '',
          piercings: piercingIdArray.map((id: string) => ({
            _type: 'reference',
            _ref: id,
          })),
          slot: {
            _type: 'reference',
            _ref: slotId,
          },
          status: 'confirmed',
          paymentStatus: 'paid',
          stripePaymentIntentId: paymentIntent.id,
          stripeCustomerId: paymentIntent.customer as string,
          amountDKK: parseInt(baseAmountOre || '0') / 100,
          taxDKK: parseInt(taxAmountOre || '0') / 100,
          paidAt: new Date().toISOString(),
          receiptUrl: null,
        })
        .commit({ returnDocuments: false })
    } catch (error) {
      const duplicateBooking = await writeClient.fetch<{ _id: string } | null>(
        '*[_type == "booking" && stripePaymentIntentId == $paymentIntentId][0]{ _id }',
        { paymentIntentId: paymentIntent.id },
      )

      if (duplicateBooking) {
        console.log(`Booking already created for payment: ${paymentIntent.id}`)
        return
      }

      throw error
    }

    console.log(`Booking created in Sanity: ${bookingId}`)

    // Send confirmation email
    // Note: You may want to fetch the booking details from Sanity first
    // to include piercing names, time slot, etc. in the email
    try {
      await sendBookingConfirmationEmail(
        {
          name,
          email,
          phone,
          piercingName: 'Piercing', // TODO: Fetch actual piercing names
          message: message || '',
          startsAt: slot.startsAt,
        },
        `${process.env.NEXT_PUBLIC_SITE_URL}/mine-bookinger`
      )
    } catch (emailError) {
      console.error('Failed to send confirmation email:', emailError)
      // Don't fail the webhook if email fails - booking is already created
    }

    try {
      const [settings, piercings] = await Promise.all([
        writeClient.fetch<{ notifyEmail?: string } | null>(
          '*[_type == "siteSettings"][0]{ notifyEmail }',
        ),
        writeClient.fetch<{ name: string; price: number }[]>(
          '*[_type == "piercingType" && _id in $ids]{ name, price }',
          { ids: piercingIdArray },
        ),
      ])
      const notifyEmail = settings?.notifyEmail?.trim()

      if (notifyEmail) {
        await sendOwnerBookingNotification(notifyEmail, {
          name,
          email,
          phone,
          message: message || '',
          piercingName: piercings.map((piercing) => piercing.name).join(', ') || 'Piercing',
          price: piercings.reduce((total, piercing) => total + (piercing.price ?? 0), 0),
          startsAt: slot.startsAt,
        })
      }
    } catch (emailError) {
      console.error('Failed to send owner booking notification:', emailError)
      // Don't fail the webhook if email fails - booking is already created
    }
  } catch (error) {
    console.error('Error handling payment success:', error)
    throw error
  }
}

/**
 * Handle failed payment
 */
async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  try {
    console.log(`Payment failed: ${paymentIntent.id}`)

    const metadata = paymentIntent.metadata
    const { email, name } = metadata

    // You could:
    // 1. Send a notification email to the customer
    // 2. Create a draft booking for follow-up
    // 3. Alert the business owner
    // For now, just log it

    if (email) {
      console.log(`Payment failed for customer: ${email} (${name})`)
      // TODO: Send failure notification email
    }
  } catch (error) {
    console.error('Error handling payment failure:', error)
    throw error
  }
}

async function handlePaymentCanceled(paymentIntent: Stripe.PaymentIntent) {
  const { slotId, reservationId } = paymentIntent.metadata
  if (!slotId || !reservationId) return

  await releaseSlotReservation(slotId, reservationId, paymentIntent.id)
}

/**
 * Handle refund
 */
async function handleChargeRefunded(charge: Stripe.Charge) {
  try {
    console.log(`Charge refunded: ${charge.id}`)

    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id
    if (!charge.refunded || !paymentIntentId) return

    const booking = await writeClient.fetch<{ _id: string } | null>(
      '*[_type == "booking" && stripePaymentIntentId == $paymentIntentId][0]{ _id }',
      { paymentIntentId },
    )
    if (!booking) return

    await writeClient.patch(booking._id).set({ paymentStatus: 'refunded' }).commit()
  } catch (error) {
    console.error('Error handling refund:', error)
    throw error
  }
}
