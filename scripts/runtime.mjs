import { DatabaseSync } from "node:sqlite";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
  statSync,
  readdirSync,
  renameSync,
} from "node:fs";
import { Readable } from "node:stream";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";

class Statement {
  constructor(statement, args = []) {
    this.statement = statement;
    this.args = args;
  }
  bind(...args) {
    return new Statement(this.statement, args);
  }
  async first() {
    return this.statement.get(...this.args) ?? null;
  }
  async all() {
    return { results: this.statement.all(...this.args) };
  }
  execute() {
    if (this.statement.columns().length)
      return {
        results: this.statement.all(...this.args),
        meta: { changes: 0 },
      };
    return {
      results: [],
      meta: { changes: this.statement.run(...this.args).changes },
    };
  }
  async run() {
    return this.execute();
  }
}

export function localStorageRuntime() {
  process.umask(0o077);
  const root = resolve(process.env.ARCHIVE_STATE || ".private/archive");
  const folder = join(root, "media");
  if (
    !process.env.ARCHIVE_STATE &&
    !existsSync(join(root, "archive.sqlite")) &&
    existsSync(".private/state/v3/d1")
  )
    throw Error(
      "Existing emulator detected. Convert the archive before starting the portable server.",
    );
  mkdirSync(folder, { recursive: true });
  const sqlite = new DatabaseSync(join(root, "archive.sqlite"));
  sqlite.exec(
    "PRAGMA busy_timeout=10000;PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;",
  );
  const db = {
    prepare(sql) {
      return new Statement(sqlite.prepare(sql));
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => s.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const file = (key) => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid media key");
    return join(folder, key);
  };
  const mime = () => sqlite.prepare("SELECT mime FROM assets WHERE id=?");
  const media = {
    async head(key) {
      const path = file(key);
      if (!existsSync(path)) return null;
      return {
        size: statSync(path).size,
        httpMetadata: { contentType: mime().get(key)?.mime },
      };
    },
    async get(key, { range } = {}) {
      const info = await this.head(key);
      if (!info) return null;
      const open = () =>
        createReadStream(
          file(key),
          range
            ? { start: range.offset, end: range.offset + range.length - 1 }
            : {},
        );
      return {
        ...info,
        get body() {
          return Readable.toWeb(open());
        },
        async text() {
          return new Response(this.body).text();
        },
      };
    },
    async put(key, data) {
      const tmp = file(key) + "." + randomUUID();
      writeFileSync(tmp, new Uint8Array(data));
      renameSync(tmp, file(key));
    },
    async list() {
      return {
        objects: readdirSync(folder).filter((n) => /^[a-f0-9]{64}$/.test(n)),
        truncated: false,
      };
    },
  };
  return { db, media, dispose: () => sqlite.close() };
}
