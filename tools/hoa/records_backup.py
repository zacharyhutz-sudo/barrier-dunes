"""Run on the association's archive host. No plaintext files or automatic pruning."""
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
from urllib.parse import quote
from urllib.request import Request, build_opener, HTTPRedirectHandler

PROJECT = "cgdpzrkjtfquyxuuzapm"
SQL = """select coalesce(json_agg(json_build_object('bucket',bucket_id,'key',name,
'size',(metadata->>'size')::bigint,'version',version) order by bucket_id,name),'[]')
from storage.objects where bucket_id in ('bd-library','bd-hoa-private','bd-request-files')"""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def inventory():
    return json.loads(subprocess.check_output(["psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-c", SQL]))


def encrypt(path, fingerprint, write):
    partial = path.with_suffix(".partial")
    with partial.open("xb") as out:
        proc = subprocess.Popen(["gpg", "--batch", "--trust-model", "always",
                                 "--recipient", fingerprint, "--encrypt", "--output", "-"],
                                stdin=subprocess.PIPE, stdout=out)
        try:
            with proc.stdin:
                write(proc.stdin)
            if proc.wait():
                raise RuntimeError("Encryption failed")
            out.flush()
            os.fsync(out.fileno())
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    partial.rename(path)


def objects(stream, rows, token):
    opener = build_opener(NoRedirect)
    with tarfile.open(mode="w|", fileobj=stream) as tar:
        for i, row in enumerate(rows):
            key = row["key"]
            if any(part in (".", "..") for part in key.split("/")):
                raise ValueError("Invalid path")
            url = "https://" + PROJECT + ".supabase.co/storage/v1/object/authenticated/"
            req = Request(url + row["bucket"] + "/" + quote(key),
                          headers={"apikey": token, "Authorization": "Bearer " + token})
            with opener.open(req, timeout=120) as response:
                data = response.read(row["size"] + 1)
            digest = hashlib.sha256(data).hexdigest()
            if len(data) != row["size"] or (row["bucket"] == "bd-library" and key != digest):
                raise ValueError("Object validation failed")
            row["sha256"] = digest
            row["path"] = "object-" + str(i)
            info = tarfile.TarInfo(row["path"])
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
        data = json.dumps(rows).encode()
        info = tarfile.TarInfo("manifest.json")
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))


def main():
    os.umask(0o077)
    fingerprint = os.environ["ARCHIVE_FINGERPRINT"]
    if not re.fullmatch("[0-9A-Fa-f]{40}|[0-9A-Fa-f]{64}", fingerprint):
        raise ValueError("Supply a verified full GPG fingerprint")
    token = os.environ.pop("ARCHIVE_SERVICE_JWT")
    root = Path(sys.argv[1])
    if not root.is_dir() or os.environ.get("PGSSLMODE") != "verify-full":
        raise ValueError("Set a verified database connection and existing archive directory")
    if PROJECT not in (os.environ["PGHOST"] + " " + os.environ["PGUSER"]):
        raise ValueError("Check database project")
    folder = root / dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    folder.mkdir(mode=0o700)
    before = inventory()
    if not before:
        raise RuntimeError("No files visible. Check database permissions")
    encrypt(folder / "portal.dump.gpg", fingerprint, lambda stream: subprocess.run(
        ["pg_dump", "--schema=bd_portal", "--format=custom", "--no-owner", "--no-acl"],
        stdout=stream, check=True))
    encrypt(folder / "objects.tar.gpg", fingerprint, lambda stream: objects(stream, [dict(r) for r in before], token))
    if before != inventory():
        raise RuntimeError("Storage changed during export. Rerun during a quiet period")
    (folder / "COMPLETE").write_text(str(len(before)) + " objects\n")


if __name__ == "__main__":
    main()
