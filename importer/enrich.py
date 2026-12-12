"""Optional, isolated provider adapter. No automatic association with historical identities."""

import argparse
import hashlib
import json
import os
import re
import time
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class Provider(Protocol):
    def lookup(self, names: list[str]) -> dict[str, bytes]: ...


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Apify:
    def __init__(self, actor, token):
        if not re.fullmatch(r"[\w~-]+", actor):
            raise ValueError("Invalid actor")
        self.endpoint = (
            "https://api.apify.com/v2/acts/" + actor + "/run-sync-get-dataset-items"
        )
        self.token = token

    def lookup(self, names):
        opener = build_opener(NoRedirect)
        req = Request(
            self.endpoint,
            data=json.dumps({"usernames": names}).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + self.token,
            },
        )
        with opener.open(req, timeout=120) as response:
            rows = json.loads(response.read(4000000))
        photos = {}
        for row in rows:
            name = str(row.get("username", "")).lower()
            url = row.get("profilePicUrlHD") or row.get("profilePicUrl") or ""
            target = urlsplit(url)
            if (
                name not in names
                or target.scheme != "https"
                or not target.hostname
                or not target.hostname.endswith((".cdninstagram.com", ".fbcdn.net"))
            ):
                continue
            with opener.open(url, timeout=25) as photo:
                photos[name] = photo.read(5242881)
        return photos


def collect(names, cache, provider=None, batch=20, interval=3, retries=1):
    if not 1 <= batch <= 100 or interval < 0:
        raise ValueError("Invalid rate limits")
    users = sorted(
        {
            u.strip().lower()
            for u in names
            if re.fullmatch(r"[\w.]{1,30}", u.strip(), re.ASCII)
        }
    )

    def path(u):
        return cache / hashlib.sha256(u.encode()).hexdigest()

    todo = [u for u in users if not path(u).with_suffix(".json").exists()]
    result = {
        "unique": len(users),
        "cached": len(users) - len(todo),
        "estimated_batches": (len(todo) + batch - 1) // batch,
        "retrieved": 0,
        "unavailable": 0,
    }
    if provider is None:
        return result
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    for i in range(0, len(todo), batch):
        group = todo[i : i + batch]
        photos = {}
        for attempt in range(retries + 1):
            if i or attempt:
                time.sleep(interval * (2**attempt))
            try:
                photos = provider.lookup(group)
                break
            except (OSError, ValueError):
                continue
        for u in group:
            data = photos.get(u, b"")
            if len(data) > 5242880 or not data.startswith(
                (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")
            ):
                result["unavailable"] += 1
                continue
            p = path(u)
            ext = ".jpg" if data[0] == 255 else ".png"
            p.with_suffix(ext).write_bytes(data)
            p.with_suffix(".json").write_text(
                json.dumps(
                    {
                        "username": u,
                        "retrieved": time.time(),
                        "source": type(provider).__name__,
                        "historical_identity_verified": False,
                    }
                )
            )
            result["retrieved"] += 1
    return result


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("usernames", type=Path)
    parser.add_argument("--batch", type=int, default=20)
    parser.add_argument("--interval", type=float, default=3)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Submit usernames to configured paid provider",
    )
    args = parser.parse_args()
    provider = (
        Apify(os.environ["APIFY_ACTOR"], os.environ["APIFY_TOKEN"])
        if args.live
        else None
    )
    print(
        json.dumps(
            collect(
                args.usernames.read_text().splitlines(),
                Path(".private/enrichment"),
                provider,
                args.batch,
                args.interval,
            )
        )
    )
