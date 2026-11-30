-- 0016_account_deletion.sql
-- Fase 9 (appbutikkene): brukeren kan slette kontoen sin i appen (krav fra App Store og Google Play).
--  * Tilgangen forsvinner med én gang: alle medlemskap i selskaper og regnskapskontor fjernes.
--  * Regnskapet blir værende hos selskapet, fordi bokføringsloven krever oppbevaring i fem år.
--    Er brukeren eneste eier, står selskapet uten eier (som en kunde regnskapskontoret har opprettet),
--    og kontoret eller Bokbuzz kan invitere en ny eier.
--  * Selve innloggingen (Supabase Auth) slettes av Bokbuzz med «python -m bokbuzz.admin process-deletions».

create table bokbuzz.account_deletion_requests (
  user_id      uuid primary key,
  email        text check (email is null or length(email) <= 254),
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table bokbuzz.account_deletion_requests enable row level security;
create policy app_own on bokbuzz.account_deletion_requests for select to bokbuzz_app
  using (user_id = bokbuzz.current_user_id());
create policy worker_all on bokbuzz.account_deletion_requests for all to bokbuzz_worker using (true) with check (true);
grant select on bokbuzz.account_deletion_requests to bokbuzz_app, bokbuzz_worker;

-- Siste eier kan fjernes bare når eieren selv har bedt om å slette kontoen sin.
create or replace function bokbuzz.guard_last_owner() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner' or new.expires_at is not null)
     and not exists (select 1 from bokbuzz.company_members
                      where company_id = old.company_id and role = 'owner' and user_id <> old.user_id
                        and expires_at is null)
     and not (tg_op = 'DELETE' and exists (select 1 from bokbuzz.account_deletion_requests
                                            where user_id = old.user_id)) then
    raise exception 'Selskapet må ha minst én eier' using errcode = 'P0001', hint = 'last_owner';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create function bokbuzz.request_account_deletion(p_email text) returns integer
language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  uid uuid := bokbuzz.current_user_id();
  r record;
  n integer := 0;
begin
  if uid is null then
    raise exception 'Ikke innlogget' using errcode = '42501';
  end if;
  insert into bokbuzz.account_deletion_requests (user_id, email) values (uid, left(p_email, 254))
    on conflict (user_id) do nothing;
  for r in select company_id, role, via_firm from bokbuzz.company_members where user_id = uid loop
    insert into bokbuzz.audit_events (company_id, actor, event_type, entity_type, entity_id, payload)
    values (r.company_id, uid, 'member.removed', 'member', uid::text,
            jsonb_build_object('role', r.role, 'via_firm', r.via_firm, 'reason', 'account_deleted'));
    n := n + 1;
  end loop;
  delete from bokbuzz.company_members where user_id = uid;
  delete from bokbuzz.firm_members where user_id = uid;
  return n;
end $$;

revoke all on function bokbuzz.request_account_deletion(text) from public;
grant execute on function bokbuzz.request_account_deletion(text) to bokbuzz_app;

do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on bokbuzz.account_deletion_requests from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on bokbuzz.account_deletion_requests from authenticated';
  end if;
end $$;
