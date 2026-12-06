# Local Supabase development

This guide runs a disposable Supabase stack in Docker for PeerSolve. It is separate from hosted Supabase projects and from the standalone PostgreSQL compatibility database described in [`README.md`](README.md). The CLI stack uses its own configured database port (`54322`); it does not use the PostgreSQL service on port `5432`.

## Requirements

- Windows 11 with Docker Desktop running.
- Node.js 22 or newer and npm.
- Supabase CLI **3.4.0**. This project uses `supabase/config.jsonc`; CLI 3.1.0 is the minimum that reads JSONC, and the `config validate` command requires CLI 3.2.0 or newer. Install the pinned version once from PowerShell:

  ```powershell
  npm install --global supabase@3.4.0
  supabase --version
  ```

  Confirm the version output is `3.4.0`. No Supabase login, link, or hosted project credentials are needed for local commands.

## Clean checkout setup and start

Run from the repository root:

```powershell
npm ci
npm run supabase:validate
npm run supabase:start
npm run supabase:status
```

The first `supabase:start` downloads the required service images, starts the local stack, applies the checked-in migrations in filename order, and runs no seed script because PeerSolve has no seed data configured. This stack persists in Docker between starts. It uses the configured local API at port `54321`, database at `54322`, Studio at `54323`, and local email UI at `54324`; these do not change the separate PostgreSQL 18 setup on port `5432`.

Create `.env` from the placeholder template only if it does not already exist, then update its two values using the status output. Replace any existing hosted-project values if you intend to test against the local stack. Copy only the local API URL and publishable key; do not copy a database password:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

The browser requires only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from `supabase status`. Keep these in the ignored local `.env`; never use a service-role or secret key. Restart the Vite process after changing `.env`. The `npm run dev` script binds Vite to `127.0.0.1` and uses its default port, so the intended app origin is `http://127.0.0.1:5173`:

```powershell
npm run dev
```

The local Auth `site_url` is `http://127.0.0.1:5173`, matching the Vite script's normal origin. Auth redirects use the browser's current origin: signup and confirmation resend return through `/auth/confirm`, while password recovery returns through `/auth/reset-password`. The allow-list accepts both `127.0.0.1` and `localhost` on ports `5173`, `5174` and `5175` to support Vite's automatic next-port behavior if the default port is occupied. Prefer port `5173`; if Vite selects a port outside that allow-list, stop it and free the intended port before testing Auth. Email confirmation is enabled and the password minimum is eight characters. Signup therefore waits for confirmation before creating an authenticated browser session. Local Auth emails are captured by the local email UI at `http://127.0.0.1:54324`; they are not delivered externally. To apply a changed local Auth config, stop and start the local stack without running `db reset`. Do not copy local Auth settings to a hosted project.

## Authentication lifecycle checks

1. Start the stack and Vite app, then open the local email UI at `http://127.0.0.1:54324`.
2. Create a new account using a unique email and username. The app should show the confirmation-pending state and should not enter the protected student workspace.
3. Open the confirmation message and follow its link. It should return to the Vite origin through `/auth/confirm`, establish the session, provision the profile through the database trigger, and show onboarding.
4. Complete onboarding, refresh the page, and confirm the protected workspace is restored. Sign out and confirm the login screen appears.
5. Request a password reset from the sign-in screen. The response is intentionally neutral about whether the email has an account. Open the reset message and follow its link; set and confirm a new password, then sign in with it.
6. For expired or reused links, use a link only once and verify the app returns a friendly recovery error instead of opening the workspace.
7. Test resend cooldown/rate limit behavior from the confirmation-pending screen. Local Auth rate limits still apply.

These manual checks exercise the local Docker Auth service and Inbucket only. They do not verify hosted email delivery. Before production, configure the hosted project's Site URL and exact Vite/production redirect URLs, enable email confirmations, set an appropriate password policy, configure a reliable SMTP provider and templates, and test confirmation and recovery links from the deployed domain. Keep all provider credentials in the provider/dashboard secret settings, never in frontend variables or this repository.

## Stop and verify

Stop the local stack without deleting its persisted data:

```powershell
npm run supabase:stop
```

For setup verification, with Docker Desktop running:

```powershell
npm run supabase:validate
npm run typecheck
npm run build
npm run supabase:start
npm run supabase:status
```

`supabase:validate` checks configuration syntax and supported values without starting services, contacting the Supabase API, or changing files. `supabase:start` starts the local stack and applies migrations to its Docker-managed database. Do not run `supabase db reset` unless you intentionally want to erase and recreate that local database from migrations. Never use a `--remote` option for this local setup.

## Archive hygiene

`.gitignore` excludes `.env` files (except `.env.example`), `node_modules`, build outputs, Supabase temporary state, and local signing keys from normal Git tracking. The project copy of `.env` is ignored; never include it in a source archive. Ignore rules do not filter arbitrary manually-created ZIP files, so build an archive from a clean source checkout and inspect its file list before sharing. `.env.example` contains placeholders, not credentials.

The existing [`setup_postgres_compat.sql`](setup_postgres_compat.sql) is a different, local-PostgreSQL-only test shim. It is not needed by the Docker Supabase stack and does not provide Supabase Auth or the Data API.

## Phase 4 workflow migration and rollback test

The Phase 4 forward migration is `supabase/migrations/20261206120000_phase4_product_workflows.sql`. Apply it manually only after reviewing it, following the existing migration sequence and without resetting the database. This local setup guidance does not authorize applying it to any hosted project.

The Phase 4 rollback test uses Student A, Student B, and a subject UUID created by the Phase 2.5 disposable fixture preparation. It verifies unanswered-question editing, protected status fields, report submission and duplicate handling, moderator-only report review, notification recipient privacy, and report review attribution. Synthetic rows and the temporary moderator role change are rolled back.

After manually applying the Phase 4 migration to the disposable local database, copy the Student A, Student B, and subject UUIDs from the Phase 2.5 fixture preparation and run from the repository root. Use the interactive `-W` prompt; do not put a password in this command.

```powershell
psql -W -X -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_a_id="<student-a-uuid>" `
  -v student_b_id="<student-b-uuid>" `
  -v subject_id="<subject-uuid>" `
  -f supabase/tests/phase4_product_workflows.sql
```

The script refuses any database other than `peersolve_local`, a non-`postgres` runner, missing Phase 2.5 marker, wrong confirmation phrase, or fixtures that are not existing student profiles. It ends with `ROLLBACK` and leaves no test rows or role changes behind. The script is documentation/code only until someone runs it.

This phase intentionally does not award XP, issue badges, provide rankings, or delete questions. Stored XP and earned badge rows are displayed only when present; no sample leaderboard is shown. Explanation removal remains available through the existing secured RPC. Question deletion remains unavailable because the schema currently performs cascading hard deletion and has no audit-preserving deletion workflow.
