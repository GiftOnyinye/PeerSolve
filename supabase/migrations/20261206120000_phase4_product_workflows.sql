begin;

-- Question authors can edit content only while the question is still open and
-- has no explanation. This applies to direct PostgREST writes as well as UI use.
drop policy if exists "students update their own question content" on public.questions;
create policy "students edit unanswered questions only"
  on public.questions for update to authenticated
  using (
    author_id = (select auth.uid())
    and status = 'open'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'student')
    and not exists (select 1 from public.explanations e where e.question_id = public.questions.id)
  )
  with check (
    author_id = (select auth.uid())
    and status = 'open'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'student')
    and not exists (select 1 from public.explanations e where e.question_id = public.questions.id)
  );

-- Reports already have a private table and RLS. Add minimal review attribution,
-- then route report creation/review through functions that validate the target,
-- reporter role, duplicates, moderator role, and status transitions server-side.
alter table public.moderation_reports
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists reviewed_at timestamptz;

create index if not exists moderation_reports_status_created_idx
  on public.moderation_reports(status, created_at);
create index if not exists moderation_reports_reporter_target_idx
  on public.moderation_reports(reporter_id, reported_content_type, reported_content_id);

revoke insert, update, delete on public.moderation_reports from public, anon, authenticated;
-- The prior security migration granted INSERT at column scope. A table-level
-- REVOKE alone leaves those grants intact, so revoke the historical grant too.
revoke insert (reporter_id, reported_user_id, reported_content_type, reported_content_id, reason)
  on public.moderation_reports from public, anon, authenticated;
revoke update (status, reviewed_by, reviewed_at)
  on public.moderation_reports from public, anon, authenticated;
grant select on public.moderation_reports to authenticated;

create function public.submit_moderation_report(
  p_content_type text,
  p_content_id uuid,
  p_category text,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_reported_user uuid;
  v_category text := pg_catalog.lower(pg_catalog.btrim(p_category));
  v_reason text;
begin
  if v_actor is null then
    raise exception 'Authentication is required to submit a report' using errcode = '42501';
  end if;

  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_role is distinct from 'student' then
    raise exception 'Only students can submit community reports' using errcode = '42501';
  end if;
  if p_content_id is null or p_content_type is null or p_content_type not in ('question', 'explanation') then
    raise exception 'Choose a valid question or explanation to report' using errcode = '22023';
  end if;
  if v_category is null or v_category not in ('spam', 'harassment', 'inappropriate', 'misleading', 'other') then
    raise exception 'Choose a valid report category' using errcode = '22023';
  end if;
  if p_reason is null or pg_catalog.char_length(pg_catalog.btrim(p_reason)) < 5 then
    raise exception 'Add at least five characters explaining the concern' using errcode = '22023';
  end if;

  if p_content_type = 'question' then
    select q.author_id into v_reported_user from public.questions q where q.id = p_content_id;
  else
    select e.author_id into v_reported_user from public.explanations e where e.id = p_content_id;
  end if;
  if v_reported_user is null then
    raise exception 'The reported content is no longer available' using errcode = 'P0002';
  end if;
  if v_reported_user = v_actor then
    raise exception 'You cannot report your own content' using errcode = '42501';
  end if;

  v_reason := pg_catalog.initcap(v_category) || ': ' || pg_catalog.btrim(p_reason);
  if pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Keep the report under 1000 characters' using errcode = '22023';
  end if;

  -- Serialize duplicate checks for this reporter/target without adding a unique
  -- constraint that could fail on existing duplicate report history.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    v_actor::text || ':' || p_content_type || ':' || p_content_id::text, 0
  ));
  if exists (
    select 1 from public.moderation_reports r
    where r.reporter_id = v_actor
      and r.reported_content_type = p_content_type
      and r.reported_content_id = p_content_id
  ) then
    return false;
  end if;

  insert into public.moderation_reports (
    reporter_id, reported_user_id, reported_content_type, reported_content_id, reason
  ) values (
    v_actor, v_reported_user, p_content_type, p_content_id, v_reason
  );
  return true;
end;
$$;

create function public.review_moderation_report(p_report_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_current_status text;
begin
  if v_actor is null then
    raise exception 'Authentication is required to review reports' using errcode = '42501';
  end if;
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_role is null or v_role not in ('moderator', 'admin') then
    raise exception 'Moderator access is required to review reports' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('reviewing', 'resolved', 'dismissed') then
    raise exception 'Choose a valid report review status' using errcode = '22023';
  end if;

  select r.status into v_current_status
  from public.moderation_reports r
  where r.id = p_report_id
  for update;
  if not found then
    raise exception 'This report is no longer available' using errcode = 'P0002';
  end if;
  if v_current_status not in ('open', 'reviewing') then
    raise exception 'A completed report cannot be reopened' using errcode = '22023';
  end if;

  update public.moderation_reports
  set status = p_status, reviewed_by = v_actor, reviewed_at = pg_catalog.now()
  where id = p_report_id;
end;
$$;

create function public.notify_question_owner_of_explanation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_recipient uuid;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_actor is distinct from new.author_id or v_role is distinct from 'student' then
    return new;
  end if;
  select q.author_id into v_recipient from public.questions q where q.id = new.question_id;
  if v_recipient is not null and v_recipient <> new.author_id then
    insert into public.notifications(recipient_id, type, message, related_question_id)
    values (v_recipient, 'explanation_received', 'A student shared an explanation on your question.', new.question_id);
  end if;
  return new;
end;
$$;

create function public.notify_explanation_author_of_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_owner uuid;
  v_question_id uuid;
begin
  if not old.is_selected and new.is_selected then
    select e.question_id, q.author_id into v_question_id, v_question_owner
    from public.explanations e join public.questions q on q.id = e.question_id where e.id = new.id;
    select p.role into v_role from public.profiles p where p.id = v_actor;
    if v_actor is null or v_actor is distinct from v_question_owner or v_role is distinct from 'student' then
      return new;
    end if;
    insert into public.notifications(recipient_id, type, message, related_question_id)
    values (new.author_id, 'explanation_accepted', 'The question owner accepted your explanation.', v_question_id);
  end if;
  return new;
end;
$$;

create function public.notify_explanation_author_of_helpful_vote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_author_id uuid;
  v_question_id uuid;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_actor is distinct from new.voter_id or v_role is distinct from 'student' then
    return new;
  end if;
  select e.author_id, e.question_id into v_author_id, v_question_id
  from public.explanations e where e.id = new.explanation_id;
  if v_author_id is not null and v_author_id <> new.voter_id then
    insert into public.notifications(recipient_id, type, message, related_question_id)
    values (v_author_id, 'explanation_helpful', 'A student marked your explanation helpful.', v_question_id);
  end if;
  return new;
end;
$$;

drop trigger if exists phase4_notify_question_owner_of_explanation on public.explanations;
create trigger phase4_notify_question_owner_of_explanation
  after insert on public.explanations
  for each row execute function public.notify_question_owner_of_explanation();

drop trigger if exists phase4_notify_explanation_author_of_acceptance on public.explanations;
create trigger phase4_notify_explanation_author_of_acceptance
  after update of is_selected on public.explanations
  for each row execute function public.notify_explanation_author_of_acceptance();

drop trigger if exists phase4_notify_explanation_author_of_helpful_vote on public.votes;
create trigger phase4_notify_explanation_author_of_helpful_vote
  after insert on public.votes
  for each row execute function public.notify_explanation_author_of_helpful_vote();

create index if not exists notifications_recipient_created_idx
  on public.notifications(recipient_id, created_at desc);

revoke all on function public.submit_moderation_report(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.submit_moderation_report(text, uuid, text, text) to authenticated;
revoke all on function public.review_moderation_report(uuid, text) from public, anon, authenticated;
grant execute on function public.review_moderation_report(uuid, text) to authenticated;
revoke all on function public.notify_question_owner_of_explanation() from public, anon, authenticated;
revoke all on function public.notify_explanation_author_of_acceptance() from public, anon, authenticated;
revoke all on function public.notify_explanation_author_of_helpful_vote() from public, anon, authenticated;

commit;
