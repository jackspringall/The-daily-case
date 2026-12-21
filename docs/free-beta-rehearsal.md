# Free beta staging checklist

This is a rehearsal, not approval to publish. Billing remains off and Master cases remain drafts. Never deploy the Stripe test functions or sandbox preview to production.

1. Record the approved frontend revision and a recoverable database backup. Verify restoration on a separate instance. The local logical backup drill in tests/auth/README.md is a rehearsal, not a substitute for restoring the hosted backup. Keep player saves and case solution files out of logs and source control.
2. Start with separate staging or the local Auth/PostgREST test. Apply scored-cases.sql, rankings.sql, rotation.sql, premium.sql, release-hardening.sql, then save-revisions.sql from supabase/staging in that order. These review candidates are not automatically applied. The premium entitlement check does not enable charging.
3. Run verify-free-beta.sql. Every row should pass. Run the local browser regression. In hosted staging, set the Site URL and allowlist only the exact application root URL (used for both sign-up confirmation and password reset) and verify delivery with the configured mail provider. Separately verify that an account can sign up, confirm its email and restore its case in a second browser, and that another account cannot see it. Keep the same case open in both browsers and verify an older save cannot overwrite newer progress without the player choosing to replace it.
4. Generate the schedule privately with `scripts/queue-cases.py --require-explanations` from approved dates and private case packs. Specify `--solution-layout current` for the hosted test schema, or `--solution-layout legacy` if a read-only schema check confirms that `public.case_solutions.correct_deductions` exists. Apply the access-control and case reveal migrations first. The plan refuses the wrong layout or player access to any solution column and inserts in one transaction. Omit `--release-free` for an all-draft rehearsal. The generated SQL contains answer keys: keep it off GitHub and out of logs. Seed staging first. Check both free levels, London midnight rollover, no early release, first-score lock, daily/weekly/all-time standings and alias opt-out. Keep the calendar and answers private until scheduled.
5. If hosted checks fail, do not publish. If a production candidate needs to be rolled back, restore the previous frontend and pause new case releases. Do not drop columns, re-grant legacy access or overwrite player data. Rehearse database recovery separately.

## Separate preview artifacts

Build free frontend assets into a new folder with:

    node scripts/build-free-preview.mjs ./free-preview https://STAGING-PROJECT.supabase.co sb_publishable_STAGING_KEY

The output contains only index.html and Cloudflare Pages security headers. Review and deploy that directory, not the source checkout. The source checkout is unconfigured and cannot sign in. The builder rejects the known live Supabase project; use a separate, approved test project. Verify the exact backend in the served page before exercising sign-in or writes. Do not reuse older automatic Cloudflare previews, which predate this safeguard. The Stripe preview has its own build command in billing-test.md; do not copy payment-preview assets to the free deployment. Private solution files, fixtures, scripts, SQL and account configuration are never frontend artifacts.


After publishing to the Cloudflare staging branch, verify the served page against the exact reviewed index from the preview artifact:

    node scripts/verify-free-preview.mjs https://BRANCH.the-daily-case.pages.dev https://STAGING-PROJECT.supabase.co ./free-preview/index.html

This read-only check rejects redirects, a production backend, billing-preview markers, a mismatched build, and missing cache or browser protection headers. Use the approved artifact or the exact reviewed deployment branch revision, not a downloaded copy of the running page. Run it before hosted browser tests; it does not prove that signup, saving, or billing works.

## Public account email launch gate

The built-in Supabase SMTP sender only supports team email addresses. Public sign-up and recovery require an authorised transactional sender. Use an authenticated sending domain for launch. Do not use an owner's personal SMTP password, a wide redirect wildcard, or disable confirmation to make a smoke test pass. Keep staging and production URLs separate in each project's Auth configuration.

Before the delivery test, run this read-only check using the reviewed preview artifact:

    node scripts/verify-auth-email-policy.mjs https://STAGING-PROJECT.supabase.co ./free-preview/index.html

It checks that new email accounts are accepted, email confirmation is required and anonymous accounts are disabled. This cannot verify sender configuration, DNS, redirects, or delivery.

If no project sending domain is available yet, [Brevo’s free plan](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) is an option for this staging check, subject to account approval, sender verification and [transactional activation](https://help.brevo.com/hc/en-us/articles/115000188150-Troubleshooting-Issues-with-Brevo-SMTP). Brevo can [replace unauthenticated From addresses](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders); verify the actual received sender, not just the address entered. For production, prefer a verified subdomain of a domain the project already controls. Do not buy a domain, create an account, or leave a trial upgrade enabled without approval. Keep each environment's SMTP credential scoped to the app, and turn tracking off for one-time links where supported.

Before opening registration, verify from a separate browser: create an account with a controlled non-team mailbox, receive the confirmation, open it on mobile, confirm it returns to the intended host, log out, then request and use a password reset. Separately check resend, an unknown address, and an expired link. Record timestamps and pass/fail, not email links, tokens or passwords. Check delivery through the intended sender, not just the UI success message. Keep this gate open if messages cannot be received.


## Premium case archive

Layer premium-archive.sql after the beta schema once Premium is in scope. This ads-off rehearsal keeps today’s Rookie and Investigator free. The agreed launch flow instead makes Rookie free immediately, lets free players optionally watch a verified rewarded ad for that day’s Investigator, and gives Premium players ad-free access. Current members can open any previously released case (all difficulties) with no play-count quota. Scores from cases started in the archive stay private and do not change rankings or streaks. A daily case started during its release day can still be finished after midnight with its existing ranked rules. Expiry prevents opening or playing new archive sessions but does not erase progress or scores.

## Post-submit case explanations

Apply case-reveal.sql after premium-archive.sql and before deploying a frontend with the reveal panel. Generate release seeds with `--require-explanations`. In each private solution, add an `explanation` with two distinct evidence IDs in `clues`, a short `deduction` connecting the evidence, and a `red_herring` that explains why the tempting alternative does not fit. Never include explanations in public case data, static assets or diagnostics.

The result always keeps its original score. A verified first submission opens the reveal, whereas a reopened case keeps it collapsed to avoid spoiling practice. Test an unsubmitted attempt, a different signed-in player, a finished case, replay and expired archive access. Use synthetic cases on hosted staging.

## Daily streaks

Apply `streaks.sql` after `premium-archive.sql`. A ranked first completion credits the case's London release date. Complete any one daily case to count that day; multiple difficulties, replays and archive attempts do not add days. The current streak is still active if yesterday was the latest completed day. The longest streak is private on the player's profile; it does not affect leaderboard ranking.

## Production go/no-go

The public demo is not the tested game. Do not publish the staging preview or copy staging configuration, synthetic records, or test credentials to production.

- **Database:** Verify the production layout before preparing the private case seed (`--solution-layout legacy` if that constraint is still present); do not drop the legacy column just to match staging. Reject unexpected schema changes. Record and rehearse recovery from a production-compatible backup. Verify `verify-free-beta.sql` after the reviewed migration and before enabling registration or publishing cases. It includes column permissions as well as whole-table permissions; **every row must pass**. Separately verify production has no `stripe-test-*` Edge Functions, test-only billing RPC, or simulated ad settings.
- **Accounts:** Verify signup confirmation and password reset through the approved production sender from a controlled non-team inbox. Confirm the exact production return URL, mobile sign-in, second-device save/resume, and that the two test accounts cannot see each other’s saves.
- **Gameplay:** Before promotion, verify distinct releases, ordered hints, first ranked score per case, private post-submit explanations, replays not updating rankings, London date rollover, and current/longest streaks. Seed private reviewed cases separately from the browser build.
- **Payments and ads:** Verify hosted Stripe test Checkout, signed webhook, and end-of-period cancellation on the separate billing origin. Do not enable live billing before the price and payout account are approved and checked. Verify the real ad provider and consent path, including no-ad availability, closing an ad without reward, and verified completion unlocking only the intended case. Never substitute a simulated ad or test price in the production flow.
- **Cutover:** Record exact release revisions and hosts. Check the intended production artifact against what Cloudflare serves, then run the mobile smoke tests again. If a gate fails, leave promotion off and use the recorded rollback plan; don’t silently open a half-configured feature.

Check the approved public HTML offline with `node scripts/verify-public-release.mjs --artifact-only ./release/index.html`. After the approved cutover, run it without `--artifact-only` against the same file. It compares exact HTML and response protections at the pinned public host, rejects the demo and known sandbox artifacts, and does not check gameplay, checkout, ads, email, or non-HTML assets.
