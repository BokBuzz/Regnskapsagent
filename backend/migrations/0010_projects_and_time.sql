-- 0010_projects_and_time.sql
-- Fase 6 (første del): prosjekter og timeføring.
--  * Prosjekt er en dimensjon på bilagslinjer og fakturalinjer. Prosjektrapporten summerer
--    inntekter og kostnader per prosjekt fra hovedboken.
--  * Timer føres per prosjekt og bruker. «Fakturer timer» lager et fakturautkast; timene kobles til
--    utkastet og blir ufakturerte igjen hvis utkastet slettes.

create table bokbuzz.projects (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references bokbuzz.companies(id),
  number          integer not null check (number > 0),
  name            text not null check (length(name) between 1 and 200),
  customer_id     uuid,
  hourly_rate_ore bigint check (hourly_rate_ore is null or (hourly_rate_ore >= 0 and hourly_rate_ore <= 100000000)),
  status          text not null default 'active' check (status in ('active', 'closed')),
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, customer_id) references bokbuzz.customers(company_id, id)
);

alter table bokbuzz.voucher_lines add column project_id uuid,
  add constraint voucher_lines_project_fk foreign key (company_id, project_id)
    references bokbuzz.projects(company_id, id);
create index voucher_lines_company_project on bokbuzz.voucher_lines (company_id, project_id)
  where project_id is not null;

alter table bokbuzz.invoice_lines add column project_id uuid,
  add constraint invoice_lines_project_fk foreign key (company_id, project_id)
    references bokbuzz.projects(company_id, id);

create table bokbuzz.time_entries (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references bokbuzz.companies(id),
  project_id  uuid not null,
  user_id     uuid not null,
  work_date   date not null,
  minutes     integer not null check (minutes between 1 and 1440),
  description text check (description is null or length(description) <= 300),
  billable    boolean not null default true,
  invoice_id  uuid,
  created_at  timestamptz not null default now(),
  foreign key (company_id, project_id) references bokbuzz.projects(company_id, id),
  foreign key (company_id, invoice_id) references bokbuzz.invoices(company_id, id)
);
create index time_entries_project on bokbuzz.time_entries (company_id, project_id, work_date);

grant select on bokbuzz.projects, bokbuzz.time_entries to bokbuzz_app, bokbuzz_worker;
grant insert on bokbuzz.projects to bokbuzz_app;
grant update (name, customer_id, hourly_rate_ore, status) on bokbuzz.projects to bokbuzz_app;
grant insert, delete on bokbuzz.time_entries to bokbuzz_app;
grant update (work_date, minutes, description, billable, invoice_id) on bokbuzz.time_entries to bokbuzz_app;

do $$
declare t text;
begin
  foreach t in array array['projects', 'time_entries'] loop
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
