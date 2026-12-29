import test from "node:test";
import assert from "node:assert/strict";
import * as l from "../src/ledger.ts";
import * as t from "../src/trade.ts";
import { AppError } from "../src/util.ts";
import { D, only, setup, user } from "./helpers.ts";

test("carton purchase, box sale: units, average cost, profit, party balance", () => {
  const s = setup();
  s.inv("purchase", 0, 0, { accountId: s.supp, lines: [{ itemId: s.item, unitId: s.carton, qty: 1000, price: 60_000 }] });
  s.inv("purchase", 12_000, 7000, { accountId: s.supp });
  assert.equal(s.stock(), 24_000);
  const r = s.inv("sale", 5000, 10_000, { accountId: s.cust, paid: 20_000 });
  assert.equal(r.total, 50_000);
  const i = t.invoice(s.db, s.u, r.id);
  assert.deepEqual([i.cost, i.profit], [30_000, 20_000]);
  assert.deepEqual([s.bal(s.cust), s.bal(s.supp), s.acc("cash"), s.acc("sales"), s.acc("purchase")], [30_000, -144_000, 20_000, -50_000, 144_000]);
  assert.equal((l.statement(s.db, s.u, { accountId: s.cust }) as any).lines.length, 2);
  assert.ok(l.integrity(s.db).ok);
});

test("returns go the other way and use their own accounts", () => {
  const s = setup();
  s.inv("purchase", 10_000, 6000, { accountId: s.supp });
  s.inv("sale", 4000, 10_000, { accountId: s.cust });
  const r = s.inv("sale_return", 1000, 10_000, { accountId: s.cust });
  s.inv("purchase_return", 2000, 6000, { accountId: s.supp });
  assert.equal(s.stock(), 5000);
  assert.equal(t.invoice(s.db, s.u, r.id).profit, -4000);
  assert.deepEqual([s.bal(s.cust), s.bal(s.supp), s.acc("sale_return"), s.acc("purchase_return")], [30_000, -48_000, 10_000, -12_000]);
});

test("discount and tax", () => {
  const s = setup();
  const r = s.inv("purchase", 3000, 10_000, { discount: 1000, taxBp: 1600 });
  assert.equal(r.total, 33_640);
  const it = s.db.prepare("SELECT cost_qty, cost_value FROM items").get() as any;
  assert.deepEqual([it.cost_qty, it.cost_value, s.acc("tax"), s.acc("cash")], [3000, 29_000, 4640, -33_640]);
});

test("invoice discount is spread over lines without losing a unit", () => {
  const s = setup();
  const line = { itemId: s.item, unitId: s.box, qty: 1000, price: 3330 };
  s.inv("purchase", 0, 0, { discount: 1000, lines: [line, line, line] });
  assert.equal(s.db.prepare("SELECT SUM(cost) AS c FROM invoice_lines").get()!.c, 8990);
});

test("negative stock: warned about or refused, by setting; a refusal saves nothing", () => {
  const s = setup();
  assert.match(s.inv("sale", 1000, 10_000).warnings[0], /سالبًا/);
  l.saveSettings(s.db, s.u, { allowNegative: false });
  const state = () => JSON.stringify(["journal", "journal_lines", "invoices", "stock", "stock_moves", "items"].map((x) => s.db.prepare(`SELECT * FROM ${x}`).all()));
  const before = state();
  assert.throws(() => s.inv("sale", 1000, 10_000), /غير كافية/);
  assert.equal(state(), before);
});

test("saving the same form twice records it once; changed contents are refused", () => {
  const s = setup();
  const a = s.inv("purchase", 1000, 500, { clientKey: "same" }), b = s.inv("purchase", 1000, 500, { clientKey: "same" });
  assert.deepEqual([a.id, b.repeated, s.stock()], [b.id, true, 1000]);
  assert.throws(() => s.inv("purchase", 2000, 500, { clientKey: "same" }), /بمحتوى مختلف/);
});

test("void restores ledger, stock and average cost, once", () => {
  const s = setup();
  const p = s.inv("purchase", 2000, 5000, { accountId: s.supp }), sale = s.inv("sale", 1000, 10_000, { accountId: s.cust, paid: 5000 });
  t.voidInvoice(s.db, s.u, sale.id, { date: D });
  assert.throws(() => t.voidInvoice(s.db, s.u, sale.id, { date: D }), /ملغاة من قبل/);
  t.voidInvoice(s.db, s.u, p.id, { date: D });
  for (const v of [s.bal(s.cust), s.bal(s.supp), s.acc("cash"), s.acc("sales"), s.stock(), s.db.prepare("SELECT cost_value AS v FROM items").get()!.v]) assert.equal(v, 0);
  assert.ok(l.integrity(s.db).ok);
});

test("foreign currency posts in the base currency and keeps the original amount", () => {
  const s = setup();
  l.saveCurrency(s.db, s.u, { code: "USD", name: "دولار", rate: 3_655_500 });
  const r = s.inv("sale", 3000, 3330, { accountId: s.cust, currencyId: 2, paid: 3330, taxBp: 1600 });
  assert.equal(r.total, 11_590);
  assert.ok(l.integrity(s.db).ok);
  const st = l.statement(s.db, s.u, { accountId: s.cust }) as any;
  assert.deepEqual(st.lines.map((x: any) => x.foreign_amount), [11_590, -3330]);
  assert.equal(st.lines[0].debit, 42_367);
  assert.equal((t.daily(s.db, s.u, { from: D, to: D }) as any)[0].total, 42_367);
});

test("a branch uses its own accounts and its user cannot leave it", () => {
  const s = setup();
  const own = l.saveAccount(s.db, s.u, { parentId: s.code("4"), name: "مبيعات سامي" }).id;
  l.savePlace(s.db, s.u, { type: "branch", name: "سامي", salesAccountId: own });
  l.savePlace(s.db, s.u, { type: "warehouse", name: "مستودع سامي", branchId: 2 });
  const rep = user({ id: 3, admin: false, perms: ["sale", "void"], branchId: 2, warehouseId: 2 });
  const r = s.inv("sale", 1000, 10_000, { branchId: 1, warehouseId: 1 }, rep);
  assert.deepEqual([s.bal(own), s.acc("sales"), s.stock(2), s.stock(1)], [-10_000, 0, -1000, 0]);
  assert.equal(t.invoice(s.db, rep, r.id).profit, undefined);
  const main = s.inv("sale", 1000, 10_000);
  assert.throws(() => t.voidInvoice(s.db, rep, main.id, { date: D }), /فرعًا آخر/);
  assert.throws(() => t.invoice(s.db, rep, main.id), /غير موجودة/);
  assert.equal(t.invoices(s.db, rep, { kind: "sale" }).length, 1);
});

test("transfer and count", () => {
  const s = setup();
  l.savePlace(s.db, s.u, { type: "warehouse", name: "ثان" });
  s.inv("purchase", 24_000, 5000);
  t.stockDoc(s.db, s.u, { type: "transfer", date: D, warehouseId: 1, toWarehouseId: 2, lines: [{ itemId: s.item, unitId: s.carton, qty: 1000 }] });
  t.stockDoc(s.db, s.u, { type: "count", date: D, warehouseId: 1, lines: [{ itemId: s.item, unitId: s.box, qty: 11_000 }] });
  assert.deepEqual([s.stock(1), s.stock(2)], [11_000, 12_000]);
  assert.throws(() => t.stockDoc(s.db, s.u, { type: "transfer", date: D, warehouseId: 1, toWarehouseId: 1, lines: [{ itemId: s.item, unitId: s.box, qty: 1000 }] }), /مختلفًا/);
});

test("items: search folds Arabic spelling, barcode finds the unit, used units are protected", () => {
  const s = setup();
  t.saveItem(s.db, s.u, { name: "قهوة أصلية ١٠٠", units: [{ name: "كيس", factor: 1000, price: 1 }] });
  for (const q of ["قهوه", "اصليه", "100 قهوة"]) assert.equal(t.findItems(s.db, s.u, { q }).length, 1, q);
  assert.equal(t.findItems(s.db, s.u, { q: "111" })[0].unitId, s.box);
  assert.equal(t.findItems(s.db, s.u, { q: "%" }).length, 0);
  assert.equal("avg_cost" in t.findItems(s.db, only("sale"), {})[0], false);
  s.inv("purchase", 1000, 1000);
  assert.throws(() => t.saveItem(s.db, s.u, { id: s.item, name: "شاي", units: [{ id: s.carton, name: "كرتونة", factor: 1000, price: 1 }] }), /مستعملة/);
  assert.throws(() => t.saveItem(s.db, s.u, { name: "x", units: [{ name: "a", factor: 1000, price: 1, barcode: "111" }] }), /مستعملة من قبل/);
});

test("bad input is refused", () => {
  const s = setup();
  for (const bad of [{ qty: 0 }, { qty: 1.5 }, { qty: "1" }, { qty: -1 }, { price: NaN }, { discount: 1e9 }, { itemId: 999 }, { unitId: 999 }])
    assert.throws(() => s.inv("purchase", 0, 0, { lines: [{ itemId: s.item, unitId: s.box, qty: 1000, price: 1000, ...bad }] }), AppError, JSON.stringify(bad));
  for (const bad of [{ date: "2026-02-30" }, { paid: 0 }, { paid: 1e9 }, { warehouseId: 99 }, { branchId: 99 }, { accountId: 99 }, { accountId: s.code("1") }, { currencyId: 9 }, { kind: "x" }, { lines: [] }])
    assert.throws(() => s.inv("purchase", 1000, 1000, bad), AppError, JSON.stringify(bad));
});

test("400 random operations keep the books consistent", () => {
  const s = setup();
  l.saveCurrency(s.db, s.u, { code: "USD", name: "دولار", rate: 3_655_517 });
  let seed = 42, done = 0;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const kinds = ["sale", "sale_return", "purchase", "purchase_return"];
  for (let i = 0; i < 400; i++) {
    try {
      if (rnd(6) === 5) t.voidInvoice(s.db, s.u, 1 + rnd(200), { date: D });
      else s.inv(kinds[rnd(4)], 1 + rnd(90_000), 1 + rnd(50_000), { accountId: rnd(2) ? s.cust : s.supp, taxBp: rnd(2) * 1600, currencyId: 1 + rnd(2), paid: rnd(3) * 10, discount: rnd(10) });
      done++;
    } catch (e: any) { assert.ok(e instanceof AppError, e.stack); }
  }
  const x = l.integrity(s.db);
  assert.ok(x.ok, JSON.stringify(x));
  assert.ok(done > 250, `only ${done}`);
});
