import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, installedSettings, isDuplicateKey, openRecords, settingsFrom } from "../implementation/server/index.ts";
import { matches, parseLines, exportLines } from "../implementation/server/engine.ts";
import { importRendered, placeholders } from "./render.ts";
import { openShop } from "../examples/consumer.ts";

const template = new URL("../implementation/server/settings.ts", import.meta.url);

test("the settings template names only declared plain settings and renders to the defaults", async () => {
  assert.deepEqual(placeholders(template).sort(), ["database", "persist"]);
  // The defaults declared in authoring/spec.json collect.
  const rendered = await importRendered<{ rawSettings: Record<string, string> }>(template, { database: "shop", persist: true });
  assert.deepEqual(rendered.rawSettings, { database: "shop", persist: "true" });
  assert.deepEqual(settingsFrom(rendered.rawSettings), DEFAULT_SETTINGS);
  assert.deepEqual(installedSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFrom({ database: "my-shop", persist: "false" }), { database: "my-shop", persist: false });
  assert.throws(() => settingsFrom({ database: "Bad Name" }), RangeError);
  assert.throws(() => settingsFrom({ persist: "yes" }), RangeError);
});

test("every opener in a process shares one store per database until the last one closes", async () => {
  const first = await openRecords({ directory: null, settings: { database: "shared" } });
  const second = await openRecords({ directory: null, settings: { database: "shared" } });
  await first.collection("things").insertOne({ _id: "a" });
  assert.equal(await second.collection("things").countDocuments(), 1);
  const other = await openRecords({ directory: null, settings: { database: "other" } });
  assert.equal(await other.collection("things").countDocuments(), 0);
  await first.close();
  assert.equal(await second.collection("things").countDocuments(), 1);
  await second.close();
  await other.close();
  const fresh = await openRecords({ directory: null, settings: { database: "shared" } });
  assert.equal(await fresh.collection("things").countDocuments(), 0);
  await fresh.close();
});

test("documents are written through to the data file and read back by the next process", async () => {
  const directory = mkdtempSync(join(tmpdir(), "memory-records-"));
  try {
    const records = await openRecords({ directory, settings: { database: "example-shop" } });
    await records.collection("bookings").createIndexes([{ key: { code: 1 }, unique: true }]);
    await records.collection("bookings").insertOne({ _id: "b1", code: "X1", at: new Date("2026-05-01T10:00:00Z") });
    await new Promise((resolve) => setImmediate(resolve));
    const file = join(directory, "example-shop.ndjson");
    assert.ok(existsSync(file));
    const lines = parseLines(readFileSync(file, "utf8"));
    assert.equal(lines.length, 2);
    await records.close();
    const reopened = await openRecords({ directory, settings: { database: "example-shop" } });
    const booking = await reopened.collection("bookings").findOne({ code: "X1" });
    assert.ok(booking?.at instanceof Date);
    await assert.rejects(reopened.collection("bookings").insertOne({ code: "X1" }), (error: unknown) => isDuplicateKey(error));
    await reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("source queries carry over: the gift card hold count and the reservation claim", async () => {
  const records = await openRecords({ directory: null, settings: { database: "source-queries" } });
  const reservations = records.collection("reservations");
  const now = Date.parse("2026-06-01T12:00:00Z");
  await reservations.insertOne({ giftCardCode: "AAAA-BBBB-CCCC", status: "confirmed", createdAt: new Date(now - 3600_000) });
  await reservations.insertOne({ giftCardCode: "AAAA-BBBB-CCCC", status: "awaiting_payment", createdAt: new Date(now - 60_000) });
  await reservations.insertOne({ giftCardCode: "AAAA-BBBB-CCCC", status: "awaiting_payment", createdAt: new Date(now - 7200_000) });
  // Bookings that hold a gift card: confirmed ones, and those waiting for payment for less than 40 minutes.
  const open = await reservations.countDocuments({
    giftCardCode: "AAAA-BBBB-CCCC",
    $or: [{ status: "confirmed" }, { status: "awaiting_payment", createdAt: { $gt: new Date(now - 40 * 60 * 1000) } }],
  });
  assert.equal(open, 2);
  // Claim with findOneAndUpdate, returning the document as it was.
  await reservations.insertOne({ _id: "r1", cancelToken: "t1", ownerCancelToken: "o1", status: "confirmed" });
  const claimed = await reservations.findOneAndUpdate(
    { $or: [{ cancelToken: "o1" }, { ownerCancelToken: "o1" }], status: { $in: ["confirmed", "pending"] } },
    { $set: { status: "cancelled" } },
    { returnDocument: "before" },
  );
  assert.equal(claimed?.status, "confirmed");
  assert.equal(await reservations.findOneAndUpdate({ _id: "r1", status: { $in: ["confirmed", "pending"] } }, { $set: { status: "x" } }), null);
  // Scheduled activation.
  const promotions = records.collection("promotions");
  await promotions.insertOne({ _id: "p1", active: false, activateAt: new Date(now - 1000), deactivateAt: null });
  await promotions.insertOne({ _id: "p2", active: false, activateAt: null, deactivateAt: null });
  const result = await promotions.updateMany({ activateAt: { $ne: null, $lte: new Date(now) }, active: false }, { $set: { active: true } });
  assert.deepEqual(result, { matchedCount: 1, modifiedCount: 1 });
  await records.close();
});

test("the engine's matching and export helpers", () => {
  const doc = { _id: "x", items: [{ slug: "a" }, { slug: "b" }], tags: ["t"], n: 3 };
  assert.equal(matches(doc, { "items.slug": "b", tags: "t", n: { $gte: 3 } }), true);
  assert.equal(matches(doc, { missing: null, n: { $nin: [1, 2] } }), true);
  assert.equal(matches(doc, { $or: [{ n: 4 }, { tags: "u" }] }), false);
  assert.equal(exportLines([]), "");
  assert.throws(() => parseLines("not json"), (error: unknown) => (error as { code?: string }).code === "invalid-document");
});

const refused = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

test("a filter or projection outside the subset is refused before any document is read", async () => {
  const records = await openRecords({ directory: null, settings: { database: "checked-filters" } });
  const empty = records.collection("empty");
  await assert.rejects(empty.find({ price: { $regex: "x" } }), refused("invalid-filter"));
  await assert.rejects(empty.countDocuments({ price: undefined }), refused("invalid-filter"));
  await assert.rejects(empty.deleteMany({ name: /x/ }), refused("invalid-filter"));
  await assert.rejects(empty.find({}, { projection: { name: 2 } }), refused("invalid-filter"));
  const items = records.collection("items");
  await items.insertOne({ _id: "a", name: "Example service 1", price: 6000 });
  // Before, the first $or part matching (or the first field not matching) left the rest unread.
  await assert.rejects(items.find({ name: "Example service 1", $or: [{ price: 6000 }, { price: { $where: "x" } }] }), refused("invalid-filter"));
  await assert.rejects(items.find({ name: "none", price: { $regex: "x" } }), refused("invalid-filter"));
  assert.throws(() => matches({ _id: "a" }, { $or: [{ _id: "a" }, { x: { $regex: "y" } }] }), refused("invalid-filter"));
  await records.close();
});

test("a projection of _id alone gives _id only, and a field named __proto__ is refused", async () => {
  const records = await openRecords({ directory: null, settings: { database: "projections" } });
  const items = records.collection("items");
  await items.insertOne({ _id: "a", name: "Example service 2", price: 8000 });
  assert.deepEqual(await items.findOne({ _id: "a" }, { projection: { _id: 1 } }), { _id: "a" });
  assert.deepEqual(await items.findOne({ _id: "a" }, { projection: { _id: 1, price: 0 } }), { _id: "a", name: "Example service 2" });
  await assert.rejects(items.insertOne(JSON.parse('{"_id":"b","__proto__":{"admin":true}}')), refused("invalid-document"));
  await assert.rejects(items.updateOne({ _id: "a" }, JSON.parse('{"$set":{"__proto__":{"admin":true}}}')), refused("invalid-update"));
  await assert.rejects(items.find({ "__proto__.admin": true }), refused("invalid-filter"));
  await assert.rejects(records.importAll('{"collection":"items","document":{"_id":"c","__proto__":{"admin":true}}}\n'), refused("invalid-document"));
  assert.deepEqual(Object.keys((await items.findOne({ _id: "a" })) ?? {}), ["_id", "name", "price"]);
  await records.close();
});

test("equality, upserts, sparse indexes and text order as MongoDB applies them", async () => {
  const records = await openRecords({ directory: null, settings: { database: "as-mongodb" } });
  const items = records.collection("items");
  await items.insertOne({ _id: "a", offer: { percent: 10, label: "spring" } });
  assert.equal(await items.countDocuments({ offer: { percent: 10, label: "spring" } }), 1);
  assert.equal(await items.countDocuments({ offer: { label: "spring", percent: 10 } }), 0);
  // An update that only reorders an object's fields changes the document.
  assert.equal((await items.updateOne({ _id: "a" }, { $set: { offer: { label: "spring", percent: 10 } } })).modifiedCount, 1);
  const seeded = await items.updateOne({ kind: { $in: ["hours"] }, $or: [{ size: "m" }] }, { $set: { value: "regular" } }, { upsert: true });
  assert.deepEqual(await items.findOne({ _id: seeded.upsertedId as string }), { _id: seeded.upsertedId, kind: "hours", size: "m", value: "regular" });
  await assert.rejects(items.updateOne({ kind: "a", $and: [{ kind: "b" }] }, { $set: { v: 1 } }, { upsert: true }), refused("invalid-filter"));
  const pairs = records.collection("pairs");
  await pairs.createIndexes([{ key: { room: 1, slot: 1 }, unique: true, sparse: true }]);
  await pairs.insertOne({ room: "a" });
  await assert.rejects(pairs.insertOne({ room: "a" }), refused("duplicate-key"));
  await pairs.insertOne({});
  await pairs.insertOne({});
  const texts = records.collection("texts");
  for (const [id, text] of [["astral", "\u{1F600}"], ["bmp", "\uFFFD"], ["upper", "B"], ["lower", "a"]]) await texts.insertOne({ _id: id, text });
  assert.deepEqual((await texts.find({}, { sort: { text: 1 } })).map((doc) => doc._id), ["upper", "lower", "bmp", "astral"]);
  await records.close();
});

test("an update fills an array gap with null, refuses a path through null, and treats a field and a field inside it as one", async () => {
  const records = await openRecords({ directory: null, settings: { database: "updates" } });
  const items = records.collection("items");
  await items.insertOne({ _id: "a", tags: ["a"], note: null });
  await items.updateOne({ _id: "a" }, { $set: { "tags.2": "c" } });
  assert.deepEqual((await items.findOne({ _id: "a" }))?.tags, ["a", null, "c"]);
  await assert.rejects(items.updateOne({ _id: "a" }, { $set: { "note.text": "x" } }), refused("invalid-update"));
  await assert.rejects(items.updateOne({ _id: "a" }, { $set: { offer: {} }, $inc: { "offer.percent": 5 } }), refused("invalid-update"));
  await assert.rejects(items.createIndexes([{ key: { at: 1 }, expireAfterSeconds: 1.5 }]), refused("invalid-filter"));
  await records.close();
});

test("the example opens a store and counts what it holds", async () => {
  assert.equal(await openShop(), 1);
});
