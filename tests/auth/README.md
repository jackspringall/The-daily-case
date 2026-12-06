# Local browser sign-in and progress regression

This test runs the actual Supabase Auth server, PostgREST, PostgreSQL, Supabase JS and Chromium on loopback. Email confirmation goes only to an in-memory SMTP inbox. The fixtures are synthetic, and nothing contacts the hosted Daily Case project.

Use Node 24 and install `pg`, `smtp-server@3.19.1`, `@supabase/supabase-js@2.95.3` and `playwright` in a disposable checkout. Set absolute paths for `AUTH_BINARY` and `AUTH_MIGRATIONS` (Supabase Auth v2.199.0 release), `POSTGREST_BINARY` (PostgREST v13.0.4), `PG_NATIVE_DIR` (PostgreSQL 17 with `bin/initdb` and `bin/postgres`), and `CHROMIUM_PATH`. The embedded-postgres npm Linux 17 package is one source of local PostgreSQL. If installed without package scripts, its library version symlinks may need to be created. Use ports 54622–54626 only in an isolated local environment; the runner binds to loopback.

From the repo checkout, run `node tests/auth/browser.mjs`. It tests email confirmation, independent browser sessions, saved clue and accusation restoration, hint state, account isolation and logout. It uses a local stand-in for the Supabase gateway; hosted delivery and configuration still need a launch smoke test. The temporary test directory with synthetic logs is printed on exit.
