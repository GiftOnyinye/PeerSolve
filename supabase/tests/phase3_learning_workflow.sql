\set ON_ERROR_STOP on
\if :{?disposable_project_confirmation}
\else
  \echo 'Missing disposable-project confirmation.'
  \quit 2
\endif
\if :{?student_a_id}
\else
  \echo 'Missing Phase 2.5 fixture UUIDs; prepare the disposable fixtures first.'
  \quit 2
\endif
\if :{?student_b_id}
\else
  \echo 'Missing Student B fixture UUID.'
  \quit 2
\endif
\if :{?subject_id}
\else
  \echo 'Missing disposable subject UUID.'
  \quit 2
\endif
\if :{?question_a_id}
\else
  \echo 'Missing Student A question fixture UUID.'
  \quit 2
\endif
\if :{?explanation_a_id}
\else
  \echo 'Missing Student A explanation fixture UUID.'
  \quit 2
\endif

begin;
select set_config('peersolve.test.confirmation', :'disposable_project_confirmation', true);
select set_config('peersolve.test.student_a_id', :'student_a_id', true);
select set_config('peersolve.test.student_b_id', :'student_b_id', true);
select set_config('peersolve.test.subject_id', :'subject_id', true);
select set_config('peersolve.test.question_a_id', :'question_a_id', true);
select set_config('peersolve.test.explanation_a_id', :'explanation_a_id', true);

do $$
begin
  if current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS DISPOSABLE' then
    raise exception 'Refusing to run: disposable confirmation phrase did not match';
  end if;
  if to_regclass('public.peersolve_disposable_test_marker') is null
    or not exists (select 1 from public.peersolve_disposable_test_marker
      where marker = 'PeerSolve disposable security test project') then
    raise exception 'Refusing to run: Phase 2.5 disposable marker is missing';
  end if;
  if current_database() <> 'peersolve_local' then
    raise exception 'This local test script may run only in peersolve_local';
  end if;
  if current_user <> 'postgres' then
    raise exception 'Run the rollback test as local postgres so it can switch simulated JWT identities';
  end if;
end;
$$;

-- Create the cross-question explanation as the local test database owner. This
-- fixture exists only in the test transaction and is rolled back at the end.
do $$
declare
  student_b uuid := current_setting('peersolve.test.student_b_id')::uuid;
  subject_id uuid := current_setting('peersolve.test.subject_id')::uuid;
  other_question_id uuid;
  other_explanation_id uuid;
begin
  insert into public.questions (author_id, title, description, subject_id, difficulty, xp_reward)
  values (student_b, 'Phase 3 cross-question acceptance fixture',
    'Synthetic question used to ensure an explanation cannot be accepted on a different question.',
    subject_id, 'easy', 15)
  returning id into other_question_id;

  insert into public.explanations (question_id, author_id, content)
  values (other_question_id, student_b,
    'Synthetic explanation attached only to the second question for this rollback test.')
  returning id into other_explanation_id;

  perform set_config('peersolve.test.other_question_explanation_id', other_explanation_id::text, true);
end;
$$;

set local row_security = on;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);

do $$
declare
  a_id uuid := current_setting('peersolve.test.student_a_id')::uuid;
  b_id uuid := current_setting('peersolve.test.student_b_id')::uuid;
  subject_id uuid := current_setting('peersolve.test.subject_id')::uuid;
  v_question_id uuid := current_setting('peersolve.test.question_a_id')::uuid;
  explanation_a uuid := current_setting('peersolve.test.explanation_a_id')::uuid;
  q_easy uuid;
  q_medium uuid;
  q_hard uuid;
  explanation_b uuid;
  other_question_explanation uuid := current_setting('peersolve.test.other_question_explanation_id')::uuid;
  prior_explanation_count integer;
  prior_step_count integer;
  v_count integer;
  v_status public.question_status;
begin
  if current_user <> 'authenticated' or auth.uid() <> a_id then
    raise exception 'Student A JWT simulation failed';
  end if;

  if pg_catalog.has_function_privilege('anon', 'public.accept_question_explanation(uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('authenticated', 'public.accept_question_explanation(uuid,uuid)', 'EXECUTE') then
    raise exception 'Acceptance RPC execution grants are not restricted to authenticated users';
  end if;

  -- Even a valid question owner cannot accept their own explanation.
  begin
    perform public.accept_question_explanation(v_question_id, explanation_a);
    raise exception 'Question owner accepted their own explanation';
  exception when insufficient_privilege then null;
  end;

  -- RPC execution by an authenticated database role still rejects a missing JWT subject.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  if auth.uid() is not null then raise exception 'Unauthenticated JWT simulation unexpectedly returned a user'; end if;
  begin
    perform public.accept_question_explanation(v_question_id, explanation_b);
    raise exception 'Unauthenticated caller accepted an explanation';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', a_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a_id, 'role', 'authenticated')::text, true);

  -- A valid explanation ID from a different question must not be accepted.
  begin
    perform public.accept_question_explanation(v_question_id, other_question_explanation);
    raise exception 'Explanation from another question was accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Question creation is allowed; bounty values come from difficulty in SQL.
  insert into public.questions (author_id, title, description, subject_id, difficulty)
    values (a_id, 'Phase 3 easy bounty check', 'A disposable question used to verify database bounty derivation.', subject_id, 'easy') returning id into q_easy;
  insert into public.questions (author_id, title, description, subject_id, difficulty)
    values (a_id, 'Phase 3 medium bounty check', 'A disposable question used to verify database bounty derivation.', subject_id, 'medium') returning id into q_medium;
  insert into public.questions (author_id, title, description, subject_id, difficulty)
    values (a_id, 'Phase 3 hard bounty check', 'A disposable question used to verify database bounty derivation.', subject_id, 'hard') returning id into q_hard;
  if (select xp_reward from public.questions where id = q_easy) <> 15
    or (select xp_reward from public.questions where id = q_medium) <> 25
    or (select xp_reward from public.questions where id = q_hard) <> 40 then
    raise exception 'Difficulty-derived bounty assertion failed';
  end if;

  -- The question owner cannot answer their own question.
  begin
    perform public.submit_explanation(v_question_id, 'This explanation should not be accepted from its question owner.',
      jsonb_build_array(jsonb_build_object('title', 'Owner step', 'content', 'This step is intentionally disallowed.')));
    raise exception 'Question owner submitted an explanation';
  exception when insufficient_privilege then null;
  end;

  select count(*) into prior_explanation_count from public.explanations e where e.question_id = v_question_id;
  select count(*) into prior_step_count from public.explanation_steps s
    join public.explanations e on e.id = s.explanation_id where e.question_id = v_question_id;
  perform set_config('request.jwt.claim.sub', b_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b_id, 'role', 'authenticated')::text, true);
  if auth.uid() <> b_id then raise exception 'Student B JWT simulation failed'; end if;

  -- Fail on the second step after a valid first step. Catching this exception
  -- creates a PL/pgSQL subtransaction so the outer test transaction continues.
  begin
    perform public.submit_explanation(v_question_id, 'Atomic rollback explanation body with enough detail.', jsonb_build_array(
      jsonb_build_object('title', 'Valid first step', 'content', 'The first step is valid and must roll back.'),
      jsonb_build_object('title', '', 'content', 'The blank title violates the step constraint after step one inserted.')
    ));
    raise exception 'Invalid second step unexpectedly passed';
  exception when check_violation then null;
  end;
  if (select count(*) from public.explanations e where e.question_id = v_question_id) <> prior_explanation_count
    or (select count(*) from public.explanation_steps s join public.explanations e on e.id = s.explanation_id where e.question_id = v_question_id) <> prior_step_count then
    raise exception 'Failed explanation submission left partial explanation or step rows';
  end if;

  explanation_b := public.submit_explanation(v_question_id, 'A complete explanation from Student B, with enough useful detail.', jsonb_build_array(
    jsonb_build_object('title', 'Identify the rule', 'content', 'State the idea that connects the known information.'),
    jsonb_build_object('title', 'Apply it carefully', 'content', 'Substitute the values and explain each transformation.')
  ));
  if (select count(*) from public.explanation_steps where explanation_id = explanation_b) <> 2 then
    raise exception 'Explanation RPC did not create both ordered steps';
  end if;

  -- Direct explanation inserts and deletes are denied; all mutations use RPCs.
  begin
    insert into public.explanations (question_id, author_id, content)
      values (v_question_id, b_id, 'Direct insert must be denied even with valid content.');
    raise exception 'Direct explanation insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.explanations where id = explanation_a;
    raise exception 'Direct explanation delete was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.delete_explanation(explanation_a);
    raise exception 'Student B deleted Student A explanation through the RPC';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.explanation_steps (explanation_id, step_number, title, content)
      values (explanation_a, 99, 'Direct write', 'Students must not write steps outside the atomic RPC.');
    raise exception 'Direct explanation-step insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.explanations set helpful_count = helpful_count + 10 where id = explanation_a;
    raise exception 'Direct helpful-count update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.explanations set is_selected = true where id = explanation_a;
    raise exception 'Direct answer-selection update was allowed';
  exception when insufficient_privilege then null;
  end;

  -- Vote insertion/deletion both update the count atomically from the ledger.
  if public.toggle_helpful_vote(explanation_a) is distinct from true then raise exception 'Vote insert did not report true'; end if;
  select helpful_count into v_count from public.explanations where id = explanation_a;
  if v_count <> (select count(*) from public.votes where explanation_id = explanation_a) then raise exception 'Helpful count diverged after vote insert'; end if;
  if public.toggle_helpful_vote(explanation_a) is distinct from false then raise exception 'Vote delete did not report false'; end if;
  select helpful_count into v_count from public.explanations where id = explanation_a;
  if v_count <> (select count(*) from public.votes where explanation_id = explanation_a) then raise exception 'Helpful count diverged after vote deletion'; end if;

  -- A non-owner cannot accept. Switch back to the question owner for acceptance.
  begin
    perform public.accept_question_explanation(v_question_id, explanation_b);
    raise exception 'Student B accepted an explanation on Student A question';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', a_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a_id, 'role', 'authenticated')::text, true);
  perform public.accept_question_explanation(v_question_id, explanation_b);
  -- Repeating acceptance must retain one selected peer explanation and solved status.
  perform public.accept_question_explanation(v_question_id, explanation_b);
  select status into v_status from public.questions where id = v_question_id;
  if v_status <> 'solved'
    or not (select is_selected from public.explanations where id = explanation_b)
    or (select count(*) from public.explanations where question_id = v_question_id and is_selected) <> 1
    or exists (select 1 from public.explanations where id = explanation_a and is_selected) then
    raise exception 'Acceptance did not select the answer and solve the question';
  end if;

  -- The author may delete their explanation through the RPC. The status follows
  -- remaining explanations, then moderator deletion must preserve closed.
  perform set_config('request.jwt.claim.sub', b_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b_id, 'role', 'authenticated')::text, true);
  perform public.delete_explanation(explanation_b);
  if exists (select 1 from public.explanations where id = explanation_b) then raise exception 'Author deletion RPC failed'; end if;

end;
$$;

reset role;
update public.questions set status = 'closed' where id = current_setting('peersolve.test.question_a_id')::uuid;
update public.profiles set role = 'moderator' where id = current_setting('peersolve.test.student_b_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $$
declare
  explanation_id uuid := current_setting('peersolve.test.explanation_a_id')::uuid;
  question_id uuid := current_setting('peersolve.test.question_a_id')::uuid;
  v_status public.question_status;
begin
  if (select role from public.profiles where id = auth.uid()) <> 'moderator' then
    raise exception 'Moderator fixture role was not applied';
  end if;
  perform public.delete_explanation(explanation_id);
  if exists (select 1 from public.explanations where id = explanation_id) then raise exception 'Moderator deletion RPC failed'; end if;
  select status into v_status from public.questions where id = question_id;
  if v_status <> 'closed' then raise exception 'Deleting final explanation reopened a closed question'; end if;
end;
$$;

reset role;
rollback;
\echo 'Phase 3 rollback assertions passed; all test mutations were rolled back.'
