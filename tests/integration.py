"""Exercise the real Python -> SQLite boundary with isolated synthetic data."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory(dir=".private") as tmp:
    state = Path(tmp) / "state"
    env = {**os.environ, "ARCHIVE_STATE": str(state)}
    root = Path(tmp) / "export"
    folder = root / "messages" / "inbox" / "chat_1234567890"
    folder.mkdir(parents=True)
    path = folder / "message_1.json"
    (folder / "audio").mkdir()
    (folder / "audio" / "voice.mp4").write_bytes(b"test")
    profile = root / "personal_information.json"

    def write_profile(username):
        profile.write_text(
            json.dumps(
                {
                    "profile_user": [
                        {
                            "string_map_data": {
                                "Name": {"value": "Taylor"},
                                "Username": {"value": username},
                            }
                        }
                    ]
                }
            )
        )

    write_profile("example1")
    row = {
        "sender_name": "Taylor",
        "timestamp_ms": 1710000000000,
        "content": "hello 🐈",
        "audio_files": [{"uri": "audio/voice.mp4"}],
    }
    data = {
        "title": "Ari",
        "participants": [{"name": "Taylor"}, {"name": "Ari"}],
        "messages": [row, row.copy()],
    }

    def run(*args):
        path.write_text(json.dumps(data))
        proc = subprocess.run(
            [sys.executable, "importer/main.py", str(root), *args],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode:
            raise RuntimeError(proc.stderr)
        return json.loads(proc.stdout.splitlines()[-1])

    assert run()["inserted"] == 2
    assert run()["skipped"] == 2
    write_profile("example2")
    data["title"] = "Ari renamed"
    data["messages"] = [
        {"sender_name": "Ari", "timestamp_ms": 1720000000000, "content": "new"}
    ]
    assert run("--same-owner")["inserted"] == 1
    subprocess.run(["node", "tests/integration.mjs"], env=env, check=True)
    print("Synthetic incremental SQLite and media verification passed.")
