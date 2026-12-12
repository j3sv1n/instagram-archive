import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { build } from "esbuild";
import { mkdirSync, existsSync } from "node:fs";
import { localStorageRuntime } from "./runtime.mjs";
import { loadEnvFile } from "node:process";
process.umask(0o077);
mkdirSync(".private", { recursive: true });
if (existsSync(".dev.vars")) loadEnvFile(".dev.vars");
const port = Number(process.env.ARCHIVE_PORT || 8787);
const out = ".private/api-" + port + ".mjs";
await build({
  entryPoints: ["src/local.ts"],
  outfile: out,
  platform: "node",
  format: "esm",
  bundle: true,
  packages: "external",
});
const api = (await import("../" + out)).default;
const runtime = localStorageRuntime();
const env = {
  DB: runtime.db,
  MEDIA: runtime.media,
  APIFY_ACTOR: process.env.APIFY_ACTOR,
  APIFY_TOKEN: process.env.APIFY_TOKEN,
};
const app = new Hono();
app.use("*", async (c, next) => {
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");
  await next();
});
app.all("/api/*", (c) => api.fetch(c.req.raw, env));
app.use("*", serveStatic({ root: "./dist" }));
serve({ hostname: "127.0.0.1", port, fetch: app.fetch }, () =>
  console.log("Archive ready at http://127.0.0.1:" + port),
);
