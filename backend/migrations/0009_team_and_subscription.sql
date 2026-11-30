-- 0009_team_and_subscription.sql
-- Fase 5: team og abonnement.
--  * Nye roller: «uploader» (laster opp bilag, ser ikke regnskapet) og «auditor» (revisor: lesetilgang
--    med utløpsdato). Medlemskap kan ha utløpsdato; utløpt medlemskap gir ingen tilgang.
--  * Invitasjoner med engangslenke. Bare tokenets hash lagres. Den inviterte må være logget inn med
--    samme e-postadresse som invitasjonen ble sendt til.
--  * Abonnement per selskap med prøveperiode, uavhengig av betalingsløsning.

-- ---------------------------------------------------------------------------
-- Roller og medlemskap
-- ---------------------------------------------------------------------------
alter table bokbuzz.company_members drop constraint company_members_role_check;
alter table bokbuzz.company_members
  add constraint company_members_role_check
    check (role in ('owner', 'accountant', 'uploader', 'reader', 'auditor', 'support')),
  add column email      text check (email is null or length(email) <= 254),
  add column expires_at timestamptz,
  add column invited_by uuid;

create or replace function bokbuzz.my_company_ids() returns setof uuid
language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select company_id from bokbuzz.company_members
   where user_id = bokbuzz.current_user_id() and (expires_at is null or expires_at > now())
$$;

-- Et selskap skal alltid ha minst én eier.
create function bokbuzz.guard_last_owner() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner' or new.expires_at is not null)
     and not exists (select 1 from bokbuzz.company_members
                      where company_id = old.company_id and role = 'owner' and user_id <> old.user_id
                        and expires_at is null) then
    raise exception 'Selskapet må ha minst én eier' using errcode = 'P0001', hint = 'last_owner';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger company_members_last_owner before update or delete on bokbuzz.company_members
  for each row execute function bokbuzz.guard_last_owner();

grant update (role, expires_at, email), delete on bokbuzz.company_members to bokbuzz_app;

-- ---------------------------------------------------------------------------
-- Invitasjoner
-- ---------------------------------------------------------------------------
create table bokbuzz.invitations (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references bokbuzz.companies(id),
  email             text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  role              text not null check (role in ('owner', 'accountant', 'uploader', 'reader', 'auditor')),
  access_expires_at timestamptz,
  token_hash        text not null unique,
  invited_by        uuid not null,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  accepted_at       timestamptz,
  accepted_by       uuid,
  revoked_at        timestamptz,
  check (role <> 'auditor' or access_expires_at is not null)
);
create index invitations_company on bokbuzz.invitations (company_id, created_at desc);

grant select on bokbuzz.invitations to bokbuzz_app, bokbuzz_worker;
grant insert on bokbuzz.invitations to bokbuzz_app;
grant update (revoked_at) on bokbuzz.invitations to bokbuzz_app;
alter table bokbuzz.invitations enable row level security;
create policy app_tenant on bokbuzz.invitations for all to bokbuzz_app
  using (company_id in (select bokbuzz.my_company_ids()))
  with check (company_id in (select bokbuzz.my_company_ids()));
create policy worker_all on bokbuzz.invitations for all to bokbuzz_worker using (true) with check (true);

-- Den inviterte er ikke medlem ennå og ser derfor ikke invitasjonen gjennom RLS. Disse to funksjonene
-- slår opp på tokenets hash og sjekker alt selv.
create function bokbuzz.invitation_preview(p_token_hash text)
returns table (company_name text, role text, email text, status text)
language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select c.name, i.role, i.email,
         case when i.revoked_at is not null then 'revoked'
              when i.accepted_at is not null then 'accepted'
              when i.expires_at < now() then 'expired'
              else 'open' end
    from bokbuzz.invitations i join bokbuzz.companies c on c.id = i.company_id
   where i.token_hash = p_token_hash
$$;

create function bokbuzz.accept_invitation(p_token_hash text, p_email text) returns uuid
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  inv bokbuzz.invitations;
begin
  if uid is null then
    raise exception 'Ingen innlogget bruker' using errcode = '42501';
  end if;
  select * into inv from bokbuzz.invitations where token_hash = p_token_hash for update;
  if not found then
    raise exception 'Invitasjonen finnes ikke' using errcode = 'P0001', hint = 'invitation_not_found';
  end if;
  if inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at < now() then
    raise exception 'Invitasjonen er brukt, trukket tilbake eller utløpt' using errcode = 'P0001',
      hint = 'invitation_closed';
  end if;
  if p_email is null or lower(p_email) <> lower(inv.email) then
    raise exception 'Invitasjonen gjelder en annen e-postadresse' using errcode = 'P0001',
      hint = 'invitation_email_mismatch';
  end if;
  if exists (select 1 from bokbuzz.company_members where company_id = inv.company_id and user_id = uid) then
    raise exception 'Du er allerede medlem av selskapet' using errcode = 'P0001', hint = 'already_member';
  end if;
  insert into bokbuzz.company_members (company_id, user_id, role, email, expires_at, invited_by)
  values (inv.company_id, uid, inv.role, lower(p_email), inv.access_expires_at, inv.invited_by);
  update bokbuzz.invitations set accepted_at = now(), accepted_by = uid where id = inv.id;
  insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
  values (inv.company_id, uid, 'member.joined', 'invitation', inv.id::text,
          jsonb_build_object('role', inv.role, 'invited_by', inv.invited_by,
                             'access_expires_at', inv.access_expires_at));
  return inv.company_id;
end $$;

revoke all on function bokbuzz.invitation_preview(text), bokbuzz.accept_invitation(text, text) from public;
grant execute on function bokbuzz.invitation_preview(text), bokbuzz.accept_invitation(text, text)
  to bokbuzz_app;

-- ---------------------------------------------------------------------------
-- Abonnement
-- ---------------------------------------------------------------------------
create table bokbuzz.subscriptions (
  company_id               uuid primary key references bokbuzz.companies(id),
  plan                     text not null default 'standard',
  status                   text not null default 'trialing'
                           check (status in ('trialing', 'active', 'past_due', 'cancelled')),
  trial_ends_at            timestamptz,
  current_period_end       timestamptz,
  provider                 text check (provider in ('stripe', 'vipps')),
  provider_customer_id     text,
  provider_subscription_id text,
  updated_at               timestamptz not null default now()
);

grant select on bokbuzz.subscriptions to bokbuzz_app, bokbuzz_worker;
alter table bokbuzz.subscriptions enable row level security;
create policy app_tenant on bokbuzz.subscriptions for all to bokbuzz_app
  using (company_id in (select bokbuzz.my_company_ids()))
  with check (company_id in (select bokbuzz.my_company_ids()));
create policy worker_all on bokbuzz.subscriptions for all to bokbuzz_worker using (true) with check (true);
grant update (status, plan, current_period_end, provider, provider_customer_id, provider_subscription_id,
              updated_at) on bokbuzz.subscriptions to bokbuzz_worker;

-- Nye selskaper får 30 dagers prøveperiode automatisk; eksisterende selskaper får den fra i dag.
create function bokbuzz.start_trial() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
begin
  insert into bokbuzz.subscriptions (company_id, trial_ends_at) values (new.id, now() + interval '30 days')
  on conflict do nothing;
  return new;
end $$;
create trigger companies_start_trial after insert on bokbuzz.companies
  for each row execute function bokbuzz.start_trial();

insert into bokbuzz.subscriptions (company_id, trial_ends_at)
select id, now() + interval '30 days' from bokbuzz.companies
on conflict do nothing;

do $$
declare t text;
begin
  foreach t in array array['invitations', 'subscriptions'] loop
    if exists (select from pg_roles where rolname = 'anon') then
      execute format('revoke all on bokbuzz.%I from anon', t);
    end if;
    if exists (select from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on bokbuzz.%I from authenticated', t);
    end if;
  end loop;
end $$;
