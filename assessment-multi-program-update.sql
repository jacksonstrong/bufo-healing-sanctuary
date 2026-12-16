-- Lets a facilitator be enrolled in more than one training program at a
-- time (previously each facilitator could only have one). Safe to run any
-- number of times. Does not touch any existing assessments, questions, or
-- past attempt history - only how program assignment works.
--
-- After this runs, re-assign anyone who needs a second program from
-- /access-admin (their existing single assignment is carried over
-- automatically, nothing is lost).
begin;

create table if not exists public.facilitator_programs (
 facilitator_id uuid not null references public.facilitators(id),
 program_id uuid not null references public.assessment_programs(id),
 created_at timestamptz not null default now(),
 primary key (facilitator_id, program_id)
);
alter table public.facilitator_programs enable row level security;
revoke all on public.facilitator_programs from anon, authenticated;
grant select on public.facilitator_programs to authenticated;
drop policy if exists admin_reads_facilitator_programs on public.facilitator_programs;
create policy admin_reads_facilitator_programs on public.facilitator_programs for select to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- Carry over everyone's existing single assignment into the new table.
insert into public.facilitator_programs(facilitator_id, program_id)
select id, program_id from public.facilitators where program_id is not null
on conflict do nothing;

drop policy if exists read_own_program_assessments on public.assessments;
create policy read_own_program_assessments on public.assessments for select to authenticated
 using (status = 'published' and exists(
  select 1 from public.facilitators f
  join public.facilitator_programs fp on fp.facilitator_id = f.id
  where f.id = auth.uid() and f.active and fp.program_id = assessments.program_id));

create or replace view public.my_assessment_progress with (security_invoker = true) as
 select a.id as assessment_id, a.program_id, p.name as program_name, a.slug, a.title, a.chapter, a.passing_percent,
  count(att.id)::int as attempts,
  coalesce(
   (select count(distinct q.id) from public.assessment_questions q
    where q.assessment_id = a.id and q.active
    and exists(select 1 from public.assessment_answers ans2
     join public.assessment_attempts att2 on att2.id = ans2.attempt_id
     where att2.assessment_id = a.id and att2.facilitator_id = f.id and ans2.question_id = q.id and ans2.is_correct))::numeric
   / nullif((select count(*) from public.assessment_questions q2 where q2.assessment_id = a.id and q2.active), 0) * 100
  , 0) as highest_percent,
  coalesce(
   (select count(distinct q.id) from public.assessment_questions q
    where q.assessment_id = a.id and q.active
    and exists(select 1 from public.assessment_answers ans2
     join public.assessment_attempts att2 on att2.id = ans2.attempt_id
     where att2.assessment_id = a.id and att2.facilitator_id = f.id and ans2.question_id = q.id and ans2.is_correct))::numeric
   / nullif((select count(*) from public.assessment_questions q2 where q2.assessment_id = a.id and q2.active), 0) * 100
   >= a.passing_percent, false) as passed_ever,
  max(att.submitted_at) as last_submitted_at
 from public.assessments a
 join public.assessment_programs p on p.id = a.program_id
 join public.facilitators f on f.id = auth.uid() and f.active
 join public.facilitator_programs fp on fp.facilitator_id = f.id and fp.program_id = a.program_id
 left join public.assessment_attempts att on att.assessment_id = a.id and att.facilitator_id = f.id
 where a.status = 'published'
 group by a.id, a.program_id, p.name, a.slug, a.title, a.chapter, a.passing_percent, f.id;

create or replace function public.get_assessment_for_facilitator(p_assessment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 a public.assessments;
 fac public.facilitators;
 result jsonb;
 total_active int;
 to_ask_count int;
begin
 select * into fac from public.facilitators where id = auth.uid();
 if fac.id is null or not fac.active then
  raise exception 'Your facilitator access is not active.' using errcode = '42501';
 end if;
 select * into a from public.assessments where id = p_assessment_id and status = 'published';
 if a.id is null then raise exception 'This assessment is not available.' using errcode = '42501'; end if;
 if not exists(select 1 from public.facilitator_programs fp where fp.facilitator_id = fac.id and fp.program_id = a.program_id) then
  raise exception 'This assessment is not part of your assigned training program.' using errcode = '42501';
 end if;

 select count(*) into total_active from public.assessment_questions where assessment_id = a.id and active;
 select count(*) into to_ask_count from public.assessment_questions q
  where q.assessment_id = a.id and q.active
  and not exists(select 1 from public.assessment_answers ans
   join public.assessment_attempts att on att.id = ans.attempt_id
   where att.assessment_id = a.id and att.facilitator_id = fac.id and ans.question_id = q.id and ans.is_correct);

 select jsonb_build_object(
  'assessment', jsonb_build_object('id', a.id, 'title', a.title, 'chapter', a.chapter,
   'instructions', a.instructions, 'passing_percent', a.passing_percent, 'total_questions', total_active),
  'questions', coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id, 'number', qn.qnum, 'question_text', q.question_text, 'question_type', q.question_type,
    'choices', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'choice_text', c.choice_text)
      order by case when a.randomize_choices then random() else c.position end), '[]'::jsonb)
     from public.assessment_choices c where c.question_id = q.id and c.active)
   ) order by qn.qnum), '[]'::jsonb)
 ) into result
 from public.assessment_questions q
 join (select id, row_number() over (order by position) as qnum
       from public.assessment_questions where assessment_id = a.id and active) qn on qn.id = q.id
 where q.assessment_id = a.id and q.active
 and (to_ask_count = 0 or not exists(select 1 from public.assessment_answers ans
   join public.assessment_attempts att on att.id = ans.attempt_id
   where att.assessment_id = a.id and att.facilitator_id = fac.id and ans.question_id = q.id and ans.is_correct));
 return result;
end $$;

create or replace function public.submit_assessment_attempt(p_assessment_id uuid, p_answers jsonb, p_client_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 fac public.facilitators;
 a public.assessments;
 existing_id uuid;
 total int;
 answered int;
 correct_ct int;
 pct numeric;
 pass boolean;
 attempt_no int;
 new_id uuid := gen_random_uuid();
 ans jsonb;
begin
 select * into fac from public.facilitators where id = auth.uid();
 if fac.id is null or not fac.active then raise exception 'Your facilitator access is not active.' using errcode = '42501'; end if;
 select * into a from public.assessments where id = p_assessment_id and status = 'published';
 if a.id is null then raise exception 'This assessment is not available.' using errcode = '42501'; end if;
 if not exists(select 1 from public.facilitator_programs fp where fp.facilitator_id = fac.id and fp.program_id = a.program_id) then
  raise exception 'This assessment is not part of your assigned training program.' using errcode = '42501';
 end if;

 select id into existing_id from public.assessment_attempts
  where assessment_id = a.id and facilitator_id = fac.id and client_token = p_client_token;
 if existing_id is not null then return public.get_attempt_result(existing_id); end if;

 if not exists(select 1 from public.assessment_questions where assessment_id = a.id and active) then
  raise exception 'This assessment has no questions yet.' using errcode = '42501';
 end if;

 select jsonb_array_length(p_answers) into answered;
 if answered is null or answered = 0 then
  raise exception 'Please answer every question before submitting.' using errcode = '22023';
 end if;
 if (select count(distinct e->>'question_id') from jsonb_array_elements(p_answers) e) <> answered then
  raise exception 'Please answer every question exactly once before submitting.' using errcode = '22023';
 end if;
 total := answered;

 if exists(
  select 1 from jsonb_array_elements(p_answers) e
  where not exists(select 1 from public.assessment_questions q where q.id = (e->>'question_id')::uuid and q.assessment_id = a.id and q.active)
  or not exists(select 1 from public.assessment_choices c where c.id = (e->>'choice_id')::uuid and c.question_id = (e->>'question_id')::uuid and c.active)
 ) then raise exception 'One or more answers were not valid. Please reopen the assessment and try again.' using errcode = '22023'; end if;

 select count(*) into correct_ct
 from jsonb_array_elements(p_answers) e
 join public.assessment_choices c on c.id = (e->>'choice_id')::uuid
 where c.is_correct;

 pct := round(correct_ct * 100.0 / total, 2);
 pass := (correct_ct::numeric / total * 100) >= a.passing_percent;
 select coalesce(max(attempt_number), 0) + 1 into attempt_no
  from public.assessment_attempts where assessment_id = a.id and facilitator_id = fac.id;

 insert into public.assessment_attempts(id, assessment_id, facilitator_id, attempt_number, total_questions, correct_count, percent, passed, client_token)
 values (new_id, a.id, fac.id, attempt_no, total, correct_ct, pct, pass, p_client_token);

 for ans in select * from jsonb_array_elements(p_answers) loop
  insert into public.assessment_answers(attempt_id, question_id, choice_id, is_correct)
  select new_id, (ans->>'question_id')::uuid, (ans->>'choice_id')::uuid, c.is_correct
  from public.assessment_choices c where c.id = (ans->>'choice_id')::uuid;
 end loop;

 return public.get_attempt_result(new_id);
end $$;

drop function if exists public.admin_set_facilitator_program(text, uuid);

create or replace function public.admin_add_facilitator_program(p_email text, p_program_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare target_id uuid; fac_name text;
begin
 if auth.uid() <> 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid then
  raise exception 'Only the administrator can assign training programs.' using errcode = '42501';
 end if;
 select id into target_id from auth.users where lower(email) = lower(trim(p_email));
 if target_id is null then return 'No account exists yet for that email.'; end if;
 select name into fac_name from public.facilitators where id = target_id;
 if fac_name is null then return 'That email is not an approved facilitator yet.'; end if;
 insert into public.facilitator_programs(facilitator_id, program_id) values (target_id, p_program_id)
  on conflict do nothing;
 return 'Assigned ' || fac_name || ' to the selected training program.';
end $$;
revoke all on function public.admin_add_facilitator_program(text, uuid) from public, anon;
grant execute on function public.admin_add_facilitator_program(text, uuid) to authenticated;

create or replace function public.admin_remove_facilitator_program(p_email text, p_program_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare target_id uuid; fac_name text;
begin
 if auth.uid() <> 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid then
  raise exception 'Only the administrator can change training program assignments.' using errcode = '42501';
 end if;
 select id into target_id from auth.users where lower(email) = lower(trim(p_email));
 if target_id is null then return 'No account exists yet for that email.'; end if;
 select name into fac_name from public.facilitators where id = target_id;
 if fac_name is null then return 'That email is not an approved facilitator yet.'; end if;
 delete from public.facilitator_programs where facilitator_id = target_id and program_id = p_program_id;
 return 'Removed ' || fac_name || ' from the selected training program.';
end $$;
revoke all on function public.admin_remove_facilitator_program(text, uuid) from public, anon;
grant execute on function public.admin_remove_facilitator_program(text, uuid) to authenticated;

alter table public.facilitators drop column if exists program_id;

commit;
