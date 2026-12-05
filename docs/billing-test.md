# Master Detective billing test candidate

Do not deploy these changes to production. The webhook requires explicit enablement, a test Stripe key, a test signing secret and a test recurring GBP Price ID. It rejects live events and the current production Supabase project. No checkout button or Stripe account changes are included.

Apply `supabase/staging/billing.sql` only to an isolated environment after `premium.sql`. Register a **test sandbox** Stripe webhook for `2025-08-27.basil` snapshot events, pointing at `stripe-test-webhook`. Subscribe only to:

- `checkout.session.completed`
- `customer.subscription.created`, `updated`, `deleted`, `paused`, `resumed`
- `invoice.paid`, `payment_failed`, `voided`, `marked_uncollectible`

Set `DAILY_CASE_STAGING_BILLING=on`, `STRIPE_TEST_SECRET`, `STRIPE_TEST_WEBHOOK_SECRET`, and `STRIPE_TEST_MASTER_PRICE` in the isolated function environment. Never add secret values to version control or the browser. The checkout server must set `daily_case_source=the_daily_case_master_test_v1` and `daily_case_user=<verified signed-in player UUID>` on subscription metadata. The webhook does not trust the browser redirect or grant access to trials. Keep those metadata fields immutable for the lifetime of a subscription.

Local regression: install `stripe@18.5.0` and `@electric-sql/pglite` in a disposable checkout, then run `node tests/stripe-webhook.mjs`. It verifies real SDK webhook signatures with fixtures and uses an isolated database; it does not send any requests to Stripe. Before rollout, run hosted Checkout and webhook delivery in the Stripe sandbox, cover duplicate purchases and subscription management, determine refund/dispute policy, and verify retry/monitoring and data retention.
