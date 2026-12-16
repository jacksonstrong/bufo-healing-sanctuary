-- Facilitator assessment & results system. Run once in the sanctuary's
-- Supabase SQL editor, after portal-schema.sql and access-admin-schema.sql.
-- Extends the existing database; does not touch guest/ceremony data.
--
-- After running this file:
-- 1. Enable the pg_net extension if the CREATE EXTENSION line below reports
--    it is not already available (Database > Extensions > pg_net). No cost.
-- 2. Pick a long random secret value. Run, once, with that value in both
--    places:
--      insert into public.app_config(key,value)
--      values ('assessment_webhook_secret','paste-a-long-random-value-here');
--    Then add the SAME value as a Vercel environment variable named
--    ASSESSMENT_EMAIL_SECRET on this project (Vercel > Settings >
--    Environment Variables), and redeploy.
-- 3. Make sure RESEND_API_KEY (already used by api/send-auth-email.js) is
--    also set in Vercel - the new email function reuses it.
begin;

create table public.assessment_programs (
 id uuid primary key default gen_random_uuid(),
 slug text not null unique check (slug ~ '^[a-z0-9-]{1,80}$'),
 name text not null check (length(trim(name)) between 1 and 200),
 created_at timestamptz not null default now()
);

-- A facilitator may be enrolled in more than one training program at a time.
create table public.facilitator_programs (
 facilitator_id uuid not null references public.facilitators(id),
 program_id uuid not null references public.assessment_programs(id),
 created_at timestamptz not null default now(),
 primary key (facilitator_id, program_id)
);

create table public.assessments (
 id uuid primary key default gen_random_uuid(),
 program_id uuid not null references public.assessment_programs(id),
 slug text not null check (slug ~ '^[a-z0-9-]{1,80}$'),
 title text not null check (length(trim(title)) between 1 and 200),
 chapter text check (chapter is null or length(chapter)<=100),
 instructions text not null default '' check (length(instructions)<=5000),
 passing_percent integer not null default 80 check (passing_percent between 1 and 100),
 randomize_choices boolean not null default false,
 reveal_correct_answers boolean not null default false,
 status text not null default 'draft' check (status in ('draft','published','archived')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(program_id, slug)
);

create table public.assessment_questions (
 id uuid primary key default gen_random_uuid(),
 assessment_id uuid not null references public.assessments(id),
 position integer not null check (position > 0),
 question_text text not null check (length(trim(question_text)) between 1 and 2000),
 question_type text not null default 'multiple_choice' check (question_type in ('multiple_choice','true_false')),
 points numeric not null default 1 check (points > 0),
 active boolean not null default true,
 created_at timestamptz not null default now()
);

create table public.assessment_choices (
 id uuid primary key default gen_random_uuid(),
 question_id uuid not null references public.assessment_questions(id),
 position integer not null check (position > 0),
 choice_text text not null check (length(trim(choice_text)) between 1 and 500),
 is_correct boolean not null default false,
 active boolean not null default true,
 created_at timestamptz not null default now()
);

create table public.assessment_attempts (
 id uuid primary key default gen_random_uuid(),
 assessment_id uuid not null references public.assessments(id),
 facilitator_id uuid not null references public.facilitators(id),
 attempt_number integer not null check (attempt_number > 0),
 total_questions integer not null check (total_questions > 0),
 correct_count integer not null check (correct_count >= 0),
 percent numeric not null,
 passed boolean not null,
 client_token uuid not null,
 submitted_at timestamptz not null default now(),
 unique(assessment_id, facilitator_id, client_token)
);

create table public.assessment_answers (
 id uuid primary key default gen_random_uuid(),
 attempt_id uuid not null references public.assessment_attempts(id),
 question_id uuid not null references public.assessment_questions(id),
 choice_id uuid not null references public.assessment_choices(id),
 is_correct boolean not null
);

-- Holds server-side secrets the database itself needs (currently just the
-- assessment email webhook secret). Never grant anon/authenticated access;
-- only a security-definer function (owned by the project owner, which
-- bypasses RLS) can read it, the same way other functions here already
-- read auth.users.
create table public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;

create index assessments_program on public.assessments(program_id, status);
create index questions_assessment on public.assessment_questions(assessment_id, position);
create index choices_question on public.assessment_choices(question_id, position);
create index attempts_facilitator on public.assessment_attempts(facilitator_id, assessment_id, submitted_at desc);
create index answers_attempt on public.assessment_answers(attempt_id);

alter table public.assessment_programs enable row level security;
alter table public.facilitator_programs enable row level security;
alter table public.assessments enable row level security;
alter table public.assessment_questions enable row level security;
alter table public.assessment_choices enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.assessment_answers enable row level security;

revoke all on public.assessment_programs, public.assessments, public.assessment_questions,
 public.assessment_choices, public.assessment_attempts, public.assessment_answers from anon, authenticated;

-- Programs: every signed-in facilitator can read program names (needed to
-- label things); only Marla can create or rename one.
grant select, insert, update on public.assessment_programs to authenticated;
create policy read_programs on public.assessment_programs for select to authenticated using (true);
create policy admin_manage_programs on public.assessment_programs for all to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid)
 with check (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- Facilitator-program enrollments: only Marla manages or reads these
-- directly (the admin facilitator roster embeds this table). Facilitators
-- never need direct access - every check against their own enrollment goes
-- through a security-definer function/view instead.
revoke all on public.facilitator_programs from anon, authenticated;
grant select on public.facilitator_programs to authenticated;
create policy admin_reads_facilitator_programs on public.facilitator_programs for select to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- Assessments: a facilitator may see only published assessments in a
-- program they are enrolled in. Marla can see and manage every assessment.
-- Never deleted (archive instead), so grant no delete at all.
grant select, insert, update on public.assessments to authenticated;
create policy read_own_program_assessments on public.assessments for select to authenticated
 using (status = 'published' and exists(
  select 1 from public.facilitators f
  join public.facilitator_programs fp on fp.facilitator_id = f.id
  where f.id = auth.uid() and f.active and fp.program_id = assessments.program_id));
create policy admin_manage_assessments on public.assessments for all to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid)
 with check (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- Questions and choices (the answer key): no grants to facilitators at all.
-- Facilitators only ever see question/choice text through
-- get_assessment_for_facilitator below, which never returns is_correct.
-- No delete grant anywhere, so a completed attempt's questions/choices can
-- never be removed out from under it; editing soft-deletes (active=false)
-- and inserts a fresh set instead.
grant select, insert, update on public.assessment_questions to authenticated;
grant select, insert, update on public.assessment_choices to authenticated;
create policy admin_manage_questions on public.assessment_questions for all to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid)
 with check (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);
create policy admin_manage_choices on public.assessment_choices for all to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid)
 with check (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- Attempts and answers: readable by their own facilitator or Marla. Written
-- only through submit_assessment_attempt (security definer), never by a
-- direct insert/update/delete from the browser.
grant select on public.assessment_attempts to authenticated;
grant select on public.assessment_answers to authenticated;
create policy own_or_admin_attempts on public.assessment_attempts for select to authenticated
 using (facilitator_id = auth.uid() or auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);
create policy own_or_admin_answers on public.assessment_answers for select to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid or exists(
  select 1 from public.assessment_attempts att where att.id = assessment_answers.attempt_id and att.facilitator_id = auth.uid()));

-- Let Marla see every facilitator (to label submissions by name in the
-- review and CSV export below). Program assignment itself goes through
-- admin_add_facilitator_program/admin_remove_facilitator_program further
-- down, since the admin UI only has a facilitator's email, never their
-- uuid. Facilitators still only ever see their own row.
create policy admin_reads_all_facilitators on public.facilitators for select to authenticated
 using (auth.uid() = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid);

-- A facilitator's own progress across every assessment in their program.
-- security_invoker is essential here: without it, this view would run as
-- its owner (which bypasses row security) and leak every facilitator's
-- scores to every other facilitator.
-- highest_percent and passed_ever are cumulative: a question counts once
-- it has ever been answered correctly in any attempt, since retakes only
-- re-ask previously-missed questions (see get_assessment_for_facilitator).
create view public.my_assessment_progress with (security_invoker = true) as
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
grant select on public.my_assessment_progress to authenticated;

-- Flattened attempt listing for Marla's submissions review and CSV export.
-- Also usable by a facilitator to list their own attempt history, since the
-- underlying assessment_attempts policy (own row or admin) still applies.
create view public.assessment_attempt_details with (security_invoker = true) as
 select att.id as attempt_id, att.assessment_id, att.facilitator_id, att.attempt_number, att.total_questions,
  att.correct_count, att.percent, att.passed, att.submitted_at,
  a.title as assessment_title, a.chapter, a.passing_percent, p.name as program_name, f.name as facilitator_name
 from public.assessment_attempts att
 join public.assessments a on a.id = att.assessment_id
 join public.assessment_programs p on p.id = a.program_id
 join public.facilitators f on f.id = att.facilitator_id;
grant select on public.assessment_attempt_details to authenticated;

-- Returns one published assessment's questions and choices for the signed
-- in facilitator to take. Never includes is_correct. On a retake, only
-- returns questions the facilitator has never answered correctly yet; if
-- every question has already been answered correctly (nothing left to
-- retake), falls back to the full set so a review/re-take still works.
create function public.get_assessment_for_facilitator(p_assessment_id uuid)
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
revoke all on function public.get_assessment_for_facilitator(uuid) from public, anon;
grant execute on function public.get_assessment_for_facilitator(uuid) to authenticated;

-- Grades one submission on the server, saves it, and returns the result.
-- Resubmitting the same client_token (a page-reload or double click) is
-- safe: it returns the already-saved result instead of grading twice.
create function public.submit_assessment_attempt(p_assessment_id uuid, p_answers jsonb, p_client_token uuid)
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

 -- total is however many questions were actually presented in this attempt
 -- (the full set on a first attempt, or just the previously-missed ones on
 -- a retake) -- not necessarily every question in the assessment.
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
revoke all on function public.submit_assessment_attempt(uuid, jsonb, uuid) from public, anon;
grant execute on function public.submit_assessment_attempt(uuid, jsonb, uuid) to authenticated;

-- Rebuilds the results view for one past attempt (used right after
-- submitting, and again later from attempt history). Only the facilitator
-- who took it, or Marla, can call this for a given attempt.
-- percent/correct_count/total_questions/passed reflect the facilitator's
-- CUMULATIVE standing on this assessment (every question ever answered
-- correctly, across every attempt), not just this one attempt's own small
-- subset -- that's what "Passed" vs "Retake Required" should be judged
-- against. Each listed question's "number" is its stable position among
-- every active question in the assessment, so it stays correct even when
-- this attempt only covers a handful of previously-missed questions.
create function public.get_attempt_result(p_attempt_id uuid)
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
revoke all on function public.get_attempt_result(uuid) from public, anon;
grant execute on function public.get_attempt_result(uuid) to authenticated;

-- Admin-only: replaces an assessment's question set in one transaction.
-- Never deletes a question/choice row, so an older attempt's answers
-- always still point at real rows with their original text intact.
create function public.admin_save_assessment_questions(p_assessment_id uuid, p_questions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 qitem jsonb; citem jsonb; new_qid uuid; qpos int := 0; cpos int; correct_ct int; total_q int := 0;
begin
 if auth.uid() <> 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid then
  raise exception 'Only the administrator can edit assessment questions.' using errcode = '42501';
 end if;
 if not exists(select 1 from public.assessments where id = p_assessment_id) then
  raise exception 'Assessment not found.' using errcode = '22023';
 end if;
 if jsonb_array_length(p_questions) = 0 then
  raise exception 'Add at least one question before saving.' using errcode = '22023';
 end if;

 for qitem in select * from jsonb_array_elements(p_questions) loop
  if coalesce(jsonb_array_length(qitem->'choices'), 0) < 2 then
   raise exception 'Each question needs at least two answer choices.' using errcode = '22023';
  end if;
  select count(*) into correct_ct from jsonb_array_elements(qitem->'choices') c where (c->>'is_correct')::boolean;
  if correct_ct <> 1 then
   raise exception 'Each question must have exactly one correct answer.' using errcode = '22023';
  end if;
 end loop;

 update public.assessment_questions set active = false where assessment_id = p_assessment_id and active;
 update public.assessment_choices set active = false
  where active and question_id in (select id from public.assessment_questions where assessment_id = p_assessment_id);

 for qitem in select * from jsonb_array_elements(p_questions) loop
  qpos := qpos + 1; total_q := total_q + 1;
  insert into public.assessment_questions(assessment_id, position, question_text, question_type, points)
  values (p_assessment_id, qpos, trim(qitem->>'question_text'), coalesce(qitem->>'question_type', 'multiple_choice'), coalesce((qitem->>'points')::numeric, 1))
  returning id into new_qid;
  cpos := 0;
  for citem in select * from jsonb_array_elements(qitem->'choices') loop
   cpos := cpos + 1;
   insert into public.assessment_choices(question_id, position, choice_text, is_correct)
   values (new_qid, cpos, trim(citem->>'choice_text'), coalesce((citem->>'is_correct')::boolean, false));
  end loop;
 end loop;

 update public.assessments set updated_at = now() where id = p_assessment_id;
 return jsonb_build_object('question_count', total_q);
end $$;
revoke all on function public.admin_save_assessment_questions(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_assessment_questions(uuid, jsonb) to authenticated;

-- Admin-only: copies an assessment's current questions/choices into a new
-- draft assessment so Marla doesn't have to retype a similar chapter test.
create function public.admin_duplicate_assessment(p_assessment_id uuid, p_new_title text, p_new_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
 src public.assessments; new_id uuid; q record; new_qid uuid;
begin
 if auth.uid() <> 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid then
  raise exception 'Only the administrator can duplicate assessments.' using errcode = '42501';
 end if;
 select * into src from public.assessments where id = p_assessment_id;
 if src.id is null then raise exception 'Assessment not found.' using errcode = '22023'; end if;

 insert into public.assessments(program_id, slug, title, chapter, instructions, passing_percent, randomize_choices, reveal_correct_answers, status)
 values (src.program_id, p_new_slug, p_new_title, src.chapter, src.instructions, src.passing_percent, src.randomize_choices, src.reveal_correct_answers, 'draft')
 returning id into new_id;

 for q in select * from public.assessment_questions where assessment_id = src.id and active order by position loop
  insert into public.assessment_questions(assessment_id, position, question_text, question_type, points)
  values (new_id, q.position, q.question_text, q.question_type, q.points) returning id into new_qid;
  insert into public.assessment_choices(question_id, position, choice_text, is_correct)
  select new_qid, position, choice_text, is_correct from public.assessment_choices where question_id = q.id and active order by position;
 end loop;

 return new_id;
end $$;
revoke all on function public.admin_duplicate_assessment(uuid, text, text) from public, anon;
grant execute on function public.admin_duplicate_assessment(uuid, text, text) to authenticated;

-- Admin-only: looks a facilitator up by email (the admin UI never has their
-- uuid) and enrolls them in one more training program, alongside any they
-- are already in.
create function public.admin_add_facilitator_program(p_email text, p_program_id uuid)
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

-- Admin-only: the reverse of the above - removes one enrollment without
-- touching any others the facilitator has.
create function public.admin_remove_facilitator_program(p_email text, p_program_id uuid)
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

-- Fires once per saved attempt. Looks up the facilitator's email itself
-- (the same trick apply_sanctuary_access already uses for auth.users) and
-- hands everything to the Vercel email function. Any failure here is
-- swallowed so a slow or failing email can never undo a saved result.
create extension if not exists pg_net;

create function public.notify_assessment_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
 fac_name text; fac_email text; a public.assessments; p public.assessment_programs; secret text;
begin
 select name into fac_name from public.facilitators where id = new.facilitator_id;
 select email into fac_email from auth.users where id = new.facilitator_id;
 select * into a from public.assessments where id = new.assessment_id;
 select * into p from public.assessment_programs where id = a.program_id;
 select value into secret from public.app_config where key = 'assessment_webhook_secret';
 if secret is null or fac_email is null then return new; end if;
 perform net.http_post(
  url := 'https://bufohealingsanctuary.com/api/send-assessment-email',
  headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret),
  body := jsonb_build_object(
   'facilitator_name', fac_name, 'facilitator_email', fac_email, 'program_name', p.name,
   'assessment_title', a.title, 'chapter', a.chapter, 'percent', new.percent,
   'correct_count', new.correct_count, 'total_questions', new.total_questions,
   'passing_percent', a.passing_percent, 'passed', new.passed, 'attempt_number', new.attempt_number,
   'submitted_at', new.submitted_at
  )
 );
 return new;
exception when others then return new;
end $$;
create trigger assessment_attempt_notify after insert on public.assessment_attempts
 for each row execute function public.notify_assessment_attempt();

commit;
