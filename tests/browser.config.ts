import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
process.env.ARCHIVE_SYNTHETIC = "1";
export default defineConfig({
  testDir: ".",
  testMatch: "browser.spec.ts",
  workers: 1,
  webServer: {
    command:
      "node scripts/load.mjs && node tests/seed-browser.mjs && node scripts/server.mjs",
    cwd: process.cwd(),
    url: "http://127.0.0.1:8798/api/auth/status",
    env: {
      ARCHIVE_STATE: ".private/browser-fixture-" + randomUUID(),
      ARCHIVE_PORT: "8798",
      APIFY_TOKEN: "",
      APIFY_ACTOR: "",
    },
    reuseExistingServer: false,
  },
});
