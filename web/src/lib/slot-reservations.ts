import 'server-only'
import { randomUUID } from 'node:crypto'
import { getStripe } from '@/lib/stripe'
import { writeClient } from '@/sanity/lib/writeClient'

export const SLOT_RESERVATION_MS = 15 * 60 * 1000

type ReservableSlot = {
  _id: string
  _rev: string
  status: string
  reservationId?: string
  reservationExpiresAt?: string
  paymentIntentId?: string
}

type ReserveResult =
  | { reservationId: string; expiresAt: string }
  | { error: 'not-found' | 'unavailable' | 'conflict' }

async function getSlot(slotId: string) {
  return writeClient.fetch<ReservableSlot | null>(
    `*[_type == "timeSlot" && _id == $slotId][0]{
      _id, _rev, status, reservationId, reservationExpiresAt, paymentIntentId
    }`,
    { slotId },
  )
}

export async function reserveSlot(slotId: string): Promise<ReserveResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const slot = await getSlot(slotId)
    if (!slot) return { error: 'not-found' }

    if (slot.status === 'reserved') {
      const expired = slot.reservationExpiresAt
        ? Date.parse(slot.reservationExpiresAt) <= Date.now()
        : false
      if (!expired || !slot.reservationId) return { error: 'unavailable' }

      if (slot.paymentIntentId) {
        try {
          const paymentIntent = await getStripe().paymentIntents.retrieve(slot.paymentIntentId)
          if (paymentIntent.status === 'succeeded' || paymentIntent.status === 'processing') {
            return { error: 'unavailable' }
          }
          if (paymentIntent.status !== 'canceled') {
            await getStripe().paymentIntents.cancel(paymentIntent.id)
          }
        } catch {
          return { error: 'unavailable' }
        }
      }

      const released = await releaseSlotReservation(
        slotId,
        slot.reservationId,
        slot.paymentIntentId,
      )
      if (!released) {
        const latestSlot = await getSlot(slotId)
        if (latestSlot?.status === 'available') continue
        return { error: 'conflict' }
      }
      continue
    }

    if (slot.status !== 'available') return { error: 'unavailable' }

    const reservationId = randomUUID()
    const expiresAt = new Date(Date.now() + SLOT_RESERVATION_MS).toISOString()
    try {
      await writeClient
        .transaction()
        .patch(slotId, (patch) =>
          patch.ifRevisionId(slot._rev).set({
            status: 'reserved',
            reservationId,
            reservationExpiresAt: expiresAt,
          }),
        )
        .commit({ returnDocuments: false })
      return { reservationId, expiresAt }
    } catch {
      return { error: 'conflict' }
    }
  }

  return { error: 'unavailable' }
}

export async function attachPaymentIntentToReservation(
  slotId: string,
  reservationId: string,
  paymentIntentId: string,
) {
  const slot = await getSlot(slotId)
  if (
    !slot ||
    slot.status !== 'reserved' ||
    slot.reservationId !== reservationId
  ) {
    throw new Error('Slot reservation expired before payment was initialized')
  }

  await writeClient
    .transaction()
    .patch(slotId, (patch) =>
      patch.ifRevisionId(slot._rev).set({ paymentIntentId }),
    )
    .commit({ returnDocuments: false })
}

export async function releaseSlotReservation(
  slotId: string,
  reservationId: string,
  expectedPaymentIntentId?: string,
) {
  const slot = await getSlot(slotId)
  if (
    !slot ||
    slot.status !== 'reserved' ||
    slot.reservationId !== reservationId ||
    (expectedPaymentIntentId && slot.paymentIntentId !== expectedPaymentIntentId)
  ) {
    return false
  }

  try {
    await writeClient
      .transaction()
      .patch(slotId, (patch) =>
        patch
          .ifRevisionId(slot._rev)
          .set({ status: 'available' })
          .unset(['reservationId', 'reservationExpiresAt', 'paymentIntentId']),
      )
      .commit({ returnDocuments: false })
    return true
  } catch {
    return false
  }
}