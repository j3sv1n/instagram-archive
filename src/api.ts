import {
  anniversaries,
  localDashboard,
  overview,
  type DashboardQueries,
} from "./dashboard";
import { contactCategories, handleMatch, handleNeedle } from "./contacts";
import { auth, validSession } from "./auth";
import { portraits, type PhotoEnv } from "./portraits";
import { Hono } from "hono";
type Env = PhotoEnv & {
  clientSalt?: string;
  reader?: {
    dashboard: DashboardQueries;
    counts: string;
    stories: "days";
    records: (query: Record<string, string>) => Promise<Entry[]>;
  };
  authorize?: (request: Request) => Promise<boolean>;
};
export type Entry = {
  portrait: string | null;
  id: string;
  category: string;
  thread: string | null;
  author: string;
  body: string;
  ts: number;
  raw: string;
  seq: number;
  mine: number;
  links: string;
  media: string;
  reactions: string;
};
export type Thread = {
  portrait: string | null;
  handle: string | null;
  id: string;
  title: string;
  kind: string;
  preview: string;
  latest: number;
};
type Profile = {
  username: string;
  name: string;
  bio: string;
  photo: string;
  website: string;
};
const hash = /^[a-f0-9]{64}$/;
export function createApp(local = false) {
  const app = new Hono<{ Bindings: Env }>();
  app.onError((_, c) => c.json({ error: "Archive query failed" }, 500));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    const url = new URL(c.req.url);
    if (
      c.req.method === "POST" &&
      url.pathname === "/api/preferences" &&
      Number(c.req.header("content-length") || 0) > 4096
    )
      return c.json({ error: "Too large" }, 413);
    if (local) {
      if (
        !["127.0.0.1", "localhost"].includes(url.hostname) ||
        c.req.header("sec-fetch-site") === "cross-site"
      )
        return c.json({ error: "Local only" }, 403);
    } else if (!(await c.env.authorize?.(c.req.raw)))
      return c.json({ error: "Unauthorized" }, 401);
    if (c.req.method === "POST" && c.req.header("Origin") !== url.origin)
      return c.json({ error: "Invalid origin" }, 403);
    const open =
      (c.req.method === "GET" && url.pathname === "/api/auth/status") ||
      (c.req.method === "POST" &&
        ["/api/auth/setup", "/api/auth/login", "/api/auth/logout"].includes(
          url.pathname,
        ));
    if (!open && !(await validSession(c)))
      return c.json({ error: "Sign in required" }, 401);
    await next();
  });
  app.route("/api/auth", auth);
  app.route("/api/portraits", portraits);
  return app
    .get("/api/dashboard", async (c) => {
      const { DB, reader } = c.env;
      return c.json(
        await overview(DB, reader?.dashboard ?? localDashboard(DB)),
      );
    })
    .get("/api/memory", async (c) => {
      const skip = c.req.query("skip") || "";
      if (skip && !hash.test(skip))
        return c.json({ error: "Invalid memory" }, 400);
      const queries = c.env.reader?.dashboard ?? localDashboard(c.env.DB);
      const anniversary = skip
        ? null
        : await queries.memory(anniversaries(new Date()), "");
      const item = anniversary ?? (await queries.memory([], skip));
      return c.json({ item, anniversary: !!anniversary });
    })
    .get("/api/profile", async (c) => {
      const db = c.env.DB;
      const [user, stats, imports, storage, prefs, people] = await db.batch<
        Record<string, unknown>
      >([
        db.prepare(
          "SELECT profiles.* FROM profiles JOIN imports USING(id) ORDER BY created DESC LIMIT 1",
        ),
        db.prepare(
          c.env.reader?.counts ??
            "SELECT category,count(*) n FROM records GROUP BY category",
        ),
        db.prepare("SELECT * FROM imports ORDER BY created DESC LIMIT 20"),
        db.prepare("SELECT count(*) objects,sum(bytes) bytes FROM assets"),
        db.prepare("SELECT * FROM preferences LIMIT 500"),
        db.prepare("SELECT count(*) n FROM threads"),
      ]);
      return c.json({
        user: user.results[0] as Profile | undefined,
        stats: Object.fromEntries(
          stats.results.map((x) => [String(x.category), Number(x.n)]),
        ),
        imports: imports.results as {
          id: string;
          created: number;
          summary: string;
        }[],
        storage: storage.results[0] as { objects: number; bytes: number },
        prefs: Object.fromEntries(
          prefs.results.map((x) => [String(x.id), String(x.value)]),
        ),
        threads: Number(people.results[0].n),
      });
    })
    .post("/api/preferences", async (c) => {
      const input = await c.req
        .json<{ id?: unknown; value?: unknown }>()
        .catch(() => null);
      const { id, value } = input || {};
      if (
        typeof id !== "string" ||
        !/^(theme|name|photo|alias-[a-f0-9]{64}|avatar-[a-f0-9]{64}|mark-[a-f0-9]{64})$/.test(
          id,
        ) ||
        typeof value !== "string" ||
        value.length > 200
      )
        return c.json({ error: "Invalid preference" }, 400);
      await c.env.DB.prepare("INSERT OR REPLACE INTO preferences VALUES(?,?)")
        .bind(id, value)
        .run();
      return c.json({ ok: true });
    })
    .get("/api/threads", async (c) => {
      const { q = "", kind = "", id = "", offset = "0" } = c.req.query();
      if (q.length > 120 || !/^\d{1,6}$/.test(offset))
        return c.json({ error: "Invalid query" }, 400);
      const results = await c.env.DB.prepare(
        "SELECT threads.*,h.handle,p.asset portrait FROM threads LEFT JOIN chat_handles h ON h.thread=threads.id LEFT JOIN portraits p ON p.handle=h.handle WHERE (?='' OR id=?) AND (?='' OR kind=?) AND (title LIKE ? OR id IN (SELECT thread FROM participants WHERE name LIKE ?) OR id IN (SELECT thread FROM aliases WHERE title LIKE ?) OR id IN (SELECT substr(id,7) FROM preferences WHERE id LIKE 'alias-%' AND value LIKE ?)) ORDER BY latest DESC,id DESC LIMIT 40 OFFSET ?",
      )
        .bind(id, id, kind, kind, ...Array(4).fill("%" + q + "%"), +offset)
        .all<Thread>();
      const people = id
        ? (
            await c.env.DB.prepare(
              "SELECT name FROM participants WHERE thread=? LIMIT 200",
            )
              .bind(id)
              .all<{ name: string }>()
          ).results.map((p) => p.name)
        : [];
      const aliases = id
        ? (
            await c.env.DB.prepare(
              "SELECT title FROM aliases WHERE thread=? LIMIT 50",
            )
              .bind(id)
              .all<{ title: string }>()
          ).results.map((x) => x.title)
        : [];
      return c.json({ items: results.results, people, aliases });
    })
    .get("/api/calendar", async (c) => {
      const { month = "" } = c.req.query();
      if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
        return c.json({ error: "Invalid month" }, 400);
      const stories = c.env.reader
        ? "days WHERE 1"
        : "records WHERE category='stories'";
      const months = (
        await c.env.DB.prepare(
          "SELECT strftime('%Y-%m',ts/1000,'unixepoch') month FROM " +
            stories +
            " AND ts>0 GROUP BY month ORDER BY month DESC LIMIT 240",
        ).all<{ month: string }>()
      ).results.map((x) => x.month);
      const active = month || months[0];
      if (!active) return c.json({ active: "", months, days: [] });
      const start = Date.parse(active + "-01T00:00:00Z"),
        end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      const days = (
        await c.env.DB.prepare(
          "SELECT cast(strftime('%d',ts/1000,'unixepoch') as integer) day,count(*) total FROM " +
            stories +
            " AND ts>=? AND ts<? GROUP BY day LIMIT 31",
        )
          .bind(start, end.getTime())
          .all<{ day: number; total: number }>()
      ).results;
      return c.json({ active, months, days });
    })
    .get("/api/records", async (c) => {
      const {
        q = "",
        category = "",
        thread = "",
        person = "",
        before = "",
        after = "",
        day = "",
        media = "",
        id = "",
        batch = "",
        until = "",
        marks = "",
      } = c.req.query();
      if (
        q.length > 120 ||
        category.length > 500 ||
        person.length > 120 ||
        [thread, before, after, id, batch].some((x) => x && !hash.test(x)) ||
        [day, until].some((x) => x && !/^\d{1,15}$/.test(x))
      )
        return c.json({ error: "Invalid filter" }, 400);
      if (
        category.split(",").length > 40 ||
        [before, after, id].filter(Boolean).length > 1
      )
        return c.json({ error: "Invalid cursor or category" }, 400);
      if (c.env.reader)
        return c.json({
          items: await c.env.reader.records({
            q,
            category,
            thread,
            person,
            before,
            after,
            day,
            media,
            id,
            batch,
            until,
            marks,
          }),
        });
      const where: string[] = [],
        values: (string | number)[] = [];
      function add(sql: string, ...args: (string | number)[]) {
        where.push(sql);
        values.push(...args);
      }
      if (id) add("r.id=?", id);
      if (thread) add("thread=?", thread);
      if (person) add("author LIKE ?", "%" + person + "%");
      if (day) add("ts>=?", +day);
      if (until) add("ts<?", +until);
      if (batch)
        add("r.id IN (SELECT record FROM snapshots WHERE batch=?)", batch);
      if (marks)
        add(
          "r.id IN (SELECT substr(id,6) FROM preferences WHERE id LIKE 'mark-%' AND value='1')",
        );
      if (media)
        add(
          "EXISTS(SELECT 1 FROM attachments WHERE record=r.id AND asset IS NOT NULL)",
        );
      if (category) {
        const cats = category.split(",");
        if (cats.length > 40) return c.json({ error: "Too many filters" }, 400);
        add("category IN (" + cats.map(() => "?").join(",") + ")", ...cats);
      }
      if (q.trim()) {
        const terms = q.match(/[\p{L}\p{M}\p{N}]+/gu);
        if (terms) {
          const needle = handleNeedle(q, category, thread);
          const match = terms.map((t) => '"' + t + '"*').join(" AND ");
          // Keep both sides indexed even when searching the whole archive.
          const contacts = needle
            ? ` UNION ALL SELECT rowid FROM records WHERE category IN (${contactCategories}) AND ${handleMatch("author")}`
            : "";
          add(
            `r.rowid IN (SELECT rowid FROM search WHERE search MATCH ?${contacts})`,
            match,
            ...(needle ? [needle] : []),
          );
        } else add("instr(body,?)>0", q);
      }
      if (before || after)
        add(
          "(ts,seq,r.id) " +
            (after ? ">" : "<") +
            " (SELECT ts,seq,id FROM records WHERE id=?)",
          after || before,
        );
      const order = after ? "ASC" : "DESC";
      const sql = `SELECT r.*,CASE WHEN r.category IN (${contactCategories}) THEN (SELECT asset FROM portraits WHERE handle=lower(r.author)) END portrait,
 (SELECT json_group_array(json_object('id',asset,'mime',mime)) FROM attachments a LEFT JOIN assets s ON a.asset=s.id WHERE a.record=r.id ORDER BY position) media,
 (SELECT json_group_array(label) FROM reactions WHERE record=r.id ORDER BY position) reactions
 FROM records r WHERE ${where.join(" AND ") || "1"} ORDER BY ts ${order},seq ${order},r.id ${order} LIMIT 40`;
      return c.json({
        items: (
          await c.env.DB.prepare(sql)
            .bind(...values)
            .all<Entry>()
        ).results,
      });
    })
    .post("/api/photo", async (c) => {
      const mime = c.req.header("content-type") || "";
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(mime) ||
        Number(c.req.header("content-length") || Infinity) > 5242880
      )
        return c.json({ error: "Invalid photo" }, 400);
      const bytes = await c.req.arrayBuffer();
      const sig = Array.from(
        new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)),
      ).join(",");
      if (!(
        (mime === "image/jpeg" && sig.startsWith("255,216,255")) ||
        (mime === "image/png" && sig.startsWith("137,80,78,71,13,10,26,10")) ||
        (mime === "image/webp" &&
          sig.startsWith("82,73,70,70") &&
          sig.endsWith("87,69,66,80"))
      ))
        return c.json({ error: "Invalid signature" }, 400);
      const id = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      await c.env.MEDIA.put(id, bytes, { httpMetadata: { contentType: mime } });
      await c.env.DB.prepare("INSERT OR IGNORE INTO assets VALUES(?,?,?)")
        .bind(id, mime, bytes.byteLength)
        .run();
      return c.json({ id });
    })
    .get("/api/media/:key", async (c) => {
      const key = c.req.param("key");
      if (!hash.test(key)) return c.notFound();
      const range = c.req.header("range");
      const obj = await c.env.MEDIA.head(key);
      if (!obj) return c.notFound();
      let start = 0,
        end = obj.size - 1;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (m) {
          start = m[1] ? +m[1] : Math.max(0, obj.size - Number(m[2]));
          if (m[1] && m[2]) end = Math.min(end, +m[2]);
        }
        if (!m || (!m[1] && !m[2]) || start > end)
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": "bytes */" + obj.size },
          });
        c.header("Content-Range", `bytes ${start}-${end}/${obj.size}`);
      }
      const length = end - start + 1;
      const data = await c.env.MEDIA.get(
        key,
        range ? { range: { offset: start, length } } : {},
      );
      if (!data) return c.notFound();
      c.header(
        "Content-Type",
        obj.httpMetadata?.contentType || "application/octet-stream",
      );
      c.header("Accept-Ranges", "bytes");
      c.header("Content-Length", String(length));
      return c.body(data.body, range ? 206 : 200);
    });
}
const app = createApp();
export type App = typeof app;
export default app;
