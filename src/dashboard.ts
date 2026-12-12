import type { Database } from "./storage";
import type { Thread } from "./api";

export type Memory = {
  id: string;
  ts: number;
  thread: string | null;
  category: string;
  author: string;
  body: string;
  title: string | null;
};
type Span = { first: number | null; last: number | null };
type Busiest = { id: string; title: string; total: number };
export type DashboardQueries = {
  span: string;
  busiest: string;
  memory: (days: number[], skip: string) => Promise<Memory | null>;
};
export const memoryCategories =
  "'stories','posts','archived_posts','reels','messages','post_comments','reels_comments','liked_posts','liked_comments','story_likes','saved_posts'";
export const anniversaryOrder = `CASE WHEN category='stories' THEN 0
  WHEN category IN ('posts','archived_posts','reels') THEN 1 ELSE 2 END`;
export const dayMs = 86400000;

// UTC, like the archive calendar. Skip years without a February 29.
export function anniversaries(today: Date) {
  const days = [];
  for (let year = 2010; year < today.getUTCFullYear(); year++) {
    const ts = Date.UTC(year, today.getUTCMonth(), today.getUTCDate());
    if (new Date(ts).getUTCMonth() === today.getUTCMonth()) days.push(ts);
  }
  return days;
}

export function localDashboard(db: Database): DashboardQueries {
  return {
    span: "SELECT (SELECT min(ts) FROM records WHERE ts>0) first, (SELECT max(ts) FROM records WHERE ts>0) last",
    busiest: `SELECT t.id,t.title,b.total FROM threads t JOIN
      (SELECT thread,count(*) total FROM records WHERE thread IS NOT NULL
       GROUP BY thread ORDER BY total DESC,thread LIMIT 1) b ON t.id=b.thread`,
    async memory(days, skip) {
      const fields = `r.id,r.ts,r.thread,r.category,r.author,substr(r.body,1,240) body,
        (SELECT title FROM threads WHERE id=r.thread) title`;
      const eligible = `r.category IN (${memoryCategories}) AND r.ts>0 AND r.id<>?`;
      if (days.length) {
        return db
          .prepare(
            `SELECT ${fields} FROM json_each(?) d
          CROSS JOIN records r INDEXED BY recent
          WHERE r.ts>=d.value AND r.ts<d.value+${dayMs} AND ${eligible}
          ORDER BY ${anniversaryOrder},random() LIMIT 1`,
          )
          .bind(JSON.stringify(days), skip)
          .first<Memory>();
      }
      // Seek to a random position and wrap once, avoiding a full archive sort.
      const start = await db
        .prepare("SELECT coalesce(max(rowid),0) n FROM records")
        .first<{ n: number }>();
      const pivot = Math.floor(Math.random() * (start?.n || 0));
      for (const op of [">", "<="]) {
        const hit = await db
          .prepare(
            `SELECT ${fields} FROM records r NOT INDEXED
          WHERE r.rowid ${op} ? AND ${eligible} LIMIT 1`,
          )
          .bind(pivot, skip)
          .first<Memory>();
        if (hit) return hit;
      }
      return null;
    },
  };
}

export async function overview(db: Database, queries: DashboardQueries) {
  const [span, busiest, recent] = await db.batch([
    db.prepare(queries.span),
    db.prepare(queries.busiest),
    db.prepare(`SELECT t.*,h.handle,p.asset portrait FROM threads t
      LEFT JOIN chat_handles h ON h.thread=t.id LEFT JOIN portraits p ON p.handle=h.handle
      ORDER BY t.latest DESC,t.id DESC LIMIT 5`),
  ]);
  return {
    span: span.results[0] as Span,
    busiest: (busiest.results[0] ?? null) as Busiest | null,
    recent: recent.results as Thread[],
  };
}
