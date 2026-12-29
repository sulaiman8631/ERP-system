import test from "node:test";
import assert from "node:assert/strict";
import { D, only, setup, strict } from "./helpers.ts";
import * as l from "../src/ledger.ts";
import * as p from "../src/parties.ts";
import * as t from "../src/trade.ts";
import { saveOrder } from "../src/orders.ts";
import { agentsByRoute, importCards } from "../src/import-crystal.ts";

test("card: details are kept when not sent, checked when sent, and shown to those allowed", () => {
  const s = setup(), g = p.saveList(s.db, s.u, { type: "group", name: "السبت النزهة" }).id, a = p.saveList(s.db, s.u, { type: "agent", name: "سامي" }).id;
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", city: "النزهة", mobile: "0599", groupId: g, agentId: a, discountBp: 500, pay: "cash", active: true });
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون 2" });
  const c = p.card(s.db, s.u, { kind: "customer", id: s.cust });
  assert.deepEqual([c.name, c.city, c.group_name, c.agent_name, c.discount_bp, c.pay, c.balance], ["زبون 2", "النزهة", "السبت النزهة", "سامي", 500, "cash", 0]);
  assert.ok(!("balance" in p.card(s.db, only("sale"), { kind: "customer", id: s.cust })));
  for (const bad of [{ discountBp: 10_001 }, { groupId: 99 }, { pay: "x" }, { alertLimit: -1 }, { city: 5 }]) assert.throws(() => l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", ...bad }), JSON.stringify(bad));
  assert.throws(() => l.saveParty(s.db, only("sale"), { id: s.cust, name: "x" }), /صلاحية/);
  assert.throws(() => p.saveList(s.db, s.u, { type: "group", id: g, remove: true }), /مرتبط/); assert.throws(() => p.saveList(s.db, s.u, { type: "group", name: "السبت النزهة" }));
  assert.equal(l.parties(s.db, s.u, { kind: "customer", group: String(g) }).length, 1); assert.equal(l.parties(s.db, s.u, { kind: "customer", q: "النزهة" }).length, 1); assert.equal(p.lists(s.db).groups[0].used, 1);
});
test("card: moves in the order of the codes and stops at both ends", () => {
  const s = setup(), ids = [s.cust, ...["ب", "ج"].map((name) => l.saveParty(s.db, s.u, { kind: "customer", name }).id as number)];
  const go = (id: number, go?: string) => p.card(s.db, s.u, { kind: "customer", id: String(id), go });
  assert.deepEqual([go(ids[1], "next").id, go(ids[1], "prev").id, go(ids[2], "next").id, go(ids[0], "prev").id, go(ids[0], "last").id, go(ids[2], "first").id], [ids[2], ids[0], ids[2], ids[0], ids[2], ids[0]]);
  assert.deepEqual([go(ids[1]).position, go(ids[1]).total], [2, 3]);
  l.saveParty(s.db, s.u, { id: s.supp, name: "مورد", both: true });
  assert.equal(p.card(s.db, s.u, { kind: "customer", go: "first" }).total, 4);
  assert.ok(l.findAccounts(s.db, s.u, { kind: "customer" }).some((x: any) => x.id === s.supp)); assert.ok(!l.findAccounts(s.db, s.u, { kind: "supplier" }).some((x: any) => x.id === s.cust));
});
test("card: deleted only when nothing refers to it", () => {
  const s = setup(), free = l.saveParty(s.db, s.u, { kind: "customer", name: "بلا حركة" }).id as number;
  assert.throws(() => p.removeParty(s.db, only("sale"), free), /صلاحية/); p.removeParty(s.db, s.u, free); assert.throws(() => p.card(s.db, s.u, { kind: "customer", id: free }), /غير موجودة/);
  s.inv("sale", 1000, 10_000, { accountId: s.cust }); assert.throws(() => p.removeParty(s.db, s.u, s.cust), /حركات أو مستندات/);
  assert.equal(p.card(s.db, s.u, { kind: "customer", id: s.cust }).name, "زبون"); assert.equal(s.bal(s.cust), 10_000);
  assert.throws(() => p.removeParty(s.db, s.u, l.role(s.db, "cash")), /غير موجودة/);
});
test("card: its discount is open to every seller, but no more than it", () => {
  const s = setup(), seller = strict(["sale", "order", "credit_over"]);
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", discountBp: 500 });
  assert.equal(s.inv("sale", 10_000, 10_000, { accountId: s.cust, discount: 5000 }, seller).total, 95_000);
  assert.throws(() => s.inv("sale", 10_000, 10_000, { accountId: s.cust, discount: 6000 }, seller), /خصم/); assert.throws(() => s.inv("sale", 10_000, 10_000, { discount: 5000 }, seller), /خصم/);
  assert.ok(saveOrder(s.db, seller, { clientKey: "o1", kind: "sale_order", date: D, warehouseId: 1, branchId: 1, accountId: s.cust, discount: 5000, lines: [{ itemId: s.item, unitId: s.box, qty: 10_000, price: 10_000 }] }));
  const capped = strict(["sale", "discount", "credit_over"], { maxDiscount: 200 });
  assert.ok(s.inv("sale", 10_000, 10_000, { accountId: s.cust, discount: 7000 }, capped)); assert.throws(() => s.inv("sale", 10_000, 10_000, { accountId: s.cust, discount: 7500 }, capped), /أكبر من المسموح/);
});
test("card: no credit, and a warning past the alert limit", () => {
  const s = setup(), seller = strict(["sale"]);
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", noCredit: true, alertLimit: 15_000 });
  assert.throws(() => s.inv("sale", 1000, 10_000, { accountId: s.cust }, seller), /تمنع البيع الآجل/); assert.ok(s.inv("sale", 1000, 10_000, { accountId: s.cust, pay: "cash" }, seller));
  assert.match(s.inv("sale", 1000, 10_000, { accountId: s.cust }).warnings.join(), /الآجل/); assert.match(s.inv("sale", 1000, 10_000, { accountId: s.cust }).warnings.join(), /حد التنبيه/);
});
test("statement: items, other account, types, and the balance always covers everything", () => {
  const s = setup(), a = s.inv("sale", 2000, 10_000, { accountId: s.cust }); s.inv("sale", 1000, 10_000, { accountId: s.cust, paid: 4000 });
  const st = (q = {}) => l.statement(s.db, s.u, { accountId: s.cust, ...q }) as any, all = st({ detail: "1" });
  assert.deepEqual(all.lines.map((x: any) => x.balance), [20_000, 30_000, 26_000]); assert.deepEqual(all.lines[0].items.map((x: any) => [x.name, x.qty, x.amount]), [["شاي", 2000, 20_000]]); assert.equal(st().lines[0].items, undefined);
  assert.equal(all.lines[0].invoice_id, a.id); assert.ok(all.lines[0].type && all.lines[0].at);
  const cash = st({ opposite: String(l.role(s.db, "cash")) }); assert.deepEqual([cash.lines.length, cash.lines.at(-1).balance, cash.closing], [2, 26_000, 26_000]);
});
test("matches: keep the balance of their day, listed newest first, reports only", () => {
  const s = setup(); s.inv("sale", 1000, 10_000, { accountId: s.cust, date: "2026-12-01" }); s.inv("sale", 2000, 10_000, { accountId: s.cust });
  assert.equal((p.saveMatch(s.db, s.u, { accountId: s.cust, date: "2026-12-10" }) as any).balance, 10_000); p.saveMatch(s.db, s.u, { accountId: s.cust, date: D, note: "بالهاتف" });
  let m = (l.statement(s.db, s.u, { accountId: s.cust }) as any).matches; assert.deepEqual(m.map((x: any) => x.balance), [30_000, 10_000]);
  assert.throws(() => p.saveMatch(s.db, only("sale"), { accountId: s.cust, date: D }), /صلاحية/); p.saveMatch(s.db, s.u, { remove: m[0].id }); m = p.matchesOf(s.db, s.cust); assert.equal(m.length, 1);
});
test("import: fills empty card fields only, and can be repeated", () => {
  const s = setup(), code = s.db.prepare("SELECT code FROM accounts WHERE id = ?").get(s.cust)!.code;
  l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", city: "نابلس" });
  const q = (sql: string) => (sql.includes("tbl_cust_group") ? [{ id: "7", name: " سامي  السبت " }] : sql.includes("FROM tbl_agent") ? [{ id: "1", name: "سامي " }] : [{ code, g: "7", s: "1", type: 0, both: 1, disc: 250, alert: 0, free: 0, later: 0, city: "النزهة", region: "الربيع\r\n" }, { code: "nope", g: "0", s: "0" }]);
  importCards(s.db, q); importCards(s.db, q);
  const c = p.card(s.db, s.u, { kind: "customer", id: s.cust });
  assert.deepEqual([c.city, c.region, c.group_name, c.agent_name, c.both, c.discount_bp], ["نابلس", "الربيع", "سامي السبت", "سامي", 1, 250]); assert.equal(p.lists(s.db).groups.length, 1);
});
test("routes: the salesperson follows the first word of the group, only when it is clear", () => {
  const s = setup(), add = (type: string, name: string) => p.saveList(s.db, s.u, { type, name }).id;
  const [noor, sharaf] = ["ليث ريان", "سامي ريان"].map((n) => add("agent", n)), [a, b] = ["سامي السبت النزهة", "الربيع"].map((n) => add("group", n));
  const make = (groupId: number | null) => l.saveParty(s.db, s.u, { kind: "customer", name: "ع", groupId, agentId: noor }).id as number, ids = [make(a), make(b), make(null)];
  const now = () => ids.map((id) => p.card(s.db, s.u, { kind: "customer", id }).agent_id);
  agentsByRoute(s.db); assert.deepEqual(now(), [sharaf, noor, noor]);
  add("agent", "سامي آخر"); l.saveParty(s.db, s.u, { id: ids[0], name: "ع", agentId: noor }); agentsByRoute(s.db); assert.deepEqual(now(), [noor, noor, noor]);
});
