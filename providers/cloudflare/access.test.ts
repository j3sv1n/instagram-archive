import { test, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { pbkdf2Sync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

import worker from "./worker";

test("hosted password only, no public setup", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(
    readFileSync("migrations/001.sql", "utf8") +
      readFileSync("migrations/002.sql", "utf8"),
  );
  const db = {
    prepare: (s: string) => {
      const stmt = sql.prepare(s);
      const bind = (...v: string[]) => ({
        first: () => stmt.get(...v),
        run: () => ({ meta: stmt.run(...v) }),
        all: () => ({ results: stmt.all(...v) }),
      });
      return { ...bind(), bind };
    },
    batch: (items: { run: () => unknown }[]) => items.map((i) => i.run()),
  };
  const [config, seed] = JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        "import json,setup; print(json.dumps(setup.prepare('12345678-1234-1234-1234-123456789abc','a'*32,'synthetic-example-password')))",
      ],
      { cwd: "providers/cloudflare", encoding: "utf8" },
    ),
  );
  const salt = config.match(/"ARCHIVE_SALT": "([0-9a-f]{64})"/)[1];
  const env = {
    DB: db,
    MEDIA: {},
    ARCHIVE_SALT: salt,
  } as unknown as Parameters<typeof worker.fetch>[1];
  const origin = "https://archive.example";
  const request = (path: string, cookie = "", body = "") =>
    worker.fetch(
      new Request(origin + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Origin: origin,
          Cookie: cookie,
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
        },
        body: body || undefined,
      }),
      env,
    );
  try {
    expect((await request("auth/status")).status).toBe(503);
    expect((await request("threads")).status).toBe(401);
    expect((await request("auth/setup", "", "{}")).status).toBe(404);
    const password = pbkdf2Sync(
      "synthetic-example-password",
      salt,
      600000,
      32,
      "sha256",
    ).toString("hex");
    sql.exec(seed);
    expect(await (await request("auth/status")).json()).toMatchObject({
      setup: false,
      username: "",
    });
    expect(
      (
        await request(
          "auth/login",
          "",
          JSON.stringify({ password: "b".repeat(64) }),
        )
      ).status,
    ).toBe(401);
    const response = await request(
      "auth/login",
      "",
      JSON.stringify({ password }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
    expect((await request("threads", cookie)).status).toBe(200);

    const sync = () => request("portraits/sync?mode=sample", cookie, "{}");
    const status = () =>
      request("portraits/status", cookie).then((r) => r.json());
    const image = new Uint8Array([255, 216, 255, 1]);
    const send = vi.fn(async (url: string | URL) => {
      const path = String(url);
      if (path.endsWith("/users/me"))
        return Response.json({
          data: {
            isPaying: false,
            plan: {
              id: "free",
              monthlyBasePriceUsd: 0,
              monthlyUsageCreditsUsd: 5,
            },
          },
        });
      if (path.endsWith("/limits"))
        return Response.json({
          data: {
            limits: { maxMonthlyUsageUsd: 5 },
            current: { monthlyUsageUsd: 0 },
          },
        });
      if (path.includes("/acts/apify~instagram-profile-scraper/"))
        return Response.json([
          {
            username: "sample",
            profilePicUrl: "https://example.fbcdn.net/image.jpg",
          },
        ]);
      return new Response(image);
    });
    vi.stubGlobal("fetch", send);
    sql.exec(
      "CREATE TABLE objects(id TEXT PRIMARY KEY,pack TEXT,offset INTEGER); INSERT INTO portraits(handle) VALUES('sample')",
    );
    expect(await status()).toMatchObject({
      configured: false,
      reason: expect.stringContaining("API key is missing"),
    });
    expect((await sync()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    env.APIFY_TOKEN = "synthetic";
    const put = vi.fn(async () => {});
    env.MEDIA = { put, get: async () => null };
    expect(await status()).toMatchObject({ configured: true, batchSize: 4 });
    expect(await (await sync()).json()).toMatchObject({ saved: 1, next: "" });
    expect(put).toHaveBeenCalledWith(
      expect.stringMatching(/^photo-[0-9a-f]{64}$/),
      image,
    );
    expect(await status()).toMatchObject({ cached: 1 });
    sql.exec(
      "CREATE TABLE pages(id INTEGER PRIMARY KEY,category TEXT,thread TEXT,lo INTEGER,hi INTEGER,items TEXT); CREATE VIRTUAL TABLE terms USING fts5(words,content='',detail=none)",
    );
    for (const category of ["followers", "following", "posts"]) {
      const rows = ["sky.b_l.u.e_42", "other"].map((author, i) => [
        category + i,
        1,
        i,
        author,
        "",
        "",
        0,
        "[]",
        "[]",
        i ? " other" : " sky b l u e 42",
        0,
        "[]",
      ]);
      sql
        .prepare("INSERT INTO pages(category,lo,hi,items) VALUES(?,1,1,?)")
        .run(category, JSON.stringify(rows));
      sql.exec("INSERT INTO terms(words) VALUES('sky b l u e 42 other')");
    }
    for (const [filter, count] of [
      ["q=skyblue42", 2],
      ["q=YbLu&category=following", 1],
      ["q=%40Sky%20Blue42&category=followers", 1],
      ["q=sky.b_l.u.e_42&category=followers", 1],
      ["q=skyblue&category=posts", 0],
      ["q=other", 3],
    ] as const) {
      const result = await request("records?" + filter, cookie);
      expect(result.status).toBe(200);
      expect(
        ((await result.json()) as { items: unknown[] }).items,
      ).toHaveLength(count);
    }
    sql.exec("UPDATE sessions SET expires=1");
    expect((await request("threads", cookie)).status).toBe(401);
  } finally {
    vi.unstubAllGlobals();
    sql.close();
  }
});

import { packedDashboard } from "./dashboard";
import type { Database } from "../../src/storage";
test("dashboard expands packed rows only within the requested day", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(
      "CREATE TABLE pages(id INTEGER PRIMARY KEY,category TEXT,thread TEXT,lo INTEGER,hi INTEGER,n INTEGER,items TEXT); CREATE TABLE threads(id TEXT,title TEXT); INSERT INTO threads VALUES('one','Example')",
    );
    const day = Date.UTC(2020, 1, 29);
    const queries = packedDashboard({
      prepare: (q: string) => ({
        bind: (...v: string[]) => ({
          first: () => sql.prepare(q).get(...v) ?? null,
        }),
      }),
    } as unknown as Database);
    expect(await queries.memory([day], "")).toBeNull();
    const items = [
      ["next", day + 86400000, 1, "A", "next"],
      ["hit", day, 2, "B", "example"],
      ["unknown", 0, 3, "C", "unknown"],
    ];
    sql
      .prepare("INSERT INTO pages VALUES(1,'messages','one',0,?,3,?)")
      .run(day + 86400000, JSON.stringify(items));
    expect(sql.prepare(queries.span).get()).toMatchObject({
      first: day,
      last: day + 86400000,
    });
    expect(sql.prepare(queries.busiest).get()).toMatchObject({ total: 3 });
    expect(await queries.memory([day], "")).toMatchObject({
      id: "hit",
      title: "Example",
    });
    expect(await queries.memory([day], "hit")).toBeNull();
    expect((await queries.memory([], "hit"))?.id).toBe("next");
    const add = sql.prepare(
      "INSERT INTO pages(category,lo,hi,n,items) VALUES(?,?,?,1,?)",
    );
    add.run("posts", day, day, JSON.stringify([["post", day]]));
    add.run(
      "stories",
      day - 86400000,
      day + 86400000,
      JSON.stringify([
        ["before", day - 86400000],
        ["after", day + 86400000],
      ]),
    );
    expect((await queries.memory([day], ""))?.id).toBe("post");
    add.run("stories", day, day, JSON.stringify([["story", day]]));
    expect((await queries.memory([day], ""))?.id).toBe("story");
    expect((await queries.memory([day], "story"))?.id).toBe("post");
  } finally {
    sql.close();
  }
});
