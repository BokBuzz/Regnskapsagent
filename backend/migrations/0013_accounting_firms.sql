-- 0013_accounting_firms.sql
-- Fase 8: regnskapskontor.
--  * Et regnskapskontor (firm) har ansatte (admin eller ansatt) og kunder (selskaper).
--  * Alle ansatte i kontoret får rollen regnskapsfører i alle kontorets kunder. Tilgangen lagres som vanlige
--    medlemskap merket med kontoret (company_members.via_firm), så all eksisterende tilgangskontroll (RLS,
--    roller) gjelder uendret. Medlemskapene legges til og fjernes bare av funksjonene her.
--  * Kontorer opprettes av Bokbuzz (admin_create_firm, kjøres av databaseeier), som lager en
--    admin-invitasjon. Admin inviterer selv flere ansatte.
--  * Kontoret oppretter kunder (create_client_company) uten eier. Kunden inviteres etterpå som eier eller
--    opplaster. Eieren kan avslutte samarbeidet (end_firm_client), og da forsvinner kontorets tilgang.

create table bokbuzz.firms (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 200),
  orgnr      text check (orgnr is null or orgnr ~ '^[0-9]{9}$'),
  created_at timestamptz not null default now()
);

create table bokbuzz.firm_members (
  firm_id    uuid not null references bokbuzz.firms(id),
  user_id    uuid not null,
  role       text not null check (role in ('admin', 'staff')),
  email      text check (email is null or length(email) <= 254),
  created_at timestamptz not null default now(),
  primary key (firm_id, user_id)
);
create index firm_members_user on bokbuzz.firm_members (user_id);

create table bokbuzz.firm_invitations (
  id          uuid primary key default gen_random_uuid(),
  firm_id     uuid not null references bokbuzz.firms(id),
  email       text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  role        text not null check (role in ('admin', 'staff')),
  token_hash  text not null unique,
  invited_by  uuid,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid,
  revoked_at  timestamptz
);
create index firm_invitations_firm on bokbuzz.firm_invitations (firm_id, created_at desc);

-- Et selskap kan høre til ett kontor om gangen.
create table bokbuzz.firm_clients (
  company_id uuid primary key references bokbuzz.companies(id),
  firm_id    uuid not null references bokbuzz.firms(id),
  added_by   uuid not null,
  created_at timestamptz not null default now()
);
create index firm_clients_firm on bokbuzz.firm_clients (firm_id);

alter table bokbuzz.company_members add column via_firm uuid references bokbuzz.firms(id);

create function bokbuzz.my_firm_ids() returns setof uuid
language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select firm_id from bokbuzz.firm_members where user_id = bokbuzz.current_user_id()
$$;

-- Gir en ansatt regnskapsførertilgang i en kunde, med mindre personen allerede er medlem der.
create function bokbuzz._grant_firm_access(p_firm uuid, p_company uuid, p_user uuid, p_email text, p_actor uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from bokbuzz.company_members where company_id = p_company and user_id = p_user) then
    return;
  end if;
  insert into bokbuzz.company_members (company_id, user_id, role, email, invited_by, via_firm)
  values (p_company, p_user, 'accountant', lower(p_email), p_actor, p_firm);
  insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
  values (p_company, p_actor, 'member.joined', 'member', p_user::text,
          jsonb_build_object('role', 'accountant', 'via_firm', p_firm));
end $$;

-- Bokbuzz oppretter kontoret og en admin-invitasjon. Kjøres av databaseeier, ikke av appen.
create function bokbuzz.admin_create_firm(p_name text, p_orgnr text, p_email text, p_token_hash text)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare fid uuid;
begin
  insert into bokbuzz.firms (name, orgnr) values (p_name, nullif(replace(p_orgnr, ' ', ''), ''))
  returning id into fid;
  insert into bokbuzz.firm_invitations (firm_id, email, role, token_hash, expires_at)
  values (fid, lower(trim(p_email)), 'admin', p_token_hash, now() + interval '30 days');
  return fid;
end $$;

create function bokbuzz.firm_invitation_preview(p_token_hash text)
returns table (firm_name text, role text, email text, status text)
language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select f.name, i.role, i.email,
         case when i.revoked_at is not null then 'revoked'
              when i.accepted_at is not null then 'accepted'
              when i.expires_at < now() then 'expired'
              else 'open' end
    from bokbuzz.firm_invitations i join bokbuzz.firms f on f.id = i.firm_id
   where i.token_hash = p_token_hash
$$;

create function bokbuzz.accept_firm_invitation(p_token_hash text, p_email text) returns uuid
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  inv bokbuzz.firm_invitations;
  c record;
begin
  if uid is null then
    raise exception 'Ingen innlogget bruker' using errcode = '42501';
  end if;
  select * into inv from bokbuzz.firm_invitations where token_hash = p_token_hash for update;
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
  if exists (select 1 from bokbuzz.firm_members where firm_id = inv.firm_id and user_id = uid) then
    raise exception 'Du er allerede ansatt i kontoret' using errcode = 'P0001', hint = 'already_member';
  end if;
  insert into bokbuzz.firm_members (firm_id, user_id, role, email) values (inv.firm_id, uid, inv.role, lower(p_email));
  update bokbuzz.firm_invitations set accepted_at = now(), accepted_by = uid where id = inv.id;
  for c in select company_id from bokbuzz.firm_clients where firm_id = inv.firm_id loop
    perform bokbuzz._grant_firm_access(inv.firm_id, c.company_id, uid, p_email, uid);
  end loop;
  return inv.firm_id;
end $$;

-- Kontoret oppretter en kunde. Selskapet får ingen eier før kunden takker ja til en invitasjon.
create function bokbuzz.create_client_company(p_firm uuid, p_orgnr text, p_name text, p_org_form text,
                                              p_modules text[], p_vat_registered boolean)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  cid uuid;
  base text := lower(p_org_form);
  m record;
begin
  if uid is null or not exists (select 1 from bokbuzz.firm_members where firm_id = p_firm and user_id = uid) then
    raise exception 'Du er ikke ansatt i kontoret' using errcode = '42501';
  end if;
  if p_org_form not in ('ENK', 'AS') then
    raise exception 'Bokbuzz støtter foreløpig bare ENK og AS, ikke %', p_org_form using errcode = '22023';
  end if;
  insert into bokbuzz.companies (orgnr, name, org_form, modules, vat_registered)
  values (p_orgnr, p_name, p_org_form, coalesce(p_modules, '{}'), coalesce(p_vat_registered, true))
  returning id into cid;
  insert into bokbuzz.firm_clients (company_id, firm_id, added_by) values (cid, p_firm, uid);
  insert into bokbuzz.accounts (company_id, number, name, account_type, saft_standard_account,
                                grouping_code, default_vat_code)
  select distinct on (number) cid, number, name, account_type, saft_standard_account,
         grouping_code, default_vat_code
    from bokbuzz.account_templates
   where template = base
      or template = any (select 'mod_' || x from unnest(coalesce(p_modules, '{}')) x)
   order by number, (template = base) desc;
  insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
  values (cid, uid, 'company.created', 'company', cid::text,
          jsonb_build_object('orgnr', p_orgnr, 'name', p_name, 'org_form', p_org_form,
                             'modules', to_jsonb(coalesce(p_modules, '{}')),
                             'vat_registered', coalesce(p_vat_registered, true), 'firm_id', p_firm));
  for m in select user_id, email from bokbuzz.firm_members where firm_id = p_firm loop
    perform bokbuzz._grant_firm_access(p_firm, cid, m.user_id, m.email, uid);
  end loop;
  perform bokbuzz.open_fiscal_year(cid, extract(year from (now() at time zone 'Europe/Oslo'))::integer);
  return cid;
end $$;

-- Admin fjerner en ansatt (eller en ansatt går selv). Tilgangen til alle kundene forsvinner samtidig.
create function bokbuzz.remove_firm_member(p_firm uuid, p_user uuid) returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  target bokbuzz.firm_members;
  r record;
begin
  if uid is null or not exists (select 1 from bokbuzz.firm_members where firm_id = p_firm and user_id = uid
                                   and (role = 'admin' or user_id = p_user)) then
    raise exception 'Bare admin kan fjerne andre ansatte' using errcode = '42501';
  end if;
  select * into target from bokbuzz.firm_members where firm_id = p_firm and user_id = p_user for update;
  if not found then
    raise exception 'Den ansatte finnes ikke' using errcode = 'P0001', hint = 'not_found';
  end if;
  if target.role = 'admin' and not exists (select 1 from bokbuzz.firm_members where firm_id = p_firm
                                              and role = 'admin' and user_id <> p_user) then
    raise exception 'Kontoret må ha minst én admin' using errcode = 'P0001', hint = 'last_admin';
  end if;
  for r in select company_id from bokbuzz.company_members where via_firm = p_firm and user_id = p_user loop
    insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
    values (r.company_id, uid, 'member.removed', 'member', p_user::text,
            jsonb_build_object('role', 'accountant', 'via_firm', p_firm));
  end loop;
  delete from bokbuzz.company_members where via_firm = p_firm and user_id = p_user;
  delete from bokbuzz.firm_members where firm_id = p_firm and user_id = p_user;
end $$;

-- Eieren av kunden (eller kontorets admin) avslutter samarbeidet. Kontorets tilgang forsvinner.
create function bokbuzz.end_firm_client(p_company uuid) returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  fc bokbuzz.firm_clients;
begin
  select * into fc from bokbuzz.firm_clients where company_id = p_company for update;
  if not found then
    raise exception 'Selskapet har ikke noe regnskapskontor' using errcode = 'P0001', hint = 'not_found';
  end if;
  if uid is null or not (
       exists (select 1 from bokbuzz.company_members where company_id = p_company and user_id = uid
                  and role = 'owner' and via_firm is null and (expires_at is null or expires_at > now()))
    or exists (select 1 from bokbuzz.firm_members where firm_id = fc.firm_id and user_id = uid and role = 'admin')) then
    raise exception 'Bare eier eller kontorets admin kan avslutte samarbeidet' using errcode = '42501';
  end if;
  if not exists (select 1 from bokbuzz.company_members where company_id = p_company and role = 'owner'
                    and via_firm is null) then
    raise exception 'Kunden må ha en eier før samarbeidet avsluttes' using errcode = 'P0001', hint = 'no_owner';
  end if;
  insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
  values (p_company, uid, 'firm.ended', 'firm', fc.firm_id::text, '{}'::jsonb);
  delete from bokbuzz.company_members where company_id = p_company and via_firm = fc.firm_id;
  delete from bokbuzz.firm_clients where company_id = p_company;
end $$;

grant select on bokbuzz.firms, bokbuzz.firm_members, bokbuzz.firm_invitations, bokbuzz.firm_clients
  to bokbuzz_app, bokbuzz_worker;
grant insert on bokbuzz.firm_invitations to bokbuzz_app;
grant update (revoked_at) on bokbuzz.firm_invitations to bokbuzz_app;
grant update (role) on bokbuzz.firm_members to bokbuzz_app;

alter table bokbuzz.firms enable row level security;
create policy app_tenant on bokbuzz.firms for all to bokbuzz_app
  using (id in (select bokbuzz.my_firm_ids())
         or id in (select firm_id from bokbuzz.firm_clients where company_id in (select bokbuzz.my_company_ids())))
  with check (id in (select bokbuzz.my_firm_ids()));
create policy worker_all on bokbuzz.firms for all to bokbuzz_worker using (true) with check (true);

do $$
declare t text;
begin
  foreach t in array array['firm_members', 'firm_invitations'] loop
    execute format('alter table bokbuzz.%I enable row level security', t);
    execute format('create policy app_tenant on bokbuzz.%I for all to bokbuzz_app '
                   'using (firm_id in (select bokbuzz.my_firm_ids())) '
                   'with check (firm_id in (select bokbuzz.my_firm_ids()))', t);
    execute format('create policy worker_all on bokbuzz.%I for all to bokbuzz_worker using (true) with check (true)', t);
  end loop;
end $$;

alter table bokbuzz.firm_clients enable row level security;
create policy app_tenant on bokbuzz.firm_clients for all to bokbuzz_app
  using (firm_id in (select bokbuzz.my_firm_ids()) or company_id in (select bokbuzz.my_company_ids()))
  with check (firm_id in (select bokbuzz.my_firm_ids()));
create policy worker_all on bokbuzz.firm_clients for all to bokbuzz_worker using (true) with check (true);

do $$
declare t text;
begin
  foreach t in array array['firms', 'firm_members', 'firm_invitations', 'firm_clients'] loop
    if exists (select from pg_roles where rolname = 'anon') then
      execute format('revoke all on bokbuzz.%I from anon', t);
    end if;
    if exists (select from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on bokbuzz.%I from authenticated', t);
    end if;
  end loop;
end $$;

revoke all on function bokbuzz.my_firm_ids(), bokbuzz._grant_firm_access(uuid, uuid, uuid, text, uuid),
  bokbuzz.admin_create_firm(text, text, text, text), bokbuzz.firm_invitation_preview(text),
  bokbuzz.accept_firm_invitation(text, text),
  bokbuzz.create_client_company(uuid, text, text, text, text[], boolean),
  bokbuzz.remove_firm_member(uuid, uuid), bokbuzz.end_firm_client(uuid) from public;
grant execute on function bokbuzz.my_firm_ids(), bokbuzz.firm_invitation_preview(text),
  bokbuzz.accept_firm_invitation(text, text),
  bokbuzz.create_client_company(uuid, text, text, text, text[], boolean),
  bokbuzz.remove_firm_member(uuid, uuid), bokbuzz.end_firm_client(uuid) to bokbuzz_app;
grant execute on function bokbuzz.my_firm_ids() to bokbuzz_worker;
