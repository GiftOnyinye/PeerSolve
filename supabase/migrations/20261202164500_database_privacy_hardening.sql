begin;

-- Refuse to create a case-insensitive unique index if existing accounts collide.
-- No existing usernames are renamed by this migration.
do $username_preflight$
declare
  v_collisions text;
begin
  select pg_catalog.string_agg(
    pg_catalog.format('%s: %s', collision.normalized_username, collision.members),
    '; ' order by collision.normalized_username
  )
  into v_collisions
  from (
    select pg_catalog.lower(pg_catalog.btrim(p.username)) as normalized_username,
      pg_catalog.string_agg(
        pg_catalog.format('%s (%s)', p.username, p.id),
        ', ' order by p.username, p.id
      ) as members
    from public.profiles p
    group by pg_catalog.lower(pg_catalog.btrim(p.username))
    having count(*) > 1
  ) as collision;

  if v_collisions is not null then
    raise exception 'Case-insensitive username collisions must be resolved before this migration: %', v_collisions
      using errcode = '23505',
        hint = 'Resolve these usernames with their owners, then apply this forward migration again.';
  end if;
end;
$username_preflight$;

-- Current Supabase defaults grant extra table privileges that do not obey RLS.
-- Students and anonymous callers need none of TRUNCATE, REFERENCES, TRIGGER,
-- or MAINTAIN on application tables.
revoke maintain, references, trigger, truncate on table
  public.badges,
  public.explanation_steps,
  public.explanations,
  public.follow_ups,
  public.moderation_reports,
  public.notifications,
  public.profiles,
  public.questions,
  public.schools,
  public.student_badges,
  public.subjects,
  public.topics,
  public.votes,
  public.xp_transactions
from public, anon, authenticated;

-- Anonymous API access has no product use: AuthGate signs in/up before any
-- application table query. Revoke the default table grants for all app tables.
revoke all privileges on table
  public.badges,
  public.explanation_steps,
  public.explanations,
  public.follow_ups,
  public.moderation_reports,
  public.notifications,
  public.profiles,
  public.questions,
  public.schools,
  public.student_badges,
  public.subjects,
  public.topics,
  public.votes,
  public.xp_transactions
from anon;

-- New public tables created by the migration role must receive deliberate grants.
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;

-- Follow-ups have no frontend workflow or settled participation contract. Keep
-- existing rows readable to their current participants, but disable all client
-- writes until a separately reviewed RPC and UX are implemented.
drop policy if exists "students add follow ups" on public.follow_ups;
revoke all privileges on table public.follow_ups from public, anon, authenticated;
revoke insert (question_id, explanation_id, author_id, content),
  update (question_id, explanation_id, author_id, content)
  on public.follow_ups from public, anon, authenticated;
grant select on table public.follow_ups to authenticated;

-- Student badge associations are private. No public badge-profile view exists.
drop policy if exists "earned badges are visible" on public.student_badges;
create policy "students read their own earned badges"
  on public.student_badges for select to authenticated
  using (student_id = (select auth.uid()));
revoke all privileges on table public.student_badges from public, anon, authenticated;
grant select on table public.student_badges to authenticated;

-- Retain the existing moderator/admin capability, but prevent question authors
-- and all anonymous clients from invoking cascading question deletion.
drop policy if exists "authors or moderators remove questions" on public.questions;
create policy "moderators and admins remove questions"
  on public.questions for delete to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role in ('moderator', 'admin')
  ));
revoke delete on table public.questions from public, anon, authenticated;
grant delete on table public.questions to authenticated;

-- Normalize every signup-provisioned username. The trigger below also covers
-- onboarding and direct authenticated profile updates.
create or replace function public.provision_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles(id, username, display_name)
  values (
    new.id,
    pg_catalog.lower(coalesce(
      nullif(pg_catalog.btrim(new.raw_user_meta_data->>'username'), ''),
      'student_' || pg_catalog.substr(new.id::text, 1, 8)
    )),
    coalesce(
      nullif(new.raw_user_meta_data->>'display_name', ''),
      'Student'
    )
  );
  return new;
end;
$$;

create function public.normalize_profile_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.username := pg_catalog.lower(pg_catalog.btrim(new.username));
  if new.username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Username must contain 3 to 24 letters, numbers, or underscores'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger profiles_normalize_username_before_write
  before insert or update of username on public.profiles
  for each row execute function public.normalize_profile_username();

create unique index profiles_username_case_insensitive_uidx
  on public.profiles (pg_catalog.lower(pg_catalog.btrim(username)));

revoke all on function public.normalize_profile_username() from public, anon, authenticated;
revoke all on function public.provision_profile() from public, anon, authenticated;

commit;
