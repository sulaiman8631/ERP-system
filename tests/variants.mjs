// Makes the colours and sizes of an item, sells them and changes them, in a copy of a company.
// node tests/variants.mjs "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const [source, exe, work] = process.argv.slice(2), file = `${work}/va/data/company.db`, PORT = 4796;
rmSync(`${work}/va`, { recursive: true, force: true }); mkdirSync(`${work}/va/data`, { recursive: true });
{ const s = new DatabaseSync(source, { readOnly: true }); s.prepare("VACUUM INTO ?").run(file); s.close(); }
{ const d = new DatabaseSync(file); d.prepare("INSERT OR REPLACE INTO sessions VALUES (?,1,?)").run(createHash("sha256").update("office").digest("hex"), Date.now() + 4e7); d.exec("DELETE FROM settings WHERE key = 'dist_on'"); d.close(); }
const p = spawn(exe, ["--port", `${PORT}`, "--tablet-port", "0", "--data", file], { stdio: ["ignore", "ignore", "inherit"] });
process.on("exit", () => p.kill());
for (let i = 0; ; i++) { try { await fetch(`http://localhost:${PORT}/api/status`); break; } catch { if (i > 150) throw Error("did not start"); await new Promise((r) => setTimeout(r, 100)); } }
const db = () => new DatabaseSync(file, { readOnly: true }), one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const office = async (path, body) => { const r = await fetch(`http://localhost:${PORT}/api/${path}`, { method: body ? "POST" : "GET", headers: { cookie: "sid=office", ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw Error(`${path}: ${r.status} ${j.error}`); return j; };
const step = (t) => console.log(`✓ ${t}`), DAY = "2026-12-29"; let n = 0;
const unit = (over) => ({ id: null, name: "حبة", factor: 1000, price: 10000, barcode: "", prices: {}, barcodes: [], cost: 0, minPrice: 0, giftEvery: 0, giftQty: 0, ...over });
const card = (over = {}, more = {}, units = [unit()]) => ({ id: null, name: "مادة فحص", code: "", active: true, reorderQty: 0, maxQty: 0, track: "none", taxBp: null, card: { class: "فحص", latin: "Test item", ...over }, units, ...more });
const refuses = (work, text) => assert.rejects(work, (e) => { assert.match(e.message, text); return true; });

const all = await office("variants"), axis = (kind) => all.find((a) => a.kind === kind), color = axis("color"), size = axis("size"), val = (a, name) => a.values.find((v) => v.name === name).id;
assert.ok(color.values.length > 10); assert.ok(size.sets.some((s) => s.name === "ملابس" && s.values.length === 6)); step("colours, sizes and ready groups are there");
const find = async (q) => office(`find/items?${new URLSearchParams(q)}`), wh = one("SELECT MIN(id) id FROM warehouses").id;
const { id } = await office("items", card({ spec: "قطن" }, { name: "قميص تجربة", buyPrice: 20000 }, [unit({ price: 50000, barcode: "880001", minPrice: 30000, giftEvery: 10000, giftQty: 1000 }), unit({ name: "دزينة", factor: 12000, price: 540000 })])), code = (await office(`item-card?id=${id}`)).code;
const black = val(color, "أسود"), white = val(color, "أبيض"), red = val(color, "أحمر"), sizes = size.sets.find((s) => s.name === "ملابس").values;
let r = await office("item-variants", { id, picks: [{ axisId: color.id, values: [black, white] }, { axisId: size.id, values: sizes }], barcodes: true }); assert.equal(r.made, 12);
let v = await office(`item-variants?id=${id}`), at = (c, s) => v.rows.find((x) => x.values.some((y) => y.name === c) && x.values.some((y) => y.name === s)); assert.equal(v.rows.length, 12);
let bs = at("أسود", "S"); assert.equal(bs.name, "قميص تجربة - أسود - S"); assert.equal(bs.code, `${code}-BK-S`); assert.equal(bs.price, 50000);
for (const x of v.rows) { assert.match(x.barcode, /^2\d{12}$/); assert.equal([...x.barcode].reduce((a, d, i) => a + d * (i % 2 ? 3 : 1), 0) % 10, 0); } assert.equal(new Set(v.rows.map((x) => x.barcode)).size, 12);
let c = await office(`item-card?id=${bs.id}`); assert.deepEqual([c.card.color, c.card.measure, c.card.spec, c.buy_price, c.units.length, c.units[0].min_price, c.units[0].gift_every, c.parent.id], ["أسود", "S", "قطن", 20000, 2, 30000, 10000, id]); step("one press makes them all, each a full card with a barcode");
r = await office("item-variants", { id, picks: [{ axisId: color.id, values: [black, red] }, { axisId: size.id, values: sizes }] }); assert.equal(r.made, 6); await refuses(office("item-variants", { id, picks: [{ axisId: color.id, values: [red] }, { axisId: size.id, values: sizes }] }), /من قبل/); await refuses(office("item-variants", { id, picks: [{ axisId: color.id, values: [red] }] }), /مبنية/); step("a colour added later adds only what is missing");

const got = await find({ q: "قميص تجربة" }); assert.deepEqual(got.map((x) => [x.id, x.variants]), [[id, 18]]); assert.deepEqual((await find({ q: "قميص تجربة اسود" })).length, 6); assert.equal((await find({ q: bs.barcode }))[0].id, bs.id); assert.equal((await find({ q: bs.code })).some((x) => x.id === bs.id), true);
const flat = await find({ q: "قميص تجربة", flat: 1, all: 1 }); assert.equal(flat.length, 18); assert.ok(!flat.some((x) => x.id === id)); const kids = await find({ parent: id, warehouseId: wh, date: DAY, for: "sale" }); assert.equal(kids.length, 18); assert.equal(kids[0].values.length, 2); assert.equal(kids[0].offers.length, 1);
const pack = (await office("offline/pack")).items; assert.equal(pack.find((x) => x.id === id).variants, 18); assert.equal(pack.find((x) => x.id === bs.id).parent_id, id); step("searching shows the item once; its colours when named, by barcode or in reports");

const line = (x, q, price, u) => ({ itemId: x.id, unitId: u ?? kids.find((k) => k.id === x.id).units[0].id, qty: q, price }), doc = (kind, lines) => office("invoices", { kind, clientKey: `variants-${++n}`, date: DAY, warehouseId: wh, discount: 0, lines });
const own = (await office(`item-card?id=${id}`)).units[0].id; await refuses(doc("purchase", [{ itemId: id, unitId: own, qty: 1000, price: 20000 }]), /اختر اللون والمقاس/);
v = await office(`item-variants?id=${id}`); const wl = at("أبيض", "L"); await doc("purchase", [line(bs, 10000, 20000), line(wl, 5000, 20000)]); await doc("sale", [line(bs, 3000, 50000)]);
v = await office(`item-variants?id=${id}`); assert.deepEqual([at("أسود", "S").stock, at("أسود", "S").sold, at("أبيض", "L").stock], [7000, 3000, 5000]); assert.equal((await find({ q: "قميص تجربة" }))[0].stock, 12000); step("each has its own stock; the item itself is not sold");

await office("item-variants/save", { id, rows: [{ id: wl.id, price: 60000 }] }); c = await office(`item-card?id=${id}`);
const again = (over, us = {}) => office("items", card({ spec: "قطن مصري" }, { id, code, name: "قميص تجربة جديد", buyPrice: 20000, ...over }, [unit({ id: c.units[0].id, barcode: "880001", minPrice: 30000, giftEvery: 10000, giftQty: 1000, price: 55000, ...us }), unit({ id: c.units[1].id, name: "دزينة", factor: 12000, price: 540000 }), unit({ name: "كرتونة", factor: 24000, price: 1000000 })])); await again({});
v = await office(`item-variants?id=${id}`); assert.deepEqual([at("أسود", "S").price, at("أبيض", "L").price, at("أسود", "S").name], [55000, 60000, "قميص تجربة جديد - أسود - S"]); c = await office(`item-card?id=${bs.id}`); assert.equal(c.units.length, 3); assert.equal(c.card.spec, "قطن مصري"); assert.equal(c.card.color, "أسود"); assert.equal(c.units[0].barcode, bs.barcode); assert.equal(c.avg_cost, 20000); step("the item's new name and price reach all but the one priced by hand");
await office("variants/values", { id: black, name: "أسود فاحم", code: "BK", hex: "#000000" }); v = await office(`item-variants?id=${id}`); assert.ok(at("أسود فاحم", "S").name.includes("أسود فاحم")); await refuses(office("variants/delete", { what: "value", id: black }), /مستعملة/); step("a colour renamed is renamed everywhere");

const PIC = (x) => `data:image/png;base64,${Buffer.from(`picture ${x}`).toString("base64")}`;
await office("item-variants/save", { id, pictures: { [black]: PIC("black") }, rows: [{ id: wl.id, picture: PIC("own") }] }); await refuses(office("item-variants/save", { id, pictures: { [red]: "data:text/html,x" } }), /الصورة/); v = await office(`item-variants?id=${id}`); assert.equal(v.pictures[black], PIC("black")); assert.equal(at("أبيض", "L").picture, PIC("own")); step("a picture for a colour, and one for a single piece");
const made = await office("variants/values", { axisId: size.id, names: ["52", "54"] }); assert.equal(made.ids.length, 2); const set = await office("variants/set", { axisId: size.id, name: "مجموعة فحص", values: made.ids }); assert.ok(set.id); await office("variants/delete", { what: "value", id: made.ids[0] }); assert.deepEqual((await office("variants")).find((a) => a.id === size.id).sets.find((s) => s.id === set.id).values, [made.ids[1]]); step("own values and groups");
r = await office("item-variants/delete", { id, items: [bs.id, at("أحمر", "M").id] }); assert.deepEqual(r, { gone: 1, kept: 1 }); assert.equal((await find({ parent: id })).length, 16); assert.equal((await find({ q: "قميص تجربة" }))[0].variants, 16);
const stocked = one("SELECT item_id id FROM stock WHERE qty > 0 AND item_id NOT IN (SELECT item_id FROM item_variants) LIMIT 1"); if (stocked) await refuses(office("item-variants", { id: stocked.id, picks: [{ axisId: color.id, values: [red] }] }), /رصيد/); await refuses(office("item-delete", { id }), /حركات/);
const spare = await office("items", card({}, { name: "مادة تحذف" })); await office("item-variants", { id: spare.id, picks: [{ axisId: color.id, values: [red, white] }] }); await office("item-delete", { id: spare.id }); assert.equal(one("SELECT COUNT(*) n FROM items WHERE name LIKE 'مادة تحذف%'").n, 0); step("unused ones are deleted, used ones only stop");
{ const d = db(); assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(), []); d.close(); }
console.log("ALL PASSED"); p.kill(); process.exit(0);
