import type { Database, MediaStore } from "../../src/storage";
export type Objects = {
  get: (key: string, type: "arrayBuffer") => Promise<ArrayBuffer | null>;
  put: (key: string, value: ArrayBuffer | Uint8Array) => Promise<void>;
};
type Slot = {
  mime: string;
  bytes: number;
  pack: string | null;
  offset: number | null;
};
export function packedMedia(db: Database, kv: Objects): MediaStore {
  const slot = (key: string) =>
    db
      .prepare(
        "SELECT mime,bytes,pack,offset FROM assets LEFT JOIN objects USING(id) WHERE id=?",
      )
      .bind(key)
      .first<Slot>();
  const meta = (s: Slot) => ({
    size: s.bytes,
    httpMetadata: { contentType: s.mime },
  });
  return {
    async head(key) {
      const s = await slot(key);
      return s ? meta(s) : null;
    },
    async get(key, { range } = {}) {
      const s = await slot(key);
      if (!s) return null;
      const raw = await kv.get(s.pack || "photo-" + key, "arrayBuffer");
      if (!raw) return null;
      const bytes = new Uint8Array(
        raw,
        (s.offset || 0) + (range?.offset || 0),
        range?.length ?? s.bytes,
      );
      return {
        ...meta(s),
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    },
    put(key, data) {
      return kv.put("photo-" + key, data);
    },
  };
}
