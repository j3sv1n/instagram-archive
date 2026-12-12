import { chromium } from "playwright";
import { localStorageRuntime } from "./runtime.mjs";
import assert from "node:assert/strict";
const mf = localStorageRuntime();
const b = await chromium.launch({ channel: "chromium" });
try {
  const page = await b.newPage();
  const root = "http://127.0.0.1:8787";
  if (!process.env.ARCHIVE_TEST_PASSWORD)
    throw Error("Set ARCHIVE_TEST_PASSWORD for the populated archive");
  const login = await page.request.post(root + "/api/auth/login", {
    headers: { Origin: root },
    data: { password: process.env.ARCHIVE_TEST_PASSWORD },
  });
  assert.equal(login.status(), 200);
  await page.goto(root + "/#profile");
  await page.waitForSelector(".me");
  const db = mf.db;
  const bucket = mf.media;
  const user = await db
    .prepare("select * from profiles order by rowid desc limit 1")
    .first();
  let count = 0,
    cursor;
  do {
    const page = await bucket.list({ cursor, limit: 500 });
    count += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const stats = await db
    .prepare(
      "select (select count(*) from assets) assets,(select count(*) from records) records, (select count(*) from reactions) reactions,(select count(*) from attachments where asset is null) missing",
    )
    .first();
  console.log("Persistent objects", count, stats);
  assert.equal(count, stats.assets);
  const matches = await page.evaluate(
    (u) =>
      [u.username, u.name, u.bio].every((t) =>
        document.querySelector(".me").textContent.includes(t),
      ),
    user,
  );
  console.log("profile matches", matches);
  const results = [];
  for (const mime of [
    "audio/mp4",
    "audio/ogg",
    "audio/aac",
    "video/mp4",
    "image/jpeg",
  ]) {
    const asset = await db
      .prepare("select id from assets where mime=? order by bytes desc limit 1")
      .bind(mime)
      .first();
    if (!asset) continue;
    const result = await page.evaluate(
      async ({ id, mime }) => {
        const f = document.createElement(
          mime.split("/")[0] === "image" ? "img" : mime.split("/")[0],
        );
        f.src = "/api/media/" + id;
        f.muted = true;
        const res = await fetch(f.src, { headers: { Range: "bytes=0-20" } });
        let played = false;
        try {
          if (f.tagName === "IMG") {
            await f.decode();
            played = f.naturalWidth > 0;
          } else {
            await f.play();
            await new Promise((r) => setTimeout(r, 450));
            played = f.currentTime > 0;
            f.pause();
          }
        } catch {}
        return [
          res.status,
          res.headers.get("content-type"),
          played,
          f.error?.code,
        ];
      },
      { id: asset.id, mime },
    );
    console.log(mime, result);
    results.push(result[2] && result[1] === mime && result[0] === 206);
  }
  const hit = await db
    .prepare(
      "select thread,id from records where id in (select record from reactions) and thread is not null limit 1",
    )
    .first();
  await page.goto(root + "/#messages/" + hit.thread + "/" + hit.id);
  await page.waitForSelector(".hit .reaction");
  console.log("reaction jump", await page.locator(".hit .reaction").count());
  const thread = (
    await db
      .prepare(
        "select thread from records where thread is not null group by thread order by count(*) desc limit 1",
      )
      .first()
  ).thread;
  await page.goto(root + "/#messages/" + thread);
  await page.waitForSelector(".history .load");
  await page.locator(".history .load").first().click();
  await page.waitForFunction(
    () => document.querySelectorAll(".history [id]").length >= 80,
  );
  console.log("older", await page.locator(".history [id]").count());
  await page.request.post(root + "/api/auth/logout", {
    headers: { Origin: root },
  });
  assert(matches && results.every(Boolean));
} finally {
  await b.close();
  await mf.dispose();
}
