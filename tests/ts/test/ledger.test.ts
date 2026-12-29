import test from "node:test";
import assert from "node:assert/strict";
import * as l from "../src/ledger.ts";
import { AppError } from "../src/util.ts";
import { D, only, setup } from "./helpers.ts";

let n = 0;
const v = (s: any, input: any, u = s.u) => l.addVoucher(s.db, u, { clientKey: `v${++n}`, date: D, branchId: 1, ...input }) as any;

test("receipt, payment and general entry", () => {
  const s = setup();
  v(s, { kind: "receipt", lines: [{ accountId: s.cust, amount: 5000 }] });
  v(s, { kind: "payment", lines: [{ accountId: s.supp, amount: 2000 }, { accountId: s.code("33"), amount: 500 }] });
  v(s, { kind: "journal", lines: [{ accountId: s.code("13"), debit: 100 }, { accountId: s.code("21"), credit: 100 }] });
  assert.deepEqual([s.acc("cash"), s.bal(s.cust), s.bal(s.supp), s.bal(s.code("33"))], [2500, -5000, 2000, 500]);
  assert.throws(() => v(s, { kind: "journal", lines: [{ accountId: s.code("13"), debit: 100 }, { accountId: s.code("21"), credit: 99 }] }), /المدين/);
  assert.throws(() => v(s, { kind: "journal", lines: [{ accountId: s.code("1"), debit: 1 }, { accountId: s.code("21"), credit: 1 }] }), /حساب رئيسي/);
  assert.throws(() => v(s, { kind: "receipt", lines: [{ accountId: l.role(s.db, "cash"), amount: 1 }] }), /الصندوق نفسه/);
});

test("vouchers are voided once by a reversal", () => {
  const s = setup();
  const r = v(s, { kind: "receipt", lines: [{ accountId: s.cust, amount: 5000 }] });
  l.voidVoucher(s.db, s.u, r.id, { date: D });
  assert.equal(s.bal(s.cust), 0);
  assert.throws(() => l.voidVoucher(s.db, s.u, r.id, { date: D }), /من قبل/);
  assert.equal((l.vouchers(s.db, s.u, { kind: "receipt" })[0] as any).void, 1);
});

test("the database refuses unbalanced, edited or deleted entries", () => {
  const s = setup();
  s.inv("purchase", 1000, 500);
  const x = (sql: string) => () => s.db.exec(sql);
  s.db.exec(`INSERT INTO journal (id, date, kind, number, memo, currency_id, rate) VALUES (99, '${D}', 'journal', '1', 'x', 1, 1000000);
    INSERT INTO journal_lines (journal_id, account_id, memo, debit, credit, foreign_amount) VALUES (99,2,'',5,0,0),(99,3,'',0,4,0)`);
  assert.throws(x("UPDATE journal SET posted = 1 WHERE id = 99"), /does not balance/);
  assert.throws(x("UPDATE journal_lines SET debit = 1 WHERE journal_id = 1 AND debit > 0"), /cannot be changed/);
  assert.throws(x("DELETE FROM journal_lines WHERE journal_id = 1"), /cannot be deleted/);
  assert.throws(x("DELETE FROM journal WHERE id = 1"), /cannot be deleted/);
  assert.throws(x("UPDATE stock_moves SET qty = 1"), /permanent/);
});

test("statement carries the opening balance; trial balance balances", () => {
  const s = setup();
  s.inv("sale", 1000, 10_000, { accountId: s.cust, date: "2026-01-05" });
  s.inv("sale", 1000, 20_000, { accountId: s.cust, date: "2026-02-05" });
  const r = l.statement(s.db, s.u, { accountId: String(s.cust), from: "2026-02-01" }) as any;
  assert.deepEqual([r.opening, r.lines.length, r.closing], [10_000, 1, 30_000]);
  const tb = l.trialBalance(s.db, s.u, { from: "2026-02-01" }) as any[];
  assert.equal(tb.reduce((a, x) => a + x.opening + x.debit - x.credit, 0), 0);
});

test("locked periods refuse documents, transfers and voids", () => {
  const s = setup();
  const i = s.inv("purchase", 1000, 500);
  l.saveSettings(s.db, s.u, { lockDate: D });
  assert.throws(() => s.inv("purchase", 1000, 1000), /مقفلة/);
  assert.throws(() => l.saveSettings(s.db, s.u, { lockDate: "2026-01-01" }), /الوراء/);
  assert.throws(() => v(s, { kind: "receipt", lines: [{ accountId: s.cust, amount: 1 }] }), /مقفلة/);
  assert.ok(i.id);
});

test("accounts: codes continue the parent's numbering; used accounts cannot become parents", () => {
  const s = setup();
  assert.equal(l.saveAccount(s.db, s.u, { parentId: s.code("1"), name: "س" }).code, "17");
  s.inv("sale", 1000, 10_000);
  assert.throws(() => l.saveAccount(s.db, s.u, { parentId: l.role(s.db, "cash"), name: "x" }), /حركات/);
  assert.throws(() => v(s, { kind: "receipt", lines: [{ accountId: l.role(s.db, "customers"), amount: 1 }] }), /حساب رئيسي/);
  assert.equal(l.findAccounts(s.db, s.u, { q: "زبون", kind: "supplier" }).length, 0);
});

test("every action checks its permission", () => {
  const s = setup(), none = only(), reads = only("reports");
  for (const fn of [
    () => v(s, { kind: "receipt", lines: [{ accountId: s.cust, amount: 1 }] }, none), () => s.inv("sale", 1000, 1, {}, none), () => s.inv("purchase", 1000, 1, {}, only("sale")),
    () => l.saveAccount(s.db, reads, {}), () => l.saveParty(s.db, reads, {}), () => l.saveSettings(s.db, reads, {}), () => l.saveCurrency(s.db, reads, {}), () => l.savePlace(s.db, reads, {}),
    () => l.statement(s.db, none, {}), () => l.trialBalance(s.db, none, {}), () => l.accountTree(s.db, none), () => l.vouchers(s.db, none, { kind: "receipt" }), () => l.voidVoucher(s.db, none, 1, {}),
  ]) assert.throws(fn, (e: any) => e instanceof AppError && e.status === 403, String(fn));
});
