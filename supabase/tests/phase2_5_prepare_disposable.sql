\set ON_ERROR_STOP on
\if :{?disposable_project_confirmation}
\else
  \echo 'Missing disposable-project confirmation.'
  \quit 2
\endif
\if :{?student_a_email}
\else
  \echo 'Missing test Student A email.'
  \quit 2
\endif
\if :{?student_b_email}
\else
  \echo 'Missing test Student B email.'
  \quit 2
\endif

begin;
select set_config('peersolve.test.confirmation', :'disposable_project_confirmation', true);
select set_config('peersolve.test.student_a_email', :'student_a_email', true);
select set_config('peersolve.test.student_b_email', :'student_b_email', true);

do $$
declare
  a_id uuid;
  b_id uuid;
  v_subject_id uuid;
  v_question_id uuid;
  v_explanation_id uuid;
  v_school_id uuid;
  v_badge_id uuid;
  v_notification_a_id uuid;
  v_notification_b_id uuid;
begin
  if current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS DISPOSABLE' then
    raise exception 'Refusing to seed: confirmation text did not match';
  end if;
  if to_regclass('public.peersolve_disposable_test_marker') is not null then
    raise exception 'Disposable fixture marker already exists. Do not seed this project twice.';
  end if;

  select id into a_id from auth.users
    where email = current_setting('peersolve.test.student_a_email') and email_confirmed_at is not null;
  select id into b_id from auth.users
    where email = current_setting('peersolve.test.student_b_email') and email_confirmed_at is not null;
  if a_id is null or b_id is null or a_id = b_id then
    raise exception 'Create two distinct confirmed test accounts before seeding fixtures';
  end if;
  if not exists (select 1 from public.profiles where id = a_id and role = 'student')
    or not exists (select 1 from public.profiles where id = b_id and role = 'student') then
    raise exception 'Signup profile trigger did not provision both student profiles';
  end if;

  create table public.peersolve_disposable_test_marker (marker text primary key);
  alter table public.peersolve_disposable_test_marker enable row level security;
  revoke all on table public.peersolve_disposable_test_marker from public, anon, authenticated;
  insert into public.peersolve_disposable_test_marker
    values ('PeerSolve disposable security test project');

  insert into public.subjects (name, description)
    values ('PeerSolve disposable test subject', 'Fixture used only for the rollback security tests.')
    returning id into v_subject_id;
  insert into public.schools (name, country, verification_status)
    values ('PeerSolve disposable test school', 'Test', 'pending')
    returning id into v_school_id;
  insert into public.badges (name, description, icon, xp_requirement)
    values ('PeerSolve disposable test badge', 'Fixture used only for security tests.', 'TEST', 0)
    returning id into v_badge_id;
  insert into public.questions (
    author_id, title, description, subject_id, difficulty, xp_reward
  ) values (
    a_id, 'Disposable fixture question', 'A question fixture for checking row and column permissions.',
    v_subject_id, 'easy', 15
  ) returning id into v_question_id;
  insert into public.explanations (question_id, author_id, content)
    values (v_question_id, a_id, 'A disposable fixture explanation with enough detail.')
    returning id into v_explanation_id;
  insert into public.notifications (recipient_id, type, message, related_question_id)
    values (a_id, 'test', 'Disposable test notification A', v_question_id)
    returning id into v_notification_a_id;
  insert into public.notifications (recipient_id, type, message, related_question_id)
    values (b_id, 'test', 'Disposable test notification B', v_question_id)
    returning id into v_notification_b_id;

  raise notice 'student_a_id=%', a_id;
  raise notice 'student_b_id=%', b_id;
  raise notice 'subject_id=%', v_subject_id;
  raise notice 'question_a_id=%', v_question_id;
  raise notice 'explanation_a_id=%', v_explanation_id;
  raise notice 'notification_a_id=%', v_notification_a_id;
  raise notice 'notification_b_id=%', v_notification_b_id;
  raise notice 'unverified_school_id=%', v_school_id;
  raise notice 'badge_id=%', v_badge_id;
end;
$$;

commit;
\echo 'Disposable fixtures created. Keep this project isolated and run the rollback test next.'
