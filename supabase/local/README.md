# Local PostgreSQL compatibility layer

This folder contains local-only support for testing the PeerSolve Supabase migrations against a dedicated PostgreSQL 18 database. It is not part of the production migrations and does not implement Supabase Auth.

## Setup SQL

`setup_postgres_compat.sql` creates only the following compatibility objects in `peersolve_local`:

- `anon` and `authenticated` as no-login, non-superuser roles with no `BYPASSRLS`.
- A minimal `auth.users` table for the profile-provisioning trigger and local test fixtures.
- `auth.uid()` reading simulated JWT subject claims from `request.jwt.claim.sub` or `request.jwt.claims`.
- Limited `auth` schema/function grants and local default `SELECT`, `INSERT`, `UPDATE`, and `DELETE` grants on future `public` tables. The production security migration then tightens trusted writes.

The script requires a direct connection as `postgres` to `peersolve_local` over loopback on port `5432`, and PostgreSQL 18. It aborts if `anon`, `authenticated`, the `auth` schema, `auth.users`, or `auth.uid()` already exists. It does not drop or replace objects. It does not apply either PeerSolve migration or seed any auth users.

Run it from the repository root when the local database login is available:

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -X -W `
  -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v ON_ERROR_STOP=1 -f supabase/local/setup_postgres_compat.sql
```

`-W` prompts locally for the database password. Do not put the password in this file, a command argument, environment variable, project `.env`, terminal transcript, or chat.

The SQL verifies the objects and grants inside its transaction before committing. To check afterward, connect to the same database and inspect `pg_roles`, `auth.users`, `auth.uid()`, and `pg_default_acl` read-only.

## Limits

This shim supports SQL migration and RLS tests only. It does not provide Supabase signup, password verification, email confirmation, sessions, signed JWT validation, the Supabase Data API, Storage, Realtime, or Edge Functions. The existing disposable-test preparation script expects confirmed users to exist in `auth.users`; on local PostgreSQL those rows must be created as test fixtures, not through Supabase Auth.
