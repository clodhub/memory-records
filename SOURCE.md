# Source mapping

Reference revision: `219d7dc979278f850fe0efd83c5e11eee26c3217` of `george-mcintyre/totalsculpt` (the totalsculpt.com web monorepo). Paths below are relative to that repository's root.

The source keeps its data in MongoDB through the official driver; it has no in-process store. This component is new code that gives the same operations without a database service, so the shop can run on one machine and the other components can be tested without MongoDB.

- `implementation/server/engine.ts` <- the query and update forms the source sends to MongoDB, which this engine implements in memory:
  - equality, `$in`, `$or` and `findOneAndUpdate` claims with `returnDocument: 'before'`: `web/apps/beauty-center/src/app/api/reservations/cancel/route.ts:19-24`;
  - `$or` with a date comparison and `countDocuments`: `web/apps/beauty-center/src/app/api/reserve/route.ts:197-203`;
  - `$ne: null` with `$lte` and `updateMany`: `web/apps/beauty-center/src/lib/promotions.ts:7-15`;
  - `$inc` with `$set`: `web/apps/beauty-center/src/app/api/special-pricing/approve/route.ts:96-99`, `web/apps/beauty-center/src/app/api/reservations/cancel/route.ts:64-69`;
  - `$lt` on dates in `updateMany`: `web/apps/beauty-center/src/app/api/special-pricing/vouchers/route.ts:26-31`;
  - sort, limit and projection: `web/apps/beauty-center/src/app/api/promotions/featured/route.ts:9`, `web/apps/beauty-center/src/app/api/reservations/status/route.ts:16-19`, `web/apps/beauty-center/src/app/api/special-pricing/vouchers/route.ts:33-37`;
  - upsert of a settings document: `web/apps/beauty-center/src/lib/settings.ts:21-27`;
  - unique, sparse and time-to-live indexes: `web/apps/beauty-center/src/lib/db-init.ts:6-41`;
  - the duplicate-key error (MongoDB code 11000) retried on code collisions: `web/apps/beauty-center/src/lib/gift-fulfilment.ts:76-78,128-137`.
  - Generalised: document ids are text (24 hexadecimal characters, the layout of a MongoDB ObjectId) rather than `ObjectId` values, so ids pass through URLs, cookies and other stores unchanged; documents are copied on the way in and out; a whole filter (and projection) is checked before any document is read, and filters with undefined values, values no document could hold and unsupported operators are refused instead of being sent on.
  - As MongoDB 8.2 applies them, tried against a server for the records class: object equality with fields in order, texts in code point order, upserts taking a one-value `$in` and a one-clause `$or` from the filter, sparse compound indexes leaving out only documents with none of their fields, `{ _id: 1 }` projections, array gaps filled with null, paths through null refused, whole seconds of expiry, field names `__proto__` and names with a NUL character refused.
  - Added, not in the source: the ndjson export and import, the type order for sorting, expiry checked on every read and write (MongoDB removes expired documents in the background), and `Store.dropIndex`, which only the records class's MongoDB driver stand-in uses.
- `implementation/server/records.ts` <- one shared connection per process kept on `globalThis` so every route handler uses it: `web/apps/beauty-center/src/lib/mongodb.ts:9-21`; the collection accessors: `web/apps/beauty-center/src/lib/collections.ts:126-139,201-230`.
  - Generalised: the database name is the `database` setting (the source read `MONGODB_DB`, default `totalsculpt`); one store per data file; documents are written through to `data/<database>.ndjson`; reference counting so the last `close()` writes and releases the store.
  - Left behind: the MongoDB client and connection string, which are mongodb-records'.
- `implementation/server/settings.ts`: new; the settings template clod renders at install.
- `implementation/server/index.ts`: new; the entry module.
- `tests/web.test.ts`: new; repeats three of the source's queries against the store, and checks the engine's rules above.
- `examples/consumer.ts`: new.
