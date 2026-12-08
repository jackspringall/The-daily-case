# Local browser sign-in and progress regression

This test runs the actual Supabase Auth server, PostgREST, PostgreSQL, Supabase JS and Chromium on loopback. Email confirmation goes only to an in-memory SMTP inbox. The fixtures are synthetic, and nothing contacts the hosted Daily Case project.

Use Node 24 and install `pg`, `smtp-server@3.19.1`, `@supabase/supabase-js@2.95.3` and `playwright` in a disposable checkout. Set absolute paths for `AUTH_BINARY` and `AUTH_MIGRATIONS` (Supabase Auth v2.199.0 release), `POSTGREST_BINARY` (PostgREST v13.0.4), `PG_NATIVE_DIR` (PostgreSQL 17 with `bin/initdb` and `bin/postgres`), and `CHROMIUM_PATH`. The embedded-postgres npm Linux 17 package is one source of local PostgreSQL. If installed without package scripts, its library version symlinks may need to be created. Use ports 54622–54626 only in an isolated local environment; the runner binds to loopback.

From the repo checkout, run `node tests/auth/browser.mjs`. It tests email confirmation, independent browser sessions, saved clue and accusation restoration, hint state, account isolation and logout. It uses a local stand-in for the Supabase gateway; hosted delivery and configuration still need a launch smoke test. The temporary test directory with synthetic logs is printed on exit.

## Optional backup rehearsal

Set `PG_CLIENT_DIR` to the absolute directory containing PostgreSQL 17 `pg_dump` and `pg_restore`, then run the same browser test. This submits synthetic ranked and unranked archive attempts, dumps the disposable loopback database, and restores the backup into a separate empty database in the same test cluster. It checks exact saves, scores, solutions and entitlements, then verifies the first-score lock, private reveals, and Premium expiry through the restored database's normal player roles. It deletes the backup after the test. The test shares cluster roles and does not restore a production backup or demonstrate restoration of hosted Auth settings, managed roles, DNS, email, Stripe, or Edge Function secrets.
