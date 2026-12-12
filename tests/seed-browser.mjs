import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { localStorageRuntime } from "../scripts/runtime.mjs";
if (
  !/^\.private\/browser-fixture-[a-f0-9-]+$/.test(
    process.env.ARCHIVE_STATE || "",
  )
)
  throw Error("Isolated fixture required");
const runtime = localStorageRuntime();
const db = runtime.db;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const image = readFileSync("public/192.png"),
  id = hash(image);
try {
  await db.prepare("INSERT INTO imports VALUES('run',1,'{}')").run();
  await db
    .prepare(
      "INSERT INTO profiles VALUES('run','sample.archive','Taylor','Sample','','')",
    )
    .run();
  await db
    .prepare("INSERT INTO assets VALUES(?,'image/png',?)")
    .bind(id, image.length)
    .run();
  await runtime.media.put(id, image);
  await db
    .prepare("INSERT INTO threads VALUES(?,'Example','direct',1,'Hi')")
    .bind(hash("thread"))
    .run();
  const today = new Date();
  const anniversary = Date.UTC(2020, today.getUTCMonth(), today.getUTCDate());
  for (const cat of [
    "messages",
    "stories",
    "posts",
    "saved_posts",
    "followers",
    "following",
    "liked_posts",
  ]) {
    for (let i = 0; i < (cat === "messages" ? 100 : 1); i++) {
      const key = hash(cat + i);
      await db
        .prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?)")
        .bind(
          key,
          cat,
          cat === "messages" ? hash("thread") : null,
          ["followers", "following"].includes(cat)
            ? "sky.b_l.u.e_42"
            : "Example",
          "the archive",
          ["stories", "posts", "liked_posts"].includes(cat)
            ? anniversary
            : 1700000000000 + i,
          String(i),
          i,
          i % 2,
          "[]",
        )
        .run();
      if (["posts", "stories"].includes(cat))
        await db
          .prepare("INSERT INTO attachments VALUES(?,0,?)")
          .bind(key, id)
          .run();
    }
  }
} finally {
  runtime.dispose();
}
