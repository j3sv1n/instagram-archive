"""Prepare a fresh hosted owner offline. Never contact Cloudflare."""
from getpass import getpass
from hashlib import pbkdf2_hmac, sha256
from pathlib import Path
import os
import re
import secrets

here = Path(__file__).resolve().parent
config = here / "host.jsonc"
owner = here.parents[1] / ".private" / "owner.sql"


def prepare(db, kv, password):
    if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", db):
        raise ValueError("Invalid database ID")
    if not re.fullmatch(r"[0-9a-f]{32}", kv):
        raise ValueError("Invalid KV ID")
    if not password.strip() or not 12 <= len(password.encode("utf-16-le")) // 2 <= 256:
        raise ValueError("Use 12 to 256 characters")
    client = secrets.token_hex(32)
    salt = secrets.token_hex(32)
    credential = pbkdf2_hmac("sha256", password.encode(), client.encode(), 600000).hex()
    verifier = sha256(f"{client}:{salt}:{credential}".encode()).hexdigest()
    template = (here / "wrangler.jsonc").read_text()
    template = template.replace("11111111-1111-4111-8111-111111111111", db)
    template = template.replace("1" * 32, kv)
    settings = template.replace("{", '{\n  "vars": {"ARCHIVE_SALT": "' + client + '"},', 1)
    return settings, f"INSERT INTO owner VALUES(1,'{salt}','{verifier}',1);\n"


if __name__ == "__main__":
    os.umask(0o077)
    if config.exists() or owner.exists():
        raise SystemExit("Already prepared. Keep the original hosted configuration.")
    db = input("D1 database ID: ").strip()
    kv = input("KV namespace ID: ").strip()
    password = getpass("Hosted password (12–256 characters): ")
    if password != getpass("Repeat password: "):
        raise SystemExit("Passwords did not match.")
    settings, sql = prepare(db, kv, password)
    owner.parent.mkdir(exist_ok=True)
    with config.open("x") as out:
        out.write(settings)
    with owner.open("x") as out:
        out.write(sql)
    print("Prepared host.jsonc and .private/owner.sql locally.")
