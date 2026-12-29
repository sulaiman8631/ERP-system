import test from "node:test";
import assert from "node:assert/strict";
import * as l from "../src/ledger.ts";
import * as o from "../src/orders.ts";
import * as t from "../src/trade.ts";
import { D, only, setup, user } from "./helpers.ts";

let n = 0;
const make = (s: any, over: any = {}, u = s.u) => o.saveOrder(s.db, u, { clientKey: `o${++n}`, kind: "sale_order", date: D, branchId: 1, warehouseId: 1, accountId: s.cust,
  lines: [{ itemId: s.item, unitId: s.carton, qty: 10_000, price: 100_000 }], ...over }) as any;
const deliver = (s: any, id: number, qty: number, unit = s.carton) => { const x = o.order(s.db, s.u, id); return s.inv("sale", 0, 0, { accountId: s.cust, orderId: id, lines: [{ itemId: s.item, unitId: unit, qty, price: 100_000, orderLineId: x.lines[0].id }] }); };

test("an order has no effect on ledger or stock until invoiced, in parts, with mixed units", () => {
  const s = setup(), r = make(s);
  assert.deepEqual([s.stock(), s.bal(s.cust)], [0, 0]);
  deliver(s, r.id, 4000);
  let x = o.order(s.db, s.u, r.id);
  assert.deepEqual([x.status, x.lines[0].left], ["partial", 6000]);
  const second = deliver(s, r.id, 72_000, s.box);
  assert.equal(o.order(s.db, s.u, r.id).status, "done");
  assert.equal(o.orders(s.db, s.u, { kind: "sale_order" }).length, 0);
  t.voidInvoice(s.db, s.u, second.id, { date: D });
  x = o.order(s.db, s.u, r.id);
  assert.deepEqual([x.status, x.lines[0].left, x.invoices.length], ["partial", 6000, 2]);
});

test("editing: only while nothing is invoiced, and never over someone else's change", () => {
  const s = setup(), r = make(s), edit = (version: number) => make(s, { id: r.id, version, memo: "x" });
  assert.equal(edit(1).number, r.number);
  assert.throws(() => edit(1), /مستخدم آخر/);
  const i = deliver(s, r.id, 1000);
  assert.throws(() => edit(2), /لا يمكن تعديل/);
  t.voidInvoice(s.db, s.u, i.id, { date: D });
  edit(2);
  o.closeOrder(s.db, s.u, r.id, {});
  assert.throws(() => deliver(s, r.id, 1000), /مغلقة/);
});

test("links are checked: kind, order, item, party, branch, permission, retry", () => {
  const s = setup(), a = make(s), b = make(s), line = o.order(s.db, s.u, b.id).lines[0].id;
  assert.throws(() => s.inv("purchase", 0, 0, { orderId: a.id, lines: [{ itemId: s.item, unitId: s.box, qty: 1000, price: 1000 }] }), /لا يناسب/);
  assert.throws(() => s.inv("sale", 0, 0, { orderId: a.id, lines: [{ itemId: s.item, unitId: s.box, qty: 1000, price: 1000, orderLineId: line }] }), /لا يتبع/);
  assert.throws(() => make(s, { accountId: null }), /الزبون/);
  assert.throws(() => make(s, {}, only("sale")), /صلاحية/);
  assert.throws(() => o.order(s.db, user({ admin: false, perms: ["order"], branchId: 2 }), a.id), /غير موجودة/);
  assert.equal(make(s, { clientKey: "same" }).id, make(s, { clientKey: "same" }).id);
});

test("demand compares open orders with stock and incoming goods", () => {
  const s = setup(), r = make(s);
  make(s, { kind: "purchase_order", accountId: s.supp, lines: [{ itemId: s.item, unitId: s.carton, qty: 1000, price: 1000 }] });
  deliver(s, r.id, 4000);
  const d = o.demand(s.db, s.u)[0] as any;
  assert.deepEqual([d.needed, d.stock, d.coming], [72_000, -48_000, 12_000]);
});

test("price levels and the last price given to a customer", () => {
  const s = setup();
  t.saveItem(s.db, s.u, { id: s.item, name: "شاي", units: [{ id: s.box, name: "علبة", factor: 1000, price: 10_000, prices: { 2: 9000 } }, { id: s.carton, name: "كرتونة", factor: 12_000, price: 110_000 }] });
  const find = (extra = {}, u = s.u) => t.findItems(s.db, u, { q: "شاي", accountId: String(s.cust), ...extra })[0] as any;
  assert.deepEqual(find().units.map((x: any) => x.prices), [{ 2: 9000 }, {}]);
  assert.equal(find().last, undefined);
  s.inv("sale", 1000, 8500, { accountId: s.cust });
  const i = s.inv("sale", 1000, 7000, { accountId: s.cust });
  assert.equal(find().last.price, 7000);
  t.voidInvoice(s.db, s.u, i.id, { date: D });
  assert.equal(find().last.price, 8500);
  assert.equal(find({ for: "purchase" }).last, undefined);
  assert.equal(find({}, only("reports")).last, undefined);
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", priceLevelId: 2 });
  assert.equal((l.findAccounts(s.db, s.u, { q: "زبون" })[0] as any).level, 2);
  assert.throws(() => l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", priceLevelId: 99 }), /مستوى/);
});

test("an invoice shows the balance before and after it", () => {
  const s = setup();
  s.inv("sale", 1000, 10_000, { accountId: s.cust });
  const b = s.inv("sale", 1000, 10_000, { accountId: s.cust, paid: 4000 });
  s.inv("sale", 1000, 10_000, { accountId: s.cust });
  const i = t.invoice(s.db, s.u, b.id);
  assert.deepEqual([i.balance_before, i.balance_after], [10_000, 16_000]);
  assert.equal(t.invoice(s.db, only("sale"), b.id).balance_after, undefined);
});
