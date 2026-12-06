# Phase 4 Supabase-local rollback test

## Purpose and scope

This script checks the Phase 4 database workflows against the existing **local** Supabase database. It verifies PostgreSQL grants, RLS, workflow RPCs, and notification triggers. Test rows are created in one transaction that ends with `ROLLBACK`. It creates no Auth users, marker table, permanent fixtures, or profile/role changes.

The original `phase4_product_workflows.sql` and its guide target the separate `peersolve_local` compatibility database. They require a Phase 2.5 marker and promote a student profile to moderator inside the test. Do not run those files against the Supabase database. Do not run `phase2_5_prepare_disposable.sql`; that script commits a marker and fixture rows.

## Requirements

- The Phase 4 migration and its prerequisites are already applied. This guide does not apply migrations.
- Docker Desktop and the existing local Supabase stack are running.
- Connect only to the local stack at `127.0.0.1:54322`, database `postgres`, user `postgres`.
- Student A and Student B must be **different, existing, isolated local test profiles** with the `student` role.
- Supply an existing subject UUID from `public.subjects`.
- Do not use ordinary student accounts. If isolated test profiles or a subject are unavailable, stop; do not create accounts or fixtures for this test.
- An existing moderator/admin profile is optional. Supply it only if already authorized. The test never changes roles.

The SQL preflight checks the database name, connection user, Supabase Auth objects and API roles, supplied profile roles, subject, required functions, RLS, named policies, notification triggers, and the exact confirmation phrase. It does not read or print email addresses. PostgreSQL inside the container reports its internal port 5432, so SQL cannot verify the host-published port itself.

## Confirm the local target

From the PeerSolve project root, confirm that the CLI shows the local Project URL and database port, and that the expected local database container is running:

```powershell
npx supabase status
docker ps --filter "name=supabase_db_PeerSolve" --format "table {{.Names}}\t{{.Status}}"
```

Use these checks only to confirm the local stack. Do not use `--linked`, a hosted database URL, or hosted credentials. Supabase status may display local API keys; do not copy them into commands, files, or chat.

## Run the rollback test

Run from the repository root. Replace the UUID placeholders with IDs for known isolated local test profiles and an existing subject. The UUIDs are identifiers, not passwords. Use the interactive `-W` prompt; never put a database password in the command.

```powershell
psql -W -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -d postgres `
  -v local_test_confirmation="I CONFIRM LOCAL PEERSOLVE TEST" `
  -v student_a_id="<student-a-uuid>" `
  -v student_b_id="<student-b-uuid>" `
  -v subject_id="<subject-uuid>" `
  -f supabase/tests/phase4_supabase_local.sql
```

If an existing moderator/admin is available, add this argument before `-f`:

```powershell
-v moderator_id="<existing-moderator-uuid>"
```

Do not supply a student UUID as `moderator_id`. Without this optional variable, the script prints that authorized moderator review was **NOT TESTED** and still runs the other assertions.

Expected completion output:

```text
Phase 4 Supabase-local rollback assertions passed. Transaction changes were rolled back.
```

## Assertions included

- Student A creates a synthetic easy question through the existing authenticated insert path; the database derives the 15-point bounty and records the correct owner.
- The owner can edit before an explanation. Student B cannot edit the question, and students cannot change protected status fields.
- Student B submits an explanation through `submit_explanation`. The question becomes `answered`; the owner can no longer edit it.
- The owner accepts Student B’s explanation; it becomes selected and the question becomes `solved`.
- Helpful-vote insertion and removal keep the vote row and `helpful_count` in sync.
- The explanation-received notification is visible to its recipient and hidden from the other student. The explanation author sees acceptance/helpful-event notifications addressed to them; the owner cannot read those rows.
- Student A reports Student B’s explanation through `submit_moderation_report`; duplicate and self-report attempts are rejected. The test checks caller, reported-user, content, and initial status values.
- Direct report writes are denied, the report is hidden from Student B, and a student cannot review it.
- The authenticated role can execute report RPCs but anon cannot; anon/authenticated cannot execute internal notification trigger functions. Question editing is tested as direct column-grant plus RLS access because this schema has no question-edit RPC.
- If supplied, an existing moderator/admin can review the report; reviewer attribution and terminal status are checked, and a resolved report cannot be reopened.

## Safety and limitations

All synthetic database writes are inside one transaction. The script does not update existing questions, explanations, profiles, roles, or Auth users. On success it reaches `ROLLBACK`. With `ON_ERROR_STOP=1`, a failed assertion stops `psql`; when the connection closes, PostgreSQL rolls back the still-open transaction.

The script uses `SET LOCAL ROLE authenticated` and transaction-local JWT claim settings so PostgreSQL can evaluate `auth.uid()`. This tests SQL-level authorization only. It does **not** verify Auth token issuance, PostgREST/JWT validation, frontend behavior, email, browser errors, concurrency, or hosted Supabase. If no moderator UUID is supplied, the authorized moderator path is not tested.
