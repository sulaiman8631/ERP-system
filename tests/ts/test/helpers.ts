import { openDb, seed } from "../src/db.ts";
import { PERMS, type Perm, type User } from "../src/auth.ts";
import * as l from "../src/ledger.ts";
import * as t from "../src/trade.ts";
import { today } from "../src/util.ts";

export const D = today();
export const user = (over: Partial<User> = {}): User =>
  ({ id: 1, username: "admin", name: "Admin", admin: true, perms: [], branchId: null, warehouseId: null, cashAccountId: null, maxDiscount: null, ownDocs: false, ...over });
// Limits on price, discount and date have their own tests, which use strict().
const FREE: Perm[] = ["price", "discount", "below_cost", "credit_over", "tax_edit", "back_date", "all_accounts"];
export const strict = (perms: Perm[], over: Partial<User> = {}) => user({ id: 2, username: "u", admin: false, perms, ...over });
export const only = (...perms: Perm[]) => user({ id: 2, username: "u", admin: false, perms: [...perms, ...FREE] });
export const allPerms = Object.keys(PERMS) as Perm[];

export function setup() {
  const db = openDb(":memory:");
  seed(db);
  const u = user();
  const item = t.saveItem(db, u, { name: "شاي", units: [{ name: "علبة", factor: 1000, price: 10_000, barcode: "111" }, { name: "كرتونة", factor: 12_000, price: 110_000 }] }).id as number;
  const [box, carton] = db.prepare("SELECT id FROM item_units ORDER BY id").all().map((r) => r.id as number);
  const cust = l.saveParty(db, u, { kind: "customer", name: "زبون" }).id as number;
  const supp = l.saveParty(db, u, { kind: "supplier", name: "مورد" }).id as number;
  let n = 0;
  const inv = (kind: string, qty: number, price: number, extra: any = {}, who = u) => t.addInvoice(db, who, {
    clientKey: `k${++n}`, kind, date: D, warehouseId: 1, branchId: 1, lines: [{ itemId: item, unitId: box, qty, price }], ...extra }) as any;
  const bal = (id: number) => db.prepare("SELECT COALESCE(SUM(debit - credit), 0) AS v FROM journal_lines WHERE account_id = ?").get(id)!.v as number;
  const acc = (r: any) => bal(l.role(db, r));
  const stock = (w = 1) => (db.prepare("SELECT qty FROM stock WHERE warehouse_id = ? AND item_id = ?").get(w, item)?.qty as number) ?? 0;
  const code = (c: string) => db.prepare("SELECT id FROM accounts WHERE code = ?").get(c)!.id as number;
  return { db, u, item, box, carton, cust, supp, inv, bal, acc, stock, code };
}
