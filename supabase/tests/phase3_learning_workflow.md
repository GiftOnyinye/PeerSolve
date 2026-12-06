# Phase 3 local workflow tests

These scripts are for the disposable local `peersolve_local` database only. They do not connect to hosted Supabase. They require the local compatibility layer and migrations through `20261205120000_prevent_self_accepting_explanations.sql` to have been applied manually in order. The Phase 3 assertions run inside `BEGIN`/`ROLLBACK`; the scripts refuse any database other than `peersolve_local`, require the existing Phase 2.5 marker and exact confirmation phrase, and switch to the restricted `authenticated` role to exercise RLS and grants.

Do not run these test scripts against a database with real student data. Do not put a password into the command line. Use `-W` so `psql` prompts interactively.

## Run the rollback tests

Run the Phase 2.5 security regression script first, using the UUIDs printed by `phase2_5_prepare_disposable.sql`. It now checks that explanation submission and edits go through their RPCs. The Phase 3 suite then checks database-derived bounties, explanation and step writes, rollback after a later step fails, vote/count consistency, acceptance/status transitions, rejection of self-acceptance and cross-question acceptance, RPC grants, ownership, direct-write denial, moderator deletion, and preservation of `closed` status.

In PowerShell, run from the repository root. Replace each `<...>` with the UUID printed by the disposable fixture preparation script:

```powershell
psql -W -X -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_a_id="<student-a-uuid>" `
  -v student_b_id="<student-b-uuid>" `
  -v subject_id="<subject-uuid>" `
  -v question_a_id="<question-a-uuid>" `
  -v explanation_a_id="<explanation-a-uuid>" `
  -f supabase/tests/phase3_learning_workflow.sql
```

The SQL changes Student B's profile role to `moderator` only after student operations are complete, then exercises the moderator deletion RPC. The entire transaction rolls back, including that temporary role change and all questions, explanations, steps, votes, and status changes. A successful run prints `Phase 3 rollback assertions passed`.

## Two-session lock-order test

This test requires two separate PowerShell windows and two simultaneous `psql` sessions. It uses the fixture question owned by Student A and Student B, who must not already have an explanation on that question. Both sessions use the same Student B JWT identity so the second submission waits on the question-row lock. Session A sleeps for eight seconds while holding its transaction; start Session B during that pause. Session A rolls back, then Session B proceeds, verifies the single visible explanation and `answered` status, and rolls back. Neither session leaves data behind.

In PowerShell window 1, replace the UUID values and start:

```powershell
psql -W -X -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_b_id="<student-b-uuid>" `
  -v question_a_id="<question-a-uuid>" `
  -f supabase/tests/phase3_concurrency_session_a.sql
```

Within eight seconds, run this in PowerShell window 2 with the same values:

```powershell
psql -W -X -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_b_id="<student-b-uuid>" `
  -v question_a_id="<question-a-uuid>" `
  -f supabase/tests/phase3_concurrency_session_b.sql
```

Session B should pause while Session A holds the lock, then complete after Session A reports its rollback. Both scripts use `ON_ERROR_STOP`; an assertion or SQL error stops that session and its open transaction is rolled back when the connection exits. The scripts test the local PostgreSQL role/RLS simulation only; they do not verify Supabase Auth tokens, PostgREST, browser networking, or a hosted project's configuration.

## Manual migration order

For a fresh disposable database, apply these files manually, one at a time, as the database owner, stopping on the first error:

1. `supabase/local/setup_postgres_compat.sql` only for a freshly prepared local PostgreSQL database (not hosted Supabase).
2. `supabase/migrations/202611270001_initial_schema.sql`.
3. `supabase/migrations/20261127101533_secure_student_client_writes.sql`.
4. `supabase/migrations/20261128120000_phase3_student_learning_workflow.sql`.
5. `supabase/migrations/20261202164500_database_privacy_hardening.sql`.
6. `supabase/migrations/20261205120000_prevent_self_accepting_explanations.sql`.
7. `supabase/migrations/20261206120000_phase4_product_workflows.sql`.

The compatibility setup has a preflight guard and must not be rerun after installation. Existing local databases already through the database privacy migration should run only the new forward migration. These instructions do not apply any migration automatically.
