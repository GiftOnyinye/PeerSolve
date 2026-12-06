# Phase 4 product workflow rollback test

This test is for the disposable local PostgreSQL database `peersolve_local` only. It requires the local compatibility layer, the Phase 2.5 disposable marker and student fixtures, and all migrations through `20261206120000_phase4_product_workflows.sql` applied manually in order. It does not run against hosted Supabase.

The SQL requires the exact confirmation phrase, the database name, the `postgres` runner, existing Student A and Student B profiles, and a subject fixture. It runs inside one transaction and ends with `ROLLBACK`. Do not run it against a database containing real student data. Use `-W` to enter a local password interactively; never put the password in a command or script.

First use `phase2_5_prepare_disposable.sql` to prepare the two student fixtures and copy the printed UUIDs. Then run this from the project root:

```powershell
psql -W -X -h 127.0.0.1 -p 5432 -U postgres -d peersolve_local `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_a_id="<student-a-uuid>" `
  -v student_b_id="<student-b-uuid>" `
  -v subject_id="<subject-uuid>" `
  -f supabase/tests/phase4_product_workflows.sql
```

The test creates a synthetic question as Student A, verifies permitted edits before a response and denied edits after a response, then submits a step-by-step explanation as Student B. It checks notification recipient privacy, acceptance and solved status, difficulty-derived bounty consistency, helpful-vote count, report RPC caller/target derivation, duplicate report handling, rejection of direct report writes and review by a student, moderator review attribution and terminal report status, and narrow function execution grants. A moderator role change is made only inside the test transaction.

An assertion failure stops `psql` because `ON_ERROR_STOP` is enabled. Closing the connection rolls back the open transaction. A successful output is `Phase 4 rollback assertions passed`. The test is not evidence that live Supabase Auth, PostgREST, email, or hosted configuration has been checked.
