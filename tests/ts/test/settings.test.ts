import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { D, only, setup, strict, user } from "./helpers.ts";
import * as l from "../src/ledger.ts";
import * as t from "../src/trade.ts";
import { today } from "../src/util.ts";
import { saveOrder } from "../src/orders.ts";
import { printOptions, taxOptions } from "../src/options.ts";
import { taxOf, taxReport } from "../src/tax.ts";
import { saveType, typesFor } from "../src/types.ts";

const taxOn = (s: any, over = {}) => l.saveSettings(s.db, s.u, { tax: { enabled: true, rate: 1600, included: false, number: "", ...over } });

test("tax: by rate, shared discount, included or added; the form computes the same", () => {
  const js = readFileSync(new URL("../../../src/LedgerNext.Web/public/app.js", import.meta.url), "utf8"), pick = (from: string, to: string) => js.slice(js.indexOf(from), js.indexOf(to, js.indexOf(from)));
  const form = new Function(`${pick("const mul =", "\n\nlet toastTimer")}\n${pick("function taxOf(", "\nconst typesOf")}\nreturn taxOf`)();
  let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const rows = Array.from({ length: 1 + rnd(5) }, () => ({ amount: rnd(900_000) * 10, bp: [0, 800, 1600, 1700][rnd(4)] })), all = rows.reduce((a, r) => a + r.amount, 0), off = rnd(3) ? 0 : rnd(all + 1), inc = !rnd(2);
    const a = taxOf(rows, off, inc), b = form(rows, off, inc);
    assert.deepEqual({ groups: b.groups, tax: b.tax, total: b.total }, a);
    assert.equal(a.groups.reduce((s, g) => s + g.net + g.tax, 0), a.total);
  }
  assert.deepEqual(taxOf([{ amount: 116_000, bp: 1600 }], 0, true).tax, 16_000);
});
test("tax: item rate, exempt party, permission, report, void", () => {
  const s = setup(); taxOn(s);
  const a = s.inv("sale", 10_000, 10_000, { accountId: s.cust }); assert.equal(a.total, 116_000);
  assert.equal(s.acc("tax"), -16_000);
  s.db.prepare("UPDATE parties SET tax_exempt = 1 WHERE account_id = ?").run(s.cust);
  assert.equal(s.inv("sale", 1000, 10_000, { accountId: s.cust }).total, 10_000);
  s.db.prepare("UPDATE items SET tax_bp = 500").run();
  assert.equal(s.inv("sale", 1000, 10_000).total, 10_500);
  assert.throws(() => s.inv("sale", 1000, 10_000, { taxBp: 0 }, strict(["sale", "back_date"])), /تغيير نسبة الضريبة/);
  s.inv("purchase", 1000, 100_000, { accountId: s.supp });
  let r = taxReport(s.db, s.u, { from: D, to: D }); assert.deepEqual([r.output, r.input, r.due, r.other], [16_500, 5000, 11_500, 0]); assert.equal(r.balance, 11_500);
  t.voidInvoice(s.db, s.u, a.id, { date: D });
  r = taxReport(s.db, s.u, { from: D, to: D }); assert.deepEqual([r.output, r.balance], [500, -4500]);
});
test("permissions: price, discount limit, date, cost, credit", () => {
  const s = setup(), rep = strict(["sale", "back_date", "below_cost", "credit_over"]);
  s.inv("sale", 1000, 10_000, {}, rep);
  assert.throws(() => s.inv("sale", 1000, 9000, {}, rep), /تعديل سعر البيع/);
  assert.throws(() => s.inv("sale", 1000, 11_000, {}, rep), /تعديل سعر البيع/);
  assert.throws(() => s.inv("sale", 1000, 10_000, { discount: 100 }, rep), /خصم/);
  const lim = strict(["sale", "back_date", "below_cost", "credit_over", "discount", "price"], { maxDiscount: 500 });
  s.inv("sale", 1000, 10_000, { discount: 500 }, lim);
  assert.throws(() => s.inv("sale", 1000, 10_000, { discount: 510 }, lim), /أكبر من المسموح/);
  assert.throws(() => s.inv("sale", 1000, 9000, {}, lim), /أكبر من المسموح/);
  assert.throws(() => s.inv("sale", 1000, 10_000, { date: "2020-01-01" }, strict(["sale"])), /تغيير تاريخ/);
  s.inv("purchase", 1000, 50_000);
  assert.throws(() => s.inv("sale", 1000, 10_000, {}, strict(["sale", "back_date"])), /أقل من المسموح/);
  s.db.prepare("UPDATE parties SET credit_limit = 5000 WHERE account_id = ?").run(s.cust);
  assert.throws(() => s.inv("sale", 1000, 10_000, { accountId: s.cust }, strict(["sale", "back_date", "below_cost"])), /سقف دين/);
  assert.throws(() => saveOrder(s.db, strict(["order", "back_date"]), { clientKey: "o", kind: "sale_order", date: D, warehouseId: 1, branchId: 1, accountId: s.cust, lines: [{ itemId: s.item, unitId: s.box, qty: 1000, price: 1 }] }), /تعديل سعر/);
});
test("own documents only", () => {
  const s = setup(), a = s.inv("sale", 1000, 10_000), rep = user({ ...only("sale"), ownDocs: true });
  const b = s.inv("sale", 1000, 10_000, {}, rep), c = s.inv("sale", 1000, 10_000);
  assert.throws(() => t.invoice(s.db, rep, a.id), /غير موجودة/);
  assert.deepEqual(t.invoices(s.db, rep, { kind: "sale" }).map((x: any) => x.id), [b.id]);
  const v = t.invoice(s.db, rep, b.id); assert.deepEqual([v.previous, v.next, v.entry], [null, null, undefined]);
  const w = t.invoice(s.db, s.u, b.id); assert.deepEqual([w.previous, w.next, w.entry.length], [a.id, c.id, 2]);
});
test("invoice types: defaults, accounts, limits, users, tax", () => {
  const s = setup(); taxOn(s);
  const cash = l.saveAccount(s.db, s.u, { parentId: s.code("1"), name: "صندوق الكاش" }).id, sales = l.saveAccount(s.db, s.u, { parentId: s.code("4"), name: "مبيعات الكاش" }).id;
  const make = (over: any) => saveType(s.db, s.u, { kind: "sale", name: "كاش", ...over }).id;
  const id = make({ pay: "cash", fixPay: true, cashId: cash, mainId: sales, noTax: true, users: [], start: 5000 });
  const a = s.inv("sale", 1000, 10_000, { typeId: id, accountId: s.cust });
  assert.deepEqual([a.number, a.total, s.bal(cash), s.bal(sales), s.bal(s.cust)], [5000, 10_000, 10_000, -10_000, 0]);
  assert.throws(() => s.inv("sale", 1000, 10_000, { typeId: id, accountId: s.cust, paid: 0 }), /الدفع نقدي/);
  assert.throws(() => s.inv("purchase", 1000, 10_000, { typeId: id }), /غير موجود/);
  assert.throws(() => make({}), /مستعملة/);
  assert.throws(() => make({ name: "x", mainId: cash }), /الإيرادات/);
  assert.throws(() => make({ name: "x", fixParty: true }), /العميل الافتراضي/);
  const strictType = make({ name: "مقيد", needParty: true, fixDate: true, fixWarehouse: true, warehouseId: 1 });
  assert.throws(() => s.inv("sale", 1000, 10_000, { typeId: strictType, date: today() }), /اختر العميل/);
  assert.throws(() => s.inv("sale", 1000, 10_000, { typeId: strictType, accountId: s.cust, date: "2020-01-01" }), /التاريخ/);
  s.inv("sale", 1000, 10_000, { typeId: strictType, accountId: s.cust, date: today() });
  s.db.prepare("INSERT INTO users (id, username, name, password) VALUES (2, 'u', 'u', 'x'), (3, 'v', 'v', 'x')").run();
  saveType(s.db, s.u, { id, name: "كاش", users: [3] });
  assert.throws(() => s.inv("sale", 1000, 10_000, { typeId: id }, only("sale")), /ليست لديك صلاحية/);
  assert.equal(typesFor(s.db, only("sale")).some((x) => x.id === id), false);
  saveType(s.db, s.u, { id, name: "كاش", active: false });
  assert.throws(() => s.inv("sale", 1000, 10_000, { typeId: id }), /موقوف/);
  assert.throws(() => saveType(s.db, only("sale"), { kind: "sale", name: "y" }), /صلاحية/);
});
test("numbers: own series, shared series, never repeated", () => {
  const s = setup(), n = (typeId?: number) => s.inv("sale", 1000, 10_000, { typeId }).number;
  const own = saveType(s.db, s.u, { kind: "sale", name: "أ", start: 3 }).id as number, shared = saveType(s.db, s.u, { kind: "sale", name: "ب" }).id as number;
  assert.deepEqual([n(), n(shared), n(own), n(own), n(), n(shared)], [1, 2, 3, 4, 5, 6]);
  assert.equal(n(own), 7);
  saveType(s.db, s.u, { id: own, name: "أ", start: 9000 }); assert.equal(n(own), 9000); assert.equal(n(), 8);
});
test("notes, options and bad options", () => {
  const s = setup(), a = s.inv("sale", 1000, 10_000, { lines: [{ itemId: s.item, unitId: s.box, qty: 1000, price: 10_000, note: "هش" }] });
  assert.equal(t.invoice(s.db, s.u, a.id).lines[0].note, "هش");
  const p = printOptions(s.db); l.saveSettings(s.db, s.u, { print: { ...p, paper: "80mm", logo: "data:image/png;base64,AAAA" } });
  assert.equal(printOptions(s.db).paper, "80mm");
  assert.throws(() => l.saveSettings(s.db, s.u, { print: { ...p, logo: "http://x/y.png" } }), /الشعار/);
  assert.throws(() => l.saveSettings(s.db, s.u, { tax: { ...taxOptions(s.db), rate: 20_000 } }));
  assert.throws(() => l.saveSettings(s.db, only("sale"), { print: p }), /صلاحية/);
});
test("permissions per document: see, add, cancel; quantities and accounts", () => {
  const s = setup(), a = s.inv("sale", 1000, 10_000), viewer = strict(["view_sale"]);
  assert.equal(t.invoice(s.db, viewer, a.id).number, 1);
  assert.throws(() => s.inv("sale", 1000, 10_000, {}, viewer), /صلاحية/);
  assert.throws(() => t.invoices(s.db, viewer, { kind: "purchase" }), /صلاحية/);
  assert.throws(() => t.voidInvoice(s.db, only("sale", "void_purchase"), a.id, { date: D }), /إلغاء فواتير البيع/);
  t.voidInvoice(s.db, strict(["void_sale"]), a.id, { date: D });
  const find = (u: any) => t.findItems(s.db, u, { q: "شاي", warehouseId: 1 })[0];
  assert.equal(find(strict(["sale"])).stock, undefined); assert.equal(find(strict(["sale", "quantity"])).stock, 0);
  assert.throws(() => t.stockReport(s.db, strict(["sale"]), {}), /صلاحية/); t.stockReport(s.db, strict(["stock_reports"]), {});
  const rep = strict(["receipt", "back_date"]), v = (accountId: number, over = {}) => l.addVoucher(s.db, rep, { clientKey: `v${Math.random()}`, kind: "receipt", date: D, branchId: 1, lines: [{ accountId, amount: 1000 }], ...over });
  v(s.cust); assert.throws(() => v(s.code("33")), /أي حساب/); assert.throws(() => v(s.cust, { cashAccountId: s.code("13") }), /أي حساب/);
  assert.equal(l.findAccounts(s.db, rep, { q: "" }).length, 2);
  assert.throws(() => l.statement(s.db, strict(["stock_reports"]), { accountId: s.cust }), /صلاحية/);
});
test("amounts in Arabic words", () => {
  const js = readFileSync(new URL("../../../src/LedgerNext.Web/public/app.js", import.meta.url), "utf8"), a = js.indexOf("const ONES");
  const words = new Function(`${js.slice(a, js.indexOf("/** The printed form", a))}\nreturn words`)();
  for (const [v, w] of [[1250.5, "ألف ومئتان وخمسون شيكل و50/100"], [0, "صفر شيكل"], [11_000, "أحد عشر ألفًا شيكل"], [200_000, "مئتا ألف شيكل"], [103_000, "مئة وثلاثة آلاف شيكل"], [2_002_021, "مليونان وألفان وواحد وعشرون شيكل"],
    [101_000, "مئة ألف وألف شيكل"], [25, "خمسة وعشرون شيكل"], [512.11, "خمسمئة واثنا عشر شيكل و11/100"], [3010, "ثلاثة آلاف وعشرة شيكل"], [40_300, "أربعون ألفًا وثلاثمئة شيكل"]] as [number, string][])
    assert.equal(words(Math.round(v * 1000), "شيكل"), `فقط ${w} لا غير`);
});
