# Phase 2.5: disposable Supabase verification guide

Use this guide only with a brand-new, disposable Supabase project. The prep script creates test fixtures that persist in that project. The security test script runs its mutations inside a transaction and rolls them back. Neither script is intended for a development project containing real student data or for production.

The Phase 2.5 tests were previously reported as passing against the local `peersolve_local` PostgreSQL database. No hosted Supabase Auth, PostgREST, or browser integration test has been run from this workspace.

## 1. Create a separate test project

1. In the Supabase dashboard, create a new project named something unmistakable, such as `PeerSolve disposable security test`. Do not connect it to real users, application traffic, or production data.
2. Keep its database password private. Do not paste it into this repository, `.env`, a chat, or a committed command file.
3. Open the project's **Connect** dialog and note its database connection parameters. The scripts below use `psql`; supply the password through `psql -W` when prompted. Supabase documents the connection details in the [database connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).

If checking a project that already exists, inspect the migration ledger before running anything. In SQL Editor, first run `select to_regclass('supabase_migrations.schema_migrations');`. If it returns a table, inspect it with `select version, name from supabase_migrations.schema_migrations order by version;`. A missing ledger does not prove migrations were never run manually; compare the actual schema and policies. Do not replay a migration whose applied state or contents are uncertain.

## 2. Apply the migrations in order

In the project's SQL Editor, review and run each migration file separately, in filename order:

1. `supabase/migrations/202611270001_initial_schema.sql`
2. `supabase/migrations/20261127101533_secure_student_client_writes.sql`
3. `supabase/migrations/20261128120000_phase3_student_learning_workflow.sql`

Run them as the project database owner. Stop if any migration returns an error; do not continue to fixtures or tests. These instructions do not apply migrations automatically. Inspect the project's migration history before applying migrations. If an earlier version is already recorded as applied, do not replay or edit its history; prepare a reviewed forward migration instead.

## 3. Configure email confirmation and the local app

1. In **Authentication → Sign In / Providers**, enable Email and password sign-in and leave email confirmation enabled.
2. In **Authentication → URL Configuration**, set the Site URL to `http://localhost:5173` and allow the local redirect, such as `http://localhost:5173/**`. Use the exact local origin you run. Confirmation redirects must be on the allowed list; see Supabase's [redirect URL guide](https://supabase.com/docs/guides/auth/redirect-urls) and [email confirmation documentation](https://supabase.com/docs/guides/auth/auth-email-templates).
3. Copy `.env.example` to `.env` and set the disposable project's URL and **publishable** key. Never use a secret or service-role key in Vite or browser code. `.env` is ignored by Git.
4. Start the app with `npm run dev` and use an inbox you control for each disposable test account.

## 4. Exercise signup and session behavior

1. Create Student A with a unique username. The UI should report that a confirmation email is required and should not treat signup as authenticated before Supabase returns a session.
2. Open the confirmation email and follow its link. It should return to the local app; the signup trigger should have provisioned one profile. If email delivery is not configured for the test project, configure a test SMTP provider before continuing.
3. Sign in as Student A and complete onboarding if prompted. Refresh the page; the existing session should be restored and the student app should open again.
4. Sign out. The current browser session should return to the sign-in screen. This implementation signs out the local session; it does not promise to log out other devices.
5. Repeat signup and confirmation for Student B with a different test email and username. Sign out before switching accounts. Both accounts must have `student` profiles.

## 5. Create isolated fixtures

Run the preparation script once from PowerShell. Use the project's connection values from the dashboard, but omit the password from the connection string so `-W` prompts for it. Replace the two test email addresses with the disposable accounts you just created:

```powershell
psql "host=<database-host> port=<port> dbname=postgres user=<database-user> sslmode=require" -W -X `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_a_email="student-a@example.test" `
  -v student_b_email="student-b@example.test" `
  -f supabase/tests/phase2_5_prepare_disposable.sql
```

The preparation script refuses to run without the exact confirmation phrase, two distinct confirmed student accounts, and profiles created by the signup trigger. Replace the example addresses with inboxes you control so you can confirm both accounts. It creates a database marker plus a subject, a pending school, a badge, a question and explanation owned by A, and one notification for each student. It prints the fixture UUIDs to the terminal. Copy those UUIDs for the next step. Do not run this script in any project with real users or data.

## 6. Run the rollback-only security tests

Use the same disposable project connection values and the fixture UUIDs printed by the preparation script:

```powershell
psql "host=<database-host> port=<port> dbname=postgres user=<database-user> sslmode=require" -W -X `
  -v disposable_project_confirmation="I CONFIRM THIS IS DISPOSABLE" `
  -v student_a_id="<student-a-uuid>" `
  -v student_b_id="<student-b-uuid>" `
  -v subject_id="<subject-uuid>" `
  -v question_a_id="<question-a-uuid>" `
  -v explanation_a_id="<explanation-a-uuid>" `
  -v notification_a_id="<notification-a-uuid>" `
  -v notification_b_id="<notification-b-uuid>" `
  -v unverified_school_id="<pending-school-uuid>" `
  -v badge_id="<badge-uuid>" `
  -f supabase/tests/phase2_5_security.sql
```

The script checks for the disposable marker and RLS on the relevant tables before testing. It sets the effective role to `authenticated`, verifies `auth.uid()` for Student A, then switches the simulated JWT claim to Student B without changing the database role. It checks both allowed writes and denied writes. After Phase 3, allowed explanation submission and editing use their new RPCs; direct explanation inserts remain denied. This tests the configured PostgreSQL grants and RLS policies; it does not simulate Supabase Auth's token issuance or prove the browser sends a valid JWT. All writes in the security script are inside `BEGIN`/`ROLLBACK`. If an assertion fails, `ON_ERROR_STOP` exits with the transaction uncommitted; closing the psql connection rolls that transaction back.

Expected checks include:

| Student action | Expected result |
| --- | --- |
| Read/update own profile | Allowed |
| Read/update the other student's profile | No row visible or affected |
| Edit own question and unreviewed explanation content | Allowed |
| Change own role or XP | Denied |
| Approve/select own explanation | Denied |
| Post a normal open question and pending explanation | Allowed |
| Change or create a question with a protected status | Denied |
| Insert XP or award a badge | Denied |
| Mark own notification read / change another student's notification | Own row allowed; other row unaffected |
| Assign a pending school or change school verification | Denied |
| Submit an open report / submit one as resolved | Open allowed; resolved denied |

## 7. Check Supabase Security Advisor

In the disposable project's dashboard, open **Advisors → Security Advisor** and run the checks after applying migrations. Review every finding, including multiple permissive policies, RLS-disabled tables, exposed sensitive columns, and executable security-definer functions. The advisor is a useful additional check, not a substitute for these access tests or a full review; see [Supabase Advisors](https://supabase.com/docs/guides/observability/advisors).

## 8. Clean up

After saving any useful test output, delete the disposable Supabase project from the dashboard's project settings. Deleting the project removes the test accounts, marker, and fixture rows together. Remove the local `.env` file if it contains that project's publishable key. Never copy the disposable project's database password or secret keys into the repository.

## Test coverage and limitations

The rollback script checks both allowed and denied operations and exercises RLS as the `authenticated` role. It verifies the role does not have `BYPASSRLS`, checks that RLS is enabled on the tested tables, and validates fixture ownership before making test mutations. It does not test actual browser JWT handling, network failure behavior, email delivery, or project-specific policies and grants that differ from the checked-in migrations. Run the browser steps and Security Advisor separately, and do not describe the project as production-ready based only on this disposable test.
