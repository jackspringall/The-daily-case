# Free beta staging checklist

This is a rehearsal, not approval to publish. Billing remains off and Master cases remain drafts. Never deploy the Stripe test functions or sandbox preview to production.

1. Record the approved frontend revision and a recoverable database backup. Verify restoration on a separate instance. Keep player saves and case solution files out of logs and source control.
2. Start with separate staging or the local Auth/PostgREST test. Apply scored-cases.sql, rankings.sql, rotation.sql, premium.sql, release-hardening.sql, then save-revisions.sql from supabase/staging in that order. These review candidates are not automatically applied. The premium entitlement check does not enable charging.
3. Run verify-free-beta.sql. Every row should pass. Run the local browser regression. In hosted staging separately verify that an account can sign up, confirm its email and restore its case in a second browser, and that another account cannot see it. Keep the same case open in both browsers and verify an older save cannot overwrite newer progress without the player choosing to replace it.
4. Generate the schedule privately with scripts/queue-cases.py from the approved dates and private case pack. Seed staging first. Check both free levels, London midnight rollover, no early release, first-score lock, daily/weekly/all-time standings and alias opt-out. Keep the calendar and answers private until scheduled.
5. If hosted checks fail, do not publish. If a production candidate needs to be rolled back, restore the previous frontend and pause new case releases. Do not drop columns, re-grant legacy access or overwrite player data. Rehearse database recovery separately.
