import { test, expect, vi } from "vitest";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { pbkdf2Sync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { authenticated } from "./access";
import worker from "./worker";

test("reject forged Access token", async () => {
  expect(
    await authenticated(
      {
        ACCESS_ISSUER: "https://example.cloudflareaccess.com",
        ACCESS_AUD: "archive",
      },
      "invalid",
    ),
  ).toBe(false);
});
test("Access and archive login are both required", async () => {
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
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const issuer = "https://example.cloudflareaccess.com";
  const key = await exportJWK(publicKey);
  vi.stubGlobal("fetch", async (url: string | URL) => {
    expect(String(url)).toBe(issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...key, kid: "synthetic" }] });
  });
  const env = {
    ACCESS_ISSUER: issuer,
    ACCESS_AUD: "archive",
    DB: db,
    MEDIA: {},
    ARCHIVE_SALT: "a".repeat(64),
  } as unknown as Parameters<typeof worker.fetch>[1];
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
    .setAudience("archive")
    .setIssuer(issuer)
    .setExpirationTime("5m")
    .sign(privateKey);
  const origin = "https://archive.example";
  const request = (path: string, access: string, cookie = "", body = "") =>
    worker.fetch(
      new Request(origin + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Cf-Access-Jwt-Assertion": access,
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
    expect((await request("auth/status", "")).status).toBe(401);
    expect((await request("threads", token)).status).toBe(401);
    const status = await request("auth/status", token);
    expect(status.status).toBe(200);
    const password = pbkdf2Sync(
      "synthetic-example-password",
      "a".repeat(64),
      600000,
      32,
      "sha256",
    ).toString("hex");
    const response = await request(
      "auth/setup",
      token,
      "",
      JSON.stringify({ password }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
    expect((await request("threads", token, cookie)).status).toBe(200);
    expect((await request("threads", "", cookie)).status).toBe(401);
    sql.exec("UPDATE sessions SET expires=1");
    expect((await request("threads", token, cookie)).status).toBe(401);
  } finally {
    vi.unstubAllGlobals();
    sql.close();
  }
});
