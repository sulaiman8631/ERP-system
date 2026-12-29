import test from "node:test";
import assert from "node:assert/strict";
import { only, setup } from "./helpers.ts";
import { ageing } from "../src/ageing.ts";
import * as l from "../src/ledger.ts";
import * as p from "../src/parties.ts";
import * as t from "../src/trade.ts";

const pay = (s: ReturnType<typeof setup>, kind: string, account: number, amount: number, date: string, key: string) => l.addVoucher(s.db, s.u, { clientKey: key, kind, date, branchId: 1, cashAccountId: l.role(s.db, "cash"), lines: [{ accountId: account, amount }] });

test("ageing: payments settle the oldest first, and the parts add up to the balance", () => {
  const s = setup(), sale = (date: string, price: number, x = {}) => s.inv("sale", 1000, price, { date, accountId: s.cust, ...x });
  sale("2026-08-01", 10_000); sale("2026-10-20", 20_000); const c = sale("2026-12-01", 40_000); sale("2026-12-28", 5000); sale("2026-12-28", 9000, { paid: 9000 });
  pay(s, "receipt", s.cust, 12_000, "2026-12-10", "r1");
  const go = (q = {}) => ageing(s.db, s.u, { date: "2026-12-28", ...q }) as any, r = go().rows[0];
  assert.deepEqual([r.total, r.buckets, r.days, r.paid_on, r.paid, r.open], [63_000, [45_000, 0, 18_000, 0, 0], 69, "2026-12-10", 12_000, 3]); assert.equal(r.total, s.bal(s.cust));
  const docs = go({ accountId: String(s.cust) }).rows; assert.deepEqual(docs.map((d: any) => [d.date, d.amount, d.left]), [["2026-10-20", 20_000, 18_000], ["2026-12-01", 40_000, 40_000], ["2026-12-28", 5000, 5000]]); assert.equal(docs[1].invoice_id, c.id);
  const before = go({ date: "2026-12-05" }).rows[0]; assert.deepEqual([before.total, before.buckets], [70_000, [40_000, 20_000, 0, 0, 10_000]]);
  assert.deepEqual(go({ step: "7" }).rows[0].buckets, [5000, 0, 0, 40_000, 18_000]);
  assert.throws(() => ageing(s.db, only("sale"), {}), /صلاحية/); assert.throws(() => go({ step: "0.5" })); assert.throws(() => go({ kind: "x" }));
});
test("ageing: the edge of each period", () => {
  const s = setup(); s.inv("sale", 1000, 1000, { date: "2026-11-28", accountId: s.cust }); s.inv("sale", 1000, 2000, { date: "2026-11-27", accountId: s.cust }); s.inv("sale", 1000, 4000, { date: "2026-08-30", accountId: s.cust }); s.inv("sale", 1000, 8000, { date: "2026-08-29", accountId: s.cust });
  assert.deepEqual((ageing(s.db, s.u, { date: "2026-12-28" }) as any).rows[0].buckets, [1000, 2000, 0, 4000, 8000]); // 30, 31, 120 and 121 days
});
test("ageing: a cancelled invoice settles nothing, and counts until the day it was cancelled", () => {
  const s = setup(); s.inv("sale", 1000, 10_000, { date: "2026-09-01", accountId: s.cust }); const v = s.inv("sale", 1000, 7000, { date: "2026-12-01", accountId: s.cust }); t.voidInvoice(s.db, s.u, v.id, { date: "2026-12-20" });
  const go = (date: string) => (ageing(s.db, s.u, { date }) as any).rows[0];
  assert.deepEqual([go("2026-12-28").total, go("2026-12-28").buckets], [10_000, [0, 0, 0, 10_000, 0]]); assert.equal(go("2026-12-10").total, 17_000); assert.equal(s.bal(s.cust), 10_000);
});
test("ageing: suppliers, credit balances, filters", () => {
  const s = setup(); s.inv("purchase", 1000, 30_000, { date: "2026-12-01", accountId: s.supp }); pay(s, "payment", s.supp, 10_000, "2026-12-15", "p1"); pay(s, "receipt", s.cust, 5000, "2026-12-15", "r1");
  const sup = (ageing(s.db, s.u, { kind: "supplier", date: "2026-12-28" }) as any).rows; assert.deepEqual(sup.map((r: any) => [r.id, r.total, r.buckets[0], r.paid]), [[s.supp, 20_000, 20_000, 10_000]]);
  const cus = (ageing(s.db, s.u, { date: "2026-12-28" }) as any).rows; assert.deepEqual([cus[0].total, cus[0].buckets, cus[0].open], [-5000, [0, 0, 0, 0, 0], 0]);
  const a = p.saveList(s.db, s.u, { type: "agent", name: "ليث" }).id; assert.equal((ageing(s.db, s.u, { agentId: String(a) }) as any).rows.length, 0); l.saveParty(s.db, s.u, { id: s.cust, name: "زبون", agentId: a }); assert.equal((ageing(s.db, s.u, { agentId: String(a) }) as any).rows[0].agent, "ليث");
});
