import { localStorageRuntime } from "./runtime.mjs";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const mf = localStorageRuntime();
async function load() {
  const db = mf.db;
  const bucket = mf.media;
  for (const file of ["001.sql", "002.sql"])
    for (const query of readFileSync("migrations/" + file, "utf8")
      .trim()
      .split("\n"))
      await db.prepare(query).run();
  const dir = process.argv[2];
  async function indexContacts() {
    await db
      .prepare(
        `INSERT OR IGNORE INTO portraits(handle) SELECT lower(author) FROM records WHERE category IN ('followers','following','close_friends','blocked_accounts','restricted_accounts','pending_follow_requests','recently_unfollowed_profiles') AND length(author) BETWEEN 1 AND 30 AND author NOT GLOB '*[^A-Za-z0-9_.]*' AND lower(author) NOT IN (SELECT lower(username) FROM profiles WHERE username IS NOT NULL)`,
      )
      .run();
    await db
      .prepare(
        `INSERT OR IGNORE INTO chat_handles(thread,handle) SELECT t.id,h.handle FROM threads t JOIN thread_hints h ON t.id=h.thread JOIN portraits p ON p.handle=h.handle WHERE t.kind!='group' AND lower(ltrim(t.title,'@'))=h.handle AND NOT EXISTS(SELECT 1 FROM unlinked_chats u WHERE u.thread=t.id)`,
      )
      .run();
  }
  if (!dir) return indexContacts();
  const stage = new DatabaseSync(dir + "/stage.db", { readOnly: true });
  const old = await db
    .prepare("select username from profiles order by rowid desc limit 1")
    .first();
  const profile = stage.prepare("select username from profiles").get();
  if (
    old?.username &&
    old.username !== profile?.username &&
    !process.argv.includes("--same-owner")
  )
    throw Error("Different or missing account username");
  const totals = { inserted: 0, skipped: 0, updated: 0, failed: 0 };
  const sizes =
    "SELECT (SELECT count(*) FROM records) n,(SELECT count(*) FROM attachments)+(SELECT count(*) FROM reactions)+(SELECT count(*) FROM threads) related";
  const initial = await db.prepare(sizes).first();
  totals.failed =
    JSON.parse(stage.prepare("select summary from imports").get().summary)
      .failed_pages || 0;
  let count = 0;
  for (const { id, mime } of stage.prepare("select * from assets").iterate()) {
    const head = await bucket.head(id);
    if (!head || head.httpMetadata?.contentType !== mime)
      await bucket.put(id, readFileSync(dir + "/" + id), {
        httpMetadata: { contentType: mime },
      });
    if (++count % 500 === 0) console.log(JSON.stringify({ objects: count }));
  }
  for (const table of process.argv.includes("--media-only")
    ? ["assets"]
    : [
        "imports",
        "profiles",
        "assets",
        "threads",
        "thread_hints",
        "aliases",
        "participants",
        "records",
        "attachments",
        "reactions",
        "snapshots",
      ]) {
    const cols = stage
      .prepare("pragma table_info(" + table + ")")
      .all()
      .map((c) => c.name);
    const conflict =
      table === "attachments"
        ? " ON CONFLICT(record,position) DO UPDATE SET asset=excluded.asset WHERE asset IS NULL AND excluded.asset IS NOT NULL"
        : table === "assets"
          ? " ON CONFLICT(id) DO UPDATE SET mime=excluded.mime WHERE mime<>excluded.mime"
          : table === "threads"
            ? " ON CONFLICT(id) DO UPDATE SET title=excluded.title,latest=excluded.latest,preview=excluded.preview,kind=excluded.kind WHERE excluded.latest>threads.latest"
            : table === "reactions"
              ? " ON CONFLICT(record,position) DO UPDATE SET label=excluded.label WHERE label<>excluded.label"
              : "";
    const sql =
      "INSERT OR IGNORE INTO " +
      table +
      " SELECT " +
      cols.map((c) => "json_extract(value,'$." + c + "')").join(",") +
      " FROM json_each(?) WHERE true" +
      conflict;
    let rows = [],
      size = 0,
      n = 0;
    async function flush() {
      if (!rows.length) return;
      const result = await db
        .prepare(sql)
        .bind("[" + rows.join(",") + "]")
        .run();
      if (
        table === "attachments" ||
        table === "reactions" ||
        table === "threads"
      )
        totals.updated += result.meta.changes;
      n += rows.length;
      if (table === "records") {
        if (n % 50000 === 0) console.log(JSON.stringify({ records: n }));
      }
      rows = [];
      size = 0;
    }
    for (const row of stage.prepare("select * from " + table).iterate()) {
      const s = JSON.stringify(row);
      rows.push(s);
      size += s.length;
      if (rows.length >= 500 || size > 400000) await flush();
    }
    await flush();
    console.log(JSON.stringify({ table, rows: n }));
  }
  await indexContacts();
  const final = await db.prepare(sizes).first();
  totals.updated -= final.related - initial.related;
  totals.inserted = final.n - initial.n;
  totals.skipped =
    stage.prepare("select count(*) n from records").get().n - totals.inserted;
  console.log(JSON.stringify(totals));
}
try {
  await load();
} finally {
  await mf.dispose();
}
