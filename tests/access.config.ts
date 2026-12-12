import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
const root = ".private/auth-fixture-" + randomUUID();
export default defineConfig({
  testDir: ".",
  testMatch: "access.spec.ts",
  workers: 1,
  webServer: {
    command:
      "node scripts/load.mjs && node tests/seed-access.mjs && node scripts/server.mjs",
    cwd: process.cwd(),
    url: "http://127.0.0.1:8799/api/auth/status",
    env: {
      ARCHIVE_PORT: "8799",
      ARCHIVE_STATE: root + "/v3",
      APIFY_TOKEN: "",
      APIFY_ACTOR: "",
    },
    reuseExistingServer: false,
  },
});
