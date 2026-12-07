# Master Detective billing test candidate

Do not deploy these changes to production. The webhook requires explicit enablement, a test Stripe key, a test signing secret and a test recurring GBP Price ID. It rejects live events and the current production Supabase project. No checkout button or Stripe account changes are included.

Apply `supabase/staging/billing.sql` only to an isolated environment after `premium.sql`. Register a **test sandbox** Stripe webhook for `2025-08-27.basil` snapshot events, pointing at `stripe-test-webhook`. Subscribe only to:

- `checkout.session.completed`
- `customer.subscription.created`, `updated`, `deleted`, `paused`, `resumed`
- `invoice.paid`, `payment_failed`, `voided`, `marked_uncollectible`

Set `DAILY_CASE_STAGING_BILLING=on`, `STRIPE_TEST_SECRET`, `STRIPE_TEST_WEBHOOK_SECRET`, and `STRIPE_TEST_MASTER_PRICE` in the isolated function environment. Never add secret values to version control or the browser. The checkout server must set `daily_case_source=the_daily_case_master_test_v1` and `daily_case_user=<verified signed-in player UUID>` on subscription metadata. The webhook does not trust the browser redirect or grant access to trials. Keep those metadata fields immutable for the lifetime of a subscription.

Local regression: install `stripe@18.5.0` and `@electric-sql/pglite` in a disposable checkout, then run `node tests/stripe-webhook.mjs`. It verifies real SDK webhook signatures with fixtures and uses an isolated database; it does not send any requests to Stripe. Before rollout, run hosted Checkout and webhook delivery in the Stripe sandbox, cover duplicate purchases and subscription management, determine refund/dispute policy, and verify retry/monitoring and data retention.

## Test Checkout endpoint

Apply `checkout.sql` after `billing.sql`. Set `DAILY_CASE_STAGING_ORIGIN` to the exact HTTPS origin of a dedicated preview with staging Auth. Never point it at the live app. The checkout endpoint validates the caller's token with Supabase Auth and requires a confirmed email; it does not take the price, payer ID, or redirect URL from the browser. Call it by POST with the player's bearer token and follow the returned URL. No checkout button is live.

Run `node tests/stripe-checkout.mjs` with the local test dependencies above. The test uses real isolated Postgres intent storage and a simulated Stripe API. It does not confirm Stripe's remote behavior. Before deploying, verify delivery through a real Stripe sandbox, including a completed and a declined session. A stranded checkout with no Stripe Session ID stays blocked after 23 hours; review the Stripe request and Session history before manually releasing the reservation. Test subscription self-service separately before release.

## Generate a separate browser preview

The regular `index.html` has billing controls disabled. To generate a disposable test directory, run:

```
node scripts/configure-test-preview.mjs index.html ./sandbox-preview https://YOUR-TEST-ORIGIN https://YOUR-TEST-PROJECT.supabase.co sb_publishable_YOUR_TEST_KEY
```

Use the exact staging origin configured on the Edge Function, not the production domain or Supabase project. Use only the public test project key. Serve only the output directory on this separate origin. After Stripe returns, the app checks the signed-in player's own entitlement and does not unlock gameplay based on the return URL. Test with `node tests/billing-preview.cjs` and Chromium with Playwright. Never promote the generated test directory to production. No developer or card secrets belong in the output.

## Test subscription cancellation

Apply `portal.sql` after checkout. Enable only a Stripe **test** portal configuration and set its ID as `STRIPE_TEST_PORTAL_CONFIGURATION`. Configure cancellation at the end of the billing period; disable plan, customer details and payment method updates on this minimalist configuration. The server verifies those settings, finds the test subscription via the most recent bound Checkout for the signed-in user, and sends the player to the [targeted cancellation flow](https://docs.stripe.com/customer-management/portal-deep-links). A return to the game is not a cancellation confirmation; access changes only through Stripe subscription events or the recorded term expiry.

Run `node tests/stripe-portal.mjs` and the mobile preview test. These use controlled Stripe responses; hosted sandbox cancellation and failed-renewal scenarios still require Stripe's real test mode.


When two signed deliveries overlap, the checkout service re-reads Stripe once with a fresh observation before returning 503 for another retry. A signed payload is never accepted with stale subscription data. Keep the configured webhook endpoint on the pinned snapshot version and verify a successful request in Stripe’s delivery log; the temporary CLI account may use a different event version and is not proof of that configuration.
