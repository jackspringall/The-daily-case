# The Daily Case

## Run the checks from a clean checkout

Use Node.js 24 and Python 3. The npm lockfile pins the test dependencies. These commands do not need a Supabase or Stripe account, do not deploy the game, and do not use live game data.

```sh
npm ci --ignore-scripts
npm test
npx --no-install playwright install chromium
npm run test:browser
```

The first suite covers the preview build, auth-policy validation, case scheduling, Premium and rewarded-ad access, and Stripe test fixtures. The browser suite checks the practice case, test checkout and rewarded-ad UI using synthetic responses. If Chromium is already installed, set `CHROMIUM_PATH` to its executable instead of downloading Playwright's copy. Standard Chromium OS libraries must be installed.

For the separate local sign-in and cross-browser resume test using Supabase Auth and PostgreSQL, see [the Auth test setup](tests/auth/README.md), then run `npm run test:auth`. None of these checks verify public email delivery, real ads, or live payments.

Follow the [free beta release checklist](docs/free-beta-rehearsal.md) for the Cloudflare artifact. Do not deploy the checkout, test dependencies, or private case sources as site assets.
