\set ON_ERROR_STOP on
\if :{?disposable_project_confirmation}
\else
  \echo 'Missing disposable-project confirmation.'
  \quit 2
\endif
\if :{?student_b_id}
\else
  \echo 'Missing Student B UUID.'
  \quit 2
\endif
\if :{?question_a_id}
\else
  \echo 'Missing disposable question UUID.'
  \quit 2
\endif
begin;
select set_config('peersolve.test.confirmation', :'disposable_project_confirmation', true);
select set_config('peersolve.test.student_b_id', :'student_b_id', true);
select set_config('peersolve.test.question_a_id', :'question_a_id', true);
do $$
begin
  if current_database() <> 'peersolve_local' or current_user <> 'postgres'
    or current_setting('peersolve.test.confirmation') <> 'I CONFIRM THIS IS DISPOSABLE'
    or to_regclass('public.peersolve_disposable_test_marker') is null
    or not exists (select 1 from public.peersolve_disposable_test_marker where marker = 'PeerSolve disposable security test project') then
    raise exception 'Refusing concurrency test: local disposable database checks failed';
  end if;
  if not exists (select 1 from public.profiles p where p.id = current_setting('peersolve.test.student_b_id')::uuid and p.role = 'student')
    or not exists (select 1 from public.questions q where q.id = current_setting('peersolve.test.question_a_id')::uuid and q.author_id <> current_setting('peersolve.test.student_b_id')::uuid)
    or exists (select 1 from public.explanations e where e.question_id = current_setting('peersolve.test.question_a_id')::uuid and e.author_id = current_setting('peersolve.test.student_b_id')::uuid) then
    raise exception 'Concurrency fixture must be an unsubmitted question owned by another student';
  end if;
end;
$$;
set local row_security = on;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('peersolve.test.student_b_id'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('peersolve.test.student_b_id'), 'role', 'authenticated')::text, true);
select public.submit_explanation(
  current_setting('peersolve.test.question_a_id')::uuid,
  'Concurrent explanation from session B with sufficient explanation detail.',
  jsonb_build_array(jsonb_build_object('title', 'Session B step', 'content', 'This call must wait for session A and then acquire the question lock.'))
);
do $$
begin
  if (select count(*) from public.explanations e where e.question_id = current_setting('peersolve.test.question_a_id')::uuid and e.author_id = auth.uid()) <> 1 then
    raise exception 'Session B did not observe exactly one serialized explanation';
  end if;
  if (select status from public.questions where id = current_setting('peersolve.test.question_a_id')::uuid) <> 'answered' then
    raise exception 'Session B did not observe the synchronized answered status';
  end if;
end;
$$;
reset role;
rollback;
\echo 'Session B serialized after session A; its transaction was rolled back.'
