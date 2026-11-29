-- 0007_invoicing.sql
-- Fakturering (fase 2): kunder, vareliste, fakturainnstillinger, fakturaer og kreditnotaer med linjer,
-- og innbetalinger koblet til faktura.
--
-- En faktura er et utkast til kunden utsteder den. Da får den løpende fakturanummer uten hull, KID,
-- og bokføres gjennom post_voucher (1500 mot salgsinntekt og utgående MVA). Utstedte fakturaer og
-- linjene deres kan ikke endres eller slettes; feil rettes med kreditnota.
--
-- Innbetalinger registreres som egne bilag (bank mot 1500), enten fra et forslag laget av en
-- banklinje med riktig KID eller manuelt. Fakturaens status (betalt, forfalt, kreditert) avledes.

-- ---------------------------------------------------------------------------
-- Innstillinger
-- ---------------------------------------------------------------------------
create table bokbuzz.invoice_settings (
  company_id      uuid primary key references bokbuzz.companies(id),
  bank_account    text not null check (bank_account ~ '^[0-9]{11}$'),
  due_days        integer not null default 14 check (due_days between 0 and 120),
  email           text check (email is null or length(email) <= 200),
  phone           text check (phone is null or length(phone) <= 40),
  address_line    text check (address_line is null or length(address_line) <= 200),
  postcode        text check (postcode is null or postcode ~ '^[0-9]{4}$'),
  city            text check (city is null or length(city) <= 100),
  footer_note     text check (footer_note is null or length(footer_note) <= 500),
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Kunder og vareliste
-- ---------------------------------------------------------------------------
create table bokbuzz.customers (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references bokbuzz.companies(id),
  customer_no   integer not null check (customer_no > 0),
  name          text not null check (length(name) between 1 and 200),
  orgnr         text check (orgnr is null or orgnr ~ '^[0-9]{9}$'),
  email         text check (email is null or length(email) <= 200),
  address_line  text check (address_line is null or length(address_line) <= 200),
  postcode      text check (postcode is null or postcode ~ '^[0-9]{4}$'),
  city          text check (city is null or length(city) <= 100),
  created_at    timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, customer_no)
);

create table bokbuzz.products (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references bokbuzz.companies(id),
  name            text not null check (length(name) between 1 and 200),
  unit            text not null default 'stk' check (unit in ('stk', 'time', 'km', 'dag', 'mnd', 'kg', 'm', 'l')),
  unit_price_ore  bigint not null check (unit_price_ore >= 0 and unit_price_ore <= 10000000000),
  vat_code        text references bokbuzz.vat_codes(code),
  account         text not null check (account ~ '^3[0-9]{3}$'),
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (company_id, id)
);

-- ---------------------------------------------------------------------------
-- Fakturaer
-- ---------------------------------------------------------------------------
create table bokbuzz.invoice_counters (
  company_id   uuid primary key references bokbuzz.companies(id),
  next_number  integer not null check (next_number > 0)
);

create table bokbuzz.invoices (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references bokbuzz.companies(id),
  kind               text not null default 'invoice' check (kind in ('invoice', 'credit_note')),
  status             text not null default 'draft' check (status in ('draft', 'issued', 'deleted')),
  customer_id        uuid not null,
  number             integer check (number > 0),
  kid                text check (kid is null or kid ~ '^[0-9]{2,25}$'),
  issue_date         date not null,
  due_date           date not null,
  our_reference      text check (our_reference is null or length(our_reference) <= 100),
  their_reference    text check (their_reference is null or length(their_reference) <= 100),
  note               text check (note is null or length(note) <= 1000),
  credits_invoice_id uuid,
  credit_reason      text check (credit_reason is null or length(credit_reason) <= 500),
  -- Fastsatt ved utstedelse:
  customer_snapshot  jsonb,
  seller_snapshot    jsonb,
  net_ore            bigint,
  vat_ore            bigint,
  gross_ore          bigint,
  content_hash       text,
  voucher_id         uuid,
  issued_by          uuid,
  issued_at          timestamptz,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, customer_id) references bokbuzz.customers(company_id, id),
  foreign key (company_id, voucher_id) references bokbuzz.vouchers(company_id, id),
  foreign key (company_id, credits_invoice_id) references bokbuzz.invoices(company_id, id),
  check (due_date >= issue_date),
  check ((kind = 'credit_note') = (credits_invoice_id is not null)),
  check ((kind = 'credit_note') = (credit_reason is not null)),
  check ((status = 'issued') = (number is not null and voucher_id is not null and issued_at is not null
                                and gross_ore is not null and content_hash is not null
                                and customer_snapshot is not null))
);
create index invoices_company_status on bokbuzz.invoices (company_id, status, issue_date desc);
create unique index invoices_kid on bokbuzz.invoices (company_id, kid) where kid is not null;
-- En faktura kan bare krediteres én gang (full kreditering).
create unique index invoices_one_credit on bokbuzz.invoices (credits_invoice_id)
  where credits_invoice_id is not null and status = 'issued';
create index invoices_company_voucher on bokbuzz.invoices (company_id, voucher_id);
create index invoices_company_customer on bokbuzz.invoices (company_id, customer_id);

create table bokbuzz.invoice_lines (
  invoice_id      uuid not null,
  company_id      uuid not null,
  line_no         integer not null check (line_no between 1 and 200),
  product_id      uuid,
  description     text not null check (length(description) between 1 and 300),
  quantity_milli  bigint not null check (quantity_milli <> 0 and abs(quantity_milli) <= 1000000000),
  unit            text not null default 'stk',
  unit_price_ore  bigint not null check (abs(unit_price_ore) <= 10000000000),
  vat_code        text references bokbuzz.vat_codes(code),
  account         text not null check (account ~ '^3[0-9]{3}$'),
  net_ore         bigint not null,
  primary key (invoice_id, line_no),
  foreign key (company_id, invoice_id) references bokbuzz.invoices(company_id, id),
  foreign key (company_id, product_id) references bokbuzz.products(company_id, id)
);

-- Innbetalinger: hvert bilag som fører penger mot fakturaens kundefordring.
create table bokbuzz.invoice_payments (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null,
  invoice_id   uuid not null,
  voucher_id   uuid not null,
  amount_ore   bigint not null check (amount_ore > 0),
  paid_date    date not null,
  method       text not null check (method in ('bank_kid', 'manual')),
  created_by   uuid,
  created_at   timestamptz not null default now(),
  unique (invoice_id, voucher_id),
  foreign key (company_id, invoice_id) references bokbuzz.invoices(company_id, id),
  foreign key (company_id, voucher_id) references bokbuzz.vouchers(company_id, id)
);
create index invoice_payments_company_invoice on bokbuzz.invoice_payments (company_id, invoice_id);

-- Forslag fra banklinje kan peke på fakturaen innbetalingen gjelder.
alter table bokbuzz.proposals add column invoice_id uuid,
  add constraint proposals_invoice_fk foreign key (company_id, invoice_id)
    references bokbuzz.invoices(company_id, id);
create index proposals_company_invoice on bokbuzz.proposals (company_id, invoice_id)
  where invoice_id is not null;

-- ---------------------------------------------------------------------------
-- Vern: utstedte fakturaer er låst
-- ---------------------------------------------------------------------------
create function bokbuzz.guard_invoice_update() returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  if old.status <> 'draft' then
    raise exception 'Fakturaen er utstedt og kan ikke endres. Bruk kreditnota.' using errcode = 'P0001', hint = 'immutable';
  end if;
  if new.company_id <> old.company_id or new.kind <> old.kind
     or new.credits_invoice_id is distinct from old.credits_invoice_id then
    raise exception 'Fakturaens selskap og type kan ikke endres' using errcode = 'P0001';
  end if;
  return new;
end $$;

create function bokbuzz.guard_invoice_line_change() returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp as $$
declare
  st text;
begin
  select status into st from bokbuzz.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if st is distinct from 'draft' then
    raise exception 'Fakturaen er utstedt og kan ikke endres' using errcode = 'P0001', hint = 'immutable';
  end if;
  return coalesce(new, old);
end $$;

create trigger invoices_guard before update on bokbuzz.invoices
  for each row execute function bokbuzz.guard_invoice_update();
create trigger invoices_no_delete before delete on bokbuzz.invoices
  for each row execute function bokbuzz.reject_modification();
create trigger invoice_lines_guard before insert or update or delete on bokbuzz.invoice_lines
  for each row execute function bokbuzz.guard_invoice_line_change();
create trigger invoice_payments_immutable before update or delete on bokbuzz.invoice_payments
  for each row execute function bokbuzz.reject_modification();
create trigger invoice_counters_no_delete before delete on bokbuzz.invoice_counters
  for each row execute function bokbuzz.reject_modification();

-- ---------------------------------------------------------------------------
-- Rettigheter og RLS
-- ---------------------------------------------------------------------------
grant select on bokbuzz.invoice_settings, bokbuzz.customers, bokbuzz.products, bokbuzz.invoice_counters,
  bokbuzz.invoices, bokbuzz.invoice_lines, bokbuzz.invoice_payments to bokbuzz_app, bokbuzz_worker;
grant insert, update on bokbuzz.invoice_settings, bokbuzz.customers, bokbuzz.products, bokbuzz.invoice_counters,
  bokbuzz.invoices to bokbuzz_app;
grant insert, update, delete on bokbuzz.invoice_lines to bokbuzz_app;
grant insert on bokbuzz.invoice_payments to bokbuzz_app;

do $$
declare t text;
begin
  foreach t in array array['invoice_settings', 'customers', 'products', 'invoice_counters', 'invoices',
                           'invoice_lines', 'invoice_payments'] loop
    execute format('alter table bokbuzz.%I enable row level security', t);
    execute format('create policy app_tenant on bokbuzz.%I for all to bokbuzz_app '
                   'using (company_id in (select bokbuzz.my_company_ids())) '
                   'with check (company_id in (select bokbuzz.my_company_ids()))', t);
    execute format('create policy worker_all on bokbuzz.%I for all to bokbuzz_worker using (true) with check (true)', t);
  end loop;
end $$;

do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema bokbuzz from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema bokbuzz from authenticated';
  end if;
end $$;
