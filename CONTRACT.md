# Memory records component

## Purpose and facilities
The web shop keeps its bookings, gift cards, promotions, member prices and settings as documents. This component holds them in the server process and writes every change through to `data/<database>.ndjson`, so a shop on its own machine needs no database service. It implements `com.clodhub/records`, the same interface as mongodb-records: the same filters (equality on dotted paths, `$eq $ne $gt $gte $lt $lte $in $nin $exists`, `$or`, `$and`), updates (`$set $unset $inc`, upsert), sorting, projection, unique, sparse and expiring indexes, and `findOneAndUpdate` claims. Its export is the records class's ndjson format, so a shop that grows imports it into MongoDB without change.

Facilities: `records` (Document collections with filters, updates, sorting, unique and expiring indexes, export and import, kept in memory and in a data file).

## User inputs
`database` names the data file (`shop` gives `data/shop.ndjson`). `persist` false keeps documents in memory only (lost on restart; for tests and demonstrations). `uri` is part of the records class and is not used here.

- `database` (string, slug; optional; default `shop`)
- `uri` (string, identifier; optional; secret, supplied only by reference)
- `persist` (boolean; optional; default `true`)

## Artefacts and dependencies
`component.json` maps every `implementation/` source into `components/memory-records/`:

- `implementation/server/engine.ts` -> `components/memory-records/server/engine.ts`
- `implementation/server/index.ts` -> `components/memory-records/server/index.ts`
- `implementation/server/records.ts` -> `components/memory-records/server/records.ts`
- `implementation/server/settings.ts` -> `components/memory-records/server/settings.ts`

Dependencies: none.
`tools.lock.json` pins verification tools: node 26.5. Licence: `Apache-2.0` (`LICENCE`, `NOTICE`).

## Provided interfaces
- `interfaces/records.json` defines `records` (com.clodhub/records) version 1.0.0.

## Required interfaces
None.

## Integration
The application opens the store once per process with `openRecords()` and passes it to every component that requires `com.clodhub/records` (`records.collection(name)`). All callers in one process share one store per database; the last `close()` writes it out and releases it. Only one process may use a data file: run one `next start` (or one Node server) per shop. Server only: the browser never sees records.

## Visual definition and connected examples
`visual/definition.json` maps its ports to the provided and required interfaces. `visual/examples/connected.json` connects the component to an illustrative application consumer. Both image formats and a text description are retained under `visual/output/`.

## Infrastructure
No service or account. Disk: the data file and its temporary copy during each write. Memory: every document is held in the process. Suits a shop on one machine with up to a few thousand bookings a year; serverless hosts (Netlify, Vercel) keep no process or disk between requests, so use mongodb-records there.

## Verification
`tests/web.test.ts` checks the settings template and its defaults, the store shared by openers until the last close, the write-through file read back by a new opener with its dates and unique index, the source's queries (gift card hold count, cancellation claim, scheduled promotion activation), the engine's checks of whole filters and projections before any document is read, `{ _id: 1 }` projections, the refused field name `__proto__`, equality, upserts, sparse indexes and text order as MongoDB applies them, and the example. The records class's own suite (`classes/records-class/check.mjs`) checks every shared behaviour: copies, ids, filters, sort, projection, updates, upserts, the one-winner claim, unique, sparse and expiring indexes, export and import, and closed handles.

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)

## Scenarios and presentation
A therapist runs the shop on a small home server: bookings and gift cards live in `data/shop.ndjson`, backed up with the rest of the machine. A developer runs the shop locally with no database installed. When the shop moves to a hosting provider, `exportAll` gives the file that mongodb-records imports.

## Updates and removal
Patch updates replace the files only; the data file format is the records class's ndjson export, which every version reads. Removing the component leaves the data file in `data/`; import it into another records store before removal.
