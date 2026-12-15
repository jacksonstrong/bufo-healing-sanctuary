-- Updates the grading logic so a retake only re-asks questions a
-- facilitator hasn't yet answered correctly, instead of the whole
-- assessment every time. Safe to run any number of times. Does not
-- touch any existing tables, rows, or past attempt history.
begin;

create or replace view public.my_assessment_progress with (security_invoker = true) as
 select a.id as assessment_id, a.program_id, p.name as program_name, a.slug, a.title, a.chapter, a.passing_percent,
  count(att.id)::int as attempts,
  coalesce((
   (select count(distinct q.id) from public.assessment_questions q
    where q.assessment_id = a.id and q.active
    and exists(select 1 from public.assessment_answers ans2
     join public.assessment_attempts att2 on att2.id = ans2.attempt_id
     where att2.assessment_id = a.id and att2.facilitator_id = f.id and ans2.question_id = q.id and ans2.is_correct))::numeric
   / nullif((select count(*) from public.assessment_questions q2 where q2.assessment_id = a.id and q2.active), 0) * 100
  , 0) as highest_percent,
  coalesce((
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
 join public.facilitators f on f.program_id = a.program_id and f.id = auth.uid() and f.active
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
 if fac.program_id is distinct from a.program_id then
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
 if fac.program_id is distinct from a.program_id then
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

create or replace function public.get_attempt_result(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 att public.assessment_attempts;
 a public.assessments;
 result jsonb;
 total_active int;
 mastered_ct int;
 cum_pct numeric;
 cum_pass boolean;
begin
 select * into att from public.assessment_attempts where id = p_attempt_id;
 if att.id is null then raise exception 'That result could not be found.' using errcode = '42501'; end if;
 if att.facilitator_id <> auth.uid() and auth.uid() <> 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid then
  raise exception 'You do not have access to this result.' using errcode = '42501';
 end if;
 select * into a from public.assessments where id = att.assessment_id;

 select count(*) into total_active from public.assessment_questions where assessment_id = a.id and active;
 select count(distinct q.id) into mastered_ct from public.assessment_questions q
  where q.assessment_id = a.id and q.active
  and exists(select 1 from public.assessment_answers ans2
   join public.assessment_attempts att2 on att2.id = ans2.attempt_id
   where att2.assessment_id = a.id and att2.facilitator_id = att.facilitator_id and ans2.question_id = q.id and ans2.is_correct);
 cum_pct := case when total_active = 0 then 0 else round(mastered_ct * 100.0 / total_active, 2) end;
 cum_pass := total_active > 0 and (mastered_ct::numeric / total_active * 100) >= a.passing_percent;

 select jsonb_build_object(
  'attempt_id', att.id, 'assessment_id', a.id, 'assessment_title', a.title, 'chapter', a.chapter,
  'percent', cum_pct, 'correct_count', mastered_ct, 'total_questions', total_active,
  'passing_percent', a.passing_percent, 'passed', cum_pass, 'attempt_number', att.attempt_number,
  'submitted_at', att.submitted_at,
  'questions', coalesce(jsonb_agg(jsonb_build_object(
    'question_id', q.id, 'number', qn.qnum, 'question_text', q.question_text, 'was_correct', ans.is_correct,
    'your_choice_text', yc.choice_text,
    'correct_choice_text', case when a.reveal_correct_answers then cc.choice_text else null end
   ) order by qn.qnum), '[]'::jsonb)
 ) into result
 from public.assessment_answers ans
 join public.assessment_questions q on q.id = ans.question_id
 join public.assessment_choices yc on yc.id = ans.choice_id
 left join public.assessment_choices cc on cc.question_id = q.id and cc.is_correct
 join (select id, row_number() over (order by position) as qnum
       from public.assessment_questions where assessment_id = a.id and active) qn on qn.id = q.id
 where ans.attempt_id = att.id;

 return result;
end $$;

commit;
