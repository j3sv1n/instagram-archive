import { localStorageRuntime } from "../scripts/runtime.mjs";
if (
  !/^\.private\/auth-fixture[-\w]*\/v3$/.test(process.env.ARCHIVE_STATE || "")
)
  throw Error("Isolated test state required");
const m = localStorageRuntime(),
  db = m.db;
try {
  for (const q of [
    "INSERT OR IGNORE INTO imports VALUES('demo',1,'{}')",
    "INSERT OR IGNORE INTO profiles VALUES('demo','sample.archive','Taylor','Sample','','')",
    "INSERT OR IGNORE INTO portraits(handle) VALUES('demo')",
    "INSERT OR IGNORE INTO threads VALUES('" +
      "a".repeat(64) +
      "','Sample','direct',1,'Hi')",
  ])
    await db.prepare(q).run();
} finally {
  await m.dispose();
}
