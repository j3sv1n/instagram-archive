import re
from datetime import datetime
from functools import lru_cache

import ijson
from lxml import etree


def clean(s):
    s = str(s or "").strip()
    if any(c in s for c in ("Ã", "Â", "ð", "à", "â")):
        try:
            return s.encode("latin1").decode()
        except UnicodeError:
            pass
    return s


def text(e):
    return " ".join(t.strip() for t in e.itertext() if t.strip())


def web(s):
    return bool(re.match(r"^https?://[^\s]+$", s, re.IGNORECASE))


@lru_cache(50000)
def stamp(raw, zone):
    if str(raw).isdigit():
        return int(raw) * (1 if len(str(raw)) >= 13 else 1000)
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        for fmt in (
            "%b %d, %Y %I:%M %p",
            "%b %d, %Y %I:%M:%S %p",
            "%B %d, %Y %I:%M %p",
        ):
            try:
                dt = datetime.strptime(raw, fmt)
                break
            except ValueError:
                pass
        else:
            return 0
    return int((dt if dt.tzinfo else dt.replace(tzinfo=zone)).timestamp() * 1000)


def html_rows(file, kind, meta):
    for _, el in etree.iterparse(
        file, html=True, encoding="utf-8", events=("end",), no_network=True
    ):
        parent = el.getparent()
        if el.tag == "h1":
            meta["title"] = text(el)
        if parent is None or parent.tag != "main" or "_a6-g" not in el.get("class", ""):
            continue
        dates = el.xpath('./div[contains(@class,"_a6-o")]')
        raw = text(dates[0]) if dates else ""
        author = " ".join(el.xpath("./h2/text()"))
        media = el.xpath(".//img/@src|.//video/@src|.//audio/@src|.//source/@src")
        media = [m for m in media if m]
        links = list(dict.fromkeys(x for x in el.xpath(".//a/@href") if web(x)))
        reactions = []
        body = ""
        if kind == "messages":
            if not dates:
                if author.startswith("Participants:"):
                    meta["people"] = author[13:].strip().split(", ")
                el.clear()
                continue
            for li in el.xpath(".//li"):
                reactions.append(text(li))
                li.getparent().remove(li)
            body = "\n".join(
                text(d)
                for d in el.xpath('./div[contains(@class,"_a6-p")]/div/*')
                if text(d)
            )
            if not body:
                body = " ".join(
                    text(d) for d in el.xpath('./div[contains(@class,"_a6-p")]')
                )
        elif kind == "personal_information":
            for td in el.xpath(".//td"):
                if td.text in ("Username", "Name", "Bio", "Website") and len(td):
                    meta[td.text] = text(td[0])
        elif kind in relations:
            author = (
                author
                or "".join(el.xpath(".//a/text()"))
                or "".join(
                    el.xpath('.//td[text()="Username"]/following-sibling::td/text()')
                )
            )
            if not links and re.fullmatch(r"[A-Za-z0-9_.]+", author):
                links = ["https://www.instagram.com/" + author + "/"]
            raw = "".join(el.xpath(".//div[not(*)]/text()")[-1:])
        else:
            fields = {}
            for tr in el.xpath(".//tr"):
                if len(tr) and tr[0].text:
                    key = tr[0].text.strip()
                    val = (
                        text(tr[1])
                        if len(tr) > 1
                        else text(tr[0][0])
                        if len(tr[0])
                        else ""
                    )
                    fields.setdefault(key, val)
            if kind == "profile_changes" and fields.get("Changed", "").lower() not in (
                "name",
                "username",
                "bio",
                "website",
                "profile photo",
                "profile picture",
            ):
                continue
            raw = raw or fields.get("Time") or fields.get("Creation time", "")
            author = author or fields.get("Username", "")
            if kind in (
                "posts",
                "stories",
                "archived_posts",
                "reels",
                "profile_photos",
                "saved_posts",
                "liked_posts",
                "saved_collections",
            ):
                body = (
                    fields.get("Name", "")
                    if kind == "saved_collections"
                    else fields.get("Caption", "")
                )
            else:
                body = " ".join(
                    dict.fromkeys(
                        s.strip()
                        for s in el.itertext()
                        if s.strip() and s.strip() != raw
                    )
                )
                if not raw:
                    m = re.search(
                        r"\w{3} \d+, \d{4} \d+:\d+ [ap]m", body, re.IGNORECASE
                    )
                    if m:
                        raw = m.group()
        yield author, body, raw, media, links, reactions
        el.clear()
        while el.getprevious() is not None:
            del parent[0]


relations = {
    "followers",
    "following",
    "close_friends",
    "blocked_accounts",
    "restricted_accounts",
    "recently_unfollowed_profiles",
    "pending_follow_requests",
}


def json_rows(source, page, kind, meta):
    def items(prefix):
        with source.open(page) as f:
            yield from ijson.items(f, prefix)

    if kind == "messages":
        meta["people"] = [clean(p.get("name")) for p in items("participants.item")]
        meta["title"] = clean(next(items("title"), ""))
        prefix = "messages.item"
    else:
        with source.open(page) as f:
            events = ijson.parse(f)
            prefix = (
                "item"
                if next(events)[1] == "start_array"
                else str(next(events)[2]) + ".item"
            )
    for row in items(prefix):
        if not isinstance(row, dict):
            continue
        details = row.get("string_map_data") or {}
        if kind == "profile_changes" and str(
            details.get("Changed", {}).get("value", "")
        ).lower() not in (
            "name",
            "username",
            "website",
            "bio",
            "profile photo",
            "profile picture",
        ):
            continue
        values = row.get("string_list_data", []) or list(details.values())
        media = [
            m
            for key in ("photos", "videos", "audio_files", "files", "media")
            for m in (row.get(key) or [])
            if isinstance(m, dict)
        ]
        media += [row.get("sticker") or {}, row]
        paths = [m["uri"] for m in media if m.get("uri")]
        if kind == "personal_information":
            for k in ("Name", "Username", "Bio", "Website"):
                meta[k] = clean(details.get(k, {}).get("value"))
            paths += [
                p["uri"] for p in row.get("media_map_data", {}).values() if "uri" in p
            ]
        share = row.get("share") or {}
        links = [v["href"] for v in values if v.get("href")] + (
            [share["link"]] if share.get("link") else []
        )
        author = clean(
            row.get("sender_name")
            or (
                row.get("title") or (values and values[0].get("value"))
                if kind in relations
                else ""
            )
        )
        raw = (
            row.get("timestamp_ms")
            or row.get("creation_timestamp")
            or next(
                (v["timestamp"] for v in values + media if v.get("timestamp")),
                media[0].get("creation_timestamp", ""),
            )
        )
        body = clean(
            row.get("content")
            or share.get("share_text")
            or row.get("title")
            or media[0].get("title")
            or " ".join(str(v.get("value", "")) for v in values)
        )
        if "call_duration" in row:
            body += f" Call ({row['call_duration']}s)"
        yield (
            author,
            body,
            str(raw),
            paths,
            list(filter(web, links)),
            [
                clean(r.get("reaction")) + " " + clean(r.get("actor"))
                for r in (row.get("reactions") or [])
                if isinstance(r, dict)
            ],
        )
