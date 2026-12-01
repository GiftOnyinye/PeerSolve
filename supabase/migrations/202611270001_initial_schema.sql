-- PeerSolve starter schema. Apply with `supabase db push` after linking a project.
create extension if not exists pgcrypto;

create type public.app_role as enum ('student', 'moderator', 'admin');
create type public.question_status as enum ('open', 'answered', 'solved', 'closed');

create table public.schools (
  id uuid primary key default gen_random_uuid(), name text not null, country text not null,
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected')),
  created_at timestamptz not null default now(), unique(name,country)
);
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (char_length(username) between 3 and 24), display_name text not null,
  avatar_url text, country text, school_id uuid references public.schools(id) on delete set null,
  academic_level text, preferred_subjects text[] not null default '{}', role public.app_role not null default 'student',
  xp integer not null default 0 check (xp >= 0), created_at timestamptz not null default now()
);
-- Provision public profiles from signup metadata; users never submit their own role or XP.
create function public.provision_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, username, display_name)
  values (new.id,
    coalesce(nullif(new.raw_user_meta_data->>'username',''), 'student_' || substr(new.id::text,1,8)),
    coalesce(nullif(new.raw_user_meta_data->>'display_name',''), 'Student'));
  return new;
end; $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.provision_profile();
create table public.subjects (id uuid primary key default gen_random_uuid(), name text not null unique, description text);
create table public.topics (id uuid primary key default gen_random_uuid(), subject_id uuid not null references public.subjects(id) on delete cascade, name text not null, unique(subject_id,name));
create table public.questions (
  id uuid primary key default gen_random_uuid(), author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 8 and 120), description text not null check (char_length(description) between 15 and 4000),
  image_urls text[] not null default '{}', subject_id uuid not null references public.subjects(id), topic_id uuid references public.topics(id),
  academic_level text, difficulty text not null check (difficulty in ('easy','medium','hard')), xp_reward integer not null check (xp_reward in (15,25,40)),
  status public.question_status not null default 'open', attempt text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.explanations (
  id uuid primary key default gen_random_uuid(), question_id uuid not null references public.questions(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade, content text not null check (char_length(content) between 15 and 6000),
  sketch_url text, voice_url text, ai_review_status text not null default 'pending' check (ai_review_status in ('pending','needs_improvement','approved','flagged')),
  ai_quality_score numeric(4,3) check (ai_quality_score between 0 and 1), helpful_count integer not null default 0 check (helpful_count >= 0),
  is_selected boolean not null default false, created_at timestamptz not null default now(), unique(question_id,author_id)
);
create table public.explanation_steps (
  id uuid primary key default gen_random_uuid(), explanation_id uuid not null references public.explanations(id) on delete cascade,
  step_number smallint not null check (step_number between 1 and 12), title text not null, content text not null, unique(explanation_id,step_number)
);
create table public.votes (id uuid primary key default gen_random_uuid(), explanation_id uuid not null references public.explanations(id) on delete cascade, voter_id uuid not null references public.profiles(id) on delete cascade, created_at timestamptz not null default now(), unique(explanation_id,voter_id));
create table public.follow_ups (id uuid primary key default gen_random_uuid(), question_id uuid not null references public.questions(id) on delete cascade, explanation_id uuid references public.explanations(id) on delete cascade, author_id uuid not null references public.profiles(id) on delete cascade, content text not null check (char_length(content) between 2 and 1500), created_at timestamptz not null default now());
create table public.badges (id uuid primary key default gen_random_uuid(), name text not null unique, description text not null, icon text not null, xp_requirement integer not null default 0 check (xp_requirement >= 0));
create table public.student_badges (id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id) on delete cascade, badge_id uuid not null references public.badges(id) on delete cascade, earned_at timestamptz not null default now(), unique(student_id,badge_id));
create table public.notifications (id uuid primary key default gen_random_uuid(), recipient_id uuid not null references public.profiles(id) on delete cascade, type text not null, message text not null, related_question_id uuid references public.questions(id) on delete set null, is_read boolean not null default false, created_at timestamptz not null default now());
create table public.xp_transactions (id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id) on delete cascade, amount integer not null, reason text not null, related_explanation_id uuid references public.explanations(id) on delete set null, created_at timestamptz not null default now());
create table public.moderation_reports (id uuid primary key default gen_random_uuid(), reporter_id uuid not null references public.profiles(id) on delete cascade, reported_user_id uuid references public.profiles(id) on delete set null, reported_content_type text not null, reported_content_id uuid not null, reason text not null check (char_length(reason) between 5 and 1000), status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')), created_at timestamptz not null default now());

create index questions_feed_idx on public.questions(status,created_at desc);
create index questions_subject_idx on public.questions(subject_id,status,created_at desc);
create index questions_author_idx on public.questions(author_id,created_at desc);
create index explanations_question_idx on public.explanations(question_id,created_at);
create index profiles_school_xp_idx on public.profiles(school_id,xp desc);
create index notifications_recipient_idx on public.notifications(recipient_id,is_read,created_at desc);

-- XP is written only by trusted server functions. Clients cannot write profiles.xp or XP ledger rows.
alter table public.profiles enable row level security;
alter table public.schools enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.questions enable row level security;
alter table public.explanations enable row level security;
alter table public.explanation_steps enable row level security;
alter table public.votes enable row level security;
alter table public.follow_ups enable row level security;
alter table public.badges enable row level security;
alter table public.student_badges enable row level security;
alter table public.notifications enable row level security;
alter table public.xp_transactions enable row level security;
alter table public.moderation_reports enable row level security;

create policy "profiles visible to signed-in students" on public.profiles for select to authenticated using (true);
create policy "students update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid() and role = 'student');
revoke update on public.profiles from authenticated;
grant update (username, display_name, avatar_url, country, school_id, academic_level, preferred_subjects) on public.profiles to authenticated;
create policy "schools are visible" on public.schools for select to authenticated using (true);
create policy "subjects are visible" on public.subjects for select to authenticated using (true);
create policy "topics are visible" on public.topics for select to authenticated using (true);
create policy "signed-in users read questions" on public.questions for select to authenticated using (true);
create policy "students post questions as themselves" on public.questions for insert to authenticated with check (author_id = auth.uid());
create policy "authors update their own questions" on public.questions for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "authors or moderators remove questions" on public.questions for delete to authenticated using (author_id = auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('moderator','admin')));
create policy "signed-in users read explanations" on public.explanations for select to authenticated using (true);
create policy "students submit explanations as themselves" on public.explanations for insert to authenticated with check (author_id = auth.uid());
create policy "authors or moderators update explanations" on public.explanations for update to authenticated using (author_id = auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('moderator','admin'))) with check (author_id = auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('moderator','admin')));
create policy "authors or moderators delete explanations" on public.explanations for delete to authenticated using (author_id = auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('moderator','admin')));
create policy "signed-in users read steps" on public.explanation_steps for select to authenticated using (true);
create policy "explanation authors manage steps" on public.explanation_steps for all to authenticated using (exists(select 1 from public.explanations e where e.id=explanation_id and e.author_id=auth.uid())) with check (exists(select 1 from public.explanations e where e.id=explanation_id and e.author_id=auth.uid()));
create policy "signed-in users read votes" on public.votes for select to authenticated using (true);
create policy "vote on another student's explanation" on public.votes for insert to authenticated with check (voter_id=auth.uid() and exists(select 1 from public.explanations e join public.questions q on q.id=e.question_id where e.id=explanation_id and e.author_id<>auth.uid() and q.author_id=auth.uid()));
create policy "students remove own vote" on public.votes for delete to authenticated using (voter_id=auth.uid());
create policy "participants read follow ups" on public.follow_ups for select to authenticated using (author_id=auth.uid() or exists(select 1 from public.questions q where q.id=question_id and q.author_id=auth.uid()) or exists(select 1 from public.explanations e where e.id=explanation_id and e.author_id=auth.uid()));
create policy "students add follow ups" on public.follow_ups for insert to authenticated with check (author_id=auth.uid());
create policy "badges are visible" on public.badges for select to authenticated using (true);
create policy "earned badges are visible" on public.student_badges for select to authenticated using (true);
create policy "notifications are private to recipient" on public.notifications for select to authenticated using (recipient_id=auth.uid());
create policy "recipient marks notifications read" on public.notifications for update to authenticated using (recipient_id=auth.uid()) with check (recipient_id=auth.uid());
create policy "XP ledger visible to owner" on public.xp_transactions for select to authenticated using (student_id=auth.uid());
create policy "students report content" on public.moderation_reports for insert to authenticated with check (reporter_id=auth.uid());
create policy "reporter or moderators review reports" on public.moderation_reports for select to authenticated using (reporter_id=auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('moderator','admin')));

-- Create a private media bucket through the Supabase dashboard or a separate storage migration.
-- Never ship the service-role key to the browser. Edge Functions should own moderation and XP awards.
