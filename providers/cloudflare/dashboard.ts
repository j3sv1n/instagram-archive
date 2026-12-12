import type { Database } from "../../src/storage";
import {
  dayMs,
  anniversaryOrder,
  memoryCategories,
  type DashboardQueries,
  type Memory,
} from "../../src/dashboard";

export function packedDashboard(db: Database): DashboardQueries {
  return {
    span: `SELECT min(CASE WHEN lo>0 THEN lo WHEN hi>0 THEN
      (SELECT min(json_extract(value,'$[1]')) FROM json_each(items) WHERE json_extract(value,'$[1]')>0)
      END) first, max(nullif(hi,0)) last FROM pages`,
    busiest: `SELECT t.id,t.title,b.total FROM threads t JOIN
      (SELECT thread,sum(n) total FROM pages WHERE thread IS NOT NULL
      GROUP BY thread ORDER BY total DESC,thread LIMIT 1) b ON t.id=b.thread`,
    async memory(days, skip) {
      // Shuffle only block IDs. Expand overlapping blocks until a row qualifies.
      const candidates = days.length
        ? `SELECT p.id, d.value day FROM pages p JOIN json_each(?) d ON
             p.hi>=d.value AND p.lo<d.value+${dayMs}`
        : "SELECT p.id, 0 day FROM pages p";
      const matches = `json_extract(j.value,'$[0]')<>? AND json_extract(j.value,'$[1]')>0
        ${days.length ? `AND json_extract(j.value,'$[1]')>=c.day AND json_extract(j.value,'$[1]')<c.day+${dayMs}` : ""}`;
      return db
        .prepare(
          `WITH candidates AS MATERIALIZED (
        ${candidates} WHERE p.category IN (${memoryCategories}) AND p.hi>0
        ORDER BY ${days.length ? anniversaryOrder + "," : ""} random() LIMIT -1
      ), chosen AS MATERIALIZED (
        SELECT c.id,c.day FROM candidates c CROSS JOIN pages p
        WHERE p.id=c.id AND EXISTS (SELECT 1 FROM json_each(p.items) j WHERE ${matches})
        LIMIT 1
      )
      SELECT json_extract(j.value,'$[0]') id,json_extract(j.value,'$[1]') ts,
        p.thread,p.category,json_extract(j.value,'$[3]') author,
        substr(json_extract(j.value,'$[4]'),1,240) body,
        (SELECT title FROM threads WHERE id=p.thread) title
      FROM chosen c CROSS JOIN pages p CROSS JOIN json_each(p.items) j
      WHERE p.id=c.id AND ${matches}
      ORDER BY random() LIMIT 1`,
        )
        .bind(...(days.length ? [JSON.stringify(days)] : []), skip, skip)
        .first<Memory>();
    },
  };
}
