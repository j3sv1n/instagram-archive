// Exercise the actual SQL against disposable local D1. No remote credentials or writes.
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { build } from "esbuild";
import assert from "node:assert/strict";
const snapshot = ".private/free-snapshot/";
const temp = mkdtempSync(".private/free-emulation-");
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: "127.0.0.1",
    resourcePersistencePath: temp,
    workers: [
      {
        name: "test",
        script: "export default {fetch(){return new Response()}}",
        modules: true,
        compatibilityDate: "2026-10-01",
        d1Databases: ["DB"],
        kvNamespaces: ["MEDIA"],
      },
    ],
  }),
);
try {
  const db = await mf.getD1Database("DB");
  const kv = await mf.getKVNamespace("MEDIA");
  const report = JSON.parse(readFileSync(snapshot + "report.json"));
  let writes = 0,
    statements = 0;
  const seed = spawn(
    "python",
    [
      "-c",
      `import json,sqlite3
s=''
for line in open('.private/free-snapshot/seed.sql',encoding='utf8'):
 s+=line
 if sqlite3.complete_statement(s):
  print(json.dumps(s))
  s=''
assert not s`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const done = new Promise((resolve) => seed.on("exit", resolve));
  const lines = createInterface({ input: seed.stdout, crlfDelay: Infinity });
  let batch = [],
    length = 0;
  async function commit() {
    if (!batch.length) return;
    const results = await db.batch(batch);
    writes += results.reduce((sum, r) => sum + r.meta.rows_written, 0);
    statements += batch.length;
    batch = [];
    length = 0;
  }
  try {
    for await (const line of lines) {
      const query = JSON.parse(line);
      batch.push(db.prepare(query));
      length += Buffer.byteLength(query);
      if (batch.length >= 50 || length > 300000) await commit();
    }
    await commit();
    assert.equal(await done, 0);
  } catch (e) {
    seed.kill();
    console.error(
      "Local D1 rejected a batch near statement",
      statements,
      "error type",
      e.name,
    );
    process.exitCode = 1;
  }
  if (!process.exitCode) {
    const row = await db.prepare("SELECT sum(n) n FROM pages").first();
    assert.equal(row.n, report.records);
    await build({
      entryPoints: [
        "providers/cloudflare/reader.ts",
        "providers/cloudflare/media.ts",
      ],
      format: "esm",
      platform: "node",
      bundle: true,
      outdir: temp,
      outExtension: { ".js": ".mjs" },
    });
    const { packedReader } = await import("../../" + temp + "/reader.mjs");
    const { packedMedia } = await import("../../" + temp + "/media.mjs");
    const reader = packedReader(db);
    const first = await reader.records({ category: "messages" });
    assert.equal(first.length, 40);
    const second = await reader.records({
      before: first.at(-1).id,
      category: "messages",
    });
    assert.equal(new Set([...first, ...second].map((x) => x.id)).size, 80);
    assert.equal(
      (await reader.records({ id: first[0].id }))[0].id,
      first[0].id,
    );
    assert((await reader.records({ q: "the" })).length > 0);
    const [{ key, value }] = JSON.parse(
      readFileSync(snapshot + "kv-0000.json"),
    );
    const raw = Buffer.from(value, "base64");
    await kv.put(key, raw);
    const slot = await db
      .prepare("SELECT id FROM objects WHERE pack=? AND offset=0")
      .bind(key)
      .first();
    const response = await packedMedia(db, kv).get(slot.id, {
      range: { offset: 2, length: 8 },
    });
    assert(
      Buffer.from(await new Response(response.body).arrayBuffer()).equals(
        raw.subarray(2, 10),
      ),
    );
    const stats = {
      statements,
      writes,
      records: row.n,
      singleDayMargin: writes <= 90000,
    };
    writeFileSync(snapshot + "emulation.json", JSON.stringify(stats));
    console.log(stats);
    if (!stats.singleDayMargin) process.exitCode = 1;
  }
} finally {
  await mf.dispose();
  rmSync(temp, { recursive: true, force: true });
}
