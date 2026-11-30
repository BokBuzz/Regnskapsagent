-- 0011_inventory.sql
-- Fase 6 (andre del): lager.
--  * Varer kan være lagerført. Bokbuzz holder oversikt over antall gjennom lagerbevegelser:
--    varemottak legger til, utstedte fakturaer trekker fra (kreditnotaer legger tilbake), og varetelling
--    eller manuell justering retter opp. Bevegelser endres aldri; feil rettes med en ny bevegelse.
--  * Lagerverdien (antall × gjennomsnittlig innkjøpspris) bokføres som beholdningsendring mellom
--    1460 Varelager og 4090 Beholdningsendring når brukeren ber om det (periodisk metode).

insert into bokbuzz.account_templates
  (template, number, name, account_type, saft_standard_account, default_vat_code)
select t.template, a.number, a.name, a.account_type, a.number, null
  from (values ('1460', 'Innkjøpte varer for videresalg (varelager)', 'asset'),
               ('4090', 'Beholdningsendring', 'expense')) a(number, name, account_type)
 cross join (values ('enk'), ('as')) t(template)
on conflict do nothing;

insert into bokbuzz.accounts (company_id, number, name, account_type, saft_standard_account)
select c.id, t.number, t.name, t.account_type, t.saft_standard_account
  from bokbuzz.companies c
  join bokbuzz.account_templates t on t.template = lower(c.org_form)
 where t.number in ('1460', '4090')
on conflict do nothing;

alter table bokbuzz.products
  add column stock_item     boolean not null default false,
  add column cost_price_ore bigint check (cost_price_ore is null or (cost_price_ore >= 0
                                          and cost_price_ore <= 10000000000));

create table bokbuzz.stock_movements (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references bokbuzz.companies(id),
  product_id     uuid not null,
  movement_date  date not null,
  kind           text not null check (kind in ('receipt', 'sale', 'credit', 'adjustment', 'count')),
  quantity_milli bigint not null check (quantity_milli between -1000000000000 and 1000000000000),
  unit_cost_ore  bigint check (unit_cost_ore is null or (unit_cost_ore >= 0 and unit_cost_ore <= 10000000000)),
  invoice_id     uuid,
  note           text check (note is null or length(note) <= 300),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  check (quantity_milli <> 0 or kind = 'count'),
  check (kind <> 'receipt' or (quantity_milli > 0 and unit_cost_ore is not null)),
  foreign key (company_id, product_id) references bokbuzz.products(company_id, id),
  foreign key (company_id, invoice_id) references bokbuzz.invoices(company_id, id)
);
create index stock_movements_product on bokbuzz.stock_movements (company_id, product_id, movement_date);

-- Bare innsetting: lagerbevegelser er sporbare og endres aldri.
grant select on bokbuzz.stock_movements to bokbuzz_app, bokbuzz_worker;
grant insert on bokbuzz.stock_movements to bokbuzz_app;
alter table bokbuzz.stock_movements enable row level security;
create policy app_tenant on bokbuzz.stock_movements for all to bokbuzz_app
  using (company_id in (select bokbuzz.my_company_ids()))
  with check (company_id in (select bokbuzz.my_company_ids()));
create policy worker_all on bokbuzz.stock_movements for all to bokbuzz_worker using (true) with check (true);

do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    revoke all on bokbuzz.stock_movements from anon;
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    revoke all on bokbuzz.stock_movements from authenticated;
  end if;
end $$;
