"""Bokbuzz-admin: oppretter et regnskapskontor og skriver ut admin-invitasjonens lenke.

Bruk:  python -m bokbuzz.admin create-firm --name "Regnskap AS" --orgnr 999999999 --email leder@kontor.no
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
    args = parser.parse_args(argv)
    url = os.environ["BOKBUZZ_MIGRATION_DATABASE_URL"]
    with psycopg.connect(url, row_factory=dict_row) as conn:
        fid, token = create_firm(conn, name=args.name, orgnr=args.orgnr, admin_email=args.email)
    print(f"Kontor opprettet: {fid}")
    print(f"Admin-invitasjon til {args.email} (gjelder i 30 dager):")
    print(f"{args.app_url.rstrip('/')}/kontor-invitasjon/{token}")


if __name__ == "__main__":
    main()
