# Stripe Payments Go-Live Guide

Last checked: 2026-11-26

## Current status

**Do not accept live payments yet.** The live Stripe API key authenticates and the publishable and secret keys are both live-mode keys, but:

- The live booking page does not match the payment-enabled form in this workspace. The code fixes below are local and have not been deployed.
- `POST https://www.gulddalpiercings.dk/api/payments/create-intent` returns 404. An empty JSON request should receive a 400 validation response; it does not create a customer or payment.
- The Stripe account has zero webhook endpoints. A payment could succeed without this app recording the booking or sending its confirmation.
- `SANITY_API_WRITE_TOKEN` is configured locally, but the selected Sanity dataset is `production`. Do not send test webhook events to this dataset.
- Separate test-mode Stripe credentials are configured, but the app's standard Stripe variables still resolve to live mode. The Stripe CLI is not authenticated, so no end-to-end payment/webhook test has run.
- Stripe Tax is active with a head office address but has zero registrations. The payment route still uses a placeholder customer address and hardcoded tax code; tax treatment must be confirmed before charging.
- Slot reservations are now implemented locally, but this code has not been deployed or tested against a safe Sanity dataset.

These checks confirm the API credentials work, not that the checkout flow works end to end.

## 1. Deploy the payment-enabled app

1. Confirm the deployment is building the `web` app from this repository and the intended branch/commit. The local `web` production build includes `/api/payments/create-intent` and `/api/webhooks/stripe`.
2. Deploy that build to the domain serving `www.gulddalpiercings.dk`; make sure the current booking page includes the payment step.
3. After deployment, repeat a harmless endpoint check. `POST` `{}` with `Content-Type: application/json` to `/api/payments/create-intent` should return **400**, not 404. Do not send customer details for this check.

## 2. Configure a separate test environment

Do not test the checkout with live keys. Create or use a Stripe sandbox and configure its keys in the local development environment and the test deployment environment:

- `STRIPE_SECRET_KEY`: sandbox/test secret or restricted key (`sk_test_...` or `rk_test_...`)
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`: matching sandbox/test publishable key (`pk_test_...`)
- `STRIPE_WEBHOOK_SECRET`: the signing secret for the test webhook listener or test endpoint
- `SANITY_API_WRITE_TOKEN`: a Sanity token permitted to create and update bookings
- `NEXT_PUBLIC_SITE_URL`: the base URL used in booking emails, such as the local or test deployment URL

Keep secret values in local environment files or the deployment provider's encrypted environment settings. Never commit them, put them in browser code, or paste them into chat. Local `.env.local` and deployed environment settings are separate; configure and verify each one independently. Ensure the publishable and secret keys are from the same Stripe mode and account.

## 3. Fix and verify the booking/payment flow before live mode

The following code changes are now in the workspace, but must be deployed and verified:

- The create-intent route now calculates the amount from active Sanity piercing prices and the configured prepayment percentage; it ignores browser-submitted prices and checks slot availability.
- The form now sends no amount, displays the deposit/tax once, and only shows the post-payment state when Stripe reports `succeeded`.
- The no-prepayment setting now creates a normal unpaid booking through `/api/book`.
- `/api/book` no longer treats a client-supplied `paymentIntentId` as proof of payment. Paid fulfillment belongs to the verified Stripe webhook.
- Successful-payment webhook processing now deduplicates bookings by PaymentIntent ID, atomically marks the matching reserved slot booked with booking creation, and fails visibly if required metadata is missing.
- Slots are atomically held for 15 minutes before PaymentIntent creation. Expired holds are reclaimed only after canceling their unpaid PaymentIntent; canceled intents release only their matching hold.
- Verify reservation expiry, cancellation, duplicate webhook delivery, and booking persistence before deployment. No test webhook has written to Sanity.

The local build succeeds. Full `npm run lint` still reports two unescaped-quote errors in `BookingForm.backup.tsx` and one unused-variable warning in `MyBookingsList.tsx`; focused lint passes for the changed payment files.

## 4. Verify tax setup with an adviser

The current PaymentIntent route calls Stripe Tax's calculations API using a hardcoded placeholder customer address and a hardcoded product tax code, then adds the returned tax to the amount. The live Stripe account reports Tax settings active, a head office address configured, and zero active registrations. Do not assume this correctly determines Danish VAT or the customer's total.

- Confirm the business's tax obligations and the correct tax treatment/product tax code with a qualified tax adviser.
- Collect the real address information needed for the chosen tax flow. Do not use `Unknown` as a customer's address.
- Check the Stripe Tax settings and active registrations in the relevant jurisdiction before relying on Stripe to collect tax. Recording a registration in Stripe does not register the business with a tax authority.
- Test tax calculations in the sandbox. Do not create live tax calculations as a test; Stripe can charge for live tax calculations in registered jurisdictions.
- Confirm whether the prices shown to customers are tax-inclusive or tax-exclusive and make the UI, calculation, and receipt agree.

Stripe's guidance for an existing PaymentIntent + Payment Element integration is its simplified Stripe Tax flow. Review the [Stripe Tax PaymentIntent guide](https://docs.stripe.com/tax/payment-intent/simplified.md) before changing this implementation.

## 5. Test payments and webhook fulfillment

1. Start the app from `web` with the sandbox keys and required Sanity test token configured.
2. Forward test events locally with the Stripe CLI, or configure a sandbox webhook to `https://<test-host>/api/webhooks/stripe`. For local CLI testing, run `stripe listen --forward-to localhost:3000/api/webhooks/stripe` and use the signing secret it prints as the local `STRIPE_WEBHOOK_SECRET`.
3. Ensure the endpoint is subscribed to `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, and `charge.refunded`.
4. Complete a test booking using Stripe's test card `4242 4242 4242 4242` with a future expiry and any CVC/postcode the test form accepts. Use test card details only with test keys.
5. Verify in Stripe test mode that the PaymentIntent succeeds; in webhook logs that its signature is verified and the event receives a 2xx response; and in Sanity that exactly one correctly priced booking is confirmed and the slot is no longer available. Check the customer confirmation email too.
6. Also test a declined test card, refresh/retry behavior, and duplicate webhook delivery. A failed payment must not create a paid booking.

Webhooks are required for booking creation and confirmation; a success page alone is not reliable proof of payment.

## 6. Enable live mode only after the test passes

1. Configure the production deployment with matching live Stripe keys, `SANITY_API_WRITE_TOKEN`, `NEXT_PUBLIC_SITE_URL`, and a live-mode webhook signing secret. Do not reuse the Stripe CLI's test signing secret in production.
2. In the Stripe Dashboard's live mode, add `https://www.gulddalpiercings.dk/api/webhooks/stripe` as a webhook endpoint and select `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, and `charge.refunded`. Copy its `whsec_...` signing secret into the deployment's encrypted production environment settings, then redeploy/restart as required by the host.
3. Repeat the empty-body endpoint check and verify the live booking page loads the payment step. Confirm the webhook endpoint shows successful deliveries in Stripe's Dashboard.
4. Only then enable customer-facing live payments. If performing a real live transaction check, agree on it first; it will charge real money and may create a real booking.

## Safe checks already performed

- Authenticated to the Stripe account with the configured secret key; no key value was displayed.
- Confirmed the configured publishable and secret keys are both live mode.
- Listed webhook endpoints: none configured at the time of the check.
- Probed the production create-intent route using an empty request body: it returned 404; no payment was created.
- Updated local code to calculate deposit amounts server-side, honor the no-prepayment setting, reject client-asserted paid bookings, deduplicate webhook bookings, and avoid false success/double-counted display.
- Added atomic, expiring slot reservations and webhook finalization/release handling.
- A test-mode PaymentIntent was created without a payment method, then canceled; a temporary test Customer was deleted. No payment was made. A test Tax Calculation remains in Stripe test data.
- `npm run build` succeeds; a dynamic font download warning remains. Focused lint passes for modified reservation/payment files.
- No live payment or successful webhook was run. No Stripe settings or environment values were changed, and these code changes have not been deployed.
