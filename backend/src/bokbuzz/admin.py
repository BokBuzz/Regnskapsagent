"""Bokbuzz-admin: oppretter et regnskapskontor og skriver ut admin-invitasjonens lenke.

Bruk:  python -m bokbuzz.admin create-firm --name "Regnskap AS" --orgnr 999999999 --email leder@kontor.no
       python -m bokbuzz.admin process-deletions   (sletter innloggingen til brukere som har slettet kontoen)
Krever BOKBUZZ_MIGRATION_DATABASE_URL (databaseeier). Lenken gjelder i 30 dager og vises bare én gang."""

from __future__ import annotations

import argparse
import os

import psycopg
from psycopg.rows import dict_row

from .firms.service import create_firm


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="bokbuzz.admin")
    sub = parser.add_subparsers(dest="cmd", required=True)
    cf = sub.add_parser("create-firm", help="Opprett regnskapskontor med admin-invitasjon")
    cf.add_argument("--name", required=True)
    cf.add_argument("--orgnr", default="")
    cf.add_argument("--email", required=True)
    cf.add_argument("--app-url", default=os.environ.get("BOKBUZZ_APP_URL", "http://localhost:5173"))
    sub.add_parser("process-deletions", help="Slett innloggingen (Supabase Auth) for brukere som har slettet kontoen")
    scan = sub.add_parser("rescan-originals", help="Kontroller eller kølegg uskannede originaler, uten nye KI-kall")
    scan.add_argument("--enqueue", action="store_true", help="Legg i kø. Standard viser kun antallet.")
    args = parser.parse_args(argv)
    url = os.environ["BOKBUZZ_MIGRATION_DATABASE_URL"]
    if args.cmd == "rescan-originals":
        with psycopg.connect(url, row_factory=dict_row) as conn:
            print("Bilag uten fullført kontroll:", rescan_originals(conn, args.enqueue))
        return
    if args.cmd == "process-deletions":
        with psycopg.connect(url, row_factory=dict_row) as conn:
            for line in process_deletions(conn):
                print(line)
        return
    with psycopg.connect(url, row_factory=dict_row) as conn:
        fid, token = create_firm(conn, name=args.name, orgnr=args.orgnr, admin_email=args.email)
    print(f"Kontor opprettet: {fid}")
    print(f"Admin-invitasjon til {args.email} (gjelder i 30 dager):")
    print(f"{args.app_url.rstrip('/')}/kontor-invitasjon/{token}")


def rescan_originals(conn: psycopg.Connection, enqueue: bool = False) -> int:
    """Kontroller eldre originaler uten å endre bokføringer eller opprette nye forslag."""
    sql = (
        "select d.company_id, d.id from bokbuzz.documents d where d.scan_status = 'not_scanned'"
        " and not exists (select 1 from bokbuzz.jobs j where j.company_id=d.company_id"
        " and j.payload->>'document_id'=d.id::text and j.status in ('queued','running'))"
    )
    if not enqueue:
        return conn.execute("select count(*) as n from (" + sql + ") q").fetchone()["n"]
    conn.execute("select pg_advisory_xact_lock(42551361)")
    return conn.execute(
        "insert into bokbuzz.jobs (company_id,kind,payload)"
        " select company_id, 'extract_document', jsonb_build_object('document_id', id, 'scan_only', true)"
        " from (" + sql + ") q"
    ).rowcount


def process_deletions(conn: psycopg.Connection) -> list[str]:
    """Fjerner medlemskap brukeren har fått etter forespørselen, og sletter brukeren i Supabase Auth."""
    has_auth = conn.execute("select exists (select from information_schema.tables"
                            " where table_schema = 'auth' and table_name = 'users') as x").fetchone()["x"]
    out = []
    for r in conn.execute("select user_id, email from bokbuzz.account_deletion_requests"
                          " where processed_at is null order by requested_at").fetchall():
        conn.execute("delete from bokbuzz.company_members where user_id = %s", [r["user_id"]])
        conn.execute("delete from bokbuzz.firm_members where user_id = %s", [r["user_id"]])
        if has_auth:
            conn.execute("delete from auth.users where id = %s", [r["user_id"]])
        conn.execute("update bokbuzz.account_deletion_requests set processed_at = now() where user_id = %s",
                     [r["user_id"]])
        out.append(f"Slettet {r['user_id']}" + ("" if has_auth else " (ingen auth-tabell, bare medlemskap)"))
    conn.commit()
    return out or ["Ingen kontoer venter på sletting"]


if __name__ == "__main__":
    main()
