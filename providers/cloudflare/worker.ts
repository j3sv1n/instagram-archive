import api from "../../src/api";
import type { Database } from "../../src/storage";
import { packedReader } from "./reader";
import { packedMedia, type Objects } from "./media";

type Bindings = {
  DB: Database;
  MEDIA: Objects;
  ARCHIVE_SALT?: string;
};
export default {
  async fetch(request: Request, env: Bindings) {
    if (!env.ARCHIVE_SALT || !/^[a-f0-9]{64}$/.test(env.ARCHIVE_SALT))
      return new Response("Archive configuration required", { status: 503 });
    return api.fetch(request, {
      DB: env.DB,
      MEDIA: packedMedia(env.DB, env.MEDIA),
      reader: packedReader(env.DB),
      clientSalt: env.ARCHIVE_SALT,
      authorize: (req) => new URL(req.url).protocol === "https:",
    });
  },
};
