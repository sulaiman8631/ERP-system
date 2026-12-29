import test from "node:test";
import assert from "node:assert/strict";
import * as l from "../src/ledger.ts";
import * as lots from "../src/lots.ts";
import * as offers from "../src/offers.ts";
import * as o from "../src/orders.ts";
import * as t from "../src/trade.ts";
import { D, only, setup } from "./helpers.ts";

const track = (s: any, kind: string) => t.saveItem(s.db, s.u, { id: s.item, name: "شاي", track: kind, units: [{ id: s.box, name: "علبة", factor: 1000, price: 10_000, barcode: "111" }, { id: s.carton, name: "كرتونة", factor: 12_000, price: 110_000 }] });
const line = (s: any, qty: number, extra: any = {}) => ({ lines: [{ itemId: s.item, unitId: s.box, qty, price: 5000, ...extra }] });
const held = (s: any, w = 1) => lots.lotsOf(s.db, w, s.item).map((x) => [x.code || x.expiry, x.qty]);
const count = (s: any, lines: any[]) => t.stockDoc(s.db, s.u, { type: "count", date: D, warehouseId: 1, lines: lines.map((x) => ({ itemId: s.item, unitId: s.box, ...x })) });
const secondStore = (s: any) => { l.savePlace(s.db, s.u, { type: "warehouse", name: "ثانٍ" }); return 2; };

test("expiry: earliest first, skips expired, spreads over dates, void restores exactly", () => {
  const s = setup(); track(s, "expiry");
  assert.throws(() => s.inv("purchase", 0, 0, line(s, 1000)), /صلاحية/);
  s.inv("purchase", 0, 0, line(s, 5000, { expiry: "2027-06-01" }));
  s.inv("purchase", 0, 0, line(s, 3000, { expiry: "2027-02-01" }));
  s.inv("purchase", 0, 0, line(s, 2000, { expiry: "2026-12-01" }));
  const sale = s.inv("sale", 0, 0, line(s, 4000));
  assert.deepEqual(held(s), [["2026-12-01", 2000], ["2027-06-01", 4000]]);
  assert.deepEqual(t.invoice(s.db, s.u, sale.id).lines[0].lots.map((x: any) => [x.expiry, x.qty]), [["2027-02-01", 3000], ["2027-06-01", 1000]]);
  assert.throws(() => s.inv("sale", 0, 0, line(s, 1000, { expiry: "2026-12-01" })), /انتهت/);
  assert.throws(() => s.inv("sale", 0, 0, line(s, 9000, { expiry: "2027-06-01" })), /المتوفر/);
  assert.match(s.inv("sale", 0, 0, line(s, 5000)).warnings.join(), /منتهي/);
  t.voidInvoice(s.db, s.u, sale.id, { date: D });
  assert.deepEqual(held(s), [["2026-12-01", 2000], ["2027-02-01", 3000], ["2027-06-01", 1000]]);
  assert.ok(l.integrity(s.db).ok);
});

test("expiry: transfer carries dates, count sets them, report shows undated stock", () => {
  const s = setup();
  s.inv("purchase", 4000, 5000);
  track(s, "expiry"); const w = secondStore(s);
  s.inv("purchase", 0, 0, line(s, 2000, { expiry: "2027-01-10" }));
  const report = () => lots.expiryReport(s.db, s.u, { until: "2027-01-31" }).map((r: any) => [r.expiry, r.qty]);
  assert.deepEqual(report(), [["2027-01-10", 2000], [null, 4000]]);
  t.stockDoc(s.db, s.u, { type: "transfer", date: D, warehouseId: 1, toWarehouseId: w, ...line(s, 1000) });
  assert.deepEqual([held(s), held(s, w)], [[["2027-01-10", 1000]], [["2027-01-10", 1000]]]);
  count(s, [{ qty: 3000, expiry: "2027-03-01" }, { qty: 1000 }]);
  assert.deepEqual([s.stock(), held(s)], [4000, [["2027-03-01", 3000]]]);
  assert.ok(l.integrity(s.db).ok);
});

test("serials: full life of a unit, and every impossible step is refused", () => {
  const s = setup(); track(s, "serial"); const w = secondStore(s), buy = (serials: any, qty = serials.length * 1000) => s.inv("purchase", 0, 0, line(s, qty, { serials }));
  assert.throws(() => buy(["A"], 2000), /عدد الأرقام/);
  assert.throws(() => buy(["A", "A"]), /مكرر/);
  assert.throws(() => buy("AB", 2000), /غير صحيحة/);
  const p = buy(["A", "B", "C"]);
  assert.throws(() => buy(["A"]), /من قبل/);
  assert.throws(() => s.inv("sale", 0, 0, line(s, 1000, { serials: ["Z"] })), /غير موجود/);
  assert.equal((t.findItems(s.db, s.u, { q: "B", warehouseId: "1" })[0] as any).serial, "B");
  const sale = s.inv("sale", 0, 0, { accountId: s.cust, ...line(s, 1000, { serials: ["A"] }) });
  assert.throws(() => t.voidInvoice(s.db, s.u, p.id, { date: D }), /خرج/);
  s.inv("sale_return", 0, 0, { accountId: s.cust, ...line(s, 1000, { serials: ["A"] }) });
  assert.throws(() => t.voidInvoice(s.db, s.u, sale.id, { date: D }), /من قبل/);
  t.stockDoc(s.db, s.u, { type: "transfer", date: D, warehouseId: 1, toWarehouseId: w, ...line(s, 1000, { serials: ["B"] }) });
  assert.throws(() => count(s, [{ qty: 1000, serials: ["B"] }]), /من قبل/);
  count(s, [{ qty: 1000, serials: ["C"] }, { qty: 1000, serials: ["D"] }]);
  assert.deepEqual([held(s), held(s, w), s.stock()], [[["C", 1000], ["D", 1000]], [["B", 1000]], 2000]);
  assert.equal(lots.serialHistory(s.db, s.u, { q: "A" }).length, 4);
  assert.ok(l.integrity(s.db).ok);
  track(s, "none");
  assert.deepEqual([held(s), s.stock()], [[], 2000]);
  s.inv("sale", 1000, 10_000);
  assert.ok(l.integrity(s.db).ok);
});

test("gift: leaves the stock but not the bill, lowers the average cost, not the buying price", () => {
  const s = setup();
  s.inv("purchase", 0, 0, line(s, 10_000, { gift: 2000 }));
  const it = s.db.prepare("SELECT cost_qty, cost_value, buy_price FROM items").get() as any;
  assert.deepEqual([s.stock(), it.cost_qty, it.cost_value, it.buy_price], [12_000, 12_000, 50_000, 5000]);
  const r = s.inv("sale", 0, 0, { accountId: s.cust, lines: [{ itemId: s.item, unitId: s.carton, qty: 1000, price: 110_000, gift: 1000 }] });
  assert.deepEqual([r.total, s.stock(), t.invoice(s.db, s.u, r.id).cost], [110_000, -12_000, 100_000]);
});

const order = (s: any, over: any = {}) => o.saveOrder(s.db, s.u, { clientKey: `r${Math.random()}`, kind: "sale_order", date: D, branchId: 1, warehouseId: 1, accountId: s.cust, ...line(s, 6000), ...over }) as any;

test("order with a gift: what is left is split between goods and gift", () => {
  const s = setup(), r = order(s, line(s, 10_000, { gift: 2000 })), one = () => { const x = o.order(s.db, s.u, r.id); return [x.status, x.lines[0].left, x.lines[0].left_gift]; };
  assert.deepEqual(one(), ["open", 10_000, 2000]);
  const id = o.order(s.db, s.u, r.id).lines[0].id;
  s.inv("sale", 0, 0, { accountId: s.cust, orderId: r.id, ...line(s, 4000, { orderLineId: id }) });
  assert.deepEqual(one(), ["partial", 6000, 2000]);
  s.inv("sale", 0, 0, { accountId: s.cust, orderId: r.id, ...line(s, 6000, { orderLineId: id, gift: 2000 }) });
  assert.deepEqual(one(), ["done", 0, 0]);
});

test("reservation: warns others, not its own order; refuses when negative stock is off; ends with the order", () => {
  const s = setup();
  s.inv("purchase", 10_000, 5000);
  const r = order(s, { reserve: true }), find = () => (t.findItems(s.db, s.u, { q: "شاي", warehouseId: "1" })[0] as any).reserved;
  assert.deepEqual([r.warnings, find()], [[], 6000]);
  assert.match(order(s, { reserve: true }).warnings[0], /المتاح للحجز 4/);
  assert.equal(find(), 12_000);
  o.closeOrder(s.db, s.u, 2, {});
  assert.equal(s.inv("sale", 4000, 10_000).warnings.length, 0);
  l.saveSettings(s.db, s.u, { allowNegative: false });
  assert.throws(() => s.inv("sale", 1000, 10_000), /محجوزة/);
  const id = o.order(s.db, s.u, r.id).lines[0].id;
  s.inv("sale", 0, 0, { accountId: s.cust, orderId: r.id, ...line(s, 6000, { orderLineId: id }) });
  assert.deepEqual([find(), s.stock()], [0, 0]);
});

test("offers: dates, item, permission, and use is counted", () => {
  const s = setup(), save = (over: any = {}, u = s.u) => offers.saveOffer(s.db, u, { name: "عرض", kind: "gift", itemId: s.item, unitId: s.carton, minQty: 10_000, value: 1000, dateFrom: D, dateTo: "2026-12-31", ...over }) as any;
  const id = save().id, find = (date: string) => (t.findItems(s.db, s.u, { q: "شاي", date })[0] as any).offers.length;
  assert.deepEqual([find("2026-12-27"), find(D), find("2027-01-01")], [0, 1, 0]);
  assert.throws(() => save({ dateTo: "2026-12-01" }), /قبل/);
  assert.throws(() => save({ kind: "percent", value: 10_001 }), /قيمة/);
  assert.throws(() => save({}, only("sale")), /صلاحية/);
  const other = t.saveItem(s.db, s.u, { name: "قهوة", units: [{ name: "كيس", factor: 1000, price: 1 }] }).id;
  assert.throws(() => save({ itemId: other }), /وحدة/);
  assert.throws(() => s.inv("sale", 0, 0, { lines: [{ itemId: other, unitId: 3, qty: 1000, price: 1000, offerId: id }] }), /لا يخص/);
  s.inv("sale", 0, 0, line(s, 1000, { offerId: id }));
  assert.equal((offers.offers(s.db, s.u, { date: D })[0] as any).used, 1);
  assert.throws(() => t.saveItem(s.db, s.u, { id: s.item, name: "شاي", units: [{ id: s.box, name: "علبة", factor: 1000, price: 1 }] }), /مستعملة/);
});
