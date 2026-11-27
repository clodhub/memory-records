import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createStore, RecordsError, type Collection, type Doc, type ImportResult, type Records, type Store } from "./engine.ts";
import { rawSettings } from "./settings.ts";

export type MemoryRecordsSettings = { database: string; persist: boolean };

export const DEFAULT_SETTINGS: MemoryRecordsSettings = { database: "shop", persist: true };

// A value still in its {{name}} form (the source, before installation renders it) takes the default.
const unrendered = (value: unknown) => typeof value === "string" && /^\{\{[A-Za-z][A-Za-z0-9_.-]*\}\}$/.test(value);

export function settingsFrom(raw: { database?: unknown; persist?: unknown }): MemoryRecordsSettings {
  const database = raw.database === undefined || unrendered(raw.database) ? DEFAULT_SETTINGS.database : raw.database;
  const persist = raw.persist === undefined || unrendered(raw.persist) ? DEFAULT_SETTINGS.persist : raw.persist;
  if (typeof database !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(database)) throw new RangeError("database is a slug: lower-case letters, digits and hyphens");
  if (persist !== true && persist !== false && persist !== "true" && persist !== "false") throw new RangeError("persist is true or false");
  return { database, persist: persist === true || persist === "true" };
}

export const installedSettings = (): MemoryRecordsSettings => settingsFrom(rawSettings);

export type OpenOptions = {
  env?: Record<string, string | undefined>;
  driver?: unknown;
  directory?: string | null;
  now?: () => Date;
  settings?: Partial<MemoryRecordsSettings>;
};

type Entry = { store: Store; file: string | null; opened: number; pending: boolean };

// One store per data file (or per database name without one) in the process, so every request handler shares it.
const REGISTRY = Symbol.for("clodhub.memory-records");

function registry(): Map<string, Entry> {
  const host = globalThis as unknown as Record<symbol, Map<string, Entry> | undefined>;
  return (host[REGISTRY] ??= new Map());
}

function flush(entry: Entry): void {
  entry.pending = false;
  if (entry.file === null) return;
  const temporary = `${entry.file}.${process.pid}.tmp`;
  writeFileSync(temporary, entry.store.exportAll());
  renameSync(temporary, entry.file);
}

// Documents in process memory, written through to <directory>/<database>.ndjson. For one process on one machine.
export async function openRecords(options: OpenOptions = {}): Promise<Records> {
  const settings = settingsFrom({ ...installedSettings(), ...options.settings });
  const directory = options.directory === undefined ? (settings.persist ? "data" : null) : options.directory;
  const file = directory === null ? null : join(resolve(directory), `${settings.database}.ndjson`);
  const key = file ?? `memory:${settings.database}`;
  let entry = registry().get(key);
  if (!entry) {
    const created: Entry = { store: undefined as unknown as Store, file, opened: 0, pending: false };
    created.store = createStore({
      now: options.now,
      onChange: () => {
        if (created.file === null || created.pending) return;
        created.pending = true;
        queueMicrotask(() => flush(created));
      },
    });
    if (file !== null) {
      mkdirSync(resolve(directory as string), { recursive: true });
      if (existsSync(file)) {
        created.store.importAll(readFileSync(file, "utf8"));
        created.pending = false;
      }
    }
    registry().set(key, created);
    entry = created;
  }
  entry.opened++;
  const shared = entry;
  let closed = false;
  const open = () => {
    if (closed) throw new RecordsError("unavailable", "the records store is closed");
  };
  return {
    kind: "memory",
    collection<T extends Doc = Doc>(name: string): Collection<T> {
      open();
      return shared.store.collection<T>(name);
    },
    async exportAll() {
      open();
      return shared.store.exportAll();
    },
    async importAll(ndjson: string): Promise<ImportResult> {
      open();
      return shared.store.importAll(ndjson);
    },
    async close() {
      if (closed) return;
      closed = true;
      shared.opened--;
      if (shared.opened === 0) {
        if (shared.pending) flush(shared);
        registry().delete(key);
      }
    },
  };
}
