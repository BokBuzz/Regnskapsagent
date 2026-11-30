-- 0014_reference_rls_and_terms.sql
-- Fase 8 (del 2):
--  * Radnivåsikkerhet også på referansetabellene (MVA-koder og -satser, AGA-satser, kontoplanmaler).
--    De har ingen kundedata, og appen og arbeideren får lese alt. Supabase varsler om tabeller uten RLS,
--    og dette gir et ekstra lag hvis skjemaet en gang skulle bli eksponert.
--  * Godkjenning av vilkår og databehandleravtale: hvem, hvilket dokument, hvilken versjon og når.
--    Radene endres aldri.

do $$
declare t text;
begin
  foreach t in array array['vat_codes', 'vat_rates', 'aga_rates', 'account_templates'] loop
    execute format('alter table bokbuzz.%I enable row level security', t);
    execute format('create policy read_all on bokbuzz.%I for select to bokbuzz_app, bokbuzz_worker using (true)', t);
  end loop;
end $$;

create table bokbuzz.terms_acceptances (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,
  email       text check (email is null or length(email) <= 254),
  document    text not null check (document in ('terms', 'dpa')),
  version     text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  company_id  uuid references bokbuzz.companies(id),
  firm_id     uuid references bokbuzz.firms(id),
  accepted_at timestamptz not null default now(),
  check (company_id is not null or firm_id is not null)
);
create index terms_acceptances_company on bokbuzz.terms_acceptances (company_id);
create index terms_acceptances_firm on bokbuzz.terms_acceptances (firm_id);

grant select, insert on bokbuzz.terms_acceptances to bokbuzz_app;
grant select on bokbuzz.terms_acceptances to bokbuzz_worker;
alter table bokbuzz.terms_acceptances enable row level security;
-- Brukeren skriver bare egne godkjenninger, og bare for selskap eller kontor brukeren hører til.
create policy app_tenant on bokbuzz.terms_acceptances for all to bokbuzz_app
  using (user_id = bokbuzz.current_user_id()
         or company_id in (select bokbuzz.my_company_ids())
         or firm_id in (select bokbuzz.my_firm_ids()))
  with check (user_id = bokbuzz.current_user_id()
              and (company_id is null or company_id in (select bokbuzz.my_company_ids()))
              and (firm_id is null or firm_id in (select bokbuzz.my_firm_ids())));
create policy worker_all on bokbuzz.terms_acceptances for all to bokbuzz_worker using (true) with check (true);

do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on bokbuzz.terms_acceptances from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on bokbuzz.terms_acceptances from authenticated';
  end if;
end $$;
