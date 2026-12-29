// Asks the Node program and the .NET program the same questions about two copies of one company, then makes the same changes in both.
// node tests/compare.mjs "<ledger-next folder>" "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const [old, source, exe, work] = process.argv.slice(2);
const token = "compare-token", seller = "seller-token", sha = (t) => createHash("sha256").update(t).digest("hex");
const at = (n) => `${work}/${n}/data/company.db`, ports = { a: 4791, b: 4792 };
import { mkdirSync } from "node:fs";
for (const n of ["a", "b"]) {
  rmSync(`${work}/${n}`, { recursive: true, force: true }); mkdirSync(`${work}/${n}/data`, { recursive: true });
  const s = new DatabaseSync(source, { readOnly: true }); s.prepare("VACUUM INTO ?").run(at(n)); s.close();
  const d = new DatabaseSync(at(n)), far = Date.now() + 4e7;
  d.prepare("INSERT INTO sessions VALUES (?,1,?)").run(sha(token), far);
  d.prepare("INSERT INTO users (id, username, name, password, admin, perms, branch_id, warehouse_id, max_discount, own_docs) VALUES (900,'cmp','مقارنة','x:x',0,?,1,1,300,1)").run(JSON.stringify(["sale", "order", "receipt", "stock_reports", "discount", "view_sale_return", "void_sale"]));
  d.prepare("INSERT INTO settings VALUES ('opt_cost', '') ON CONFLICT (key) DO UPDATE SET value = ''").run(); d.exec("DROP TABLE IF EXISTS old_costs"); // costs as the Node program has them
  d.prepare("INSERT INTO sessions VALUES (?,900,?)").run(sha(seller), far); d.close();
}
const run = [spawn("node", [`${old}/src/server.ts`], { env: { ...process.env, LEDGER_DB: at("a"), PORT: ports.a }, stdio: ["ignore", "ignore", "inherit"] }), spawn(exe, ["--port", `${ports.b}`, "--data", at("b")], { stdio: ["ignore", "ignore", "inherit"] })];
const stop = () => run.forEach((p) => p.kill());
process.on("exit", stop);
const base = (n) => `http://localhost:${ports[n]}`;
for (const n of ["a", "b"]) for (let i = 0; ; i++) { try { await fetch(`${base(n)}/api/status`); break; } catch { if (i > 100) throw new Error(`${n} did not start`); await new Promise((r) => setTimeout(r, 100)); } }

const clean = (s) => s.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?Z?/g, "<time>").replace(/"createdAt":\d+/g, "").replace(/,"file":\{"priceDigits"[^}]*\}/, "");
const spent = { a: 0, b: 0 }; let asked = 0, bad = 0;
async function call(n, path, body, t) {
  const from = performance.now();
  const r = await fetch(`${base(n)}/api/${path}`, { method: body ? "POST" : "GET", headers: { cookie: `sid=${t}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
  const s = `${r.status} ${await r.text()}`; spent[n] += performance.now() - from; return s;
}
async function same(path, body, t = token) {
  const [a, b] = await Promise.all([call("a", path, body, t), call("b", path, body, t)]); asked++;
  const [x, y] = [clean(a), clean(b)];
  if (x !== y) {
    if (++bad <= 12) { let i = 0; while (x[i] === y[i]) i++; console.log(`DIFFERENT ${path} ${body ? JSON.stringify(body).slice(0, 200) : ""}\n  node: ${x.slice(0, 4)}…${x.slice(Math.max(4, i - 90), i + 120)}\n  .net: ${y.slice(0, 4)}…${y.slice(Math.max(4, i - 90), i + 120)}`); }
  }
  try { return JSON.parse(a.slice(4)); } catch { return null; }
}
const d = new DatabaseSync(at("a"), { readOnly: true }), ids = (sql) => d.prepare(sql).all().map((r) => Object.values(r)[0]);
const some = (l, n) => l.filter((_, i) => i % Math.max(1, Math.floor(l.length / n)) === 0);
const accounts = ids("SELECT id FROM accounts"), partiesIds = ids("SELECT account_id FROM parties"), items = ids("SELECT id FROM items"), old_ = ids("SELECT id FROM old_docs"), q = (o) => new URLSearchParams(o);
const paths = ["boot", "accounts", "integrity", "users", "closings", "demand", "lists", "nothing", "invoices/999999", "statement", "stock?warehouseId=x", "movement"];
const spans = [{}, { from: "2026-01-01", to: "2026-06-30" }, { from: "2026-12-01", to: "2026-12-31" }, { from: "bad" }];
for (const s of spans) {
  for (const p of ["trial", "tax", "daily", "profits", "sales", "movements", "results", "vouchers", "invoices"]) paths.push(`${p}?${q(s)}`);
  for (const by of ["doc", "item", "party", "agent", "group", "month", "day"]) for (const x of [{}, { kind: "sale" }, { months: "1" }, { detail: "1", warehouseId: "1" }]) for (const p of ["profits", "sales"]) paths.push(`${p}?${q({ ...s, ...x, by })}`);
}
for (const idle of ["30", "100"]) paths.push(`sales?${q({ by: "party", idle })}`, `sales?${q({ by: "item", idle })}`);
for (const kind of ["customer", "supplier"]) { paths.push(`parties?${q({ kind })}`); for (const step of ["15", "30", "90"]) paths.push(`ageing?${q({ kind, step })}`, `ageing?${q({ kind, step, date: "2026-08-01" })}`); for (const s of ["علي", "ابو", "1", "محل ال"]) paths.push(`parties?${q({ kind, q: s })}`); }
for (const s of ["", "علي", "صندوق", "11", "أحمد", "%"]) paths.push(`find/accounts?${q({ q: s })}`, `find/items?${q({ q: s })}`, `find/items?${q({ q: s, warehouseId: "1", for: "sale" })}`, `stock?${q({ q: s })}`, `old?${q({ q: s })}`, `invoices?${q({ q: s })}`, `vouchers?${q({ q: s })}`, `offers?${q({ q: s })}`, `cheques?${q({ q: s, dir: "in" })}`, `plans?${q({ q: s })}`, `expiry?${q({ q: s })}`, `serials?${q({ q: s })}`);
for (const kind of ["sale", "sale_return", "purchase", "purchase_return", "sale_order", "purchase_order", "quote", "receipt", "payment", "journal"]) for (const p of ["invoices", "orders", "old", "vouchers"]) paths.push(`${p}?${q({ kind })}`, `${p}?${q({ kind, all: "1" })}`);
for (const dir of ["in", "out"]) for (const x of [{}, { status: "held" }, { until: "2027-02-01" }]) paths.push(`cheques?${q({ dir, ...x })}`);
for (const w of ["1", "2"]) paths.push(`stock?${q({ warehouseId: w })}`, `stock?${q({ warehouseId: w, negative: "1" })}`, `stock?${q({ warehouseId: w, all: "1", date: "2026-10-01" })}`);
for (const i of some(accounts, 120)) paths.push(`statement?${q({ accountId: i })}`, `balance?${q({ accountId: i })}`);
for (const i of some(partiesIds, 110)) paths.push(`statement?${q({ accountId: i, detail: "1", opposite: "1", from: "2026-05-01" })}`, `card?${q({ kind: "customer", id: i })}`, `card?${q({ kind: "customer", id: i, go: "next" })}`, `ageing?${q({ accountId: i })}`);
for (const i of some(items, 140)) paths.push(`movement?${q({ itemId: i })}`, `movement?${q({ itemId: i, from: "2026-06-01", to: "2026-09-30", warehouseId: "1" })}`);
for (const i of some(old_, 400)) paths.push(`old/${i}`);
async function all(list, t) { let k = 0; await Promise.all(Array.from({ length: 4 }, async () => { while (k < list.length) await same(list[k++], undefined, t); })); }
await all(paths, token); await all(some(paths, 250), seller);
console.log(`questions: ${asked}, different: ${bad}, ms per answer: node ${(spent.a / asked).toFixed(1)}, .net ${(spent.b / asked).toFixed(1)}`);

// The same changes in both.
const before = bad, day = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10); asked = 0; let key = 0;
const [c1, c2] = some(partiesIds, 40).slice(3, 5), it = d.prepare("SELECT u.item_id, u.id, u.factor FROM item_units u JOIN items i ON i.id = u.item_id WHERE i.active = 1 ORDER BY u.id LIMIT 60").all();
const line = (i, qty, price, x = {}) => ({ itemId: it[i].item_id, unitId: it[i].id, qty, price, ...x });
const doc = (x) => ({ clientKey: `cmp-${++key}`, date: day, branchId: 1, warehouseId: 1, ...x }), made = [], vouchers = [];
for (let i = 0; i < 12; i++) for (const kind of ["purchase", "sale", "sale_return", "purchase_return"]) {
  const b = doc({ kind, accountId: i % 3 ? c1 : c2, discount: i % 4 === 1 ? 500 : 0, taxBp: i % 2 ? 1600 : 0, taxIncluded: i % 4 === 3, paid: i % 5 ? 0 : 1000, memo: `تجربة ${i}`, lines: [line(i, 3333 + i * 1000, 7770 + i * 10), line(i + 1, 1000, 12_345, { note: "سطر" }), line(i + 20, 2500, 990, i % 2 ? { discount: 100 } : {})] });
  const r = await same("invoices", b); if (r?.id) made.push(r.id); await same("invoices", b); if (r?.id) await same(`invoices/${r.id}`);
}
const box = d.prepare("SELECT value FROM settings WHERE key = 'acc_cash'").get().value;
for (let i = 0; i < 8; i++) for (const kind of ["receipt", "payment"]) {
  const r = await same("vouchers", doc({ kind, cashAccountId: Number(box), lines: [{ accountId: c1, amount: 10_000 + i * 330 }], memo: "سند" , ...(i % 3 === 2 ? { cheques: [{ number: `99${i}${kind}`, bank: "بنك", due: "2027-01-15", amount: 5000 }] } : {}) }));
  if (r?.id) { vouchers.push(r.id); await same(`vouchers/${r.id}`); }
}
for (const kind of ["sale_order", "quote", "purchase_order"]) { const r = await same("orders", doc({ kind, accountId: c2, lines: [line(5, 4000, 8000)] })); if (r?.id) { await same(`orders/${r.id}`); if (kind === "quote") await same(`orders/${r.id}/close`, { closed: true }); else await same("invoices", doc({ kind: kind === "sale_order" ? "sale" : "purchase", orderId: r.id, accountId: c2, lines: [line(5, 1000, 8000)] })); } }
await same("parties", { kind: "customer", name: "زبون المقارنة", phone: "0599", creditLimit: 5000, priceLevelId: 2 }); await same("parties", { kind: "customer", name: "" });
await same("items", { code: "CMP1", name: "مادة المقارنة", units: [{ name: "حبة", factor: 1000, price: 5000, cost: 3000 }] });
await same("offers", { name: "عرض", kind: "price", itemId: it[7].item_id, unitId: it[7].id, value: 100, minQty: 1000, dateFrom: day, dateTo: day, active: true });
await same("stock", doc({ type: "transfer", toWarehouseId: 2, lines: [line(3, 1000, 0)] })); await same("stock", doc({ type: "count", lines: [line(4, 9000, 0)] }));
await same("lists", { type: "agent", name: "مندوب المقارنة" }); await same("matches", { accountId: c1, date: day, note: "مطابقة" });
await same("settings", { company: "شركة المقارنة", phone: "1", address: "2" }); await same("settings", { lockDate: "2026-11-30" }); await same("invoices", { ...doc({ kind: "sale", accountId: c1, lines: [line(1, 1000, 1000)] }), date: "2026-11-01" });
for (const i of made.filter((_, k) => k % 5 === 0)) { await same(`invoices/${i}/void`, { date: day }); await same(`invoices/${i}/void`, { date: day }); }
for (const i of vouchers.filter((_, k) => k % 4 === 0)) await same(`vouchers/${i}/void`, { date: day });
for (const c of ids("SELECT id FROM cheques ORDER BY id DESC LIMIT 3")) await same("cheques", { ids: [c], step: "deposit", date: day, accountId: Number(box) });
await same("invoices", doc({ kind: "sale", accountId: c1, lines: [line(1, 1000, 1000)] }), seller); await same("invoices", doc({ kind: "purchase", accountId: c1, lines: [line(1, 1000, 1000)] }), seller);
for (const bad_ of [{}, { kind: "sale" }, { kind: "sale", lines: [] }, { kind: "x", lines: [line(1, 1, 1)] }, { kind: "sale", lines: [line(1, 1.5, 1)] }, { kind: "sale", lines: [{ itemId: 1e9, unitId: 1, qty: 1, price: 1 }] }, { kind: "sale", lines: "no" }]) await same("invoices", doc(bad_));
for (const p of ["integrity", "trial", "daily", "profits", "sales", "audit", `statement?accountId=${c1}`, `ageing?kind=customer`, "accounts", "stock?warehouseId=1", "movements", "tax", "boot", "results"]) await same(p);
console.log(`changes and checks after them: ${asked}, different: ${bad - before}; invoices ${made.length}, vouchers ${vouchers.length}`);
d.close();
const dbs = ["a", "b"].map((n) => new DatabaseSync(at(n), { readOnly: true })), names = dbs.map((x) => x.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((r) => r.name));
let off = 0; for (const t of names[0].filter((n) => n !== "sessions" && !n.startsWith("sqlite_stat"))) { const [x, y] = dbs.map((v) => v.prepare(`SELECT * FROM "${t}"`).all().map((r) => clean(JSON.stringify(r)))); let n = Math.abs(x.length - y.length); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) { if (!n++) console.log(`${t}\n  ${x[i].slice(0, 400)}\n  ${y[i].slice(0, 400)}`); } off += n; if (n) console.log(`TABLE ${t}: ${n} rows differ`); }
console.log(`tables compared: ${names[0].length}, rows that differ: ${off}`);
stop(); process.exit(bad || off ? 1 : 0);
