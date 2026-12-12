"""Offline, read-only conversion. Outputs private D1 seed SQL and KV bulk files."""

import base64
import collections
import hashlib
import json
import os
import re
import sqlite3
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAX_SQL = 94000
PACK = 4 * 1024 * 1024


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def prepare(source, output):
    os.umask(0o077)
    if output.exists():
        raise ValueError("Choose an empty snapshot destination")
    db = sqlite3.connect((source / "archive.sqlite").as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    db.execute("begin")
    output.mkdir(mode=0o700, parents=True)
    dest = sqlite3.connect(output / "snapshot.db")
    script = (output / "seed.sql").open("w", encoding="utf8", newline="\n")

    def emit(sql):
        if len(sql.encode()) > MAX_SQL:
            raise ValueError("Snapshot contains oversized SQL")
        script.write(sql.rstrip(";") + ";\n")
        dest.execute(sql)

    def insert(table, values):
        parts = []
        for value in values:
            if value is None:
                parts.append("NULL")
            elif isinstance(value, int):
                parts.append(str(value))
            elif isinstance(value, str):
                parts.append("'" + value.replace("'", "''") + "'")
            else:
                raise ValueError("Unexpected column type")
        emit("INSERT INTO " + table + " VALUES(" + ",".join(parts) + ")")

    # Reuse shared metadata schemas. Never export sessions or password verifiers.
    tables = [
        "imports",
        "profiles",
        "assets",
        "threads",
        "participants",
        "aliases",
        "preferences",
        "portraits",
        "chat_handles",
        "unlinked_chats",
    ]
    for name in ["001", "002"]:
        for sql in (ROOT / "migrations" / (name + ".sql")).read_text().splitlines():
            match = re.match("CREATE TABLE IF NOT EXISTS (\\w+)", sql)
            if match and match[1] in tables + [
                "sessions",
                "owner",
                "auth_limits",
                "photo_lock",
            ]:
                emit(sql)
    for table in tables:
        for row in db.execute("SELECT * FROM " + table):
            insert(table, row)
    emit("CREATE TABLE snapshots(batch TEXT,record TEXT)")
    for row in db.execute("SELECT * FROM snapshots"):
        insert("snapshots", row)
    emit(
        "CREATE TABLE pages(id INTEGER PRIMARY KEY,category TEXT,thread TEXT,lo INTEGER,hi INTEGER,n INTEGER,hasmedia INTEGER,items TEXT)"
    )
    emit("CREATE TABLE directory(id INTEGER PRIMARY KEY,entries TEXT)")
    emit("CREATE VIRTUAL TABLE terms USING fts5(words,content='',detail=none)")
    emit("CREATE TABLE days(ts INTEGER)")
    for row in db.execute("SELECT ts FROM records WHERE category='stories'"):
        insert("days", row)
    directory = collections.defaultdict(dict)
    pages = 0

    def flush(rows, category, thread):
        nonlocal pages
        if not rows:
            return
        pages += 1
        for i, row in enumerate(rows):
            key = row[0]
            entries = directory[int(key[:3], 16)]
            if key[3:19] in entries:
                raise ValueError("Ambiguous record locator")
            entries[key[3:19]] = [pages, i]
        insert(
            "pages",
            [
                pages,
                category,
                thread,
                rows[-1][1],
                rows[0][1],
                len(rows),
                int(any(row[10] for row in rows)),
                compact(rows),
            ],
        )
        # One index document per block. Recheck all terms inside individual records.
        words = " ".join(sorted({w for row in rows for w in row[9].split()}))
        emit(
            "INSERT INTO terms(rowid,words) VALUES("
            + str(pages)
            + ",'"
            + words.replace("'", "''")
            + "')"
        )

    rows = []
    category = thread = None
    size = 0
    count = 0
    for r in db.execute("""SELECT r.*,
    (SELECT json_group_array(json_object('id',asset,'mime',mime)) FROM attachments a LEFT JOIN assets s ON a.asset=s.id WHERE a.record=r.id) media,
    (SELECT json_group_array(label) FROM reactions WHERE record=r.id) reactions
    FROM records r ORDER BY category,thread,ts DESC,seq DESC,id DESC"""):
        words = (
            " "
            + " ".join(re.findall(r"[^\\W_]+", (r["author"] + " " + r["body"]).lower()))
            + " "
        )
        media = json.loads(r["media"])
        item = [
            r["id"],
            r["ts"],
            r["seq"],
            r["author"],
            r["body"],
            r["raw"],
            r["mine"],
            r["links"],
            media,
            words,
            int(any(m["id"] for m in media)),
            json.loads(r["reactions"]),
        ]
        length = len(compact(item).replace("'", "''").encode()) + 1
        if (
            category != r["category"]
            or thread != r["thread"]
            or size + length > 86000
            or len(rows) >= 160
        ):
            flush(rows, category, thread)
            rows = []
            size = 0
        rows.append(item)
        category, thread = r["category"], r["thread"]
        size += length
        count += 1
    flush(rows, category, thread)
    for key, entries in directory.items():
        insert("directory", [key, compact(entries)])
    emit("CREATE INDEX chat ON pages(thread,hi)")
    emit("CREATE INDEX content ON pages(category,hi)")
    emit("CREATE TABLE objects(id TEXT PRIMARY KEY, pack TEXT, offset INTEGER)")
    data = bytearray()
    slots = []
    packs = 0
    stored = 0

    def store():
        nonlocal packs, stored
        if not data:
            return
        key = hashlib.sha256(data).hexdigest()
        bulk = [{"key": key, "value": base64.b64encode(data).decode(), "base64": True}]
        (output / f"kv-{packs:04d}.json").write_text(compact(bulk))
        for asset, offset in slots:
            insert("objects", [asset, key, offset])
        packs += 1
        stored += len(data)
        slots.clear()
        data.clear()

    for key, length in db.execute("SELECT id,bytes FROM assets ORDER BY id"):
        if not re.fullmatch("[a-f0-9]{64}", key) or length > 24 * 1024**2:
            raise ValueError("Invalid or oversize media asset")
        if len(data) + length > PACK:
            store()
        content = (source / "media" / key).read_bytes()
        if len(content) != length or hashlib.sha256(content).hexdigest() != key:
            raise ValueError("Media mismatch")
        slots.append((key, len(data)))
        data.extend(content)
    store()
    script.close()
    dest.commit()
    # Include secondary index updates in addition to SQLite trigger/shadow changes.
    estimate = dest.total_changes
    for (table,) in dest.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    ).fetchall():
        if re.fullmatch("[a-z_]+", table):
            estimate += (
                len(dest.execute("pragma index_list(" + table + ")").fetchall())
                * dest.execute("select count(*) from " + table).fetchone()[0]
            )
    report = {
        "records": count,
        "pages": pages,
        "sql_bytes": script_path_size(output),
        "database_bytes": (output / "snapshot.db").stat().st_size,
        "estimated_writes": estimate,
        "kv_writes": packs,
        "kv_bytes": stored,
    }
    report["fits_storage"] = (
        stored < 900000000 and packs <= 900 and report["database_bytes"] < 450000000
    )
    report["single_day_estimate"] = estimate < 90000
    print(compact(report), flush=True)
    (output / "report.json").write_text(compact(report))
    db.close()
    dest.close()
    if not report["fits_storage"]:
        raise ValueError("Free storage safety margin exceeded")
    return report


def script_path_size(output):
    return (output / "seed.sql").stat().st_size


if __name__ == "__main__":
    root = ROOT / ".private"
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        target = root / "free-snapshot"
        if target.exists():
            raise SystemExit(
                "Snapshot already exists. Move the old snapshot aside before rebuilding."
            )
        prepare(root / "archive", Path(tmp) / "output")
        (Path(tmp) / "output").rename(target)
