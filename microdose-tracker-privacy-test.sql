-- Run AFTER microdose-tracker-schema.sql in Supabase SQL editor.
-- Creates only synthetic test users and entries, then rolls back. Do not activate until it passes.
begin;
insert into auth.users(id) values
 ('d8fbd251-2d5e-4b78-a211-01f100000001'),('d8fbd251-2d5e-4b78-a211-01f100000002'),('d8fbd251-2d5e-4b78-a211-01f100000003');
insert into public.guest_members(id,active) values
 ('d8fbd251-2d5e-4b78-a211-01f100000001',true),('d8fbd251-2d5e-4b78-a211-01f100000002',true),
 ('d8fbd251-2d5e-4b78-a211-01f100000003',false);
do $$ begin
 if has_table_privilege('anon','public.microdose_entries','SELECT') or
    has_any_column_privilege('anon','public.microdose_entries','INSERT,UPDATE') or
    has_column_privilege('authenticated','public.microdose_entries','guest_id','INSERT,UPDATE') or
    has_table_privilege('authenticated','public.microdose_entries','DELETE') or
    has_function_privilege('anon','public.microdose_guest_name()','EXECUTE')
 then raise exception 'Unexpected journal permissions'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8fbd251-2d5e-4b78-a211-01f100000001',true);
insert into public.microdose_entries(id,status,participant_name,entry_date,day_type)
 values('d8fbd251-2d5e-4b78-a211-01f200000001','draft','Test Guest A',current_date,'rest'),
 ('d8fbd251-2d5e-4b78-a211-01f200000002','draft','Test Guest A',current_date,'rest');
update public.microdose_entries set intention='Synthetic test reflection',status='submitted'
 where id='d8fbd251-2d5e-4b78-a211-01f200000001';
do $$ begin
 if (select count(*) from public.microdose_entries where guest_id=auth.uid())<>2 then raise exception 'Guest cannot read own history'; end if;
 if not exists(select 1 from public.microdose_entries where id='d8fbd251-2d5e-4b78-a211-01f200000001' and submitted_at is not null) then raise exception 'Submission failed'; end if;
 update public.microdose_entries set intention='Must not change' where id='d8fbd251-2d5e-4b78-a211-01f200000001';
 if found then raise exception 'Submitted entry was editable'; end if;
 begin
  insert into public.microdose_entries(id,status) values('d8fbd251-2d5e-4b78-a211-01f200000003','submitted');
  raise exception 'Incomplete submission accepted';
 exception when check_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub','d8fbd251-2d5e-4b78-a211-01f100000002',true);
do $$ begin
 if exists(select 1 from public.microdose_entries where guest_id='d8fbd251-2d5e-4b78-a211-01f100000001') then raise exception 'Another guest can read records'; end if;
 update public.microdose_entries set intention='Cross-account modification' where id='d8fbd251-2d5e-4b78-a211-01f200000002';
 if found then raise exception 'Cross-account update'; end if;
 begin
  insert into public.microdose_entries(id,guest_id) values('d8fbd251-2d5e-4b78-a211-01f200000004','d8fbd251-2d5e-4b78-a211-01f100000001');
  raise exception 'Spoofed ownership allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','d8fbd251-2d5e-4b78-a211-01f100000003',true);
do $$ begin
 if exists(select 1 from public.microdose_entries) then raise exception 'Inactive guest reads entries'; end if;
 begin
  insert into public.microdose_entries(id) values('d8fbd251-2d5e-4b78-a211-01f200000005');
  raise exception 'Inactive guest inserted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.microdose_guest_name();
  raise exception 'Inactive guest can read approved name';
 exception when insufficient_privilege then null; end;
end $$;
-- Existing owner must be active for this review test. No real records are changed.
reset role;
do $$ begin
 if not exists(select 1 from public.facilitators where id='ee5f61fc-bb15-4da6-86fa-f0d45724f33a' and active) then raise exception 'Activate Marla as facilitator before testing review'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','ee5f61fc-bb15-4da6-86fa-f0d45724f33a',true);
do $$ begin
 if not exists(select 1 from public.microdose_entries where id='d8fbd251-2d5e-4b78-a211-01f200000001') then raise exception 'Marla cannot read submitted test entry'; end if;
 if exists(select 1 from public.microdose_entries where id='d8fbd251-2d5e-4b78-a211-01f200000002') then raise exception 'Marla can read another guest draft'; end if;
 update public.microdose_entries set intention='Must not change' where id in ('d8fbd251-2d5e-4b78-a211-01f200000001','d8fbd251-2d5e-4b78-a211-01f200000002');
 if found then raise exception 'Marla can edit another guest entry'; end if;
end $$;
reset role;
-- Revoke previously approved A and verify existing rows become inaccessible.
update public.guest_members set active=false where id='d8fbd251-2d5e-4b78-a211-01f100000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','d8fbd251-2d5e-4b78-a211-01f100000001',true);
do $$ begin
 if exists(select 1 from public.microdose_entries where guest_id=auth.uid()) then raise exception 'Revoked guest reads own records'; end if;
 update public.microdose_entries set intention='Must not change' where id='d8fbd251-2d5e-4b78-a211-01f200000002';
 if found then raise exception 'Revoked guest updated own draft'; end if;
end $$;
reset role;
rollback;
select 'PASS: journal ownership, drafts, submissions, Marla review, and revoked access' as result;
