import argparse
import collections
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import subprocess
import time
from pathlib import Path
from zoneinfo import ZoneInfo

import ijson
from formats import html_rows, json_rows, relations, stamp
from source import Source, digest

categories = relations | {
    "personal_information",
    "stories",
    "posts",
    "reels",
    "archived_posts",
    "profile_photos",
    "highlights",
    "tagged_posts",
    "saved_posts",
    "saved_collections",
    "liked_posts",
    "liked_comments",
    "post_comments",
    "reels_comments",
    "recent_searches",
    "profile_changes",
    "reposts",
    "other_content",
}


def log(**fields):
    print(json.dumps(fields), flush=True)


def build(source, stage, zone, run, dry):
    db = sqlite3.connect(stage / "stage.db")
    db.executescript(Path("migrations/001.sql").read_text())
    db.execute("pragma foreign_keys=on")
    db.execute("pragma synchronous=off")
    db.execute("drop trigger searchable")
    db.execute("insert into imports values(?,?,?)", (run, int(time.time() * 1000), ""))
    cache = {}
    stats = collections.Counter()

    def asset(page, uri):
        path = source.resolve(page, uri)
        if not path:
            stats["missing"] += 1
            return None
        if path in cache:
            return cache[path]
        mime = mimetypes.guess_type(path)[0]
        if mime is None:
            with source.open(path) as sample:
                header = sample.read(12)
            if header.startswith(b"\xff\xd8\xff"):
                mime = "image/jpeg"
            elif header.startswith(b"\x89PNG"):
                mime = "image/png"
        if mime == "video/mp4" and "audio" in Path(path).parts:
            mime = "audio/mp4"
        if mime not in (
            "image/jpeg",
            "image/png",
            "image/gif",
            "image/webp",
            "video/mp4",
            "video/webm",
            "video/quicktime",
            "audio/mpeg",
            "audio/mp4",
            "audio/x-m4a",
            "audio/ogg",
            "audio/aac",
            "audio/x-wav",
        ):
            stats["unsupported"] += 1
            return None
        h = hashlib.sha256()
        with source.open(path) as f:
            while chunk := f.read(1024 * 256):
                h.update(chunk)
        key = h.hexdigest()
        target = stage / key
        if not dry and not target.exists():
            with source.open(path) as f, target.open("wb") as out:
                while chunk := f.read(262144):
                    out.write(chunk)
        db.execute(
            "insert or ignore into assets values(?,?,?)",
            (key, mime, target.stat().st_size if not dry else 0),
        )
        cache[path] = key
        return key

    pages = []
    for page in sorted(source.files):
        p = Path(page)
        if (
            p.suffix not in (".html", ".json")
            or "ads_information" in p.parts
            or "security_and_login_information" in p.parts
            or "past_instagram_insights" in p.parts
            or "device_information" in p.parts
        ):
            continue
        kind = re.sub(r"_\d+$", "", p.stem)
        if kind == "message" and "messages" in p.parts:
            kind = "messages"
        elif kind not in categories and p.parent.name != "story_interactions":
            continue
        pages.append(
            (
                kind != "personal_information",
                kind,
                p.parent.as_posix(),
                int((re.search(r"_(\d+)$", p.stem) or [0, 0])[1]),
                page,
            )
        )
    if not pages:
        raise ValueError("No supported export pages found")
    if sum(1 for p in pages if not p[0]) > 1:
        raise ValueError("Multiple profiles detected. Import one export at a time.")
    me = set()
    seen = collections.Counter()
    last = None
    for i, (_, kind, folder, num, page) in enumerate(sorted(pages)):
        if i % 40 == 0:
            log(page=i, total=len(pages), records=sum(stats.values()))
        meta = {}
        thread = None
        if kind == "messages":
            thread = digest(
                "thread",
                re.search(r"\d{8,}$", folder)[0]
                if re.search(r"\d{8,}$", folder)
                else folder.split("/messages/")[-1],
            )
            if thread != last:
                seen.clear()
                seq = 0
                last = thread
        try:
            with source.open(page) as f:
                rows = (
                    html_rows(f, kind, meta)
                    if page.endswith(".html")
                    else json_rows(source, page, kind, meta)
                )
                for j, (author, body, raw, paths, links, react) in enumerate(rows):
                    keys = [asset(page, path) for path in paths]
                    if kind == "personal_information":
                        me.update(
                            filter(None, [meta.get("Name"), meta.get("Username")])
                        )
                        db.execute(
                            "insert or replace into profiles values(?,?,?,?,?,?)",
                            (
                                run,
                                *[
                                    meta.get(k, "")
                                    for k in ("Username", "Name", "Bio", "Website")
                                ],
                                next(iter(keys), None),
                            ),
                        )
                        continue
                    ts = stamp(raw, zone)
                    if not ts:
                        stats["undated"] += 1
                    if thread:
                        seq -= 1
                        if not j:
                            people = meta.get("people", [])
                            mode = (
                                "request"
                                if "request" in folder
                                else "group"
                                if len(people) > 2
                                or people
                                and me.isdisjoint(people)
                                and len(people) > 1
                                else "direct"
                            )
                            db.execute(
                                "insert or ignore into threads values(?,?,?,?,?)",
                                (
                                    thread,
                                    meta.get("title") or ", ".join(people),
                                    mode,
                                    ts,
                                    body[:160] or "Attachment",
                                ),
                            )
                            # Only suggest an existing contact if both export fields agree.
                            handle = (meta.get("title") or "").lower().removeprefix("@")
                            slug = re.sub(
                                r"_?\d{8,}$", "", folder.split("/")[-1]
                            ).lower()
                            if (
                                mode != "group"
                                and re.fullmatch(r"[a-z0-9_.]{1,30}", handle)
                                and slug
                                and slug == re.sub(r"[_.]", "", handle)
                            ):
                                db.execute(
                                    "insert or ignore into thread_hints values(?,?)",
                                    (thread, handle),
                                )
                            db.executemany(
                                "insert or ignore into participants values(?,?)",
                                [(thread, x) for x in people],
                            )
                        if not j and meta.get("title"):
                            db.execute(
                                "insert or ignore into aliases values(?,?,?)",
                                (thread, meta["title"], run),
                            )
                        if author:
                            db.execute(
                                "insert or ignore into participants values(?,?)",
                                (thread, author),
                            )
                    # Preserve initial archive IDs for extensionless JPEGs first seen as unavailable.
                    identity_keys = [
                        k if Path(path).suffix else None for path, k in zip(paths, keys)
                    ]
                    base = digest(kind, thread, author, raw, body, links, identity_keys)
                    key = digest(base, seen[base])
                    seen[base] += 1
                    db.execute(
                        "insert into records values(?,?,?,?,?,?,?,?,?,?)",
                        (
                            key,
                            kind,
                            thread,
                            author,
                            body,
                            ts,
                            raw,
                            seq if thread else -j,
                            int(author in me),
                            json.dumps(links),
                        ),
                    )
                    db.executemany(
                        "insert into attachments values(?,?,?)",
                        [(key, n, x) for n, x in enumerate(keys)],
                    )
                    db.executemany(
                        "insert into reactions values(?,?,?)",
                        [(key, n, x) for n, x in enumerate(react)],
                    )
                    if kind in relations:
                        db.execute("insert into snapshots values(?,?)", (run, key))
                    stats[kind] += 1
        except (
            ijson.JSONError,
            ValueError,
            TypeError,
            AttributeError,
            KeyError,
            StopIteration,
        ):
            stats["failed_pages"] += 1
            log(failed_page=i, category=kind)
        db.commit()
    db.execute(
        "update threads set kind='group' where kind='direct' and id in (select thread from participants group by thread having count(*)>2)"
    )
    for table in ("threads", "records", "assets", "reactions", "attachments"):
        stats[table] = db.execute("select count(*) from " + table).fetchone()[0]
    stats["sent"] = db.execute(
        "select count(*) from records where thread is not null and mine=1"
    ).fetchone()[0]
    db.execute("update imports set summary=?", (json.dumps(stats),))
    db.commit()
    db.close()
    log(summary=stats)


if __name__ == "__main__":
    import tempfile

    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("source", nargs="?")
    parser.add_argument("--timezone", default="UTC")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--same-owner", action="store_true")
    parser.add_argument("--inspect", action="store_true")
    args = parser.parse_args()
    if args.source:
        path = Path(args.source)
    else:
        candidates = [p for p in Path("data").rglob("*") if p.suffix.lower() == ".zip"]
        if len(candidates) > 1:
            parser.error("Multiple exports found. Specify one input path.")
        path = candidates[0] if candidates else Path("data")
    if not path.exists() or path.is_symlink():
        parser.error("Choose an existing ZIP or directory.")
    source = Source(path)
    if args.inspect:
        log(
            files=len(source.files),
            types=collections.Counter(Path(p).suffix for p in source.files),
        )
    else:
        Path(".private").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=".private") as tmp:
            build(
                source,
                Path(tmp),
                ZoneInfo(args.timezone),
                digest(time.time_ns()),
                args.dry_run,
            )
            if not args.dry_run:
                subprocess.run(
                    ["node", "scripts/load.mjs", tmp]
                    + (["--same-owner"] if args.same_owner else []),
                    check=True,
                )
