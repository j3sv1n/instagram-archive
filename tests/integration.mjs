import assert from "node:assert/strict";
import { localStorageRuntime } from "../scripts/runtime.mjs";
const mf = localStorageRuntime();
try {
  const db = mf.db;
  const bucket = mf.media;
  const row = await db
    .prepare("select count(*) n,sum(mine) sent from records")
    .first();
  assert.equal(row.n, 3);
  assert.equal(row.sent, 2);
  assert.equal(
    (await db.prepare("select count(*) n from aliases").first()).n,
    2,
  );
  assert.equal(
    (
      await db
        .prepare("select count(*) n from search where search match 'hello'")
        .first()
    ).n,
    2,
  );
  const { id } = await db.prepare("select id from assets").first();
  const obj = await bucket.get(id);
  assert.equal(obj.httpMetadata.contentType, "audio/mp4");
  assert.equal(await obj.text(), "test");
} finally {
  await mf.dispose();
}
