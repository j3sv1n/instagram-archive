import { Miniflare, convertV4MiniflareOptions } from "miniflare";
export function localStorageRuntime() {
  const root = process.env.ARCHIVE_STATE || ".private/state/v3";
  return new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      resourcePersistencePath: root,
      workers: [
        {
          name: "archive",
          script: "export default {fetch(){return new Response()}}",
          modules: true,
          compatibilityDate: "2026-10-01",
          d1Databases: { DB: "11111111-1111-4111-8111-111111111111" },
          r2Buckets: { MEDIA: "archive-media" },
        },
      ],
    }),
  );
}
