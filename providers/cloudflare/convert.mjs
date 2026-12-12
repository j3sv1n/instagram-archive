// One-time conversion of an existing local emulator. Never connect to cloud resources.
import { DatabaseSync, backup } from "node:sqlite";
import {
  mkdirSync,
  existsSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { localStorageRuntime } from "./emulator.mjs";
import { resolve } from "node:path";
process.umask(0o077);
const root = resolve(".private/archive");
if (process.env.ARCHIVE_STATE || existsSync(root))
  throw Error("Choose an empty portable destination and unset ARCHIVE_STATE");
const source = ".private/state/v3/d1/miniflare-D1DatabaseObject/";
const files = readdirSync(source).filter((x) =>
  /^[a-f0-9]{64}\.sqlite$/.test(x),
);
if (files.length !== 1) throw Error("Expected one local emulator database");
const tmp = root + ".converting";
mkdirSync(tmp + "/media", { recursive: true });
const sourceDB = new DatabaseSync(source + files[0], { readOnly: true });
await backup(sourceDB, tmp + "/archive.sqlite");
sourceDB.close();
const db = new DatabaseSync(tmp + "/archive.sqlite");
const mf = localStorageRuntime();
try {
  const bucket = await mf.getR2Bucket("MEDIA");
  const assets = db.prepare("SELECT id,bytes FROM assets").all();
  for (let i = 0; i < assets.length; i += 10) {
    await Promise.all(
      assets.slice(i, i + 10).map(async ({ id, bytes }) => {
        if (!/^[a-f0-9]{64}$/.test(id)) throw Error("Invalid media key");
        const data = Buffer.from(await (await bucket.get(id)).arrayBuffer());
        if (
          createHash("sha256").update(data).digest("hex") !== id ||
          bytes !== data.length
        )
          throw Error("Media verification failed");
        writeFileSync(tmp + "/media/" + id, data);
      }),
    );
    if (i % 500 === 0) console.log("Verified media", i);
  }
  db.exec("DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE)");
  console.log(
    "Converted",
    assets.length,
    "objects",
    db.prepare("SELECT count(*) records FROM records").get(),
  );
  db.close();
  renameSync(tmp, root);
} finally {
  await mf.dispose();
}
