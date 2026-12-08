# Rewarded Investigator checkout point

Rookie stays available without an ad. When enabled, a non-Premium player can
opt into an ad to open that day's Investigator mystery. Premium bypasses ads;
its daily and archive entitlements do not change. Earlier sessions stay
resumable if they were already eligible under the existing daily rules.

Apply `rewarded-ad-grants.sql`, `rewarded-ad-gate.sql`,
`rewarded-ad-delivery.sql`, and `rewarded-ad-recovery.sql` in that order,
after the rest of the beta schema. The gate defaults to off. No migration enables ads or gates the normal beta by default. A locked case uses the small
`daily_case_investigator_offer` descriptor; the full daily catalogue, the
direct case-table policy and the play endpoint enforce the unlock. Saves
already require a server-created session. The rollback for a provider outage
is to disable the flag, not delete grants, sessions or scores.

## Ticket and delivery
- Prepare a ticket for the signed-in player and original case. Preparing again
  refreshes a still-unused ticket if it is close to expiry. Do not show an ad
  on a cached preparation result.
- Once an ad is ready and the player opted in, call
  `daily_case_investigator_reward_begin` immediately before display and show
  it only on `ready`. It rechecks ownership and the date and will not start in
  the final two minutes of the London day. Multiple tabs cannot both start.
- After `ready`, use the authenticated status endpoint for “verifying” and
  resume that check after reconnect. Do not show a second ad while verifying.
  An authenticated provider callback can arrive for up to 15 minutes.
  A callback after midnight still applies to the original case. If started
  after midnight, that case is privately scored, not ranked; it does not
  unlock other past cases.
- The provider's HTTP endpoint and game controls still need an approved
  provider integration, abuse controls, and browser tests. A mocked approval
  in testing does not count as a network or payout test.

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
