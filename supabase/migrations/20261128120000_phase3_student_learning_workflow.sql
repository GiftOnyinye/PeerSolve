begin;

-- Phase 3: database-backed student questions and explanations.
-- This migration intentionally keeps profile RLS self-only and performs no XP awards.

-- Catalogs are trusted data. The client can read them but cannot write them.
insert into public.subjects (name, description) values
  ('Mathematics', 'Numbers, algebra, geometry and mathematical reasoning.'),
  ('Physics', 'Forces, energy, matter and the physical world.'),
  ('Chemistry', 'Matter, reactions and chemical reasoning.'),
  ('Biology', 'Living systems, cells and organisms.'),
  ('Computer Science', 'Programming, algorithms and computing.')
on conflict (name) do nothing;

with topic_seed(subject_name, topic_name) as (
  values
    ('Mathematics', 'Algebra'),
    ('Mathematics', 'Geometry'),
    ('Mathematics', 'Number and operations'),
    ('Physics', 'Forces & motion'),
    ('Physics', 'Energy'),
    ('Chemistry', 'Chemical reactions'),
    ('Chemistry', 'Redox reactions'),
    ('Biology', 'Cell biology'),
    ('Biology', 'Human biology'),
    ('Computer Science', 'Programming'),
    ('Computer Science', 'Python')
)
insert into public.topics (subject_id, name)
select s.id, t.topic_name
from topic_seed t
join public.subjects s on s.name = t.subject_name
on conflict (subject_id, name) do nothing;

-- Do not silently rewrite existing bounties. Stop if stored data disagrees
-- with the mapping already shown in the student UI.
do $$
begin
  if exists (
    select 1 from public.questions q
    where q.xp_reward <> case q.difficulty
      when 'easy' then 15
      when 'medium' then 25
      when 'hard' then 40
    end
  ) then
    raise exception 'Existing question rewards do not match difficulty; review them before Phase 3 migration.';
  end if;

  if exists (
    select 1 from public.explanations e
    where e.is_selected
    group by e.question_id
    having count(*) > 1
  ) then
    raise exception 'A question has multiple selected explanations; review it before Phase 3 migration.';
  end if;
end;
$$;

create function public.derive_question_reward()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.xp_reward := case new.difficulty
    when 'easy' then 15
    when 'medium' then 25
    when 'hard' then 40
  end;
  return new;
end;
$$;

create trigger phase3_derive_question_reward
before insert or update of difficulty on public.questions
for each row execute function public.derive_question_reward();

revoke insert (xp_reward), update (xp_reward)
  on public.questions from public, anon, authenticated;

alter table public.questions
  add constraint questions_reward_matches_difficulty
  check (xp_reward = case difficulty
    when 'easy' then 15
    when 'medium' then 25
    when 'hard' then 40
  end);

-- New step writes are non-empty and bounded. NOT VALID preserves old rows while
-- still enforcing these conditions for new and updated rows.
alter table public.explanation_steps
  add constraint explanation_steps_title_phase3_check
  check (char_length(btrim(title)) between 1 and 120) not valid;
alter table public.explanation_steps
  add constraint explanation_steps_content_phase3_check
  check (char_length(btrim(content)) between 1 and 4000) not valid;

create unique index explanations_one_selected_per_question_idx
  on public.explanations (question_id)
  where is_selected;

-- Reject topic IDs from a different subject even when a client bypasses the UI.
create function public.validate_question_topic_subject()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.topic_id is not null and not exists (
    select 1 from public.topics t
    where t.id = new.topic_id and t.subject_id = new.subject_id
  ) then
    raise exception 'The selected topic does not belong to the selected subject' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger phase3_validate_question_topic_subject
before insert or update of subject_id, topic_id on public.questions
for each row execute function public.validate_question_topic_subject();

drop policy if exists "students post questions as themselves" on public.questions;
create policy "students post questions as themselves"
  on public.questions for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'student')
  );
drop policy if exists "authors update their own questions" on public.questions;
create policy "students update their own question content"
  on public.questions for update to authenticated
  using (author_id = (select auth.uid()) and exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'student'
  ))
  with check (author_id = (select auth.uid()) and exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'student'
  ));

-- Keep vote permissions limited to a self-identified voter. A student may help
-- any other student's explanation; the one-vote uniqueness constraint remains.
drop policy if exists "vote on another student's explanation" on public.votes;
create policy "students vote on other students explanations"
  on public.votes for insert to authenticated
  with check (
    voter_id = (select auth.uid())
    and exists (
      select 1 from public.explanations e
      where e.id = explanation_id
        and e.author_id <> (select auth.uid())
    )
  );

revoke insert, update, delete on public.votes from public, anon, authenticated;
drop policy if exists "signed-in users read votes" on public.votes;
create policy "students read only their own votes"
  on public.votes for select to authenticated
  using (voter_id = (select auth.uid()));

-- Explanation creation, edits, steps and deletion go through RPCs so each
-- operation locks question first and explanation second.
drop policy if exists "students submit explanations as themselves" on public.explanations;
create policy "students submit explanations as themselves"
  on public.explanations for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.questions q
      where q.id = question_id and q.status in ('open', 'answered')
    )
  );

drop policy if exists "students edit unreviewed explanations without votes" on public.explanations;
create policy "students edit unreviewed explanations without votes"
  on public.explanations for update to authenticated
  using (
    author_id = (select auth.uid())
    and ai_review_status in ('pending', 'needs_improvement')
    and not is_selected
    and not exists (
      select 1 from public.votes v where v.explanation_id = public.explanations.id
    )
  )
  with check (author_id = (select auth.uid()) and not is_selected);

drop policy if exists "authors or moderators delete explanations" on public.explanations;
revoke insert, update, delete on public.explanations from public, anon, authenticated;
revoke insert (question_id, author_id, content, sketch_url, voice_url)
  on public.explanations from public, anon, authenticated;
revoke update (content, sketch_url, voice_url)
  on public.explanations from public, anon, authenticated;

drop policy if exists "explanation authors manage steps" on public.explanation_steps;
revoke insert, update, delete on public.explanation_steps from public, anon, authenticated;

-- Existing profile RLS remains unchanged. This RPC returns only authors already
-- represented by question/explanation rows visible to an authenticated caller.
create function public.get_student_summaries(p_student_ids uuid[])
returns table (id uuid, username text, display_name text, avatar_url text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.username, p.display_name, p.avatar_url
  from public.profiles p
  where auth.uid() is not null
    and exists (select 1 from public.profiles viewer where viewer.id = auth.uid())
    and coalesce(cardinality(p_student_ids), 0) between 1 and 100
    and p.id = any(p_student_ids)
    and (
      exists (select 1 from public.questions q where q.author_id = p.id)
      or exists (select 1 from public.explanations e where e.author_id = p.id)
    );
$$;

-- Return only the caller's vote state for requested visible explanations. This
-- avoids exposing the voter identities stored in the votes table.
create function public.get_my_helpful_votes(p_explanation_ids uuid[])
returns table (explanation_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select v.explanation_id
  from public.votes v
  join public.explanations e on e.id = v.explanation_id
  where auth.uid() is not null
    and exists (select 1 from public.profiles p where p.id = auth.uid())
    and coalesce(cardinality(p_explanation_ids), 0) between 1 and 100
    and v.voter_id = auth.uid()
    and v.explanation_id = any(p_explanation_ids);
$$;

-- Every student explanation write RPC locks question then explanation. Any
-- failed step insertion aborts the complete function statement.
create function public.submit_explanation(
  p_question_id uuid,
  p_content text,
  p_steps jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_status public.question_status;
  v_explanation_id uuid;
  v_step jsonb;
  v_step_number smallint := 0;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_role is distinct from 'student' then
    raise exception 'Only signed-in students can submit explanations' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_content, ''))) not between 15 and 6000 then
    raise exception 'Explanation content must contain 15 to 6000 non-space characters' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(p_steps) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_steps) not between 1 and 12 then
    raise exception 'Add between 1 and 12 explanation steps' using errcode = '22023';
  end if;

  select q.status into v_question_status
  from public.questions q
  where q.id = p_question_id
  for update;
  if not found then
    raise exception 'Question not found' using errcode = 'P0002';
  end if;
  if v_question_status not in ('open', 'answered') then
    raise exception 'This question is no longer accepting explanations' using errcode = '55000';
  end if;
  if exists (select 1 from public.questions q where q.id = p_question_id and q.author_id = v_actor) then
    raise exception 'Question owners cannot submit explanations to their own question' using errcode = '42501';
  end if;

  insert into public.explanations (question_id, author_id, content)
  values (p_question_id, v_actor, btrim(p_content))
  returning id into v_explanation_id;

  for v_step in
    select item.value
    from pg_catalog.jsonb_array_elements(p_steps) with ordinality as item(value, ordinal_number)
    order by item.ordinal_number
  loop
    if pg_catalog.jsonb_typeof(v_step) is distinct from 'object' then
      raise exception 'Each explanation step must be an object' using errcode = '22023';
    end if;
    v_step_number := v_step_number + 1;
    insert into public.explanation_steps (explanation_id, step_number, title, content)
    values (
      v_explanation_id,
      v_step_number,
      v_step ->> 'title',
      v_step ->> 'content'
    );
  end loop;

  return v_explanation_id;
end;
$$;

create function public.edit_explanation(
  p_explanation_id uuid,
  p_content text,
  p_steps jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_id uuid;
  v_author_id uuid;
  v_review_status text;
  v_selected boolean;
  v_step jsonb;
  v_step_number smallint := 0;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_role is distinct from 'student' then
    raise exception 'Only students can edit explanations' using errcode = '42501';
  end if;
  select e.question_id into v_question_id
  from public.explanations e where e.id = p_explanation_id;
  if not found then raise exception 'Explanation not found' using errcode = 'P0002'; end if;

  perform 1 from public.questions q where q.id = v_question_id for update;
  if not found then raise exception 'Question not found' using errcode = 'P0002'; end if;
  select e.author_id, e.ai_review_status, e.is_selected
    into v_author_id, v_review_status, v_selected
  from public.explanations e where e.id = p_explanation_id for update;
  if not found or v_author_id <> v_actor then
    raise exception 'You can edit only your own explanation' using errcode = '42501';
  end if;
  if v_selected or v_review_status not in ('pending', 'needs_improvement') then
    raise exception 'This explanation can no longer be edited' using errcode = '55000';
  end if;
  if exists (select 1 from public.votes v where v.explanation_id = p_explanation_id) then
    raise exception 'An explanation with helpful votes can no longer be edited' using errcode = '55000';
  end if;
  if char_length(btrim(coalesce(p_content, ''))) not between 15 and 6000
    or pg_catalog.jsonb_typeof(p_steps) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_steps) not between 1 and 12 then
    raise exception 'Provide explanation content and between 1 and 12 steps' using errcode = '22023';
  end if;

  update public.explanations e set content = btrim(p_content) where e.id = p_explanation_id;
  delete from public.explanation_steps s where s.explanation_id = p_explanation_id;
  for v_step in
    select item.value
    from pg_catalog.jsonb_array_elements(p_steps) with ordinality as item(value, ordinal_number)
    order by item.ordinal_number
  loop
    if pg_catalog.jsonb_typeof(v_step) is distinct from 'object' then
      raise exception 'Each explanation step must be an object' using errcode = '22023';
    end if;
    v_step_number := v_step_number + 1;
    insert into public.explanation_steps (explanation_id, step_number, title, content)
    values (p_explanation_id, v_step_number, v_step ->> 'title', v_step ->> 'content');
  end loop;
end;
$$;

create function public.accept_question_explanation(
  p_question_id uuid,
  p_explanation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_author uuid;
  v_question_status public.question_status;
  v_explanation_question uuid;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_role is distinct from 'student' then
    raise exception 'Only students can accept an explanation' using errcode = '42501';
  end if;
  select q.author_id, q.status into v_question_author, v_question_status
  from public.questions q where q.id = p_question_id for update;
  if not found or v_question_author <> v_actor then
    raise exception 'Only the question owner can accept an explanation' using errcode = '42501';
  end if;
  if v_question_status = 'closed' then
    raise exception 'A closed question cannot be solved through this action' using errcode = '55000';
  end if;
  select e.question_id into v_explanation_question
  from public.explanations e
  where e.id = p_explanation_id and e.question_id = p_question_id
  for update;
  if not found then
    raise exception 'Explanation does not belong to this question' using errcode = '22023';
  end if;

  update public.explanations e
    set is_selected = false
    where e.question_id = p_question_id and e.is_selected and e.id <> p_explanation_id;
  update public.explanations e set is_selected = true where e.id = p_explanation_id;
end;
$$;

create function public.delete_explanation(p_explanation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_id uuid;
  v_author_id uuid;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_role is null then
    raise exception 'A signed-in profile is required' using errcode = '42501';
  end if;
  select e.question_id into v_question_id
  from public.explanations e where e.id = p_explanation_id;
  if not found then raise exception 'Explanation not found' using errcode = 'P0002'; end if;

  perform 1 from public.questions q where q.id = v_question_id for update;
  if not found then raise exception 'Question not found' using errcode = 'P0002'; end if;
  select e.author_id, e.question_id into v_author_id, v_question_id
  from public.explanations e where e.id = p_explanation_id for update;
  if not found then raise exception 'Explanation no longer exists' using errcode = 'P0002'; end if;
  if v_role not in ('moderator', 'admin') and v_author_id <> v_actor then
    raise exception 'You can delete only your own explanation' using errcode = '42501';
  end if;
  delete from public.explanations e where e.id = p_explanation_id;
end;
$$;

-- The status trigger uses the same question-first order as all application RPCs.
create function public.sync_question_status_from_explanations()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_question_id uuid;
  v_status public.question_status;
  v_next_status public.question_status;
begin
  v_question_id := case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  select q.status into v_status from public.questions q where q.id = v_question_id for update;
  if not found or v_status = 'closed' then
    return null;
  end if;

  if exists (
    select 1 from public.explanations e where e.question_id = v_question_id and e.is_selected
  ) then
    v_next_status := 'solved';
  elsif exists (
    select 1 from public.explanations e where e.question_id = v_question_id
  ) then
    v_next_status := 'answered';
  else
    v_next_status := 'open';
  end if;

  update public.questions q
  set status = v_next_status, updated_at = now()
  where q.id = v_question_id and q.status is distinct from v_next_status;
  return null;
end;
$$;

create trigger phase3_sync_question_status
after insert or update or delete on public.explanations
for each row execute function public.sync_question_status_from_explanations();

-- Remove the old edit-trigger count reset. The vote ledger is authoritative;
-- content edits reset review/selection state but never touch helpful_count.
create or replace function public.reset_explanation_review_after_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.content is distinct from new.content
    or old.sketch_url is distinct from new.sketch_url
    or old.voice_url is distinct from new.voice_url then
    new.ai_review_status := 'pending';
    new.ai_quality_score := null;
    new.is_selected := false;
  end if;
  return new;
end;
$$;

create function public.adjust_explanation_helpful_count()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.explanations e
      set helpful_count = e.helpful_count + 1
      where e.id = new.explanation_id;
    return new;
  end if;
  -- During ON DELETE CASCADE, the parent explanation may already be gone.
  -- Its count is no longer observable; do not recreate/update a deleted row.
  if not exists (select 1 from public.explanations e where e.id = old.explanation_id) then
    return old;
  end if;
  update public.explanations e
    set helpful_count = e.helpful_count - 1
    where e.id = old.explanation_id;
  return old;
end;
$$;

create trigger phase3_adjust_helpful_count
after insert or delete on public.votes
for each row execute function public.adjust_explanation_helpful_count();

-- The trigger is installed before reconciliation. DDL locks serialize this brief
-- backfill with concurrent vote writes during migration.
update public.explanations e
set helpful_count = (
  select count(*)::integer from public.votes v where v.explanation_id = e.id
);

-- Reconcile existing non-closed question states to their current answer rows.
update public.questions q
set status = case
  when exists (
    select 1 from public.explanations e where e.question_id = q.id and e.is_selected
  ) then 'solved'::public.question_status
  when exists (select 1 from public.explanations e where e.question_id = q.id)
    then 'answered'::public.question_status
  else 'open'::public.question_status
end
where q.status <> 'closed';

-- Vote writes also use a question-first RPC. Its invoker trigger updates the
-- trusted count while running with the verified RPC owner's privileges.
create function public.toggle_helpful_vote(p_explanation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_question_id uuid;
  v_author_id uuid;
  v_voted boolean;
begin
  select p.role into v_role from public.profiles p where p.id = v_actor;
  if v_actor is null or v_role is distinct from 'student' then
    raise exception 'Only students can vote helpful' using errcode = '42501';
  end if;
  select e.question_id into v_question_id
  from public.explanations e where e.id = p_explanation_id;
  if not found then raise exception 'Explanation not found' using errcode = 'P0002'; end if;

  perform 1 from public.questions q where q.id = v_question_id for update;
  if not found then raise exception 'Question not found' using errcode = 'P0002'; end if;
  select e.author_id into v_author_id
  from public.explanations e
  where e.id = p_explanation_id and e.question_id = v_question_id
  for update;
  if not found then raise exception 'Explanation no longer exists' using errcode = 'P0002'; end if;
  if v_author_id = v_actor then
    raise exception 'You cannot vote for your own explanation' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.votes v
    where v.explanation_id = p_explanation_id and v.voter_id = v_actor
  ) into v_voted;
  if v_voted then
    delete from public.votes v
    where v.explanation_id = p_explanation_id and v.voter_id = v_actor;
    return false;
  end if;
  insert into public.votes (explanation_id, voter_id)
  values (p_explanation_id, v_actor);
  return true;
end;
$$;

revoke insert, update, delete on public.votes from public, anon, authenticated;
revoke insert (explanation_id, voter_id) on public.votes from public, anon, authenticated;

-- All API-visible explanation and vote mutations use narrowly granted RPCs.
revoke all on function public.get_student_summaries(uuid[]) from public, anon, authenticated;
revoke all on function public.get_my_helpful_votes(uuid[]) from public, anon, authenticated;
revoke all on function public.submit_explanation(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.edit_explanation(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.accept_question_explanation(uuid, uuid) from public, anon, authenticated;
revoke all on function public.delete_explanation(uuid) from public, anon, authenticated;
revoke all on function public.toggle_helpful_vote(uuid) from public, anon, authenticated;
grant execute on function public.get_student_summaries(uuid[]) to authenticated;
grant execute on function public.get_my_helpful_votes(uuid[]) to authenticated;
grant execute on function public.submit_explanation(uuid, text, jsonb) to authenticated;
grant execute on function public.edit_explanation(uuid, text, jsonb) to authenticated;
grant execute on function public.accept_question_explanation(uuid, uuid) to authenticated;
grant execute on function public.delete_explanation(uuid) to authenticated;
grant execute on function public.toggle_helpful_vote(uuid) to authenticated;

revoke execute on function public.derive_question_reward() from public, anon, authenticated;
revoke execute on function public.sync_question_status_from_explanations() from public, anon, authenticated;
revoke execute on function public.adjust_explanation_helpful_count() from public, anon, authenticated;
revoke execute on function public.reset_explanation_review_after_edit() from public, anon, authenticated;
revoke execute on function public.validate_question_topic_subject() from public, anon, authenticated;

commit;
