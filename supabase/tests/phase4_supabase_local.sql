\set ON_ERROR_STOP on

\if :{?local_test_confirmation}
\else
  \echo 'Missing local-test confirmation.'
  \quit 2
\endif
\if :{?student_a_id}
\else
  \echo 'Missing isolated Student A profile UUID.'
  \quit 2
\endif
\if :{?student_b_id}
\else
  \echo 'Missing isolated Student B profile UUID.'
  \quit 2
\endif
\if :{?subject_id}
\else
  \echo 'Missing existing subject UUID.'
  \quit 2
\endif

begin;
select set_config('peersolve.phase4.confirmation', :'local_test_confirmation', true) as phase4_setting \gset
select set_config('peersolve.phase4.student_a_id', :'student_a_id', true) as phase4_setting \gset
select set_config('peersolve.phase4.student_b_id', :'student_b_id', true) as phase4_setting \gset
select set_config('peersolve.phase4.subject_id', :'subject_id', true) as phase4_setting \gset
\if :{?moderator_id}
  select set_config('peersolve.phase4.moderator_id', :'moderator_id', true) as phase4_setting \gset
\else
  select set_config('peersolve.phase4.moderator_id', '', true) as phase4_setting \gset
\endif

-- PostgreSQL inside the container reports its internal port (5432), not the
-- host's published port (54322). Verify the host/port in the command and CLI.
do $$
declare
  a_id uuid := current_setting('peersolve.phase4.student_a_id')::uuid;
  b_id uuid := current_setting('peersolve.phase4.student_b_id')::uuid;
  subject_id uuid := current_setting('peersolve.phase4.subject_id')::uuid;
  mod_setting text := current_setting('peersolve.phase4.moderator_id');
  mod_id uuid;
begin
  if current_setting('peersolve.phase4.confirmation') <> 'I CONFIRM LOCAL PEERSOLVE TEST' then
    raise exception 'Refusing to run: local-test confirmation phrase did not match';
  end if;
  if current_database() <> 'postgres' then
    raise exception 'Refusing to run: expected the local Supabase database named postgres';
  end if;
  if session_user <> 'postgres' or current_user <> 'postgres' then
    raise exception 'Connect as the local database user postgres';
  end if;
  if pg_catalog.to_regclass('auth.users') is null
    or pg_catalog.to_regprocedure('auth.uid()') is null
    or not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon')
    or not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    raise exception 'Supabase Auth schema or API roles are missing';
  end if;
  if exists (select 1 from pg_catalog.pg_roles where rolname in ('anon', 'authenticated') and rolbypassrls) then
    raise exception 'Refusing to run: anon or authenticated unexpectedly bypasses RLS';
  end if;
  if a_id = b_id then
    raise exception 'Student A and Student B must be distinct profiles';
  end if;
  if not exists (select 1 from public.profiles p where p.id = a_id and p.role = 'student')
    or not exists (select 1 from public.profiles p where p.id = b_id and p.role = 'student') then
    raise exception 'Both supplied IDs must be existing student profiles';
  end if;
  if not exists (select 1 from public.subjects s where s.id = subject_id) then
    raise exception 'The supplied subject ID does not exist';
  end if;
  if pg_catalog.to_regprocedure('public.submit_explanation(uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('public.accept_question_explanation(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('public.toggle_helpful_vote(uuid)') is null
    or pg_catalog.to_regprocedure('public.submit_moderation_report(text,uuid,text,text)') is null
    or pg_catalog.to_regprocedure('public.review_moderation_report(uuid,text)') is null then
    raise exception 'A required Phase 3 or Phase 4 workflow function is missing';
  end if;
  if not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'questions' and c.relrowsecurity)
    or not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'explanations' and c.relrowsecurity)
    or not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'notifications' and c.relrowsecurity)
    or not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'moderation_reports' and c.relrowsecurity) then
    raise exception 'RLS is not enabled on every Phase 4 workflow table';
  end if;
  if not exists (select 1 from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'questions'
      and policyname = 'students edit unanswered questions only' and cmd = 'UPDATE'
      and 'authenticated'::name = any(roles)) then
    raise exception 'The Phase 4 unanswered-question edit policy is missing';
  end if;
  if not exists (select 1 from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'notifications'
      and policyname = 'notifications are private to recipient' and cmd = 'SELECT') then
    raise exception 'The recipient-private notification policy is missing';
  end if;
  if not exists (select 1 from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'moderation_reports'
      and policyname = 'reporter or moderators review reports' and cmd = 'SELECT') then
    raise exception 'The report visibility policy is missing';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'explanations'
        and t.tgname = 'phase4_notify_question_owner_of_explanation' and not t.tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'explanations'
        and t.tgname = 'phase4_notify_explanation_author_of_acceptance' and not t.tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'votes'
        and t.tgname = 'phase4_notify_explanation_author_of_helpful_vote' and not t.tgisinternal) then
    raise exception 'One or more Phase 4 notification triggers are missing';
  end if;
  if mod_setting <> '' then
    mod_id := mod_setting::uuid;
    if mod_id in (a_id, b_id) or not exists (
      select 1 from public.profiles p where p.id = mod_id and p.role in ('moderator', 'admin')
    ) then
      raise exception 'Optional moderator_id must be an existing moderator/admin, distinct from both students';
    end if;
  end if;
end;
$$;

set local row_security = on;
set local role authenticated;

-- Student A creates the question through the existing authenticated insert path.
select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.student_a_id'), true) as phase4_setting \gset
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.student_a_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
do $$
begin
  if auth.uid() <> current_setting('peersolve.phase4.student_a_id')::uuid then
    raise exception 'Student A JWT simulation failed';
  end if;
end;
$$;
insert into public.questions (author_id, title, description, subject_id, difficulty)
values (auth.uid(), 'Phase 4 local rollback verification',
  'Synthetic content created only inside this rollback transaction for Phase 4 checks.',
  current_setting('peersolve.phase4.subject_id')::uuid, 'easy')
returning id as phase4_local_question_id \gset
select set_config('peersolve.phase4.question_id', :'phase4_local_question_id', true) as phase4_setting \gset

do $$
declare q_id uuid := current_setting('peersolve.phase4.question_id')::uuid;
begin
  if (select q.xp_reward from public.questions q where q.id = q_id) <> 15 then
    raise exception 'Easy-question bounty was not derived as 15';
  end if;
  if (select q.author_id from public.questions q where q.id = q_id) <> auth.uid() then
    raise exception 'Question author does not match the authenticated owner';
  end if;
  update public.questions set title = 'Phase 4 local rollback question edited' where id = q_id;
  if not found then raise exception 'Owner could not edit an unanswered question'; end if;
  begin
    update public.questions set status = 'closed' where id = q_id;
    raise exception 'Student changed a protected question status';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Student B cannot edit A's question and submits through the workflow RPC.
select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.student_b_id'), true) as phase4_setting \gset
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.student_b_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
do $$
declare q_id uuid := current_setting('peersolve.phase4.question_id')::uuid;
begin
  if auth.uid() <> current_setting('peersolve.phase4.student_b_id')::uuid then
    raise exception 'Student B JWT simulation failed';
  end if;
  update public.questions set title = 'Cross-user edit must not work' where id = q_id;
  if found then raise exception 'Student B edited Student A question'; end if;
end;
$$;
select public.submit_explanation(
  current_setting('peersolve.phase4.question_id')::uuid,
  'A synthetic explanation submitted through the approved workflow RPC.',
  jsonb_build_array(
    jsonb_build_object('title', 'Identify the idea', 'content', 'Start by naming the rule relevant to the question.'),
    jsonb_build_object('title', 'Apply the idea', 'content', 'Use that rule and explain the result step by step.')
  )
) as phase4_local_explanation_id \gset
select set_config('peersolve.phase4.explanation_id', :'phase4_local_explanation_id', true) as phase4_setting \gset
do $$
begin
  begin
    perform public.submit_moderation_report('explanation', current_setting('peersolve.phase4.explanation_id')::uuid,
      'other', 'An explanation author cannot report their own content.');
    raise exception 'Student B reported their own explanation';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- B cannot see the explanation-received notification delivered to A.
do $$
begin
  if exists (select 1 from public.notifications n
      where n.related_question_id = current_setting('peersolve.phase4.question_id')::uuid
        and n.type = 'explanation_received') then
    raise exception 'Student B can see Student A private notification';
  end if;
end;
$$;

-- A sees the notification but cannot edit after an explanation exists.
select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.student_a_id'), true) as phase4_setting \gset
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.student_a_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
do $$
declare q_id uuid := current_setting('peersolve.phase4.question_id')::uuid;
begin
  if not exists (select 1 from public.notifications n where n.recipient_id = auth.uid()
      and n.related_question_id = q_id and n.type = 'explanation_received') then
    raise exception 'Question owner did not receive the explanation notification';
  end if;
  update public.questions set title = 'Edit after response must not work' where id = q_id;
  if found then raise exception 'Question owner edited after an explanation existed'; end if;
  if (select q.status from public.questions q where q.id = q_id) <> 'answered' then
    raise exception 'Question did not transition to answered after explanation';
  end if;
  perform public.accept_question_explanation(q_id, current_setting('peersolve.phase4.explanation_id')::uuid);
  if not exists (select 1 from public.explanations e where e.id = current_setting('peersolve.phase4.explanation_id')::uuid
      and e.question_id = q_id and e.author_id = current_setting('peersolve.phase4.student_b_id')::uuid and e.is_selected) then
    raise exception 'Acceptance did not select Student B explanation';
  end if;
  if (select q.status from public.questions q where q.id = q_id) <> 'solved' then
    raise exception 'Accepted explanation did not set question to solved';
  end if;
  if not public.toggle_helpful_vote(current_setting('peersolve.phase4.explanation_id')::uuid) then
    raise exception 'Expected first helpful toggle to add a vote';
  end if;
  if (select e.helpful_count from public.explanations e where e.id = current_setting('peersolve.phase4.explanation_id')::uuid) <> 1
    or not exists (select 1 from public.votes v where v.explanation_id = current_setting('peersolve.phase4.explanation_id')::uuid
      and v.voter_id = auth.uid()) then
    raise exception 'Helpful count and vote row are inconsistent after insertion';
  end if;
  if public.toggle_helpful_vote(current_setting('peersolve.phase4.explanation_id')::uuid) then
    raise exception 'Expected second helpful toggle to remove the vote';
  end if;
  if (select e.helpful_count from public.explanations e where e.id = current_setting('peersolve.phase4.explanation_id')::uuid) <> 0
    or exists (select 1 from public.votes v where v.explanation_id = current_setting('peersolve.phase4.explanation_id')::uuid
      and v.voter_id = auth.uid()) then
    raise exception 'Helpful count and vote row are inconsistent after removal';
  end if;
  if exists (select 1 from public.notifications n where n.related_question_id = q_id
      and n.recipient_id = current_setting('peersolve.phase4.student_b_id')::uuid) then
    raise exception 'Question owner can see notifications addressed to Student B';
  end if;
end;
$$;

-- A reports B's explanation via the RPC. Duplicate and self-report attempts fail.
do $$
begin
  if not public.submit_moderation_report('explanation', current_setting('peersolve.phase4.explanation_id')::uuid,
      'misleading', 'Synthetic report reason for the local rollback test.') then
    raise exception 'The first report was not created';
  end if;
  if public.submit_moderation_report('explanation', current_setting('peersolve.phase4.explanation_id')::uuid,
      'misleading', 'Duplicate report attempt for the same content.') then
    raise exception 'Duplicate report was accepted';
  end if;
  begin
    perform public.submit_moderation_report('question', current_setting('peersolve.phase4.question_id')::uuid,
      'other', 'Question owner cannot report their own content.');
    raise exception 'Student reported their own question';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from public.moderation_reports r where r.reporter_id = auth.uid()
      and r.reported_user_id = current_setting('peersolve.phase4.student_b_id')::uuid
      and r.reported_content_type = 'explanation'
      and r.reported_content_id = current_setting('peersolve.phase4.explanation_id')::uuid
      and r.status = 'open') then
    raise exception 'Report caller, target, content, or initial status was incorrect';
  end if;
  perform set_config('peersolve.phase4.report_id', (
    select r.id::text from public.moderation_reports r where r.reporter_id = auth.uid()
      and r.reported_content_id = current_setting('peersolve.phase4.explanation_id')::uuid
  ), true);
end;
$$;

-- Direct report writes stay denied, including the historical column-level grants.
do $$
begin
  if has_table_privilege('authenticated', 'public.moderation_reports', 'INSERT')
    or has_table_privilege('authenticated', 'public.moderation_reports', 'UPDATE')
    or has_table_privilege('authenticated', 'public.moderation_reports', 'DELETE')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reporter_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reported_user_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reported_content_id', 'INSERT')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'status', 'UPDATE')
    or has_column_privilege('authenticated', 'public.moderation_reports', 'reviewed_by', 'UPDATE')
    or not has_column_privilege('authenticated', 'public.questions', 'title', 'UPDATE')
    or has_column_privilege('authenticated', 'public.questions', 'status', 'UPDATE')
    or has_column_privilege('anon', 'public.questions', 'title', 'UPDATE') then
    raise exception 'Authenticated users retain direct report write privileges';
  end if;
  begin
    insert into public.moderation_reports(reporter_id, reported_user_id, reported_content_type, reported_content_id, reason)
    values (auth.uid(), current_setting('peersolve.phase4.student_b_id')::uuid, 'question',
      current_setting('peersolve.phase4.question_id')::uuid, 'Direct report insert must be denied.');
    raise exception 'Direct report insert unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.moderation_reports set status = 'dismissed'
      where id = current_setting('peersolve.phase4.report_id')::uuid;
    raise exception 'Direct report update unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- No subject must not submit a report.
select set_config('request.jwt.claim.sub', '', true) as phase4_setting \gset
select set_config('request.jwt.claims', '{"role":"authenticated"}', true) as phase4_setting \gset
do $$
begin
  if auth.uid() is not null then raise exception 'Missing JWT subject unexpectedly resolved to a user'; end if;
  begin
    perform public.submit_moderation_report('explanation', current_setting('peersolve.phase4.explanation_id')::uuid,
      'other', 'Unauthenticated report attempt.');
    raise exception 'Unauthenticated caller submitted a report';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- B cannot see A's report or notifications and cannot review the report.
select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.student_b_id'), true) as phase4_setting \gset
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.student_b_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
do $$
begin
  if exists (select 1 from public.moderation_reports where id = current_setting('peersolve.phase4.report_id')::uuid) then
    raise exception 'Unrelated student can read another reporter private report';
  end if;
  if exists (select 1 from public.notifications where recipient_id = current_setting('peersolve.phase4.student_a_id')::uuid
      and related_question_id = current_setting('peersolve.phase4.question_id')::uuid) then
    raise exception 'Student B can read Student A notifications';
  end if;
  begin
    perform public.review_moderation_report(current_setting('peersolve.phase4.report_id')::uuid, 'reviewing');
    raise exception 'Student reviewed a report';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- After accepting and voting, B sees its acceptance and helpful notifications only.
select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.student_b_id'), true) as phase4_setting \gset
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.student_b_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
do $$
begin
  if (select count(*) from public.notifications n
      where n.related_question_id = current_setting('peersolve.phase4.question_id')::uuid) <> 2 then
    raise exception 'Student B did not see its acceptance and helpful-event notifications';
  end if;
  if exists (select 1 from public.notifications n
      where n.related_question_id = current_setting('peersolve.phase4.question_id')::uuid
        and n.recipient_id <> auth.uid()) then
    raise exception 'Notification RLS exposed another recipient row';
  end if;
end;
$$;

-- Report RPCs are callable by authenticated only; internal trigger helpers are not.
-- Question editing in this schema uses direct column grants plus RLS, not an edit RPC.
do $$
begin
  if not has_function_privilege('authenticated', 'public.submit_moderation_report(text,uuid,text,text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.review_moderation_report(uuid,text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.submit_moderation_report(text,uuid,text,text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.review_moderation_report(uuid,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_question_owner_of_explanation()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_explanation_author_of_acceptance()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.notify_explanation_author_of_helpful_vote()', 'EXECUTE')
    or has_function_privilege('anon', 'public.notify_question_owner_of_explanation()', 'EXECUTE')
    or has_function_privilege('anon', 'public.notify_explanation_author_of_acceptance()', 'EXECUTE')
    or has_function_privilege('anon', 'public.notify_explanation_author_of_helpful_vote()', 'EXECUTE') then
    raise exception 'Phase 4 RPC or internal trigger execution grants are too broad or missing';
  end if;
end;
$$;

\if :{?moderator_id}
  -- Optional branch uses an already-authorized profile; no role is changed.
  select set_config('request.jwt.claim.sub', current_setting('peersolve.phase4.moderator_id'), true) as phase4_setting \gset
  select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.phase4.moderator_id'), 'role', 'authenticated')::text, true) as phase4_setting \gset
  do $$
  declare
    report_id uuid := current_setting('peersolve.phase4.report_id')::uuid;
    moderator_id uuid := auth.uid();
  begin
    if (select p.role from public.profiles p where p.id = moderator_id) not in ('moderator', 'admin') then
      raise exception 'Supplied reviewer is no longer a moderator/admin';
    end if;
    perform public.review_moderation_report(report_id, 'reviewing');
    if not exists (select 1 from public.moderation_reports r where r.id = report_id
        and r.status = 'reviewing' and r.reviewed_by = moderator_id and r.reviewed_at is not null) then
      raise exception 'Moderator review attribution was not recorded';
    end if;
    perform public.review_moderation_report(report_id, 'resolved');
    begin
      perform public.review_moderation_report(report_id, 'reviewing');
      raise exception 'A resolved report was reopened';
    exception when invalid_parameter_value then null;
    end;
    begin
      update public.moderation_reports set status = 'dismissed' where id = report_id;
      raise exception 'Moderator directly updated report status';
    exception when insufficient_privilege then null;
    end;
  end;
  $$;
  \echo 'Existing moderator/admin review assertions passed.'
\else
  \echo 'NOT TESTED: moderator-authorized review; no moderator_id was supplied.'
\endif

rollback;
\echo 'Phase 4 Supabase-local rollback assertions passed. Transaction changes were rolled back.'
