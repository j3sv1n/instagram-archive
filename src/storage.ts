export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch<T = Record<string, unknown>>(
    statements: Statement[],
  ): Promise<{ results: T[]; meta: { changes: number } }[]>;
}
interface Metadata {
  size: number;
  httpMetadata?: { contentType?: string };
}
export interface MediaStore {
  head(key: string): Promise<Metadata | null>;
  get(
    key: string,
    options?: { range?: { offset: number; length: number } },
  ): Promise<(Metadata & { body: ReadableStream<Uint8Array> }) | null>;
  put(
    key: string,
    data: ArrayBuffer | Uint8Array,
    options: { httpMetadata: { contentType: string } },
  ): Promise<unknown>;
}
