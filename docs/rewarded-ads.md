# Rewarded Investigator checkout point

Rookie stays available without an ad. When enabled, a non-Premium player can
opt into an ad to open that day's Investigator mystery. Premium bypasses ads;
its daily and archive entitlements do not change. Earlier sessions stay
resumable if they were already eligible under the existing daily rules.

Apply `rewarded-ad-grants.sql` and then `rewarded-ad-gate.sql` only after the
rest of the beta schema. The second migration defaults to off. Both leave
the normal beta unchanged. A locked case uses the small
`daily_case_investigator_offer` descriptor; the full daily catalogue, the
direct case-table policy and the play endpoint enforce the unlock. Saves
already require a server-created session. The rollback for a provider outage
is to disable the flag, not delete grants, sessions or scores.

Before enabling anywhere beyond an isolated test:
- Confirm approved inventory, privacy and consent, and opt-in/dismissal on
  mobile and desktop. No ad request or script should run mid-case.
- Verify the provider's **web** callback signature/account binding with the
  provider documentation and a real staging test. The browser grant event
  can update the loading text, not issue access. Only the server may call
  the service-role reward-record function after verified completion.
- Verify no fill, ad-blocking and declined consent leave Rookie accessible
  without pressure; exercise day rollover, callback retries, Premium bypass,
  and the emergency off switch. No live ad or payments in a sandbox.
