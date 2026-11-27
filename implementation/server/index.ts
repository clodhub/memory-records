// The entry module of memory-records's server code: everything code outside the component may use.
export { RecordsError, isDuplicateKey, newId, validName } from "./engine.ts";
export type {
  Collection, Doc, Filter, FindOneAndUpdateOptions, FindOptions, Id, ImportResult, IndexSpec, Records, RecordsErrorCode, Sort, Update,
  UpdateOptions, UpdateResult,
} from "./engine.ts";
export { DEFAULT_SETTINGS, installedSettings, openRecords, settingsFrom } from "./records.ts";
export type { MemoryRecordsSettings, OpenOptions } from "./records.ts";
