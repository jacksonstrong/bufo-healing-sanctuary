-- Apply once in the existing sanctuary Supabase SQL editor, before merging the new portal code.
-- Requires guest-portal-schema.sql, portal-schema.sql, and access-admin-schema.sql.
-- No existing Jotform submissions are imported or changed.
begin;

create table public.microdose_entries (
 id uuid primary key,
 guest_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 status text not null default 'draft' check(status in ('draft','submitted')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 submitted_at timestamptz,
 participant_name text check(length(trim(participant_name)) between 1 and 200),
 entry_date date,
 day_type text check(day_type in ('dose','rest')),
 medicine text check(medicine in ('Iboga TA','Huachuma','Other')),
 medicine_other text check(length(medicine_other)<=200),
 amount_reported text check(length(amount_reported)<=120),
 dose_time time,
 notified_marla text check(notified_marla in ('yes','no','not_applicable')),
 pre_bp text check(length(pre_bp)<=40),
 pre_hr integer check(pre_hr between 1 and 300),
 sleep_quality integer check(sleep_quality between 1 and 10),
 mood integer check(mood between 1 and 10),
 energy integer check(energy between 1 and 10),
 stress integer check(stress between 1 and 10),
 health_changes text check(length(health_changes)<=4000),
 intention text check(length(intention)<=4000),
 observation_time time,
 post_bp text check(length(post_bp)<=40),
 post_hr integer check(post_hr between 1 and 300),
 physical text check(length(physical)<=4000),
 emotional text check(length(emotional)<=4000),
 mental text check(length(mental)<=4000),
 spiritual text check(length(spiritual)<=4000),
 challenges text check(length(challenges)<=4000),
 positive_changes text check(length(positive_changes)<=4000),
 unexpected_effects text check(length(unexpected_effects)<=4000),
 integration_actions text check(length(integration_actions)<=4000),
 self_insight text check(length(self_insight)<=4000),
 patterns text check(length(patterns)<=4000),
 discuss_next text check(length(discuss_next)<=4000),
 additional_notes text check(length(additional_notes)<=4000),
 constraint valid_submission check(status='draft' or (
  participant_name is not null and entry_date is not null and day_type is not null
  and (day_type='rest' or (medicine is not null and (medicine<>'Other' or nullif(trim(medicine_other),'') is not null)))
 )),
 constraint rest_day_excludes_dose check(day_type is distinct from 'rest' or (
  medicine is null and medicine_other is null and amount_reported is null and dose_time is null and notified_marla is null
 )),
 constraint submitted_timestamp check((status='submitted')=(submitted_at is not null))
);
create index microdose_guest_history on public.microdose_entries(guest_id,created_at desc,id desc);
create index microdose_review_history on public.microdose_entries(submitted_at desc,id desc) where status='submitted';

create function public.stamp_microdose_entry()
returns trigger language plpgsql set search_path='' as $$
begin
 new.updated_at=now();
 if new.status='submitted' then
  new.submitted_at=now();
 else
  new.submitted_at=null;
 end if;
 return new;
end $$;
revoke all on function public.stamp_microdose_entry() from public,anon,authenticated;
create trigger stamp_microdose_entry before insert or update on public.microdose_entries
 for each row execute function public.stamp_microdose_entry();

alter table public.microdose_entries enable row level security;
revoke all on public.microdose_entries from public,anon,authenticated;
grant select on public.microdose_entries to authenticated;
-- Ownership, timestamps and identifiers cannot be changed by a guest.
grant insert (id,status,participant_name,entry_date,day_type,medicine,medicine_other,amount_reported,dose_time,notified_marla,
 pre_bp,pre_hr,sleep_quality,mood,energy,stress,health_changes,intention,observation_time,post_bp,post_hr,
 physical,emotional,mental,spiritual,challenges,positive_changes,unexpected_effects,integration_actions,self_insight,patterns,discuss_next,additional_notes)
 on public.microdose_entries to authenticated;
grant update (status,participant_name,entry_date,day_type,medicine,medicine_other,amount_reported,dose_time,notified_marla,
 pre_bp,pre_hr,sleep_quality,mood,energy,stress,health_changes,intention,observation_time,post_bp,post_hr,
 physical,emotional,mental,spiritual,challenges,positive_changes,unexpected_effects,integration_actions,self_insight,patterns,discuss_next,additional_notes)
 on public.microdose_entries to authenticated;
-- A signed-in user must have current approval, exactly as on the guest portal.
create policy microdose_read_own on public.microdose_entries for select to authenticated
 using(guest_id=auth.uid() and (
  exists(select 1 from public.guest_members where id=auth.uid() and active)
  or exists(select 1 from public.facilitators where id=auth.uid() and active)));
create policy microdose_insert_own on public.microdose_entries for insert to authenticated
 with check(guest_id=auth.uid() and (
  exists(select 1 from public.guest_members where id=auth.uid() and active)
  or exists(select 1 from public.facilitators where id=auth.uid() and active)));
create policy microdose_update_own_draft on public.microdose_entries for update to authenticated
 using(status='draft' and guest_id=auth.uid() and (
  exists(select 1 from public.guest_members where id=auth.uid() and active)
  or exists(select 1 from public.facilitators where id=auth.uid() and active)))
 with check(guest_id=auth.uid() and (
  exists(select 1 from public.guest_members where id=auth.uid() and active)
  or exists(select 1 from public.facilitators where id=auth.uid() and active)));
-- Only Marla, the existing sanctuary owner, may read other guests' submitted journals.
-- She receives no write/delete permission over other guests, and cannot read their drafts.
create policy microdose_owner_review_submitted on public.microdose_entries for select to authenticated
 using(status='submitted' and auth.uid()='ee5f61fc-bb15-4da6-86fa-f0d45724f33a'::uuid
  and exists(select 1 from public.facilitators where id=auth.uid() and active));

-- Return just the approved name for the caller's own account. Never expose approval lists.
create function public.microdose_guest_name()
returns text language plpgsql security definer set search_path='' stable as $$
declare approved_name text;
begin
 if auth.uid() is null or not (
  exists(select 1 from public.guest_members where id=auth.uid() and active)
  or exists(select 1 from public.facilitators where id=auth.uid() and active)
 ) then raise exception 'Guest access is not active' using errcode='42501'; end if;
 select coalesce(d.name,f.name) into approved_name
 from auth.users u left join public.access_decisions d on d.email=lower(trim(u.email)) and d.access in ('guest','facilitator')
 left join public.facilitators f on f.id=u.id and f.active where u.id=auth.uid();
 return coalesce(approved_name,'');
end $$;
revoke all on function public.microdose_guest_name() from public,anon,authenticated;
grant execute on function public.microdose_guest_name() to authenticated;

commit;
