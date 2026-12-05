-- A question owner may accept a peer's explanation, but not their own.
-- Keep the existing question-first lock order and the RPC's prior guards.
begin;

create or replace function public.accept_question_explanation(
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
  v_explanation_author uuid;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = v_actor;

  if v_actor is null or v_role is distinct from 'student' then
    raise exception 'Only students can accept an explanation' using errcode = '42501';
  end if;

  -- Lock the question before its explanation, matching the workflow's lock order.
  select q.author_id, q.status
    into v_question_author, v_question_status
  from public.questions q
  where q.id = p_question_id
  for update;

  if not found or v_question_author <> v_actor then
    raise exception 'Only the question owner can accept an explanation' using errcode = '42501';
  end if;

  if v_question_status = 'closed' then
    raise exception 'A closed question cannot be solved through this action' using errcode = '55000';
  end if;

  select e.author_id
    into v_explanation_author
  from public.explanations e
  where e.id = p_explanation_id
    and e.question_id = p_question_id
  for update;

  if not found then
    raise exception 'Explanation does not belong to this question' using errcode = '22023';
  end if;

  if v_explanation_author = v_question_author then
    raise exception 'A question owner cannot accept their own explanation' using errcode = '42501';
  end if;

  update public.explanations e
  set is_selected = false
  where e.question_id = p_question_id
    and e.is_selected
    and e.id <> p_explanation_id;

  update public.explanations e
  set is_selected = true
  where e.id = p_explanation_id;
end;
$$;

-- Reassert the existing narrow RPC execution boundary.
revoke all on function public.accept_question_explanation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accept_question_explanation(uuid, uuid) to authenticated;

commit;
