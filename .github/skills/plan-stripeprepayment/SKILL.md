---
name: plan-stripeprepayment
description: plan-stripePrePayment
disable-model-invocation: true
---
# Plan: Add Stripe pre-payment (50% deposit) to booking flow

Require a **50% deposit** via **Stripe Checkout (MobilePay + card)** before a booking is confirmed. The slot is reserved immediately with `paymentStatus: 'pending'`, the customer is redirected to Stripe, and confirmation emails only fire after payment. Unpaid checkouts auto-release the slot after 30 min via Stripe's expiry webhook. Refund behavior on cancellation is configurable in Sanity. Stripe over Shopify because Shopify is a product-catalog platform that fits time-slot bookings poorly.

## Steps (grouped in phases)

1. **Sanity schema + settings** — In `studio/schemaTypes/booking.ts`: add read-only `stripeSessionId`, `paymentIntentId`, `depositAmount`; extend `paymentStatus` with `refunded` + `expired`. In `studio/schemaTypes/siteSettings.ts`: add `paymentEnabled` (default true), `depositPercent` (default 50), `refundMode` (`never|always|ifEarly`, default `ifEarly`), `refundHoursBefore` (default 24).

2. **Stripe lib + deps** — Add `stripe` to `web/package.json`; new `web/src/lib/stripe.ts` with a server client and a `createDepositCheckoutSession` helper (`payment_method_types: ['card','mobilepay']`, `currency: 'dkk'`, `expires_at: now+30m`, metadata `{bookingId, slotId}`). New env: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.

3. **Rework POST /api/book** — *(depends on 1,2)* In `web/src/app/api/book/route.ts`: keep validation/reservation; compute `depositOre = round(totalOre * depositPercent/100)`; create booking as `pending`, create Checkout session, return `{ ok, checkoutUrl }`. **Move** confirmation/owner/Discord notifications out of here.

4. **Stripe webhook** — New `web/src/app/api/webhooks/stripe/route.ts` (raw body + signature verify). `checkout.session.completed` → mark `paid`, store `paymentIntentId`, send confirmation email + owner email/SMS + Discord `booking.created`. `checkout.session.expired` → cancel booking (`expired`) and free the slot. Idempotent.

5. **Refund on cancel** — *(depends on 1)* In `web/src/app/api/bookings/[id]/cancel/route.ts`: after cancel, if `paid` and refund policy allows, call `stripe.refunds.create` and set `refunded`.

6. **Frontend** — In `web/src/components/BookingForm.tsx`: on success redirect to `data.checkoutUrl`; show "Depositum (50%): X kr" on the review step. New `/book/tak` success page for Stripe `success_url`.

7. **Config / docs** — Document new env vars in `hosting.md`/`web/README.md`; note MobilePay must be enabled in the Stripe Dashboard, DKK, Danish business account, and register the webhook endpoint.

## Relevant files

- `web/src/app/api/book/route.ts` — reuse the atomic `writeClient.transaction()` reserve pattern; add Checkout creation, strip out immediate notifications.
- `studio/schemaTypes/booking.ts` — add Stripe/payment fields.
- `studio/schemaTypes/siteSettings.ts` — deposit + refund config.
- `web/src/app/api/bookings/[id]/cancel/route.ts` — add refund hook.
- `web/src/lib/email.ts` — reuse `sendBookingConfirmationEmail`, `sendOwnerBookingNotification`, `sendSms`, `buildLoginUrl` from the webhook.
- `web/src/components/BookingForm.tsx` — redirect to Stripe + deposit display.

## Verification

1. Stripe test mode + `stripe listen --forward-to localhost:3000/api/webhooks/stripe`; book → redirect to Checkout → pay with `4242…` → booking `paid`, slot booked, emails sent.
2. Trigger `checkout.session.expired` → slot freed, booking `expired`.
3. Cancel a paid booking inside vs. outside the refund window → correct refund behavior.
4. Deposit math: 200→100, 600→300, odd totals round to øre; test MobilePay flow.

## Decisions

- Deposit fixed at 50% (stored configurable as `depositPercent`); MobilePay + card; refunds configurable; reserve-and-auto-release on expiry. When `paymentEnabled` is off, the flow falls back to today's immediate-confirm behavior.

## Further considerations

1. **MobilePay activation** — requires enabling MobilePay in the Stripe Dashboard and a Danish (CVR) Stripe account with DKK payouts to her bank. Recommend confirming her Stripe account is set up before Phase 2.
2. **Missed-webhook safety net** — Stripe's `expired` event is primary for releasing slots; optionally add a Sanity Function/cron fallback later. Recommend deferring unless it becomes an issue.
3. **Success UX** — a dedicated `/book/tak` page vs. redirecting straight to `/mine-bookinger`. Recommend the dedicated page for a clear "payment received" confirmation.
