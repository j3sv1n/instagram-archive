import type { Database, MediaStore } from "./storage";
import { Hono } from "hono";
export type PhotoEnv = {
  DB: Database;
  MEDIA: MediaStore;
  APIFY_ACTOR?: string;
  APIFY_TOKEN?: string;
  photoBatchSize?: 4 | 10;
};
export const profileActor = "apify~instagram-profile-scraper";
const maxBatchSize = 10;
const maxSize = 5 * 1024 * 1024;
const handlePattern = /^[a-z0-9_.]{1,30}$/;
function configurationError(env: PhotoEnv) {
  if (!env.APIFY_TOKEN?.trim())
    return "Apify API key is missing. Set APIFY_TOKEN on the server to enable photo sync.";
  if (env.APIFY_ACTOR !== profileActor)
    return "Set APIFY_ACTOR to " + profileActor + " to enable photo sync.";
  return null;
}
async function limited(response: Response, limit: number) {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > limit
  )
    throw Error("Invalid response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw Error("Oversized response");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}
type Candidate = {
  username?: unknown;
  profilePicUrlHD?: unknown;
  profilePicUrl?: unknown;
};
class BudgetError extends Error {}
async function verifyFreeBudget(
  env: PhotoEnv,
  cap: number,
  send: typeof fetch,
) {
  const read = async (path: string) => {
    const res = await send("https://api.apify.com/v2/users/me" + path, {
      headers: { Authorization: "Bearer " + env.APIFY_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new BudgetError();
    return (await res.json()).data;
  };
  const account = await read("");
  const plan = account?.plan;
  if (
    account?.isPaying !== false ||
    plan?.id?.toLowerCase() !== "free" ||
    plan.monthlyBasePriceUsd !== 0
  )
    throw new BudgetError();
  const limits = await read("/limits");
  const used = limits?.current?.monthlyUsageUsd,
    limit = limits?.limits?.maxMonthlyUsageUsd,
    credits = plan.monthlyUsageCreditsUsd;
  if (
    ![used, limit, credits].every(Number.isFinite) ||
    used < 0 ||
    limit > credits ||
    Math.min(limit, credits) - used < cap + 0.25
  )
    throw new BudgetError();
}
export async function fetchPortraits(
  env: PhotoEnv,
  names: string[],
  send: typeof fetch = fetch,
) {
  if (configurationError(env) || !names.length || names.length > maxBatchSize)
    throw new BudgetError();
  const cap = (names.length * 26) / 10000;
  await verifyFreeBudget(env, cap, send);
  const res = await send(
    "https://api.apify.com/v2/acts/" +
      env.APIFY_ACTOR +
      "/run-sync-get-dataset-items?maxTotalChargeUsd=" +
      cap +
      "&fields=username,profilePicUrl,profilePicUrlHD",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.APIFY_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ usernames: names, includeAboutSection: false }),
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    },
  );
  const rows: Candidate[] = JSON.parse(
    new TextDecoder().decode(await limited(res, 4000000)),
  );
  if (!Array.isArray(rows)) throw Error("Invalid provider response");
  const found = new Map<string, string>();
  for (const row of rows) {
    const name =
      typeof row?.username === "string" ? row.username.toLowerCase() : "";
    const image = row?.profilePicUrlHD || row?.profilePicUrl;
    if (!names.includes(name) || found.has(name) || typeof image !== "string")
      continue;
    let storing = false;
    try {
      const url = new URL(image);
      if (
        url.protocol !== "https:" ||
        url.port ||
        url.username ||
        url.password ||
        !/(\.cdninstagram\.com|\.fbcdn\.net)$/.test(url.hostname)
      )
        continue;
      const bytes = await limited(
        await send(url, {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        }),
        maxSize,
      );
      const head = Array.from(bytes.slice(0, 12)).join(",");
      const mime = head.startsWith("255,216,255,")
        ? "image/jpeg"
        : head.startsWith("137,80,78,71,13,10,26,10,")
          ? "image/png"
          : head.startsWith("82,73,70,70,") && head.endsWith(",87,69,66,80")
            ? "image/webp"
            : "";
      if (!mime) continue;
      const key = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (x) => x.toString(16).padStart(2, "0"),
      ).join("");
      storing = true;
      if (!(await env.MEDIA.head(key)))
        await env.MEDIA.put(key, bytes, {
          httpMetadata: { contentType: mime },
        });
      await env.DB.prepare("INSERT OR IGNORE INTO assets VALUES(?,?,?)")
        .bind(key, mime, bytes.length)
        .run();
      found.set(name, key);
    } catch (error) {
      if (storing) throw error;
      /* An unavailable image must not replace a cached photo. */
    }
  }
  return found;
}
export const portraits = new Hono<{ Bindings: PhotoEnv }>()
  .get("/status", async (c) => {
    const stats = await c.env.DB.prepare(
      "SELECT count(*) total,count(asset) cached,count(*)-count(attempted) pending,max(retrieved) latest FROM portraits",
    ).first();
    const reason = configurationError(c.env);
    return c.json({
      ...stats,
      configured: !reason,
      reason,
      batchSize: c.env.photoBatchSize ?? maxBatchSize,
    });
  })
  .post("/link", async (c) => {
    if (Number(c.req.header("content-length") || Infinity) > 1024)
      return c.json({ error: "Invalid request" }, 400);
    const body = await c.req
      .json<{ id: string; handle: string }>()
      .catch(() => null);
    if (!body || typeof body.handle !== "string" || !/^\w{64}$/.test(body.id))
      return c.json({ error: "Invalid chat" }, 400);
    const handle = body.handle.toLowerCase().trim().replace(/^@/, "");
    const db = c.env.DB;
    if (
      !(await db
        .prepare("SELECT 1 FROM threads WHERE id=? AND kind!='group'")
        .bind(body.id)
        .first())
    )
      return c.json({ error: "Choose a direct chat" }, 400);
    if (!handle)
      await db.batch([
        db
          .prepare("INSERT OR IGNORE INTO unlinked_chats VALUES(?)")
          .bind(body.id),
        db.prepare("DELETE FROM chat_handles WHERE thread=?").bind(body.id),
      ]);
    else {
      if (!handlePattern.test(handle))
        return c.json({ error: "Enter an Instagram username" }, 400);
      await db.batch([
        db.prepare("DELETE FROM unlinked_chats WHERE thread=?").bind(body.id),
        db
          .prepare("INSERT OR IGNORE INTO portraits(handle) VALUES(?)")
          .bind(handle),
        db
          .prepare("INSERT OR REPLACE INTO chat_handles VALUES(?,?)")
          .bind(body.id, handle),
      ]);
    }
    return c.json({ ok: true });
  })
  .post("/sync", async (c) => {
    const reason = configurationError(c.env);
    if (reason) return c.json({ error: reason }, 409);
    const batchSize = c.env.photoBatchSize ?? maxBatchSize;
    const { mode = "", cursor = "" } = c.req.query();
    if (
      !["new", "refresh", "sample"].includes(mode) ||
      (cursor && !handlePattern.test(cursor))
    )
      return c.json({ error: "Invalid batch" }, 400);
    const db = c.env.DB,
      now = Date.now();
    const lock = await db
      .prepare(
        "INSERT INTO photo_lock VALUES(1,?) ON CONFLICT(id) DO UPDATE SET until_ms=excluded.until_ms WHERE until_ms<=? RETURNING id",
      )
      .bind(now + 300000, now)
      .first();
    if (!lock)
      return c.json(
        { error: "A batch is already running. Wait before retrying." },
        429,
      );
    try {
      const names = (
        await db
          .prepare(
            "SELECT handle FROM portraits WHERE handle>? AND (?='refresh' OR attempted IS NULL) ORDER BY handle LIMIT ?",
          )
          .bind(cursor, mode, mode === "sample" ? 1 : batchSize)
          .all<{ handle: string }>()
      ).results.map((x) => x.handle);
      if (!names.length) return c.json({ processed: 0, saved: 0, next: "" });
      const found = await fetchPortraits(c.env, names);
      await db.batch(
        names.map((name) =>
          found.has(name)
            ? db
                .prepare(
                  "UPDATE portraits SET asset=?,retrieved=?,attempted=? WHERE handle=?",
                )
                .bind(found.get(name), now, now, name)
            : db
                .prepare("UPDATE portraits SET attempted=? WHERE handle=?")
                .bind(now, name),
        ),
      );
      return c.json({
        processed: names.length,
        saved: found.size,
        next: names.length === batchSize ? names[names.length - 1] : "",
      });
    } catch (error) {
      if (error instanceof BudgetError)
        return c.json(
          {
            error:
              "Sync stopped. Check the supported actor, Free plan and remaining credits. A $0.25 reserve is required.",
          },
          409,
        );
      return c.json(
        {
          error:
            "Photo sync failed. Check the provider and storage quotas before retrying.",
        },
        502,
      );
    } finally {
      await db
        .prepare("UPDATE photo_lock SET until_ms=? WHERE id=1 AND until_ms=?")
        .bind(Date.now() + 2500, now + 300000)
        .run();
    }
  });
