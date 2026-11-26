import { type NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { writeClient } from '@/sanity/lib/writeClient'
import { createMagicToken } from '@/lib/auth'
import {
  buildLoginUrl,
  sendBookingConfirmationEmail,
  sendOwnerBookingNotification,
  sendSms,
  type BookingDetails,
} from '@/lib/email'

export const runtime = 'nodejs'

type BookingBody = {
  name?: string
  email?: string
  phone?: string
  message?: string
  piercingIds?: string[]
  slotId?: string
  paymentIntentId?: string
  // Honeypot mod spam-bots. Skal være tom.
  company?: string
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(req: NextRequest) {
  let body: BookingBody
  try {
    body = (await req.json()) as BookingBody
  } catch {
    return NextResponse.json({ error: 'Ugyldig forespørgsel.' }, { status: 400 })
  }

  const name = body.name?.trim()
  // Normalisér email til små bogstaver, så den matcher login-sessionen
  // (magic-token normaliserer også). Ellers kan kunden ikke se/administrere
  // sine bookinger bagefter.
  const email = body.email?.trim().toLowerCase()
  const phone = body.phone?.trim()
  const message = body.message?.trim() || ''
  const piercingIds = Array.isArray(body.piercingIds)
    ? [...new Set(body.piercingIds.filter((id): id is string => Boolean(id)))]
    : []
  const { slotId } = body

  // Honeypot: hvis udfyldt, lad som om alt gik godt (bot).
  if (body.company) {
    return NextResponse.json({ ok: true })
  }

  if (body.paymentIntentId) {
    return NextResponse.json(
      { error: 'Betaling bekræftes kun via Stripe-webhook.' },
      { status: 400 },
    )
  }

  // Validering
  if (!name || name.length < 2) {
    return NextResponse.json({ error: 'Indtast dit navn.' }, { status: 400 })
  }
  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Indtast en gyldig email.' }, { status: 400 })
  }
  if (!phone || phone.length < 6) {
    return NextResponse.json({ error: 'Indtast et telefonnummer.' }, { status: 400 })
  }
  if (piercingIds.length === 0 || !slotId) {
    return NextResponse.json(
      { error: 'Vælg både piercing og tid.' },
      { status: 400 },
    )
  }
  if (piercingIds.length > 2) {
    return NextResponse.json(
      { error: 'Du kan højst vælge to piercinger pr. booking.' },
      { status: 400 },
    )
  }

  try {
    // Hent tid + piercinger frisk fra API'et (ikke CDN) for korrekt status/_rev.
    const [slot, foundPiercings] = await Promise.all([
      writeClient.fetch<{
        _id: string
        _rev: string
        status: string
        startsAt: string
      } | null>(
        `*[_type == "timeSlot" && _id == $id][0]{ _id, _rev, status, startsAt }`,
        { id: slotId },
      ),
      writeClient.fetch<{ _id: string; name: string; price: number }[]>(
        `*[_type == "piercingType" && _id in $ids && active == true]{ _id, name, price }`,
        { ids: piercingIds },
      ),
    ])

    if (!slot) {
      return NextResponse.json({ error: 'Tiden findes ikke.' }, { status: 404 })
    }
    if (foundPiercings.length !== piercingIds.length) {
      return NextResponse.json(
        { error: 'En eller flere piercinger findes ikke.' },
        { status: 404 },
      )
    }
    if (slot.status !== 'available') {
      return NextResponse.json(
        { error: 'Beklager, tiden er lige blevet booket. Vælg en anden.' },
        { status: 409 },
      )
    }

    // Transaktion: markér tiden som booket KUN hvis den ikke er ændret imens
    // (ifRevisionId), og opret bookingen i samme atomiske operation.
    const tx = writeClient
      .transaction()
      .patch(slotId, (p) => p.ifRevisionId(slot._rev).set({ status: 'booked' }))
      .create({
        _type: 'booking',
        name,
        email,
        phone,
        message,
        piercings: piercingIds.map((id) => ({
          _type: 'reference',
          _ref: id,
          _key: randomUUID(),
        })),
        slot: { _type: 'reference', _ref: slotId },
        status: 'new',
        paymentStatus: 'none',
      })

    let bookingId: string | undefined
    try {
      const result = await tx.commit({ returnDocuments: false })
      bookingId = result.results?.find((r) => r.operation === 'create')?.id
    } catch (err) {
      // ifRevisionId-mismatch => nogen bookede tiden i mellemtiden.
      console.error('Booking-transaktion fejlede:', err)
      return NextResponse.json(
        { error: 'Beklager, tiden er lige blevet booket. Vælg en anden.' },
        { status: 409 },
      )
    }

    // Send webhook-event (fejl her må ikke vælte bookingen).
    await notifyWebhook({
      bookingId,
      name,
      email,
      phone,
      message,
      piercings: foundPiercings,
      slot,
    })

    // Send bekræftelse til kunden + notifikation til ejeren (fejl må ikke
    // vælte bookingen).
    await notifyBooking({
      name,
      email,
      phone,
      message,
      piercingName: foundPiercings.map((p) => p.name).join(', '),
      price: foundPiercings.reduce((sum, p) => sum + (p.price ?? 0), 0),
      startsAt: slot.startsAt,
    })

    return NextResponse.json({ ok: true, bookingId })
  } catch (err) {
    console.error('Booking-fejl:', err)
    return NextResponse.json(
      { error: 'Noget gik galt. Prøv igen om lidt.' },
      { status: 500 },
    )
  }
}

/**
 * Sender en struktureret JSON-event til et valgfrit endpoint.
 *
 * Sæt BOOKING_WEBHOOK_URL i miljøet til din egen URL, hvor du selv koder
 * videresendelsen til fx Discord. Payloadet ser sådan ud:
 *
 * {
 *   "event": "booking.created",
 *   "booking": {
 *     "id": "…",
 *     "name": "…",
 *     "email": "…",
 *     "phone": "…",
 *     "message": "…",
 *     "piercings": [{ "id": "…", "name": "Septum", "price": 400 }],
 *     "slot": { "id": "…", "startsAt": "2026-09-01T12:00:00.000Z" },
 *     "createdAt": "2026-08-23T…Z"
 *   }
 * }
 */
async function notifyWebhook(data: {
  bookingId?: string
  name: string
  email: string
  phone: string
  message: string
  piercings: { _id: string; name: string; price: number }[]
  slot: { _id: string; startsAt: string }
}) {
  const url = process.env.BOOKING_WEBHOOK_URL
  if (!url) return

  const payload = {
    event: 'booking.created',
    booking: {
      id: data.bookingId,
      name: data.name,
      email: data.email,
      phone: data.phone,
      message: data.message,
      piercings: data.piercings.map((p) => ({
        id: p._id,
        name: p.name,
        price: p.price,
      })),
      slot: {
        id: data.slot._id,
        startsAt: data.slot.startsAt,
      },
      createdAt: new Date().toISOString(),
    },
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.BOOKING_WEBHOOK_SECRET
          ? { 'X-Webhook-Secret': process.env.BOOKING_WEBHOOK_SECRET }
          : {}),
      },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      console.error('Webhook svarede med status', res.status)
    }
  } catch (err) {
    console.error('Kunne ikke sende webhook:', err)
  }
}

/**
 * Sender bekræftelses-mail til kunden og en notifikation (email + evt. SMS)
 * til ejeren. Ejerens kontaktinfo hentes fra Sanity (Indstillinger), så den
 * kan ændres uden en ny udrulning. Alle fejl fanges her, så de aldrig kan
 * vælte selve bookingen.
 */
async function notifyBooking(booking: BookingDetails) {
  // Kundens bekræftelse med et langtidsholdbart login-link til at
  // administrere (skifte piercing / aflyse) bookingen.
  try {
    const token = await createMagicToken(booking.email, '7d')
    const manageUrl = buildLoginUrl(token, '/mine-bookinger')
    await sendBookingConfirmationEmail(booking, manageUrl)
  } catch (err) {
    console.error('Kunne ikke sende kunde-bekræftelse:', err)
  }

  // Ejerens notifikation. Kontaktinfo hentes frisk fra Sanity.
  try {
    const settings = await writeClient.fetch<{
      notifyEmail?: string
      notifyPhone?: string
    } | null>(`*[_type == "siteSettings"][0]{ notifyEmail, notifyPhone }`)

    const notifyEmail = settings?.notifyEmail?.trim()
    const notifyPhone = settings?.notifyPhone?.trim()

    if (notifyEmail) {
      await sendOwnerBookingNotification(notifyEmail, booking)
    }

    if (notifyPhone) {
      const when = booking.startsAt
        ? new Date(booking.startsAt).toLocaleString('da-DK', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'Europe/Copenhagen',
          })
        : 'ukendt tid'
      await sendSms(
        notifyPhone,
        `Ny booking: ${booking.name} — ${booking.piercingName} — ${when}. Tlf: ${booking.phone}`,
      )
    }
  } catch (err) {
    console.error('Kunne ikke sende ejer-notifikation:', err)
  }
}
