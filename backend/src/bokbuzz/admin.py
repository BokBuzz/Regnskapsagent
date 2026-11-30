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
    args = parser.parse_args(argv)
    url = os.environ["BOKBUZZ_MIGRATION_DATABASE_URL"]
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
