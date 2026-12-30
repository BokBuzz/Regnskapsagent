"""Start en egen PostgreSQL-instans på 127.0.0.1 med midlertidig passord. Kjør fra depotets rot."""

import argparse
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

top = Path.cwd()
package = Path(__file__).resolve().parent


def run(*args, cwd, env):
    subprocess.run(args, env=env, cwd=cwd, check=True)


def check_ui(temp, env):
    front = top / "frontend"
    vite = front / "node_modules/.bin/vite"
    if not vite.is_file():
        raise SystemExit("Kjør npm ci i frontend først. Se docs/REGNSKAPSMOTOR.md.")
    for port in [9023, 9024]:
        with socket.socket() as s:
            s.bind(("127.0.0.1", port))
    env.update(
        VITE_AUTH_MODE="dev",
        VITE_API_URL="http://127.0.0.1:9023",
        NO_PROXY="127.0.0.1,localhost",
    )
    run(vite, "build", "--outDir", str(temp / "nettside"), cwd=front, env=env)
    preview = subprocess.Popen(
        [
            vite,
            "preview",
            "--outDir",
            str(temp / "nettside"),
            "--host",
            "127.0.0.1",
            "--port",
            "9024",
            "--strictPort",
        ],
        cwd=front,
        env=env,
    )
    try:
        client = build_opener(ProxyHandler({}))
        for _ in range(100):
            if preview.poll() is not None:
                raise SystemExit("Lokal Vite stoppet.")
            try:
                with client.open("http://127.0.0.1:9024", timeout=1):
                    break
            except URLError:
                time.sleep(0.1)
        else:
            raise SystemExit("Vite brukte for lang tid.")
        run(sys.executable, "-u", package / "nettleser.py", cwd=temp, env=env)
        out = Path(tempfile.mkdtemp(prefix="bokbuzz-bilder-", dir=top))
        shutil.copytree(temp / "qa", out, dirs_exist_ok=True)
        print("Skjermbilder med testdata", out)
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=6)
        except subprocess.TimeoutExpired:
            preview.kill()
            preview.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--nettleser",
        action="store_true",
        help="Prøv også tre bilag i lokalt Vite-bygg",
    )
    args = parser.parse_args()
    if not __debug__ or os.name != "posix" or os.geteuid() == 0:
        raise SystemExit("Bruk en vanlig Linux-bruker og Python uten -O.")
    backend = top / "backend"
    if not (backend / "tests/conftest.py").is_file():
        raise SystemExit("Kjør fra roten av en ren testkopi av Bokbuzz.")
    for d in (top, backend, top / "frontend"):
        if any(
            f.is_file() and not f.name.endswith(".example") for f in d.glob(".env*")
        ):
            raise SystemExit("Bruk en ren testkopi uten lokale .env-filer.")
    for tool in ("initdb", "createdb", "pg_ctl"):
        if not shutil.which(tool):
            raise SystemExit("Legg PostgreSQL bin-mappen i PATH. Mangler " + tool)
    with tempfile.TemporaryDirectory(prefix="bbtest-", dir="/tmp") as path:
        temp = Path(path)
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("PG", "BOKBUZZ_", "SUPABASE_", "VITE_", "GOOGLE_"))
        }
        if "BOKBUZZ_TEST_CHROMIUM" in os.environ:
            env["BOKBUZZ_TEST_CHROMIUM"] = os.environ["BOKBUZZ_TEST_CHROMIUM"]
        with socket.socket() as endpoint:
            endpoint.bind(("127.0.0.1", 0))
            port = endpoint.getsockname()[1]
        secret = secrets.token_urlsafe(32)
        initial = temp / "start"
        pgpass = temp / "pgpass"
        initial.write_text(secret + "\n")
        pgpass.write_text(f"127.0.0.1:{port}:*:*:{secret}\n")
        for f in (initial, pgpass):
            f.chmod(0o600)
        env.update(
            PGPASSFILE=str(pgpass),
            PGHOST="127.0.0.1",
            PGPORT=str(port),
            PGDATA=str(temp / "db"),
            PYTHONDONTWRITEBYTECODE="1",
            BOKBUZZ_TEST_DATABASE_URL=f"host=127.0.0.1 port={port} dbname=bokbuzz_test",
            PYTHONPATH=os.pathsep.join(
                filter(
                    None,
                    [
                        str(backend / "src"),
                        str(backend / "tests"),
                        env.get("PYTHONPATH"),
                    ],
                )
            ),
        )
        run(
            "initdb",
            "--no-locale",
            "--encoding=UTF8",
            "--auth-local=reject",
            "--auth-host=scram-sha-256",
            f"--pwfile={initial}",
            cwd=temp,
            env=env,
        )
        run(
            "pg_ctl",
            "-w",
            "-l",
            str(temp / "postgres.log"),
            "-o",
            f"-k '' -p {port} -h 127.0.0.1",
            "start",
            cwd=temp,
            env=env,
        )
        try:
            run("createdb", "bokbuzz_test", cwd=temp, env=env)
            run(sys.executable, "-m", "pytest", "-q", cwd=backend, env=env)
            if args.nettleser:
                check_ui(temp, env)
        finally:
            run("pg_ctl", "-m", "fast", "-w", "stop", cwd=temp, env=env)


if __name__ == "__main__":
    main()
