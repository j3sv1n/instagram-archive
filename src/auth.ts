import type { Database } from "./storage";
import {
  scryptSync,
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { Buffer } from "node:buffer";
import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

type Bindings = { DB: Database; clientSalt?: string };
type Owner = { salt: string; verifier: string; version: number };
const cookie = "archive_session";
const lifetime = 12 * 60 * 60;
const random = () => randomBytes(32).toString("hex");
const digest = (raw: string) => createHash("sha256").update(raw).digest("hex");
function derive(password: string, salt: string, clientSalt?: string) {
  // The constrained runtime receives a 256-bit browser-derived credential over TLS.
  if (clientSalt)
    return createHash("sha256")
      .update(clientSalt + ":" + salt + ":" + password)
      .digest();
  return scryptSync(password, salt, 32, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 48 * 1024 * 1024,
  });
}
function options(c: Context) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Strict" as const,
    path: "/",
  };
}
export async function validSession<T extends Bindings>(
  c: Context<{ Bindings: T }>,
) {
  const raw = getCookie(c, cookie);
  if (!raw || !/^[0-9a-f]{64}$/.test(raw)) return false;
  return !!(await c.env.DB.prepare(
    "SELECT 1 FROM sessions JOIN owner USING(version) WHERE digest=? AND expires>?",
  )
    .bind(digest(raw), Date.now())
    .first());
}
export const auth = new Hono<{ Bindings: Bindings }>()
  .get("/status", async (c) => {
    const db = c.env.DB;
    const owner = await db.prepare("SELECT version FROM owner").first();
    if (c.env.clientSalt && !owner)
      return c.json({ error: "Archive not provisioned" }, 503);
    const profile = c.env.clientSalt
      ? null
      : await db
          .prepare("SELECT username FROM profiles ORDER BY rowid DESC LIMIT 1")
          .first<{ username: string }>();
    return c.json({
      username: profile?.username || "",
      clientSalt: c.env.clientSalt,
      setup: !owner,
      signedIn: !!owner && (await validSession(c)),
    });
  })
  .post("/logout", async (c) => {
    const raw = getCookie(c, cookie);
    if (raw)
      await c.env.DB.prepare("DELETE FROM sessions WHERE digest=?")
        .bind(digest(raw))
        .run();
    deleteCookie(c, cookie, options(c));
    return c.json({ ok: true });
  })
  .post("/:action", async (c) => {
    const action = c.req.param("action");
    if (action === "setup" && c.env.clientSalt) return c.notFound();
    if (!["setup", "login", "change"].includes(action)) return c.notFound();
    if (
      !c.req.header("content-type")?.startsWith("application/json") ||
      Number(c.req.header("content-length") || Infinity) > 4096
    )
      return c.json({ error: "Invalid request" }, 400);
    const input = await c.req
      .json<{ password?: unknown; current?: unknown }>()
      .catch(() => null);
    const password = input?.password;
    if (
      c.env.clientSalt &&
      (typeof password !== "string" || !/^[a-f0-9]{64}$/.test(password))
    )
      return c.json({ error: "Reload to refresh login settings." }, 400);
    if (
      typeof password !== "string" ||
      !password.trim() ||
      password.length > 256 ||
      (action !== "login" && password.length < 12)
    )
      return c.json({ error: "Use 12 to 256 characters." }, 400);
    const db = c.env.DB;
    const owner = await db.prepare("SELECT * FROM owner").first<Owner>();
    if ((action === "setup") !== !owner)
      return c.json({ error: "Setup state changed. Reload the page." }, 409);
    const now = Date.now();
    if (owner) {
      const current = action === "change" ? input?.current : password;
      if (typeof current !== "string" || current.length > 256)
        return c.json({ error: "Enter your current password." }, 400);
      const attempt = await db
        .prepare(
          `INSERT INTO auth_limits VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN until_ms<=? THEN 1 ELSE attempts+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END WHERE attempts<5 OR until_ms<=? RETURNING attempts`,
        )
        .bind(now + 60000, now, now, now)
        .first();
      if (!attempt)
        return c.json(
          { error: "Too many attempts. Try again in one minute." },
          429,
        );
      if (
        !timingSafeEqual(
          derive(current, owner.salt, c.env.clientSalt),
          Buffer.from(owner.verifier, "hex"),
        )
      )
        return c.json({ error: "Incorrect password." }, 401);
      if (action === "change" && password === current)
        return c.json({ error: "Choose a different password." }, 400);
    }
    let version = owner?.version || 0;
    if (action !== "login") {
      const salt = random(),
        verifier = derive(password, salt, c.env.clientSalt).toString("hex");
      const changed = owner
        ? await db
            .prepare(
              "UPDATE owner SET salt=?,verifier=?,version=version+1 WHERE id=1 AND version=?",
            )
            .bind(salt, verifier, version)
            .run()
        : await db
            .prepare("INSERT OR IGNORE INTO owner VALUES(1,?,?,1)")
            .bind(salt, verifier)
            .run();
      if (!changed.meta.changes)
        return c.json({ error: "Credentials changed. Reload the page." }, 409);
      version++;
    }
    const raw = random();
    const results = await db.batch([
      db.prepare("DELETE FROM auth_limits"),
      db
        .prepare(
          "DELETE FROM sessions WHERE expires<=? OR version<>(SELECT version FROM owner)",
        )
        .bind(now),
      db
        .prepare(
          "INSERT INTO sessions SELECT ?,version,? FROM owner WHERE version=?",
        )
        .bind(digest(raw), now + lifetime * 1000, version),
    ]);
    if (!results[2].meta.changes)
      return c.json({ error: "Sign in again." }, 401);
    setCookie(c, cookie, raw, { ...options(c), maxAge: lifetime });
    return c.json({ ok: true });
  });
