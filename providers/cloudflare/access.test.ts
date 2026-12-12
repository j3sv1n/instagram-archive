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
    sql.exec("UPDATE sessions SET expires=1");
    expect((await request("threads", cookie)).status).toBe(401);
  } finally {
    vi.unstubAllGlobals();
    sql.close();
  }
});
