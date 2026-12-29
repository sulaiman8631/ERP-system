import test from "node:test";
import assert from "node:assert/strict";
import { D, only, setup, strict } from "./helpers.ts";
import { estimateCosts, movement, movements, profits, sales } from "../src/analysis.ts";
import { importHistory } from "../src/import-crystal.ts";
import * as l from "../src/ledger.ts";
import * as p from "../src/parties.ts";
import * as t from "../src/trade.ts";
import { today } from "../src/util.ts";

const YEAR = { from: "2026-01-01", to: "2026-12-31" };
/** An archive: opening 10 at 4; a sale before any other purchase, one after, a return, and an item never purchased. */
function archive(s: ReturnType<typeof setup>) {
  const other = t.saveItem(s.db, s.u, { name: "بن", units: [{ name: "كيس", factor: 1000, price: 5000 }] }).id as number;
  const wh = s.db.prepare("SELECT id, name FROM warehouses WHERE id = 1").get() as any;
  const doc = (kind: string, number: string, date: string, total: number, lines: [number, number, number, number, number?][]) => {
    const id = Number(s.db.prepare("INSERT INTO old_docs (kind, type_name, number, date, account_id, warehouse, memo, total, uninvoiced, warehouse_id) VALUES (?,?,?,?,?,?,'',?,0,?)").run(kind, kind, number, date, kind.startsWith("sale") ? s.cust : s.supp, wh.name, total, wh.id).lastInsertRowid);
    for (const [item, factor, qty, amount, cost = 0] of lines) s.db.prepare("INSERT INTO old_lines (doc_id, item_id, unit_id, item_name, unit_name, qty, price, amount, gift, base_qty, cost, cost_src) VALUES (?,?,NULL,'x','و',?,?,?,0,?,?,?)")
      .run(id, item, qty, Math.round(amount * 1000 / qty), amount, qty * factor, cost, cost ? "crystal" : "");
    return id;
  };
  doc("opening", "1", "2026-01-01", 40_000, [[s.item, 1, 10_000, 40_000]]);
  const first = doc("sale", "1", "2026-02-01", 18_000, [[s.item, 1, 2000, 20_000]]); // 2 of discount on the document
  doc("purchase", "1", "2026-03-01", 72_000, [[s.item, 12, 1000, 72_000]]); // a carton of 12 at 6 each
  doc("sale", "2", "2026-04-01", 30_000, [[s.item, 1, 2000, 20_000], [other, 1, 1000, 10_000]]);
  doc("sale_return", "1", "2026-04-02", 10_000, [[s.item, 1, 1000, 10_000, 5500]]);
  doc("sale_order", "1", "2026-04-02", 99_000, [[s.item, 1, 9000, 99_000]]);
  return { other, first };
}

test("old costs: Crystal's own, else the last purchase before the sale, else unknown", () => {
  const s = setup(); archive(s);
  assert.deepEqual(estimateCosts(s.db), { crystal: 1, estimate: 2, unknown: 1 }); assert.deepEqual(estimateCosts(s.db), { crystal: 1, estimate: 2, unknown: 1 });
  assert.deepEqual(s.db.prepare("SELECT l.cost, l.cost_src FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE d.kind IN ('sale','sale_return') ORDER BY l.id").all().map((x) => [x.cost, x.cost_src]), [[8000, "estimate"], [12_000, "estimate"], [0, ""], [5500, "crystal"]]);
  s.db.exec("UPDATE old_lines SET amount = 3000 WHERE cost = 8000"); assert.equal(estimateCosts(s.db).unknown, 2, "a cost far above the sale is a wrong unit");
  s.db.exec("UPDATE old_lines SET cost = 50000 WHERE cost_src = 'crystal'"); assert.deepEqual(estimateCosts(s.db), { crystal: 0, estimate: 2, unknown: 2 });
});
test("profits: discount shared, returns taken off, unknown cost never counted as profit", () => {
  const s = setup(); const { other, first } = archive(s); estimateCosts(s.db);
  const go = (q = {}, u = s.u) => profits(s.db, u, { ...YEAR, ...q }), r = go({ detail: "1" });
  assert.deepEqual(r.total, { sales: 38_000, returns: 10_000, unknown: 10_000, cost: 14_500, estimated: 20_000, profit: 13_500, docs: 3 });
  assert.equal(r.total.sales - r.total.unknown - r.total.cost, r.total.profit);
  assert.deepEqual(r.rows.map((x: any) => [x.number, x.sales, x.unknown, x.cost, x.profit]), [["1", 18_000, 0, 8000, 10_000], ["2", 30_000, 10_000, 12_000, 8000], ["1", -10_000, 0, -5500, -4500]]);
  assert.equal(r.rows[0].old_id, first); assert.equal(r.rows[1].items[1].profit, null);
  for (const by of ["customer", "agent", "group", "item", "type", "warehouse", "day", "month"]) { const x = go({ by }); for (const k of ["sales", "unknown", "cost", "profit"] as const) assert.equal(x.rows.reduce((a: number, y: any) => a + y[k], 0), r.total[k], `${by} ${k}`); }
  assert.deepEqual(go({ by: "item" }).rows.map((x: any) => [x.id, x.qty, x.docs]), [[s.item, 3000, 3], [other, 1000, 1]]);
  assert.equal(go({ kind: "sale_return" }).total.profit, -4500); assert.equal(go({ itemId: String(other) }).total.sales, 10_000); assert.equal(go({ from: "2026-04-01" }).total.docs, 2); assert.equal(go({ accountId: String(s.supp) }).count, 0);
  const a = p.saveList(s.db, s.u, { type: "agent", name: "ليث" }).id; l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", agentId: a });
  assert.equal(go({ agentId: String(a) }).total.docs, 3); assert.equal(go({ by: "agent" }).rows[0].name, "ليث");
  assert.throws(() => go({ by: "x" })); assert.throws(() => go({}, only("reports")), /صلاحية/); assert.throws(() => go({}, only("cost")), /صلاحية/);
});
test("profits: new invoices use the saved profit, before tax, without cancelled ones", () => {
  const s = setup(); s.inv("purchase", 10_000, 6000, { accountId: s.supp });
  const a = s.inv("sale", 3000, 10_000, { accountId: s.cust, discount: 3000, taxBp: 1600 }), b = s.inv("sale", 1000, 10_000); s.inv("sale_return", 1000, 9000, { accountId: s.cust });
  t.voidInvoice(s.db, s.u, b.id, { date: D });
  const r = profits(s.db, s.u, YEAR), saved = s.db.prepare("SELECT SUM(profit) AS p FROM invoices WHERE void_journal_id IS NULL").get()!.p;
  assert.deepEqual([r.total.sales, r.total.cost, r.total.profit, r.total.docs], [18_000, 12_000, saved, 2]); assert.equal(r.rows[0].invoice_id, a.id);
  const seller = strict(["reports", "cost"], { ownDocs: true }); archive(s);
  assert.equal(profits(s.db, seller, YEAR).total.docs, 0, "neither others' invoices nor the archive");
  const free = t.saveItem(s.db, s.u, { name: "بلا شراء", units: [{ name: "حبة", factor: 1000, price: 1000 }] }).id;
  s.inv("sale", 1000, 7000, { lines: [{ itemId: free, unitId: s.db.prepare("SELECT id FROM item_units WHERE item_id = ?").get(free)!.id, qty: 1000, price: 7000 }] });
  assert.deepEqual([profits(s.db, s.u, { ...YEAR, itemId: String(free) }).total.unknown, profits(s.db, s.u, { ...YEAR, itemId: String(free) }).total.profit], [7000, 0]);
});
test("movement: ends at the real stock and shows what Crystal's documents leave out", () => {
  const s = setup(); archive(s); // documents: 10 - 2 + 12 - 2 + 1 = 19
  s.db.prepare("INSERT INTO stock_moves (date, warehouse_id, item_id, qty, memo) VALUES ('2026-12-14', 1, ?, 17000, 'رصيد مستورد من كريستال')").run(s.item);
  const a = s.inv("sale", 1000, 110_000, { accountId: s.cust, lines: [{ itemId: s.item, unitId: s.carton, qty: 1000, price: 110_000 }, { itemId: s.item, unitId: s.box, qty: 2000, price: 10_000, gift: 1000 }] });
  t.voidInvoice(s.db, s.u, a.id, { date: D }); s.inv("sale", 4000, 10_000);
  const go = (q = {}, u = s.u) => movement(s.db, u, { itemId: String(s.item), ...q }), r = go();
  assert.deepEqual(r.lines.map((x: any) => x.balance), [10_000, 8000, 20_000, 18_000, 19_000, 17_000, 5000, 2000, 14_000, 17_000, 13_000]);
  assert.deepEqual([r.closing, r.stock, s.stock()], [13_000, 13_000, 13_000]);
  const gap = r.lines.filter((x: any) => x.unexplained); assert.deepEqual(gap.map((x: any) => [x.date, x.move]), [["2026-12-14", -2000]]);
  assert.deepEqual(r.lines.slice(6, 10).map((x: any) => [x.unit_name, x.qty, x.gift, x.type.startsWith("إلغاء")]), [["كرتونة", 1000, 0, false], ["علبة", 2000, 1000, false], ["كرتونة", 1000, 0, true], ["علبة", 2000, 1000, true]]);
  const part = go({ from: "2026-03-01", to: "2026-04-01" }); assert.deepEqual([part.opening, part.in, part.out, part.closing, part.lines.length], [8000, 12_000, 2000, 18_000, 2]);
  assert.equal(go({ warehouseId: "1" }).closing, 13_000);
  const clerk = go({}, only("stock_reports")).lines; assert.ok(clerk.every((x: any) => x.price === undefined && x.party === undefined && !x.old_id && !x.invoice_id)); assert.equal(clerk.length, r.lines.length);
  assert.throws(() => go({}, only("sale")), /صلاحية/); assert.throws(() => go({ itemId: "999" }), /غير موجودة/);
});
test("movement: an item that came with a balance only", () => {
  const s = setup(); s.db.prepare("INSERT INTO stock_moves (date, warehouse_id, item_id, qty, memo) VALUES ('2026-12-14', 1, ?, 5000, 'رصيد')").run(s.item);
  const r = movement(s.db, s.u, { itemId: s.item }); assert.deepEqual([r.lines.length, r.lines[0].unexplained, r.closing], [1, false, 5000]);
});
test("importing the archive keeps the base quantity, warehouse and cost", () => {
  const s = setup(), code = s.db.prepare("SELECT code FROM items WHERE id = ?").get(s.item)!.code, wh = s.db.prepare("SELECT name FROM warehouses WHERE id = 1").get()!.name;
  const doc = (id: string, c: number, d: string, v: number) => ({ id, c, type: "ف", n: id, d, acc: null, st: wh, memo: "", v, open: 0, jm: null, jd: null }), line = (doc: string, q: number, b: number, v: number, c: number, g = 0) => ({ doc, code, name: "شاي", unit: "علبة", eq: 1000, q, p: 1000, v, g, b, c });
  const note = importHistory(s.db, (sql) => (sql.includes("tbl_invoice_det") ? [line("1", 10_000, 10_000, 50_000, 0), line("2", 1000, 2000, 9000, 0, 1000), line("3", 1000, 1000, 9000, 4000)] : [doc("1", 105, "2026-01-01", 50_000), doc("2", 102, "2026-01-02", 9000), doc("3", 102, "2026-01-03", 9000)]));
  assert.match(note, /1 من كريستال، و1 مقدّرة/);
  assert.deepEqual(s.db.prepare("SELECT base_qty, cost, cost_src, warehouse_id AS w FROM old_lines l JOIN old_docs d ON d.id = l.doc_id ORDER BY l.id").all().map((x) => Object.values(x)), [[10_000, 0, "", 1], [2000, 10_000, "estimate", 1], [1000, 4000, "crystal", 1]]);
});
test("sales: returns, months, share by customer, and no costs in the answer", () => {
  const s = setup(); const { other } = archive(s); s.inv("sale", 1000, 10_000, { date: "2026-05-05", accountId: s.cust, taxBp: 1600 }); s.inv("sale", 1000, 7000, { date: "2026-05-06" });
  const go = (q = {}, u = only("reports")) => sales(s.db, u, { ...YEAR, ...q }), r = go();
  assert.deepEqual(r.total, { sales: 65_000, returns: 10_000, net: 55_000, docs: 4, backs: 1 });
  assert.deepEqual(r.rows.map((x: any) => [x.id, x.docs, x.backs, x.net, x.last]), [[s.cust, 3, 1, 48_000, "2026-05-05"], [null, 1, 0, 7000, "2026-05-06"]]);
  assert.doesNotMatch(JSON.stringify([r, go({ by: "invoice" }), go({ by: "item" })]), /cost|profit/);
  const m = go({ months: "1", by: "item" }); assert.deepEqual(m.months, ["2026-02", "2026-04", "2026-05"]); assert.deepEqual(m.rows.find((x: any) => x.id === s.item).months, { "2026-02": 18_000, "2026-04": 10_000, "2026-05": 17_000 });
  for (const by of ["invoice", "agent", "group", "item", "type", "warehouse", "day", "month"]) { const x = go({ by }); assert.equal(x.rows.reduce((a: number, y: any) => a + y.net, 0), 55_000, by); assert.deepEqual(x.total, r.total, by); }
  assert.equal(go({ itemId: String(other) }).total.net, 10_000); assert.throws(() => go({}, only("sale")), /صلاحية/);
});
test("sales: customers who stopped buying, whatever the chosen dates", () => {
  const s = setup(); archive(s); const go = (idle: number) => sales(s.db, s.u, { idle: String(idle), from: "2027-01-01", to: "2027-01-02", kind: "sale_return" });
  const days = Math.round((Date.parse(today()) - Date.parse("2026-04-01")) / 864e5), r = go(days);
  assert.deepEqual(r.rows.map((x: any) => [x.id, x.last, x.days, x.net, x.balance]), [[s.cust, "2026-04-01", days, 38_000, 0]]); assert.equal(go(days + 1).count, 0);
  s.inv("sale", 1000, 5000, { accountId: s.cust, date: today() }); assert.equal(go(1).count, 0); assert.throws(() => go(-1));
});
test("total movement: every line ends where the item's own report ends", () => {
  const s = setup(); const { other } = archive(s); const put = (w: number, item: number, qty: number) => s.db.prepare("INSERT INTO stock_moves (date, warehouse_id, item_id, qty, memo) VALUES ('2026-12-14', ?, ?, ?, 'رصيد')").run(w, item, qty);
  put(1, s.item, 17_000); put(1, other, -1000);
  const only1 = t.saveItem(s.db, s.u, { name: "رصيد فقط", units: [{ name: "حبة", factor: 1000, price: 1000 }] }).id as number; put(1, only1, 3000);
  s.inv("purchase", 5000, 6000, { accountId: s.supp }); s.inv("sale", 4000, 10_000); const v = s.inv("sale", 2000, 10_000); t.voidInvoice(s.db, s.u, v.id, { date: D }); s.inv("sale_return", 1000, 10_000); s.inv("purchase_return", 1000, 6000, { accountId: s.supp });
  const r = movements(s.db, s.u, {}), row = (id: number, q = {}) => movements(s.db, s.u, q).rows.find((x: any) => x.id === id) as any, tea = row(s.item);
  assert.deepEqual([tea.opening, tea.purchase, tea.sale_return, tea.in, tea.sale, tea.purchase_return, tea.out, tea.closing, tea.unexplained], [10_000, 17_000, 2000, 0, 8000, 1000, 2000, 18_000, -2000]);
  assert.deepEqual([row(only1).opening, row(only1).moved, row(only1).closing], [3000, false, 3000]);
  for (const q of [{}, { from: "2026-03-01", to: "2026-04-01" }, { from: "2026-12-20" }, { to: "2026-12-14" }, { warehouseId: "1" }]) for (const x of movements(s.db, s.u, q).rows as any[]) assert.equal(x.closing, movement(s.db, s.u, { ...q, itemId: x.id }).closing, `${x.name} ${JSON.stringify(q)}`);
  assert.ok(r.rows.every((x: any) => x.closing === x.stock && "value" in x)); assert.equal(movements(s.db, s.u, { q: "شاي" }).rows.length, 1); assert.ok(!("cost_value" in r.rows[0]));
  const clerk = movements(s.db, only("stock_reports"), {}); assert.ok(clerk.rows.every((x: any) => !("value" in x))); assert.throws(() => movements(s.db, only("sale"), {}), /صلاحية/);
});
