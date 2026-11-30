-- 0008_vendor_rules.sql
-- Leverandørregler (fase 4): «neste gang fra denne leverandøren, bruk samme konto og MVA-kode».
-- Brukeren lager en regel når hun godkjenner et bilag. Når KI-en leser et nytt bilag fra samme
-- leverandør, brukes regelens konto (og MVA-kode når MVA-beløpet passer satsen). Regelen er bare
-- et forslag: hvert bilag godkjennes fortsatt av brukeren. Regler kan slettes; endringer logges i
-- revisjonssporet.

create table bokbuzz.vendor_rules (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references bokbuzz.companies(id),
  supplier_key   text not null check (length(supplier_key) between 1 and 200),  -- orgnr eller normalisert navn
  supplier_name  text not null check (length(supplier_name) between 1 and 200),
  supplier_orgnr text check (supplier_orgnr is null or supplier_orgnr ~ '^[0-9]{9}$'),
  account        text not null check (account ~ '^[0-9]{4,6}$'),
  vat_code       text references bokbuzz.vat_codes(code),
  times_used     integer not null default 0 check (times_used >= 0),
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  unique (company_id, supplier_key),
  foreign key (company_id, account) references bokbuzz.accounts(company_id, number)
);

grant select on bokbuzz.vendor_rules to bokbuzz_app, bokbuzz_worker;
grant insert, update, delete on bokbuzz.vendor_rules to bokbuzz_app;
grant update (times_used) on bokbuzz.vendor_rules to bokbuzz_worker;

alter table bokbuzz.vendor_rules enable row level security;
create policy app_tenant on bokbuzz.vendor_rules for all to bokbuzz_app
  using (company_id in (select bokbuzz.my_company_ids()))
  with check (company_id in (select bokbuzz.my_company_ids()));
create policy worker_all on bokbuzz.vendor_rules for all to bokbuzz_worker using (true) with check (true);

do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on bokbuzz.vendor_rules from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on bokbuzz.vendor_rules from authenticated';
  end if;
end $$;

-- «Korriger»: appen lager et nytt forslag for samme dokument etter reversering.
-- Forslaget må fortsatt åpnes og bekreftes (to klikk) før noe bokføres.
grant insert on bokbuzz.proposals to bokbuzz_app;
