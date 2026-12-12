import { build } from "esbuild";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
const dir = ".private/free-snapshot/";
await build({
  entryPoints: [
    "providers/cloudflare/reader.ts",
    "providers/cloudflare/media.ts",
  ],
  format: "esm",
  platform: "node",
  bundle: true,
  outdir: ".private/free-check",
  outExtension: { ".js": ".mjs" },
});
const { packedReader } = await import("../../.private/free-check/reader.mjs");
const { packedMedia } = await import("../../.private/free-check/media.mjs");
const packed = new DatabaseSync(dir + "snapshot.db", { readOnly: true });
const source = new DatabaseSync(".private/archive/archive.sqlite", {
  readOnly: true,
});
const db = {
  prepare: (q) => ({
    bind: (...v) => ({
      first: () => packed.prepare(q).get(...v),
      all: () => ({ results: packed.prepare(q).all(...v) }),
    }),
  }),
};
const reader = packedReader(db);
const thread = source
  .prepare(
    "SELECT thread FROM records WHERE thread IS NOT NULL GROUP BY thread ORDER BY count(*) DESC LIMIT 1",
  )
  .get().thread;
const ordering = " ORDER BY ts DESC,seq DESC,id DESC LIMIT 40";
const newest = source
  .prepare("SELECT id FROM records WHERE thread=?" + ordering)
  .all(thread);
for (const [filters, where, values] of [
  [{}, "1", []],
  [{ category: "stories" }, "category=?", ["stories"]],
  [{ category: "posts,reels" }, "category IN ('posts','reels')", []],
  [{ thread }, "thread=?", [thread]],
  [
    { thread, before: newest.at(-1).id },
    "thread=? AND (ts,seq,id)<(SELECT ts,seq,id FROM records WHERE id=?)",
    [thread, newest.at(-1).id],
  ],
  [{ id: newest[0].id }, "id=?", [newest[0].id]],
  [{ category: "followers" }, "category=?", ["followers"]],
  [
    { media: "1", thread },
    "thread=? AND EXISTS(SELECT 1 FROM attachments WHERE record=records.id AND asset IS NOT NULL)",
    [thread],
  ],
]) {
  const expected = source
    .prepare("SELECT id FROM records WHERE " + where + ordering)
    .all(...values);
  const start = performance.now();
  const rows = await reader.records(filters);
  assert(
    rows.length === expected.length &&
      rows.every((x, i) => x.id === expected[i].id),
  );
  console.log(
    Object.keys(filters).join(",") || "global",
    rows.length,
    Math.round(performance.now() - start),
    "ms",
  );
}
const result = await reader.records({ q: "the" });
assert(result.length && result.every((x) => /the/i.test(x.body + x.author)));
const report = JSON.parse(readFileSync(dir + "report.json"));
let total = 0;
for (let i = 0; i < report.kv_writes; i++) {
  const [{ key, value }] = JSON.parse(
    readFileSync(dir + "kv-" + String(i).padStart(4, "0") + ".json"),
  );
  const raw = Buffer.from(value, "base64");
  const store = packedMedia(db, {
    get: (k) => {
      assert(k === key);
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
    },
  });
  for (const { id, bytes, offset } of packed
    .prepare("select * from objects join assets using(id) where pack=?")
    .all(key)) {
    assert(
      createHash("sha256")
        .update(raw.subarray(offset, offset + bytes))
        .digest("hex") === id,
    );
    if (!offset) {
      const chunk = await store.get(id, { range: { offset: 1, length: 3 } });
      assert(
        Buffer.from(await new Response(chunk.body).arrayBuffer()).equals(
          raw.subarray(1, 4),
        ),
      );
    }
    total++;
  }
}
assert(total === source.prepare("SELECT count(*) n FROM assets").get().n);
console.log("Verified objects", total, "search hits", result.length);
