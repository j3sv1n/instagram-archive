import { packedDashboard } from "./dashboard";
import {
  contactCategories,
  handleMatch,
  handleNeedle,
} from "../../src/contacts";
import type { Database } from "../../src/storage";
import type { Entry } from "../../src/api";

/** Pages have complete record IDs. The shorter directory key is only a lookup hint. */
export function packedReader(db: Database) {
  return {
    dashboard: packedDashboard(db),
    counts: "SELECT category,sum(n) n FROM pages GROUP BY category",
    stories: "days" as const,
    async records(filters: Record<string, string>): Promise<Entry[]> {
      const {
        q = "",
        category,
        thread,
        person,
        before,
        after,
        day,
        until,
        id,
        media,
        batch,
        marks,
      } = filters;
      const target = id || before || after;
      const page: string[] = [],
        row: string[] = [],
        args: (number | string)[] = [],
        values: (number | string)[] = [];
      const scope = (s: string, ...v: (number | string)[]) => {
        page.push(s);
        args.push(...v);
      };
      const test = (s: string, ...v: (number | string)[]) => {
        row.push(s);
        values.push(...v);
      };
      let cursor: number | undefined;
      if (target) {
        const key = target.slice(3, 19);
        const entry = await db
          .prepare(
            `SELECT json_extract(entries,?) locator FROM directory WHERE id=?`,
          )
          .bind('$."' + key + '"', parseInt(target.slice(0, 3), 16))
          .first<{ locator: string }>();
        if (!entry?.locator) return [];
        const [block, index] = JSON.parse(entry.locator);
        if (id) {
          scope("p.id=?", block);
          test("j.key=? AND json_extract(j.value,'$[0]')=?", index, target);
        } else {
          const result = await db
            .prepare("SELECT json_extract(items,?) item FROM pages WHERE id=?")
            .bind("$[" + index + "]", block)
            .first<{ item: string }>();
          if (!result) return [];
          const [full, ts, seq] = JSON.parse(result.item);
          if (full !== target) return [];
          if (thread) scope(after ? "p.id<=?" : "p.id>=?", block);
          cursor = ts;
          scope(after ? "p.hi>=?" : "p.lo<=?", ts);
          test(
            `(json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]'),json_extract(j.value,'$[0]')) ${after ? ">" : "<"} (?,?,?)`,
            ts,
            seq,
            target,
          );
        }
      }
      if (thread) scope("p.thread=?", thread);
      if (category) {
        const names = category.split(",");
        scope(
          "p.category IN (" + names.map(() => "?").join(",") + ")",
          ...names,
        );
      }
      if (day) {
        scope("p.hi>=?", +day);
        test("json_extract(j.value,'$[1]')>=?", +day);
      }
      if (until) {
        scope("p.lo<?", +until);
        test("json_extract(j.value,'$[1]')<?", +until);
      }
      if (person)
        test("json_extract(j.value,'$[3]') LIKE ?", "%" + person + "%");
      if (media) {
        scope("p.hasmedia=1");
        test("json_extract(j.value,'$[10]')=1");
      }
      if (batch)
        test(
          "json_extract(j.value,'$[0]') IN (SELECT record FROM snapshots WHERE batch=?)",
          batch,
        );
      if (marks)
        test(
          "json_extract(j.value,'$[0]') IN (SELECT substr(id,6) FROM preferences WHERE id LIKE 'mark-%' AND value='1')",
        );
      if (q.trim()) {
        const terms = q.toLowerCase().match(/[\p{L}\p{N}]+/gu);
        if (terms) {
          const words = [...new Set(terms)];
          const needle = handleNeedle(q, category, thread);
          // A dotted handle may have no matching FTS token. Include contact
          // blocks as candidates, then check the actual author on each row.
          const contacts = needle
            ? ` OR p.category IN (${contactCategories})`
            : "";
          scope(
            `(p.id IN (SELECT rowid FROM terms WHERE terms MATCH ?)${contacts})`,
            words.map((x) => '"' + x + '"*').join(" AND "),
          );
          const handle = needle
            ? ` OR (p.category IN (${contactCategories}) AND ${handleMatch("json_extract(j.value,'$[3]')")})`
            : "";
          test(
            `(NOT EXISTS (SELECT 1 FROM json_each(?) w WHERE instr(json_extract(j.value,'$[9]'),' '||w.value)=0)${handle})`,
            JSON.stringify(words),
            ...(needle ? [needle] : []),
          );
        } else test("instr(json_extract(j.value,'$[4]'),?)>0", q);
      }
      // A plain chronological first page only needs blocks touching the first 40 timestamps.
      const direction = after ? "ASC" : "DESC";
      const where = page.join(" AND ") || "1";
      const sequential =
        !!thread &&
        !q.trim() &&
        !media &&
        !person &&
        !marks &&
        !batch &&
        !id &&
        !day &&
        !until;
      const quick =
        !sequential &&
        !row.length &&
        !q.trim() &&
        cursor === undefined &&
        args.length <= 48;
      const candidates = sequential
        ? `SELECT * FROM pages p WHERE ${where} ORDER BY p.id ${after ? "DESC" : "ASC"} LIMIT 42`
        : quick
          ? `SELECT * FROM pages p WHERE ${where} AND hi>=coalesce((SELECT hi FROM pages p WHERE ${where} ORDER BY hi DESC LIMIT 1 OFFSET 39),-9223372036854775808)`
          : `SELECT * FROM pages p WHERE ${where}`;
      const sql = `WITH hits AS MATERIALIZED (
 SELECT p.category,p.thread,j.value v,json_extract(j.value,'$[1]') ts,json_extract(j.value,'$[2]') seq,json_extract(j.value,'$[0]') id
 FROM (${candidates}) p CROSS JOIN json_each(p.items) j WHERE ${row.join(" AND ") || "1"}
 ORDER BY ts ${direction},seq ${direction},id ${direction} LIMIT 40)
 SELECT id,category,thread,ts,seq,json_extract(v,'$[3]') author,json_extract(v,'$[4]') body,json_extract(v,'$[5]') raw,json_extract(v,'$[6]') mine,json_extract(v,'$[7]') links,json_extract(v,'$[8]') media,json_extract(v,'$[11]') reactions,
 CASE WHEN category IN (${contactCategories}) THEN (SELECT asset FROM portraits WHERE handle=lower(json_extract(v,'$[3]'))) END portrait
 FROM hits ORDER BY ts ${direction},seq ${direction},id ${direction}`;
      return (
        await db
          .prepare(sql)
          .bind(...args, ...(quick ? args : []), ...values)
          .all<Entry>()
      ).results;
    },
  };
}
