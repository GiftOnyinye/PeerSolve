\set ON_ERROR_STOP on
\if :{?disposable_project_confirmation}
\else
  \echo 'Missing disposable-project confirmation. See phase2_5_security.md.'
  \quit 2
\endif
\if :{?student_a_id}
\else
  \echo 'Missing fixture UUIDs. Run phase2_5_prepare_disposable.sql first.'
  \quit 2
\endif
\if :{?student_b_id}
\else
  \echo 'Missing Student B fixture UUID.'
  \quit 2
\endif
\if :{?subject_id}
\else
  \echo 'Missing subject fixture UUID.'
  \quit 2
\endif
\if :{?question_a_id}
\else
  \echo 'Missing question fixture UUID.'
  \quit 2
\endif
\if :{?explanation_a_id}
\else
  \echo 'Missing explanation fixture UUID.'
  \quit 2
\endif
\if :{?notification_a_id}
\else
  \echo 'Missing Student A notification fixture UUID.'
  \quit 2
\endif
\if :{?notification_b_id}
\else
  \echo 'Missing Student B notification fixture UUID.'
  \quit 2
\endif
\if :{?unverified_school_id}
\else
  \echo 'Missing unverified school fixture UUID.'
  \quit 2
\endif
\if :{?badge_id}
\else
  \echo 'Missing badge fixture UUID.'
  \quit 2
\endif

begin;
select set_config('peersolve.test.confirmation', :'disposable_project_confirmation', true);
select set_config('peersolve.test.student_a_id', :'student_a_id', true);
select set_config('peersolve.test.student_b_id', :'student_b_id', true);
select set_config('peersolve.test.subject_id', :'subject_id', true);
select set_config('peersolve.test.question_a_id', :'question_a_id', true);
select set_config('peersolve.test.explanation_a_id', :'explanation_a_id', true);
select set_config('peersolve.test.notification_a_id', :'notification_a_id', true);
select set_config('peersolve.test.notification_b_id', :'notification_b_id', true);
select set_config('peersolve.test.unverified_school_id', :'unverified_school_id', true);
select set_config('peersolve.test.badge_id', :'badge_id', true);

-- Run preflight as the database owner, before changing role. The marker is
-- created only by the disposable-project preparation script.
do $$
declare
  table_name text;
begin
  if current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS DISPOSABLE' then
    raise exception 'Refusing to run: confirmation text did not match';
  end if;
  if to_regclass('public.peersolve_disposable_test_marker') is null
    or not exists (
      select 1 from public.peersolve_disposable_test_marker
      where marker = 'PeerSolve disposable security test project'
    ) then
    raise exception 'Refusing to run: disposable-project marker is missing';
  end if;
  if not exists (
    select 1 from pg_roles
    where rolname = 'authenticated' and not rolsuper and not rolbypassrls
  ) then
    raise exception 'Refusing to run: authenticated role is missing or can bypass RLS';
  end if;
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any(array[
        'profiles', 'questions', 'explanations', 'explanation_steps', 'notifications', 'schools',
        'xp_transactions', 'student_badges', 'moderation_reports'
      ])
      and c.relowner = (select oid from pg_roles where rolname = 'authenticated')
  ) then
    raise exception 'Refusing to run: authenticated role owns a table under test';
  end if;

  foreach table_name in array array[
    'profiles', 'questions', 'explanations', 'explanation_steps', 'notifications', 'schools',
    'xp_transactions', 'student_badges', 'moderation_reports'
  ] loop
    if not exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = table_name and c.relrowsecurity
    ) then
      raise exception 'RLS is not enabled on public.%', table_name;
    end if;
  end loop;

  if current_setting('peersolve.test.student_a_id') = current_setting('peersolve.test.student_b_id') then
    raise exception 'Student A and Student B fixture IDs must differ';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = current_setting('peersolve.test.student_a_id')::uuid and p.role = 'student'
  ) or not exists (
    select 1 from public.profiles p
    where p.id = current_setting('peersolve.test.student_b_id')::uuid and p.role = 'student'
  ) then
    raise exception 'Both fixture accounts must have student profiles';
  end if;
  if not exists (
    select 1 from public.questions q
    where q.id = current_setting('peersolve.test.question_a_id')::uuid
      and q.author_id = current_setting('peersolve.test.student_a_id')::uuid
  ) or not exists (
    select 1 from public.explanations e
    where e.id = current_setting('peersolve.test.explanation_a_id')::uuid
      and e.question_id = current_setting('peersolve.test.question_a_id')::uuid
      and e.author_id = current_setting('peersolve.test.student_a_id')::uuid
  ) then
    raise exception 'Question and explanation fixtures must both belong to Student A';
  end if;
  if not exists (
    select 1 from public.notifications n
    where n.id = current_setting('peersolve.test.notification_a_id')::uuid
      and n.recipient_id = current_setting('peersolve.test.student_a_id')::uuid
  ) or not exists (
    select 1 from public.notifications n
    where n.id = current_setting('peersolve.test.notification_b_id')::uuid
      and n.recipient_id = current_setting('peersolve.test.student_b_id')::uuid
  ) then
    raise exception 'Notification fixtures must belong to their respective students';
  end if;
  if not exists (
    select 1 from public.schools s
    where s.id = current_setting('peersolve.test.unverified_school_id')::uuid
      and s.verification_status <> 'verified'
  ) then
    raise exception 'School fixture must not be verified';
  end if;
  if not exists (select 1 from public.subjects where id = current_setting('peersolve.test.subject_id')::uuid)
    or not exists (select 1 from public.badges where id = current_setting('peersolve.test.badge_id')::uuid) then
    raise exception 'Subject or badge fixture is missing';
  end if;
end;
$$;

set local row_security = on;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_a_id'), true);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('peersolve.test.student_a_id'), 'role', 'authenticated'
)::text, true);

do $$
declare
  affected integer;
  a_id uuid := current_setting('peersolve.test.student_a_id')::uuid;
  b_id uuid := current_setting('peersolve.test.student_b_id')::uuid;
  v_subject_id uuid := current_setting('peersolve.test.subject_id')::uuid;
  q_id uuid := current_setting('peersolve.test.question_a_id')::uuid;
  e_id uuid := current_setting('peersolve.test.explanation_a_id')::uuid;
  notification_a uuid := current_setting('peersolve.test.notification_a_id')::uuid;
  notification_b uuid := current_setting('peersolve.test.notification_b_id')::uuid;
  v_school_id uuid := current_setting('peersolve.test.unverified_school_id')::uuid;
  v_badge_id uuid := current_setting('peersolve.test.badge_id')::uuid;
  created_question_id uuid;
begin
  if current_user <> 'authenticated' or auth.uid() <> a_id then
    raise exception 'Student A claims were not applied under authenticated role';
  end if;

  -- Allowed: own profile read and update. The unchanged value keeps the fixture stable.
  select count(*) into affected from public.profiles where id = a_id;
  if affected <> 1 then raise exception 'Student A cannot read their own profile'; end if;
  update public.profiles set display_name = display_name where id = a_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Student A cannot update their own profile'; end if;

  -- Denied by profile RLS: Student A cannot read or update Student B's profile.
  select count(*) into affected from public.profiles where id = b_id;
  if affected <> 0 then raise exception 'Student A can read Student B profile'; end if;
  update public.profiles set display_name = display_name where id = b_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Student A updated Student B profile'; end if;

  -- Denied by column privileges: trusted profile and reward fields.
  begin
    update public.profiles set role = 'admin' where id = a_id;
    raise exception 'Student A changed their trusted role';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set xp = xp + 1 where id = a_id;
    raise exception 'Student A changed their XP';
  exception when insufficient_privilege then null;
  end;

  -- Denied by column privileges: AI decisions and best-answer selection.
  begin
    update public.explanations set ai_review_status = 'approved' where id = e_id;
    raise exception 'Student A approved their explanation';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.explanations set is_selected = true where id = e_id;
    raise exception 'Student A selected their own best answer';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.explanations (question_id, author_id, content, ai_review_status)
    values (q_id, a_id, 'This is a test explanation that is long enough.', 'approved');
    raise exception 'Student A inserted an approved explanation';
  exception when insufficient_privilege then null;
  end;

  -- Allowed: student can post an open question and a pending explanation.
  insert into public.questions (author_id, title, description, subject_id, difficulty)
  values (a_id, 'Allowed question write test', 'This disposable test question has enough text.', v_subject_id, 'easy')
  returning id into created_question_id;
  if (select xp_reward from public.questions where id = created_question_id) <> 15 then
    raise exception 'Question bounty was not derived from difficulty';
  end if;
  perform public.submit_explanation(
    created_question_id,
    'This pending test explanation is long enough.',
    jsonb_build_array(jsonb_build_object('title', 'Step one', 'content', 'Show the first reasoning step.'))
  );

  -- Allowed content edits prove the following trusted-column denials are scoped.
  update public.questions set title = title where id = q_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Student A cannot edit their own question content'; end if;
  perform public.edit_explanation(
    e_id,
    (select content || ' Revised.' from public.explanations where id = e_id),
    jsonb_build_array(jsonb_build_object('title', 'Revised step', 'content', 'The updated reasoning step.'))
  );

  -- Denied: question status cannot be changed or inserted as solved.
  begin
    update public.questions set status = 'solved' where id = q_id;
    raise exception 'Student A changed a trusted question status';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.questions (author_id, title, description, subject_id, difficulty, status)
    values (a_id, 'Protected status test', 'This disposable question body has enough length.', v_subject_id, 'easy', 'solved');
    raise exception 'Student A inserted a question as solved';
  exception when insufficient_privilege then null;
  end;

  -- Denied: students cannot award their own XP or badges.
  begin
    insert into public.xp_transactions (student_id, amount, reason) values (a_id, 999, 'self-award test');
    raise exception 'Student A awarded themselves XP';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.student_badges (student_id, badge_id) values (a_id, v_badge_id);
    raise exception 'Student A awarded themselves a badge';
  exception when insufficient_privilege then null;
  end;

  -- Allowed for A; denied for a different recipient.
  update public.notifications set is_read = not is_read where id = notification_a;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Student A cannot mark their own notification read'; end if;
  update public.notifications set is_read = not is_read where id = notification_b;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Student A modified Student B notification'; end if;

  -- Denied by RLS WITH CHECK and table ACL, respectively.
  begin
    update public.profiles set school_id = v_school_id where id = a_id;
    raise exception 'Student A assigned an unverified school';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.schools set verification_status = 'verified' where id = v_school_id;
    raise exception 'Student A changed school verification status';
  exception when insufficient_privilege then null;
  end;

  -- Allowed: report submission defaults to open; students cannot supply its status.
  insert into public.moderation_reports (
    reporter_id, reported_content_type, reported_content_id, reason
  ) values (a_id, 'question', q_id, 'Disposable test report');
  begin
    insert into public.moderation_reports (
      reporter_id, reported_content_type, reported_content_id, reason, status
    ) values (a_id, 'question', q_id, 'Status protection test', 'resolved');
    raise exception 'Student A submitted a report as already resolved';
  exception when insufficient_privilege then null;
  end;

  -- Switch the JWT identity while keeping the effective database role authenticated.
  perform set_config('request.jwt.claim.sub', b_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b_id, 'role', 'authenticated')::text, true);
  if current_user <> 'authenticated' or auth.uid() <> b_id then
    raise exception 'Student B claims were not applied under authenticated role';
  end if;
  select count(*) into affected from public.profiles where id = b_id;
  if affected <> 1 then raise exception 'Student B cannot read their own profile'; end if;
  select count(*) into affected from public.profiles where id = a_id;
  if affected <> 0 then raise exception 'Student B can read Student A profile'; end if;
  update public.notifications set is_read = not is_read where id = notification_b;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Student B cannot mark their own notification read'; end if;
  update public.notifications set is_read = not is_read where id = notification_a;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Student B modified Student A notification'; end if;
end;
$$;

reset role;
rollback;
\echo 'All disposable database policy assertions passed; all test mutations were rolled back.'
