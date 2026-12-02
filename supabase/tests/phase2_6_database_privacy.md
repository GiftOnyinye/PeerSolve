# Phase 2.6 local database privacy tests

These tests are for the PeerSolve local Supabase container only. They require the existing migrations plus 20261202164500_database_privacy_hardening.sql to be applied. They do not use hosted Supabase credentials.

The SQL test creates temporary Auth users, profiles, questions, explanations, steps, votes, and badge associations inside one transaction. It ends with ROLLBACK; if an assertion fails, ON_ERROR_STOP exits and closing psql rolls back the open transaction. It refuses a non-socket connection, a non-postgres role, a non-postgres database, or any confirmation phrase other than the exact local-only phrase.

## Run

From the repository root in PowerShell:

    $container = docker ps --filter "name=supabase_db_PeerSolve" --format "{{.ID}}"
    if (-not $container) { throw "PeerSolve local Supabase database container was not found." }
    Get-Content -Raw -LiteralPath "supabase/tests/phase2_6_database_privacy.sql" |
      docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -v local_peersolve_confirmation="I CONFIRM THIS IS LOCAL PEERSOLVE ONLY"
    if ($LASTEXITCODE -ne 0) { throw "Phase 2.6 local SQL tests failed." }

The test checks anonymous access, student badge privacy, disabled follow-up writes, username normalization and uniqueness, blocked student question deletion, retained moderator/admin deletion, and question/explanation/vote/acceptance behavior. It also verifies API roles lack TRUNCATE, REFERENCES, TRIGGER, and PostgreSQL 17+ MAINTAIN on application tables.

Run npm run supabase:validate, npm run typecheck, and npm run build separately. The workflow regression portion does not replace browser/Auth testing or the existing two-session concurrency test.
