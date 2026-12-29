import test from "node:test";
import assert from "node:assert/strict";
import * as c from "../src/cheques.ts";
import * as y from "../src/closing.ts";
import * as l from "../src/ledger.ts";
import * as p from "../src/plans.ts";
import { D, only, setup } from "./helpers.ts";

let n = 0;
const voucher = (s: any, over: any = {}, u = s.u) => l.addVoucher(s.db, u, { clientKey: `v${++n}`, kind: "receipt", date: D, branchId: 1, lines: [{ accountId: s.cust, amount: 10_000 }], ...over }) as any;
const paper = (number: string, amount: number) => ({ number, amount, bank: "بنك", due: "2027-02-01" });
const step = (s: any, name: string, ids: number[], over: any = {}) => c.chequeStep(s.db, s.u, { step: name, ids, date: D, ...over });
const status = (s: any, id: number) => c.cheque(s.db, s.u, id).status;

test("receipt in cash and cheques; the whole way to the bank, and back when it bounces", () => {
  const s = setup();
  const v = voucher(s, { cheques: [paper("1", 6000), paper("2", 3000)] });
  assert.deepEqual([s.bal(s.cust), s.acc("chq_in"), s.acc("cash")], [-10_000, 9000, 1000]);
  assert.equal(l.voucher(s.db, s.u, v.id).cheques.length, 2);
  step(s, "deposit", [1, 2]);
  assert.deepEqual([s.acc("chq_in"), s.acc("chq_deposit")], [0, 9000]);
  assert.throws(() => l.voidVoucher(s.db, s.u, v.id, { date: D }), /تحرّك/);
  step(s, "collect", [1]);
  step(s, "bounce", [2]);
  assert.deepEqual([s.acc("bank"), s.acc("chq_deposit"), s.bal(s.cust), status(s, 1), status(s, 2)], [6000, 0, -7000, "collected", "returned"]);
  assert.throws(() => step(s, "deposit", [1]), /حالته/);
  c.undoStep(s.db, s.u, 1, { date: D }); c.undoStep(s.db, s.u, 1, { date: D });
  assert.deepEqual([status(s, 1), s.acc("chq_in"), s.acc("bank")], ["held", 6000, 0]);
  assert.throws(() => c.undoStep(s.db, s.u, 1, { date: D }), /لا توجد/);
  assert.equal(c.cheques(s.db, s.u, { dir: "in" }).accounts.every((a) => a.ledger === a.cheques), true);
  assert.ok(l.integrity(s.db).ok);
});

test("endorsed to a supplier, then bounced: the supplier is owed again and the customer owes again", () => {
  const s = setup();
  voucher(s, { cheques: [paper("7", 10_000)] });
  step(s, "endorse", [1], { accountId: s.supp });
  assert.deepEqual([s.bal(s.supp), s.acc("chq_in")], [10_000, 0]);
  assert.equal((l.statement(s.db, s.u, { accountId: s.cust }) as any).pendingCheques, 10_000);
  step(s, "bounce", [1]);
  assert.deepEqual([s.bal(s.supp), s.bal(s.cust)], [0, 0]);
});

test("own cheques: issued, paid, returned; voiding an untouched voucher voids its cheques", () => {
  const s = setup(), pay = (num: string) => voucher(s, { kind: "payment", lines: [{ accountId: s.supp, amount: 5000 }], cheques: [paper(num, 5000)] });
  pay("1"); const b = pay("2");
  assert.deepEqual([s.bal(s.supp), s.acc("chq_out"), s.acc("cash")], [10_000, -10_000, 0]);
  step(s, "pay", [1]);
  assert.deepEqual([s.acc("bank"), s.acc("chq_out")], [-5000, -5000]);
  step(s, "cancel", [1]);
  assert.deepEqual([s.acc("bank"), s.bal(s.supp)], [0, 5000]);
  l.voidVoucher(s.db, s.u, b.id, { date: D });
  assert.deepEqual([status(s, 2), s.bal(s.supp), s.acc("chq_out")], ["void", 0, 0]);
});

test("cheque rules: totals, one party, duplicates, dates, permission, all or nothing, currency", () => {
  const s = setup();
  assert.throws(() => voucher(s, { cheques: [paper("1", 11_000)] }), /أكبر/);
  assert.throws(() => voucher(s, { lines: [{ accountId: s.cust, amount: 1 }, { accountId: s.supp, amount: 1 }], cheques: [paper("1", 1)] }), /حساب واحد/);
  voucher(s, { cheques: [paper("1", 10_000)] });
  assert.throws(() => voucher(s, { cheques: [paper("1", 10_000)] }), /من قبل/);
  assert.throws(() => step(s, "deposit", [1], { date: "2026-12-01" }), /قبل آخر/);
  assert.throws(() => step(s, "endorse", [1]), /المستفيد/);
  assert.throws(() => c.chequeStep(s.db, only("receipt"), { step: "deposit", ids: [1], date: D }), /صلاحية/);
  voucher(s, { cheques: [paper("2", 10_000)] }); step(s, "deposit", [2]);
  assert.throws(() => step(s, "deposit", [1, 2]), /حالته/);
  assert.equal(status(s, 1), "held");
  const usd = l.saveCurrency(s.db, s.u, { code: "USD", name: "دولار", rate: 3_333_333 }) as any;
  voucher(s, { currencyId: usd?.id ?? 2, lines: [{ accountId: s.cust, amount: 1010 }], cheques: [paper("3", 330), paper("4", 670)] });
  step(s, "deposit", [3, 4]); step(s, "collect", [3, 4]);
  assert.equal(c.cheques(s.db, s.u, { dir: "in", status: "all" }).accounts.every((a) => a.ledger === a.cheques), true);
  assert.ok(l.integrity(s.db).ok);
});

test("instalments fill from the earliest; void and bounced cheques reopen them", () => {
  const s = setup(), sale = s.inv("sale", 9000, 1000, { accountId: s.cust });
  const base = { clientKey: "p1", date: D, accountId: s.cust, invoiceId: sale.id, total: 9000, lines: [{ due: "2027-03-01", amount: 3000 }, { due: "2027-01-01", amount: 3000 }, { due: "2027-02-01", amount: 3000 }] };
  assert.throws(() => p.savePlan(s.db, s.u, { ...base, total: 8000 }), /لا يساوي/);
  const id = (p.savePlan(s.db, s.u, base) as any).id, see = () => p.plan(s.db, s.u, id).lines.map((x: any) => x.paid);
  assert.equal((p.savePlan(s.db, s.u, base) as any).id, id);
  assert.throws(() => p.savePlan(s.db, s.u, { ...base, clientKey: "p2" }), /مقسطة/);
  const v = voucher(s, { planId: id, lines: [{ accountId: s.cust, amount: 4000 }] });
  assert.deepEqual(see(), [3000, 1000, 0]);
  voucher(s, { planId: id, lines: [{ accountId: s.cust, amount: 2000 }], cheques: [paper("5", 2000)] });
  assert.deepEqual(see(), [3000, 3000, 0]);
  step(s, "bounce", [1]);
  assert.deepEqual(see(), [3000, 1000, 0]);
  l.voidVoucher(s.db, s.u, v.id, { date: D });
  assert.deepEqual(see(), [0, 0, 0]);
  assert.throws(() => voucher(s, { planId: id }), /أكبر من الباقي/);
  assert.throws(() => voucher(s, { planId: id, lines: [{ accountId: s.supp, amount: 1000 }] }), /لا يخص/);
  assert.equal((p.plans(s.db, s.u, { date: "2027-02-15" })[0] as any).late, 6000);
});

test("closing the year: profit, stock, new year from zero, lock, reopen", () => {
  const s = setup(), E = "2026-12-31", close = (stock: number, over: any = {}) => y.closeYear(s.db, s.u, { date: E, today: "2027-01-05", stock, ...over }) as any;
  s.inv("purchase", 10_000, 6000, { accountId: s.supp });
  s.inv("sale", 4000, 10_000, { accountId: s.cust });
  s.inv("purchase", 10_000, 9000, { accountId: s.supp, date: "2027-01-03" });
  assert.equal(y.results(s.db, s.u, { date: E }).stock.net, 36_000);
  assert.throws(() => close(36_000, { today: D }), /لم تنتهِ/);
  assert.throws(() => y.closeYear(s.db, only("reports", "cost"), { date: E, today: "2027-01-05", stock: 1 }), /مدير/);
  const r = close(36_000), year = () => s.db.prepare("SELECT id FROM accounts WHERE name = 'أرباح وخسائر 2026'").get()!.id as number;
  assert.deepEqual([r.profit, s.acc("sales"), s.acc("stock"), s.bal(year()), s.acc("purchase")], [16_000, 0, 36_000, -16_000, 90_000]);
  assert.throws(() => s.inv("sale", 1000, 10_000, { date: E }), /مقفلة/);
  assert.throws(() => close(1), /مقفلة/);
  const old = y.results(s.db, s.u, { date: E }) as any;
  assert.deepEqual([old.openingStock, old.closed.profit, old.rows.length], [0, 16_000, 2]);
  assert.deepEqual([(y.results(s.db, s.u, { date: "2027-01-31" }) as any).from, (y.results(s.db, s.u, { date: "2027-01-31" }) as any).openingStock], [E, 36_000]);
  y.reopenYear(s.db, s.u, r.id);
  assert.deepEqual([s.acc("sales"), s.acc("stock"), s.bal(year())], [-40_000, 0, 0]);
  s.inv("sale", 1000, 10_000, { date: E });
  assert.equal(close(30_000).profit, 20_000);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE name LIKE 'أرباح وخسائر 2026'").get()!.n, 1);
  assert.ok(l.integrity(s.db).ok);
});

test("a loss goes to the debit side, and an imported chart finds its accounts by name", () => {
  const s = setup();
  s.inv("purchase", 1000, 6000, { accountId: s.supp });
  assert.equal((y.closeYear(s.db, s.u, { date: "2026-12-31", today: "2027-01-01", stock: 0 }) as any).profit, -6000);
  const id = s.code("13");
  s.db.exec("DELETE FROM settings WHERE key IN ('acc_bank','acc_chq_out')");
  s.db.exec("UPDATE accounts SET name = 'x' WHERE code = '24'");
  y.ensureRoles(s.db);
  assert.equal(l.role(s.db, "bank"), id);
  assert.notEqual(l.role(s.db, "chq_out"), s.code("24"));
});
