\set ON_ERROR_STOP on
\if :{?disposable_project_confirmation}
\else
  \echo 'Missing disposable-project confirmation.'
  \quit 2
\endif
\if :{?student_a_id}
\else
  \echo 'Missing Phase 2.5 Student A fixture UUID.'
  \quit 2
\endif
\if :{?student_b_id}
\else
  \echo 'Missing Phase 2.5 Student B fixture UUID.'
  \quit 2
\endif
\if :{?subject_id}
\else
  \echo 'Missing disposable subject UUID.'
  \quit 2
\endif

begin;
select set_config('peersolve.test.confirmation', :'disposable_project_confirmation', true);
select set_config('peersolve.test.student_a_id', :'student_a_id', true);
select set_config('peersolve.test.student_b_id', :'student_b_id', true);
select set_config('peersolve.test.subject_id', :'subject_id', true);

do $$
begin
  if current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS DISPOSABLE' then
    raise exception 'Refusing to run: disposable confirmation phrase did not match';
  end if;
  if current_database() <> 'peersolve_local' or current_user <> 'postgres' then
    raise exception 'This rollback suite may run only as postgres in peersolve_local';
  end if;
  if to_regclass('public.peersolve_disposable_test_marker') is null
    or not exists (select 1 from public.peersolve_disposable_test_marker
      where marker = 'PeerSolve disposable security test project') then
    raise exception 'Refusing to run: Phase 2.5 disposable marker is missing';
  end if;
  if (select role from public.profiles where id = current_setting('peersolve.test.student_a_id')::uuid) is distinct from 'student'
    or (select role from public.profiles where id = current_setting('peersolve.test.student_b_id')::uuid) is distinct from 'student' then
    raise exception 'Both supplied fixtures must be existing student profiles';
  end if;
end;
$$;

-- Create a temporary question as the local database owner. The final rollback
-- removes this row and every dependent row created by the test.
insert into public.questions(author_id, title, description, subject_id, difficulty)
values (current_setting('peersolve.test.student_a_id')::uuid,
  'Phase 4 rollback test question', 'Synthetic question for edit, report, and notification assertions.',
  current_setting('peersolve.test.subject_id')::uuid, 'easy')
returning id as phase4_question_id \gset
select set_config('peersolve.test.question_id', :'phase4_question_id', true);

set local row_security = on;
set local role authenticated;

-- Student A may edit their own unanswered content, but status is not among
-- the granted update columns.
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);
do $$
begin
  update public.questions set title = 'Phase 4 edited rollback question'
    where id = current_setting('peersolve.test.question_id')::uuid;
  if not found then raise exception 'Owner could not edit an unanswered question'; end if;
  begin
    update public.questions set status = 'closed'
      where id = current_setting('peersolve.test.question_id')::uuid;
    raise exception 'Student changed protected question status';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Student B submits through the existing atomic RPC. The notification trigger
-- creates a private notification for A; B must not be able to read it.
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $$
begin
  update public.questions set title = 'Cross-user edit must be blocked'
    where id = current_setting('peersolve.test.question_id')::uuid;
  if found then raise exception 'Unrelated student edited another student question'; end if;
end;
$$;
select public.submit_explanation(
  current_setting('peersolve.test.question_id')::uuid,
  'A synthetic explanation with enough detail for the Phase 4 workflow test.',
  jsonb_build_array(
    jsonb_build_object('title', 'Start with the idea', 'content', 'Identify the rule that connects the information.'),
    jsonb_build_object('title', 'Apply the idea', 'content', 'Use the rule and explain the result in clear steps.')
  )
) as phase4_explanation_id \gset
select set_config('peersolve.test.explanation_id', :'phase4_explanation_id', true);
do $$
begin
  if exists (select 1 from public.notifications n where n.related_question_id = current_setting('peersolve.test.question_id')::uuid and n.type = 'explanation_received') then
    raise exception 'Student B read the question owner notification';
  end if;
  if has_table_privilege('authenticated', 'public.moderation_reports', 'INSERT')
    or has_table_privilege('authenticated', 'public.moderation_reports', 'UPDATE')
    or has_table_privilege('authenticated', 'public.moderation_reports', 'DELETE')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reporter_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reported_user_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reported_content_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'status', 'UPDATE')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reviewed_by', 'UPDATE') then
    raise exception 'Authenticated users retain direct moderation report write privileges';
  end if;
  begin
    insert into public.moderation_reports(reporter_id, reported_user_id, reported_content_type, reported_content_id, reason)
    values (current_setting('peersolve.test.student_b_id')::uuid,
      current_setting('peersolve.test.student_a_id')::uuid, 'question',
      current_setting('peersolve.test.question_id')::uuid, 'direct insert must be denied');
    raise exception 'Student inserted a moderation report directly';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- The question owner can no longer edit after an explanation exists. They can
-- accept B's explanation; the solved status and bounty remain database-owned.
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);
do $$
begin
  update public.questions set title = 'This edit must be blocked after response'
    where id = current_setting('peersolve.test.question_id')::uuid;
  if found then raise exception 'Question owner edited content after an explanation existed'; end if;

  perform public.accept_question_explanation(
    current_setting('peersolve.test.question_id')::uuid,
    current_setting('peersolve.test.explanation_id')::uuid
  );
  if not exists (select 1 from public.explanations e
      where e.id = current_setting('peersolve.test.explanation_id')::uuid and e.is_selected) then
    raise exception 'Acceptance did not select the explanation';
  end if;
  if (select q.status from public.questions q where q.id = current_setting('peersolve.test.question_id')::uuid) <> 'solved' then
    raise exception 'Accepted explanation did not set question status to solved';
  end if;
  if (select xp_reward from public.questions where id = current_setting('peersolve.test.question_id')::uuid) <> 15 then
    raise exception 'Question bounty no longer matches the easy difficulty';
  end if;
  if not public.toggle_helpful_vote(current_setting('peersolve.test.explanation_id')::uuid)
    or (select helpful_count from public.explanations where id = current_setting('peersolve.test.explanation_id')::uuid) <> 1 then
    raise exception 'Helpful vote trigger did not maintain the count';
  end if;

  if not public.submit_moderation_report('explanation', current_setting('peersolve.test.explanation_id')::uuid,
      'misleading', 'Synthetic report reason for rollback testing.') then
    raise exception 'First report was not inserted';
  end if;
  if public.submit_moderation_report('explanation', current_setting('peersolve.test.explanation_id')::uuid,
      'misleading', 'Duplicate report attempt for rollback testing.') then
    raise exception 'Duplicate report was inserted';
  end if;
  begin
    perform public.submit_moderation_report('question', current_setting('peersolve.test.question_id')::uuid,
      'other', 'An author cannot report their own question.');
    raise exception 'Student reported their own question';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from public.moderation_reports r
      where r.reporter_id = current_setting('peersolve.test.student_a_id')::uuid
        and r.reported_user_id = current_setting('peersolve.test.student_b_id')::uuid
        and r.reported_content_id = current_setting('peersolve.test.explanation_id')::uuid) then
    raise exception 'Report caller/target were not derived from database identity';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform public.submit_moderation_report('explanation', current_setting('peersolve.test.explanation_id')::uuid,
      'other', 'Unauthenticated report attempt.');
    raise exception 'Caller without auth.uid submitted a report';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated')::text, true);
  if has_function_privilege('anon', 'public.submit_moderation_report(text,uuid,text,text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.review_moderation_report(uuid,text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.submit_moderation_report(text,uuid,text,text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.review_moderation_report(uuid,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_question_owner_of_explanation()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_explanation_author_of_acceptance()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_explanation_author_of_helpful_vote()', 'EXECUTE') then
    raise exception 'A restricted Phase 4 function has an unexpected execution grant';
  end if;
end;
$$;

-- B sees its acceptance/helpful notifications, cannot see A's report, and a
-- normal student cannot review that report.
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $$
declare report_id uuid;
begin
  if (select count(*) from public.notifications n where n.related_question_id = current_setting('peersolve.test.question_id')::uuid) <> 2 then
    raise exception 'Explanation author cannot see both acceptance and helpful notifications';
  end if;
  if exists (select 1 from public.moderation_reports where reported_content_id = current_setting('peersolve.test.explanation_id')::uuid) then
    raise exception 'Unrelated student can see another reporter private report';
  end if;
  select id into report_id from public.moderation_reports where reporter_id = current_setting('peersolve.test.student_a_id')::uuid
    and reported_content_id = current_setting('peersolve.test.explanation_id')::uuid;
  begin
    perform public.review_moderation_report(report_id, 'reviewing');
    raise exception 'Student reviewed a moderation report';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Promote B only inside this transaction, then check reviewer attribution and
-- terminal-state protection. Reset to the database owner only for the fixture role change.
reset role;
update public.profiles set role = 'moderator' where id = current_setting('peersolve.test.student_b_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
do $$
declare report_id uuid;
begin
  select id into report_id from public.moderation_reports where reporter_id = current_setting('peersolve.test.student_a_id')::uuid
    and reported_content_id = current_setting('peersolve.test.explanation_id')::uuid;
  perform public.review_moderation_report(report_id, 'reviewing');
  if not exists (select 1 from public.moderation_reports where id = report_id and status = 'reviewing'
      and reviewed_by = current_setting('peersolve.test.student_b_id')::uuid and reviewed_at is not null) then
    raise exception 'Moderator review attribution was not recorded';
  end if;
  perform public.review_moderation_report(report_id, 'resolved');
  begin
    perform public.review_moderation_report(report_id, 'reviewing');
    raise exception 'A completed report was reopened';
  exception when invalid_parameter_value then null;
  end;
  begin
    update public.moderation_reports set status = 'dismissed' where id = report_id;
    raise exception 'Moderator directly updated report status instead of using the RPC';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select 'Phase 4 rollback assertions passed' as result;
rollback;
