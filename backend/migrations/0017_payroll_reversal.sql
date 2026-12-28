-- 0017_payroll_reversal.sql
-- Når lønnsbilaget reverseres, får lønnskjøringen status «reversed». Da kan måneden kjøres på nytt,
-- mens den gamle kjøringen og koblingen til bilaget blir stående som dokumentasjon.
-- Indeksen payroll_runs_one_per_month gjelder bare draft/approved og er uendret.

alter table bokbuzz.payroll_runs drop constraint payroll_runs_status_check;
alter table bokbuzz.payroll_runs add constraint payroll_runs_status_check
  check (status in ('draft', 'approved', 'cancelled', 'reversed'));
alter table bokbuzz.payroll_runs drop constraint payroll_runs_check;
alter table bokbuzz.payroll_runs add constraint payroll_runs_check
  check ((status in ('approved', 'reversed')) = (voucher_id is not null and approved_at is not null));

-- Godkjente kjøringer er fortsatt låst. Eneste lovlige endring er approved -> reversed, uten at noe
-- annet endres, og bare når lønnsbilaget faktisk er reversert i hovedboken.
create or replace function bokbuzz.guard_payroll_run_update() returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'approved' and new.status = 'reversed'
     and (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status')
     and exists (select 1 from bokbuzz.vouchers r where r.reverses_voucher_id = old.voucher_id) then
    return new;
  end if;
  if old.status <> 'draft' then
    raise exception 'Lønnskjøringen er låst' using errcode = 'P0001', hint = 'immutable';
  end if;
  if new.status = 'reversed' then
    raise exception 'Et utkast kan ikke reverseres' using errcode = 'P0001', hint = 'status_transition';
  end if;
  if new.company_id <> old.company_id or new.year <> old.year or new.month <> old.month then
    raise exception 'Lønnskjøringens periode kan ikke endres' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Kjøringer der bilaget allerede var reversert før denne migrasjonen.
update bokbuzz.payroll_runs p set status = 'reversed'
 where p.status = 'approved'
   and exists (select 1 from bokbuzz.vouchers r where r.reverses_voucher_id = p.voucher_id);
