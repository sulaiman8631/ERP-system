// Fills in, limits and deletes item cards in a copy of a company.
// node tests/item.mjs "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const [source, exe, work] = process.argv.slice(2), file = `${work}/i/data/company.db`, PORT = 4794;
rmSync(`${work}/i`, { recursive: true, force: true }); mkdirSync(`${work}/i/data`, { recursive: true });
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

const blank = await office("item-card"); assert.ok(blank.lists && !blank.id);
const levels = (await office("boot")).levels.slice(1); assert.equal(levels.length, 4);
const { id } = await office("items", card({ spec: "وصف" }, { buyPrice: 6000 }, [unit({ barcode: "990001", barcodes: ["990002", "990003"], prices: { [levels[3].id]: 12000 }, minPrice: 8000, cost: 6500, giftEvery: 10000, giftQty: 1000 }), unit({ name: "كرتونة", factor: 12000, price: 110000 })]));
let c = await office(`item-card?id=${id}`), [a, b] = c.units; assert.equal(c.card.class, "فحص"); assert.equal(c.card.spec, "وصف"); assert.equal(c.buy_price, 6000); assert.equal(c.used, false);
assert.deepEqual([a.name, a.min_price, a.cost, a.gift_every, a.gift_qty, a.barcodes, a.prices[levels[3].id]], ["حبة", 8000, 6500, 10000, 1000, ["990002", "990003"], 12000]); assert.equal(b.factor, 12000); step("a card keeps what is written on it");
assert.ok((await office("item-card")).lists.class.includes("فحص")); const first = await office("item-card?go=first"), next = await office(`item-card?id=${first.id}&go=next`), back = await office(`item-card?id=${next.id}&go=prev`); assert.equal(back.id, first.id); assert.equal((await office("item-card?go=last")).id, id); step("moves between cards");
const found = async (q) => { const r = await office(`find/items?q=${encodeURIComponent(q)}`); return (r.rows ?? r).map((x) => x.id); }; assert.ok((await found("990003")).includes(id)); assert.ok((await found("Test item")).includes(id)); step("found by an extra barcode and by the Latin name");
await refuses(office("items", card({}, { name: "أخرى" }, [unit({ barcode: "990002" })])), /990002/); await refuses(office("items", card({}, { name: "أخرى" }, [unit({ barcodes: ["990001"] })])), /990001/); await refuses(office("items", card({}, { name: "أخرى" }, [unit({ giftEvery: 5000 })])), /هدية/);
assert.equal(one("SELECT COUNT(*) n FROM items WHERE name = 'أخرى'").n, 0); step("a barcode is used once, and a refused card leaves nothing");

const again = async (over, more, us) => office("items", card(over, { id, ...more }, us ?? [unit({ id: a.id, minPrice: 8000 }), unit({ id: b.id, name: "كرتونة", factor: 12000, price: 110000 })]));
const invoice = (kind, price, qty = 1000, more = {}) => office("invoices", { kind, clientKey: `item-test-${++n}`, date: DAY, warehouseId: wh, discount: 0, lines: [{ itemId: id, unitId: a.id, qty, price }], ...more });
const wh = one("SELECT MIN(id) id FROM warehouses").id; await invoice("purchase", 6000, 5000);
await again({}); assert.deepEqual((await office(`item-card?id=${id}`)).units[0].barcodes, []); assert.equal((await office(`item-card?id=${id}`)).units[0].gift_every ?? null, null); step("emptying the gift and barcodes removes them");
await refuses(invoice("sale", 7000), /حد المبيع/); await refuses(invoice("sale", 8000, 1000, { discount: 1000 }), /حد المبيع/); await invoice("sale", 8000); step("the lowest price holds, with the invoice's discount");
await again({ stopSale: true }); await refuses(invoice("sale", 10000), /موقوف/); await invoice("purchase", 6000); step("stopped from sale, still bought");
await again({ stopSale: false, lockPrice: true }); await refuses(invoice("sale", 9000), /تعديل سعر/); await invoice("sale", 10000); step("the card's price only");
await again({ lockPrice: false, noNegative: true }); await refuses(invoice("sale", 10000, 50000), /فوق الرصيد/); step("no more than there is");
await refuses(office("item-delete", { id }), /حركات/); const spare = await office("items", card({}, { name: "للحذف" }, [unit({ giftEvery: 5000, giftQty: 1000, barcodes: ["990009"] })])); await office("item-delete", { id: spare.id });
assert.equal(one("SELECT (SELECT COUNT(*) FROM items WHERE id = ?1) + (SELECT COUNT(*) FROM offers WHERE item_id = ?1) + (SELECT COUNT(*) FROM item_cards WHERE item_id = ?1) + (SELECT COUNT(*) FROM item_barcodes WHERE barcode = '990009') n", spare.id).n, 0); step("deleted when unused, kept when used");
console.log("ALL PASSED"); p.kill(); process.exit(0);
