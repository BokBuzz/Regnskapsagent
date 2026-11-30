-- 0012_year_end.sql
-- Fase 7: årsoppgjør.
--  * Anleggsregister: driftsmidler som aktiveres (balanseføres) og avskrives lineært over levetiden.
--    Avskrivningene bokføres samlet per år (6000 mot driftsmiddelets balansekonto) etter at brukeren
--    har sett beløpene og bekreftet. Hver avskrivning per driftsmiddel og år lagres, så det som er
--    avskrevet kan spores og aldri avskrives to ganger.
--  * Årsavslutning: resultatet overføres til egenkapital (8960 mot 2050), for AS etter betalbar skatt
--    (8300 mot 2500). Når året lukkes, låses alle tolv perioder og neste år åpnes.

insert into bokbuzz.account_templates
  (template, number, name, account_type, saft_standard_account, default_vat_code)
select t.template, a.number, a.name, a.account_type, a.number, null
  from (values ('8960', 'Overføringer annen egenkapital', 'expense')) a(number, name, account_type)
 cross join (values ('enk'), ('as')) t(template)
on conflict do nothing;

insert into bokbuzz.accounts (company_id, number, name, account_type, saft_standard_account)
select c.id, t.number, t.name, t.account_type, t.saft_standard_account
  from bokbuzz.companies c
  join bokbuzz.account_templates t on t.template = lower(c.org_form)
 where t.number = '8960'
on conflict do nothing;

create table bokbuzz.fixed_assets (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references bokbuzz.companies(id),
  name            text not null check (length(name) between 1 and 200),
  account         text not null check (account ~ '^1[0-2][0-9]{2}$'),
  acquired_date   date not null,
  cost_ore        bigint not null check (cost_ore > 0 and cost_ore <= 100000000000),
  residual_ore    bigint not null default 0 check (residual_ore >= 0),
  lifetime_months integer not null check (lifetime_months between 12 and 600),
  tax_group       text check (tax_group is null or tax_group in ('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j')),
  status          text not null default 'active' check (status in ('active', 'disposed')),
  disposed_date   date,
  note            text check (note is null or length(note) <= 300),
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  unique (company_id, id),
  check (residual_ore < cost_ore),
  check ((status = 'disposed') = (disposed_date is not null))
);

create table bokbuzz.asset_depreciations (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references bokbuzz.companies(id),
  asset_id   uuid not null,
  year       integer not null check (year between 2000 and 2100),
  amount_ore bigint not null check (amount_ore > 0),
  voucher_id uuid not null references bokbuzz.vouchers(id),
  created_at timestamptz not null default now(),
  foreign key (company_id, asset_id) references bokbuzz.fixed_assets(company_id, id)
);
create index asset_depreciations_asset on bokbuzz.asset_depreciations (company_id, asset_id, year);

create table bokbuzz.year_closings (
  company_id   uuid not null references bokbuzz.companies(id),
  year         integer not null check (year between 2000 and 2100),
  result_ore   bigint not null,
  tax_ore      bigint not null default 0,
  voucher_id   uuid references bokbuzz.vouchers(id),
  closed_by    uuid not null,
  closed_at    timestamptz not null default now(),
  primary key (company_id, year)
);

grant select on bokbuzz.fixed_assets, bokbuzz.asset_depreciations, bokbuzz.year_closings
  to bokbuzz_app, bokbuzz_worker;
grant insert on bokbuzz.fixed_assets, bokbuzz.asset_depreciations, bokbuzz.year_closings to bokbuzz_app;
grant update (name, lifetime_months, residual_ore, tax_group, status, disposed_date, note)
  on bokbuzz.fixed_assets to bokbuzz_app;

do $$
declare t text;
begin
  foreach t in array array['fixed_assets', 'asset_depreciations', 'year_closings'] loop
    execute format('alter table bokbuzz.%I enable row level security', t);
    execute format('create policy app_tenant on bokbuzz.%I for all to bokbuzz_app '
                   'using (company_id in (select bokbuzz.my_company_ids())) '
                   'with check (company_id in (select bokbuzz.my_company_ids()))', t);
    execute format('create policy worker_all on bokbuzz.%I for all to bokbuzz_worker using (true) with check (true)', t);
    if exists (select from pg_roles where rolname = 'anon') then
      execute format('revoke all on bokbuzz.%I from anon', t);
    end if;
    if exists (select from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on bokbuzz.%I from authenticated', t);
    end if;
  end loop;
end $$;
