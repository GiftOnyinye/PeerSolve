\set ON_ERROR_STOP on
\if :{?local_peersolve_confirmation}
\else
  \echo 'Missing local PeerSolve-only confirmation.'
  \quit 2
\endif

begin;
select set_config('peersolve.test.confirmation', :'local_peersolve_confirmation', true);

do $preflight$
begin
  if current_database() <> 'postgres' or session_user <> 'postgres' or current_user <> 'postgres'
    or inet_server_addr() is not null then
    raise exception 'Refusing test: connect as postgres through the local PeerSolve container socket';
  end if;
  if current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS LOCAL PEERSOLVE ONLY' then
    raise exception 'Refusing test: local-only confirmation phrase did not match';
  end if;
  if to_regclass('public.profiles') is null or to_regclass('public.questions') is null
    or to_regclass('public.follow_ups') is null or to_regclass('public.student_badges') is null then
    raise exception 'Refusing test: PeerSolve schema is incomplete';
  end if;
end;
$preflight$;

-- Test identities and all rows below are transaction-local and rolled back.
do $fixtures$
declare
  v_a uuid := pg_catalog.gen_random_uuid();
  v_b uuid := pg_catalog.gen_random_uuid();
  v_signup uuid := pg_catalog.gen_random_uuid();
  v_a_name text := 'psa_' || pg_catalog.substr(pg_catalog.replace(v_a::text, '-', ''), 1, 8);
  v_b_name text := 'psb_' || pg_catalog.substr(pg_catalog.replace(v_b::text, '-', ''), 1, 8);
  v_signup_name text := 'pscase_' || pg_catalog.substr(pg_catalog.replace(v_signup::text, '-', ''), 1, 8);
  v_badge uuid;
  v_subject uuid;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values
    (v_a, v_a::text || '@example.test', pg_catalog.jsonb_build_object('username', pg_catalog.upper(v_a_name), 'display_name', 'Test Student A')),
    (v_b, v_b::text || '@example.test', pg_catalog.jsonb_build_object('username', pg_catalog.upper(v_b_name), 'display_name', 'Test Student B')),
    (v_signup, v_signup::text || '@example.test', pg_catalog.jsonb_build_object('username', pg_catalog.upper(v_signup_name), 'display_name', 'Case Test'));

  if (select username from public.profiles where id = v_signup) <> v_signup_name
    or (select username from public.profiles where id = v_a) <> v_a_name
    or (select username from public.profiles where id = v_b) <> v_b_name then
    raise exception 'Signup profile provisioning did not normalize usernames';
  end if;

  begin
    insert into auth.users (id, email, raw_user_meta_data)
    values (pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()::text || '@example.test',
      pg_catalog.jsonb_build_object('username', pg_catalog.upper(v_a_name), 'display_name', 'Duplicate Case'));
    raise exception 'Case-insensitive duplicate signup unexpectedly succeeded';
  exception when unique_violation then
    raise notice 'PASS: signup rejects usernames differing only by case';
  end;

  select id into v_subject from public.subjects order by name limit 1;
  if v_subject is null then raise exception 'No subject is available for workflow regression'; end if;
  insert into public.badges (name, description, icon, xp_requirement)
  values ('phase2_6_' || pg_catalog.gen_random_uuid()::text, 'Transaction-only privacy test', 'TEST', 0)
  returning id into v_badge;
  insert into public.student_badges (student_id, badge_id) values (v_a, v_badge), (v_b, v_badge);

  perform pg_catalog.set_config('peersolve.test.student_a_id', v_a::text, true);
  perform pg_catalog.set_config('peersolve.test.student_b_id', v_b::text, true);
  perform pg_catalog.set_config('peersolve.test.student_a_username', v_a_name, true);
  perform pg_catalog.set_config('peersolve.test.student_b_username', v_b_name, true);
  perform pg_catalog.set_config('peersolve.test.badge_id', v_badge::text, true);
  perform pg_catalog.set_config('peersolve.test.subject_id', v_subject::text, true);
end;
$fixtures$;

do $privileges$
declare
  v_table text;
begin
  foreach v_table in array array[
    'badges', 'explanation_steps', 'explanations', 'follow_ups', 'moderation_reports',
    'notifications', 'profiles', 'questions', 'schools', 'student_badges', 'subjects',
    'topics', 'votes', 'xp_transactions'
  ] loop
    if pg_catalog.has_table_privilege('anon', 'public.' || v_table, 'TRUNCATE')
      or pg_catalog.has_table_privilege('authenticated', 'public.' || v_table, 'TRUNCATE')
      or pg_catalog.has_table_privilege('anon', 'public.' || v_table, 'REFERENCES')
      or pg_catalog.has_table_privilege('authenticated', 'public.' || v_table, 'REFERENCES')
      or pg_catalog.has_table_privilege('anon', 'public.' || v_table, 'TRIGGER')
      or pg_catalog.has_table_privilege('authenticated', 'public.' || v_table, 'TRIGGER')
      or pg_catalog.has_table_privilege('anon', 'public.' || v_table, 'MAINTAIN')
      or pg_catalog.has_table_privilege('authenticated', 'public.' || v_table, 'MAINTAIN') then
      raise exception 'Unexpected non-RLS table privilege on public.%', v_table;
    end if;
  end loop;

  if pg_catalog.has_table_privilege('anon', 'public.questions', 'SELECT')
    or pg_catalog.has_table_privilege('anon', 'public.student_badges', 'SELECT')
    or pg_catalog.has_table_privilege('anon', 'public.follow_ups', 'SELECT') then
    raise exception 'Anonymous role retains access to protected application tables';
  end if;
  if not pg_catalog.has_table_privilege('authenticated', 'public.questions', 'DELETE') then
    raise exception 'Moderator question deletion grant is missing';
  end if;
  raise notice 'PASS: API roles lack RLS-bypassing table privileges and anon table access';
end;
$privileges$;

set local role anon;
do $anonymous$
begin
  begin
    perform count(*) from public.profiles;
    raise exception 'Anonymous role read profiles';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.questions;
    raise exception 'Anonymous role read questions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.student_badges;
    raise exception 'Anonymous role read badge associations';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.follow_ups;
    raise exception 'Anonymous role read follow-ups';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: anonymous role cannot read protected application tables';
end;
$anonymous$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);
do $student_a$
declare
  v_a uuid := current_setting('peersolve.test.student_a_id')::uuid;
  v_b uuid := current_setting('peersolve.test.student_b_id')::uuid;
  v_subject uuid := current_setting('peersolve.test.subject_id')::uuid;
  v_badge uuid := current_setting('peersolve.test.badge_id')::uuid;
  v_a_name text := current_setting('peersolve.test.student_a_username');
  v_question uuid;
  v_question_moderator uuid;
  v_question_admin uuid;
  v_question_closed uuid;
  v_rows integer;
begin
  if auth.uid() is distinct from v_a or current_user <> 'authenticated' then
    raise exception 'Student A JWT simulation failed';
  end if;
  if (select count(*) from public.student_badges where student_id = v_a and badge_id = v_badge) <> 1
    or (select count(*) from public.student_badges where student_id = v_b and badge_id = v_badge) <> 0 then
    raise exception 'Student badge associations are not private';
  end if;
  raise notice 'PASS: students can read only their own badge associations';

  insert into public.questions (author_id, title, description, subject_id, difficulty)
  values (v_a, 'Privacy workflow test question', 'A transaction-only question for workflow regression and policy tests.', v_subject, 'easy')
  returning id into v_question;
  if (select xp_reward from public.questions where id = v_question) <> 15 then
    raise exception 'Question reward is not derived from difficulty';
  end if;
  insert into public.questions (author_id, title, description, subject_id, difficulty)
  values (v_a, 'Moderator delete test question', 'A transaction-only question for moderator deletion verification.', v_subject, 'medium')
  returning id into v_question_moderator;
  insert into public.questions (author_id, title, description, subject_id, difficulty)
  values (v_a, 'Admin delete test question', 'A transaction-only question for admin deletion verification.', v_subject, 'hard')
  returning id into v_question_admin;
  insert into public.questions (author_id, title, description, subject_id, difficulty)
  values (v_a, 'Closed status test question', 'A transaction-only question for closed status preservation.', v_subject, 'easy')
  returning id into v_question_closed;
  perform pg_catalog.set_config('peersolve.test.question_id', v_question::text, true);
  perform pg_catalog.set_config('peersolve.test.question_moderator_id', v_question_moderator::text, true);
  perform pg_catalog.set_config('peersolve.test.question_admin_id', v_question_admin::text, true);
  perform pg_catalog.set_config('peersolve.test.question_closed_id', v_question_closed::text, true);
  raise notice 'PASS: student question creation and database-derived reward work';

  update public.profiles set username = pg_catalog.upper(v_a_name) where id = v_a;
  if (select username from public.profiles where id = v_a) <> v_a_name then
    raise exception 'Profile update did not normalize username';
  end if;
  update public.profiles set username = 'PS_A_TEST' where id = v_b;
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'Student A changed Student B profile'; end if;
  raise notice 'PASS: profile username updates normalize and remain owner-scoped';

  delete from public.questions where id = v_question_moderator;
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'Question author directly deleted their question'; end if;
  raise notice 'PASS: question author cannot directly delete a question';
end;
$student_a$;

select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $student_b$
declare
  v_b uuid := current_setting('peersolve.test.student_b_id')::uuid;
  v_a uuid := current_setting('peersolve.test.student_a_id')::uuid;
  v_question uuid := current_setting('peersolve.test.question_id')::uuid;
  v_question_moderator uuid := current_setting('peersolve.test.question_moderator_id')::uuid;
  v_question_closed uuid := current_setting('peersolve.test.question_closed_id')::uuid;
  v_a_name text := current_setting('peersolve.test.student_a_username');
  v_explanation uuid;
  v_rows integer;
begin
  if auth.uid() is distinct from v_b then raise exception 'Student B JWT simulation failed'; end if;
  begin
    update public.profiles set username = pg_catalog.upper(v_a_name) where id = v_b;
    raise exception 'Case-insensitive duplicate profile update unexpectedly succeeded';
  exception when unique_violation then
    raise notice 'PASS: profile updates reject case-insensitive duplicate usernames';
  end;
  v_explanation := public.submit_explanation(v_question,
    'A transaction-only explanation used to verify multi-step submission and editing.',
    '[{"title":"First step","content":"Set out the known values."},{"title":"Second step","content":"Apply the relationship and simplify."}]'::jsonb);
  perform pg_catalog.set_config('peersolve.test.explanation_id', v_explanation::text, true);
  if (select count(*) from public.explanation_steps where explanation_id = v_explanation) <> 2 then
    raise exception 'Explanation submission did not create both steps';
  end if;
  perform public.edit_explanation(v_explanation,
    'An edited transaction-only explanation used to verify the existing edit RPC.',
    '[{"title":"Updated step","content":"State the relationship clearly."}]'::jsonb);
  if (select count(*) from public.explanation_steps where explanation_id = v_explanation) <> 1 then
    raise exception 'Explanation edit did not replace its steps';
  end if;
  raise notice 'PASS: explanation submission and editing remain functional';

  begin
    insert into public.follow_ups (question_id, explanation_id, author_id, content)
    values (v_question, v_explanation, v_a, 'Impersonation attempt');
    raise exception 'Student B inserted a follow-up as Student A';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.follow_ups (question_id, explanation_id, author_id, content)
    values (v_question_moderator, v_explanation, v_b, 'Mismatched question and explanation');
    raise exception 'Student B inserted a mismatched follow-up';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: direct follow-up writes, mismatched references, and author impersonation are denied';

  delete from public.questions where id = v_question_moderator;
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'Student B deleted Student A question'; end if;
  raise notice 'PASS: another student cannot delete the question';

  v_explanation := public.submit_explanation(v_question_closed,
    'An explanation used only to verify closed-question preservation after deletion.',
    '[{"title":"Step","content":"Complete one reasoning step."}]'::jsonb);
  perform pg_catalog.set_config('peersolve.test.closed_explanation_id', v_explanation::text, true);
end;
$student_b$;

reset role;
update public.questions set status = 'closed'
where id = current_setting('peersolve.test.question_closed_id')::uuid;
update public.profiles set role = 'moderator'
where id = current_setting('peersolve.test.student_b_id')::uuid;

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $moderator$
declare
  v_qmod uuid := current_setting('peersolve.test.question_moderator_id')::uuid;
  v_qclosed uuid := current_setting('peersolve.test.question_closed_id')::uuid;
  v_eclosed uuid := current_setting('peersolve.test.closed_explanation_id')::uuid;
  v_rows integer;
begin
  delete from public.questions where id = v_qmod;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'Moderator question deletion was denied'; end if;
  raise notice 'PASS: moderator retains deliberate question deletion';

  perform public.delete_explanation(v_eclosed);
  if (select status from public.questions where id = v_qclosed) <> 'closed' then
    raise exception 'Explanation deletion reopened a closed question';
  end if;
  raise notice 'PASS: moderator explanation deletion preserves closed status';
end;
$moderator$;

reset role;
update public.profiles set role = 'admin'
where id = current_setting('peersolve.test.student_b_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $admin$
declare
  v_qadmin uuid := current_setting('peersolve.test.question_admin_id')::uuid;
  v_rows integer;
begin
  delete from public.questions where id = v_qadmin;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'Admin question deletion was denied'; end if;
  raise notice 'PASS: admin retains deliberate question deletion';
end;
$admin$;

reset role;
update public.profiles set role = 'student'
where id = current_setting('peersolve.test.student_b_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);
do $vote_accept$
declare
  v_q uuid := current_setting('peersolve.test.question_id')::uuid;
  v_e uuid := current_setting('peersolve.test.explanation_id')::uuid;
begin
  perform public.toggle_helpful_vote(v_e);
  if (select helpful_count from public.explanations where id = v_e) <> 1 then
    raise exception 'Helpful vote did not increment count';
  end if;
  perform public.toggle_helpful_vote(v_e);
  if (select helpful_count from public.explanations where id = v_e) <> 0 then
    raise exception 'Helpful vote removal did not decrement count';
  end if;
  perform public.accept_question_explanation(v_q, v_e);
  if (select status from public.questions where id = v_q) <> 'solved'
    or not (select is_selected from public.explanations where id = v_e) then
    raise exception 'Acceptance did not select the answer and solve its question';
  end if;
  raise notice 'PASS: helpful vote add/remove and answer acceptance remain functional';
end;
$vote_accept$;

rollback;
\echo 'Phase 2.6 local privacy/workflow tests passed; all fixtures and mutations rolled back.'
