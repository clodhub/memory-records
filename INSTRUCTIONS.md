# Memory records instructions

## For the agent
Select this component for the records slot when the shop runs on the owner's own machine and the owner has no database; the recipe's records job chooses it for own hardware unless the database question asks for MongoDB. Leave `database` at the recipe's value and `persist` true. Connect the provided `records` to every component that requires it. Never select it for Netlify or Vercel: their functions share no memory or disk.

- Select package `pkg:clod/com.clodhub/memory-records` version `0.1.0`.
- Settings to configure:
  - `database` (string, slug; optional; default `shop`)
  - `uri` (string, identifier; optional; secret, supplied only by reference)
  - `persist` (boolean; optional; default `true`)
- Connect the provided `records` (com.clodhub/records 1.0.0) to the consumer that needs it.
- Secrets are given by reference (`secretRef`) only, never by value.

## For the developer
Nothing to supply. Back up `data/<database>.ndjson` with the machine. Run one server process per data file. To move to MongoDB: `await records.exportAll()` to a file, then `importAll` it into a store opened by mongodb-records.

## How to check
From the component directory:

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)
- `python3 -m clod review <digest> --store STORE --policy POLICY --trusted --allow-network` runs the packaged checks.
