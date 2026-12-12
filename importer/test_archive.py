import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

from formats import clean, stamp
from main import build
from source import Source


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.folder = (
            self.root / "export" / "nested" / "messages" / "inbox" / "friends_123456789"
        )
        self.folder.mkdir(parents=True)

    def read(self, n):
        dest = self.root / str(n)
        dest.mkdir()
        build(Source(self.root / "export"), dest, ZoneInfo("UTC"), str(n), False)
        return sqlite3.connect(dest / "stage.db")

    def test_json(self):
        msg = {
            "sender_name": "Alex",
            "timestamp_ms": 1660000000000,
            "content": "മലയാളം 😄",
            "reactions": [{"actor": "Max", "reaction": "❤"}],
            "photos": [{"uri": "a.jpg"}],
            "videos": [{"uri": "a.mp4"}],
            "audio_files": [{"uri": "a.ogg"}, {"uri": "missing.aac"}],
        }
        for ext in ["jpg", "ogg", "mp4"]:
            (self.folder / ("a." + ext)).write_bytes(ext.encode())
        for i in (1, 2):
            (self.folder / f"message_{i}.json").write_text(
                json.dumps(
                    {
                        "title": "Chat",
                        "participants": [{"name": x} for x in ["Alex", "Max", "Pat"]],
                        "messages": [msg, None, {}] if i == 1 else [msg],
                    }
                )
            )
        first = self.read(1)
        self.folder.rename(self.folder.with_name("renamed_123456789"))
        second = self.read(2)
        query = "select id,body from records order by seq"
        rows = first.execute(query).fetchall()
        self.assertEqual(rows, second.execute(query).fetchall())
        self.assertEqual(sum(x[1] == msg["content"] for x in rows), 2)
        self.assertEqual(
            first.execute(
                "select count(*) from attachments where asset is null"
            ).fetchone()[0],
            2,
        )
        self.assertEqual(
            first.execute("select kind from threads").fetchone()[0], "group"
        )
        self.assertEqual(
            first.execute("select count(*) from reactions").fetchone()[0], 2
        )

    def test_html(self):
        (self.folder / "message_1.html").write_text(
            '<h1>Friends</h1><main><div class="_a6-g"><h2>Sam</h2><div class="_a6-p"><div><div>ഹായ് 😃 &lt;script&gt;</div><ul><li>👍 Alex</li></ul></div></div><div class="_a6-o">Jan 01, 2024 4:15 pm</div></div><div class="_a6-g"><h2>Broken'
        )
        db = self.read(1)
        self.assertEqual(
            db.execute("select author,body from records").fetchone(),
            ("Sam", "ഹായ് 😃 <script>"),
        )
        self.assertEqual(
            db.execute("select label from reactions").fetchone()[0], "👍 Alex"
        )

    def test_path(self):
        for path in ["../a", "/a", "folder/../../x", "C:\\x"]:
            with zipfile.ZipFile(self.root / "test.zip", "w") as z:
                z.writestr(path, "bad")
            with self.assertRaises(ValueError):
                Source(self.root / "test.zip")

    def test_encoding_and_time(self):
        self.assertEqual(clean("😄".encode().decode("latin1")), "😄")
        zone = ZoneInfo("Asia/Kolkata")
        self.assertEqual(
            stamp("2025-01-01T00:00:00Z", zone), stamp("Jan 01, 2025 5:30 am", zone)
        )

    def test_provider(self):
        from enrich import collect

        class Synthetic:
            attempts = 0

            def lookup(self, names):
                self.attempts += 1
                if self.attempts == 1:
                    raise OSError()
                return {"alex": b"\xff\xd8\xffsynthetic"}

        names = ["Alex", "alex", "unknown", "bad/path"]
        self.assertEqual(collect(names, self.root)["estimated_batches"], 1)
        self.assertEqual(
            collect(names, self.root, Synthetic(), interval=0)["retrieved"], 1
        )
        self.assertEqual(collect(names, self.root)["cached"], 1)
