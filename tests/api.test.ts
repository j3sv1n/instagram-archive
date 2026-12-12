import { test, expect } from "vitest";
import app, { createApp } from "../src/api";
test("production denies missing configuration", async () => {
  expect(
    (await app.request("https://example.com/api/profile", {}, {})).status,
  ).toBe(401);
});
test("local server checks origin, host and authentication", async () => {
  const local = createApp(true);
  expect(
    (await local.request("https://attacker.example/api/profile")).status,
  ).toBe(403);
  expect(
    (
      await local.request("http://localhost/api/preferences", {
        method: "POST",
        headers: { Origin: "https://attacker.example" },
      })
    ).status,
  ).toBe(403);
  expect(
    (await local.request("http://localhost/api/records?before=invalid")).status,
  ).toBe(401);
  expect((await local.request("http://localhost/api/media/no")).status).toBe(
    401,
  );
});
import { fetchPortraits, portraits, type PhotoEnv } from "../src/portraits";
import { vi } from "vitest";
function account(url: string, paid = false, used = 0) {
  if (url.endsWith("/users/me"))
    return Response.json({
      data: {
        isPaying: paid,
        plan: { id: "Free", monthlyBasePriceUsd: 0, monthlyUsageCreditsUsd: 5 },
      },
    });
  if (url.endsWith("/users/me/limits"))
    return Response.json({
      data: {
        current: { monthlyUsageUsd: used },
        limits: { maxMonthlyUsageUsd: 5 },
      },
    });
}
test("paid accounts and low credit never start a profile lookup", async () => {
  for (const [paid, used] of [
    [true, 0],
    [false, 4.98],
  ] as const) {
    const mock = vi.fn(async (url: string) => account(url, paid, used));
    await expect(
      fetchPortraits(
        {
          APIFY_TOKEN: "demo",
          APIFY_ACTOR: "apify~instagram-profile-scraper",
        } as PhotoEnv,
        ["sample"],
        mock as unknown as typeof fetch,
      ),
    ).rejects.toThrow();
    expect(mock.mock.calls.every(([url]) => url.includes("/users/me"))).toBe(
      true,
    );
  }
});
test("profile lookup limits outgoing fields, filters hosts, persists objects and refreshes only on demand", async () => {
  const put = vi.fn(),
    rows = vi.fn();
  const env = {
    APIFY_ACTOR: "apify~instagram-profile-scraper",
    APIFY_TOKEN: "demo",
    MEDIA: { head: async () => null, put },
    DB: {
      prepare: () => ({
        bind: (...args: unknown[]) => ({ run: () => rows(...args) }),
      }),
    },
  } as unknown as PhotoEnv;
  const calls: string[] = [];
  const fake = async (input: RequestInfo | URL, options?: RequestInit) => {
    const status = account(String(input));
    if (status) return status;
    calls.push(String(input));
    if (calls.length === 1) {
      expect(String(input)).toContain("maxTotalChargeUsd=0.0052");
      expect(JSON.parse(String(options?.body))).toEqual({
        includeAboutSection: false,
        usernames: ["sample", "other"],
      });
      return Response.json([
        {
          username: "sample",
          profilePicUrl: "https://x.cdninstagram.com/picture",
        },
        { username: "other", profilePicUrl: "https://unrelated.invalid/image" },
        {
          username: "unknown",
          profilePicUrl: "https://x.cdninstagram.com/missing",
        },
      ]);
    }
    expect(options?.headers).toBeUndefined();
    return new Response(new Uint8Array([255, 216, 255, 1]));
  };
  const found = await fetchPortraits(
    env,
    ["sample", "other"],
    fake as typeof fetch,
  );
  expect([...found.keys()]).toEqual(["sample"]);
  expect(put).toHaveBeenCalledOnce();
  expect(rows).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(2);
  expect(
    (
      await portraits.request(
        "http://localhost/sync?mode=new",
        { method: "POST" },
        {},
      )
    ).status,
  ).toBe(409);
});
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
test("new sync skips attempted handles and refresh preserves the previous picture if unavailable", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync("migrations/001.sql", "utf8") +
      readFileSync("migrations/002.sql", "utf8"),
  );
  db.exec("INSERT INTO portraits(handle) VALUES('one'),('two')");
  const store = new Map();
  const env = {
    APIFY_ACTOR: "apify~instagram-profile-scraper",
    APIFY_TOKEN: "fake",
    MEDIA: {
      head: (key: string) => store.get(key),
      put: (key: string, bytes: Uint8Array) => store.set(key, bytes),
    },
    DB: {
      prepare: (q: string) => {
        const stmt = db.prepare(q);
        return {
          bind: (...args: string[]) => ({
            run: () => stmt.run(...args),
            first: () => stmt.get(...args),
            all: () => ({ results: stmt.all(...args) }),
          }),
        };
      },
      batch: (items: { run: () => unknown }[]) => items.map((i) => i.run()),
    },
  } as unknown as PhotoEnv;
  let batches = 0;
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const status = account(String(input));
    if (status) return status;
    if (String(input).startsWith("https://api.apify.com/")) {
      batches++;
      return Response.json(
        batches === 1
          ? [
              {
                username: "one",
                profilePicUrl: "https://example.fbcdn.net/image.jpg",
              },
            ]
          : [],
      );
    }
    return new Response(new Uint8Array([255, 216, 255, 2, 3]));
  });
  try {
    async function run(mode: string) {
      db.exec("DELETE FROM photo_lock");
      const res = await portraits.request(
        "http://localhost/sync?mode=" + mode,
        { method: "POST" },
        env,
      );
      expect(res.status).toBe(200);
      return res.json();
    }
    expect(await run("new")).toMatchObject({ processed: 2, saved: 1 });
    expect(await run("new")).toMatchObject({ processed: 0, saved: 0 });
    expect(batches).toBe(1);
    expect(await run("refresh")).toMatchObject({ processed: 2, saved: 0 });
    expect(batches).toBe(2);
    expect(store.size).toBe(1);
    expect(db.prepare("select count(asset) n from portraits").get()?.n).toBe(1);
  } finally {
    vi.unstubAllGlobals();
    db.close();
  }
});

import { anniversaries, localDashboard } from "../src/dashboard";
import type { Database } from "../src/storage";
test("memories use exact UTC anniversaries and exclude the last shuffle", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(readFileSync("migrations/001.sql", "utf8"));
    const days = anniversaries(new Date("2024-02-29T23:59:00Z"));
    expect(days).toEqual([2012, 2016, 2020].map((y) => Date.UTC(y, 1, 29)));
    const table = sql.prepare(
      "INSERT INTO records(id,category,ts) VALUES(?,?,?)",
    );
    table.run("hit", "liked_posts", Date.UTC(2020, 1, 29, 23, 59));
    table.run("miss", "post_comments", Date.UTC(2020, 2, 1));
    table.run("hidden", "tagged_posts", Date.UTC(2020, 1, 29));
    const queries = localDashboard({
      prepare: (s: string) => {
        const first = (...v: string[]) => sql.prepare(s).get(...v) ?? null;
        return {
          first,
          bind: (...args: string[]) => ({ first: () => first(...args) }),
        };
      },
    } as unknown as Database);
    expect((await queries.memory(days, ""))?.id).toBe("hit");
    expect(await queries.memory(days, "hit")).toBeNull();
    expect((await queries.memory([], "hit"))?.id).toBe("miss");
    table.run("post", "posts", Date.UTC(2020, 1, 29));
    table.run("story", "stories", Date.UTC(2016, 1, 29));
    expect((await queries.memory(days, ""))?.id).toBe("story");
    expect((await queries.memory(days, "story"))?.id).toBe("post");
  } finally {
    sql.close();
  }
});
