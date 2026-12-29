// Sells at a counter in a copy of a company: shifts, mixed payment, exchange, returns by receipt, cash in and out, closing with a difference.
// node tests/pos.mjs "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const [source, exe, work] = process.argv.slice(2), file = `${work}/pos/data/company.db`, PORT = 4798;
rmSync(`${work}/pos`, { recursive: true, force: true }); mkdirSync(`${work}/pos/data`, { recursive: true });
{ const s = new DatabaseSync(source, { readOnly: true }); s.prepare("VACUUM INTO ?").run(file); s.close(); }
const sha = (t) => createHash("sha256").update(t).digest("hex");
{ const d = new DatabaseSync(file); d.prepare("INSERT OR REPLACE INTO sessions VALUES (?,1,?)").run(sha("office"), Date.now() + 4e7); d.exec("DELETE FROM settings WHERE key = 'dist_on'"); d.close(); }
const p = spawn(exe, ["--port", `${PORT}`, "--tablet-port", "0", "--data", file], { stdio: ["ignore", "ignore", "inherit"] });
process.on("exit", () => p.kill());
for (let i = 0; ; i++) { try { await fetch(`http://localhost:${PORT}/api/status`); break; } catch { if (i > 150) throw Error("did not start"); await new Promise((r) => setTimeout(r, 100)); } }
const one = (sql, ...a) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const as = (sid) => async (path, body) => { const r = await fetch(`http://localhost:${PORT}/api/${path}`, { method: body ? "POST" : "GET", headers: { cookie: `sid=${sid}`, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw Error(`${path}: ${r.status} ${j.error}`); return j; };
const office = as("office"), step = (t) => console.log(`✓ ${t}`), refuses = (w, text) => assert.rejects(w, (e) => { assert.match(e.message, text); return true; });
const NOW = new Date(), DAY = new Date(NOW - NOW.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); let n = 0; const key = () => `pos-test-${++n}`;
const balance = (id) => one("SELECT COALESCE(SUM(debit - credit), 0) v FROM journal_lines WHERE account_id = ?", id).v, stock = (item) => one("SELECT COALESCE(SUM(qty), 0) v FROM stock WHERE item_id = ?", item).v;

// ---- the place
const boot = await office("boot"), wh = boot.warehouses[0].id, main = boot.accounts.cash.id, bank = boot.accounts.bank.id, asset = one("SELECT parent_id id FROM accounts WHERE id = ?", main).id;
const account = async (name, parentId) => { await office("accounts", { parentId, name, kind: "asset" }); return one("SELECT id FROM accounts WHERE name = ?", name).id; };
const drawer = await account("درج فحص", asset), expense = one("SELECT a.id FROM accounts a WHERE a.kind = 'expense' AND a.active = 1 AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) AND id NOT IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key LIKE 'acc_%') ORDER BY id LIMIT 1").id;
const made = await office("parties", { kind: "customer", name: "زبون نقطة البيع", phone: "" }), customer = made.id;
const unit = (over) => ({ id: null, name: "حبة", factor: 1000, price: 10000, barcode: "", prices: {}, barcodes: [], cost: 0, minPrice: 0, giftEvery: 0, giftQty: 0, ...over });
const item = async (name, price, barcode, more = {}) => (await office("items", { id: null, name, code: "", active: true, reorderQty: 0, maxQty: 0, buyPrice: 1000, track: "none", taxBp: null, card: {}, units: [unit({ price, barcode })], ...more })).id;
const shirt = await item("قميص نقطة", 50000, "990001"), sock = await item("جورب نقطة", 7500, "990002"), phone = await item("هاتف نقطة", 900000, "990003", { track: "serial" }), unitOf = (id) => one("SELECT id FROM item_units WHERE item_id = ?", id).id;
await office("invoices", { kind: "purchase", clientKey: key(), date: DAY, warehouseId: wh, discount: 0, lines: [{ itemId: shirt, unitId: unitOf(shirt), qty: 50000, price: 20000 }, { itemId: sock, unitId: unitOf(sock), qty: 50000, price: 2000 }, { itemId: phone, unitId: unitOf(phone), qty: 2000, price: 500000, serials: ["SN1", "SN2"] }] });
await refuses(office("pos/point", { name: "المحل", warehouseId: wh, cashId: drawer, cardId: drawer }), /مختلفًا/);
const { id: point } = await office("pos/point", { name: "المحل", warehouseId: wh, cashId: drawer, cardId: bank, mainId: main, outs: [expense], copies: 1, auto: true, blind: true });
await refuses(office("pos/point", { name: "المحل", warehouseId: wh, cashId: drawer }), /مستعملة/);
await office("pos/groups", { groups: [{ name: "ملابس", color: "#aa0000", items: [shirt, sock] }] }); let start = await office("pos");
assert.deepEqual(start.groups[0].items.map((x) => [x.id, x.price]), [[shirt, 50000], [sock, 7500]]); assert.ok(start.top.length > 0); assert.equal(start.points[0].shift, null); step("a point of sale with its buttons");

// ---- a cashier with nothing but the point
const users = async (name, perms, more = {}) => { const { id } = await office("users", { username: name, name, password: "password1", admin: false, active: true, perms, ...more }), d = new DatabaseSync(file); d.exec("PRAGMA busy_timeout = 5000"); d.prepare("INSERT OR REPLACE INTO sessions VALUES (?,?,?)").run(sha(name), id, Date.now() + 4e7); d.close(); return as(name); };
const cashier = await users("cashier", ["pos", "pos_return"]), other = await users("other", ["pos"]), nobody = await users("nobody", ["stock"]);
await refuses(nobody("pos"), /صلاحية/); await refuses(cashier("pos/point", { name: "x" }), /صلاحية/); await refuses(cashier("invoices", { kind: "sale", clientKey: key(), date: DAY, lines: [] }), /صلاحية/);
const k0 = key(), shift = (await cashier("pos/open", { clientKey: k0, pointId: point, float: 200000 })).id; assert.equal((await cashier("pos/open", { clientKey: k0, pointId: point, float: 200000 })).id, shift);
await refuses(other("pos/open", { clientKey: key(), pointId: point, float: 0 }), /مفتوحة/); step("a shift opens once");

const line = (id, qty, price, more) => ({ itemId: id, unitId: unitOf(id), qty, price, ...more }), sale = (who, body) => who("pos/sale", { clientKey: key(), shiftId: shift, date: DAY, lines: [], backs: [], discount: 0, cash: 0, card: 0, credit: 0, ...body });
// cash
let d0 = balance(drawer), b0 = balance(bank), s0 = stock(shirt); const same = { clientKey: key(), lines: [line(shirt, 2000, 50000)], cash: 100000, given: 200000 };
const a = await sale(cashier, same); assert.ok(a.number); assert.equal(balance(drawer) - d0, 100000); assert.equal(s0 - stock(shirt), 2000); const again = await sale(cashier, same); assert.equal(again.id, a.id); assert.equal(again.repeated, true); await refuses(sale(cashier, { ...same, cash: 90000 }), /مختلف/);
const known = await cashier("offline/known", { path: "pos/sale", key: same.clientKey }); assert.equal(known.saved.id, a.id); step("cash, and sent twice it is saved once");
await refuses(sale(cashier, { lines: [line(shirt, 1000, 50000)], cash: 40000 }), /لا يساوي/); await refuses(sale(cashier, { lines: [line(shirt, 1000, 30000)], cash: 30000 }), /صلاحية/); await refuses(sale(cashier, { lines: [line(shirt, 1000, 50000)], discount: 5000, cash: 45000 }), /صلاحية/); await refuses(sale(other, { lines: [line(shirt, 1000, 50000)], cash: 50000 }), /مستخدم آخر/); await refuses(sale(cashier, { lines: [line(shirt, 1000, 50000)], credit: 50000 }), /الزبون/);
await refuses(sale(cashier, { lines: [line(shirt, 1000, 50000)], cash: 50000, date: "2026-01-01" }), /خارج/); assert.equal(balance(drawer) - d0, 100000); step("a wrong total, price, discount, shift or day is refused and leaves nothing");
// part cash, part card, part on account
await sale(cashier, { lines: [line(shirt, 2000, 50000)], accountId: customer, cash: 20000, card: 50000, credit: 30000 }); assert.deepEqual([balance(drawer) - d0, balance(bank) - b0, balance(customer)], [120000, 50000, 30000]);
await sale(cashier, { lines: [line(sock, 2000, 7500)], card: 15000 }); assert.deepEqual([balance(drawer) - d0, balance(bank) - b0], [120000, 65000]); step("cash, card and account in one invoice");

// ---- returns
const c = await sale(office, { lines: [line(shirt, 3000, 50000), line(sock, 2000, 7500, { discount: 1000 })], discount: 14000, cash: 150000 }), r = await cashier(`pos/receipt?number=${c.number}`); assert.equal(r.lines.length, 2);
const off = (l, q) => Math.floor((l.off * (l.done + q)) / l.qty + 0.5) - Math.floor((l.off * l.done) / l.qty + 0.5), back = (l, q) => q * l.price / 1000 - off(l, q), rs = r.lines.find((l) => l.itemId === shirt); d0 = balance(drawer); s0 = stock(shirt);
await sale(cashier, { returnOf: r.id, backs: [{ lineId: rs.lineId, qty: 1000 }], cash: -back(rs, 1000) }); assert.equal(d0 - balance(drawer), back(rs, 1000)); assert.ok(back(rs, 1000) < 50000); assert.equal(stock(shirt) - s0, 1000);
await refuses(sale(cashier, { returnOf: r.id, backs: [{ lineId: rs.lineId, qty: 3000 }], cash: -1 }), /الباقي/);
const r2 = await cashier(`pos/receipt?number=${c.number}`); for (const l of r2.lines) await sale(cashier, { returnOf: r.id, backs: [{ lineId: l.lineId, qty: l.left }], cash: -back(l, l.left) }); await refuses(cashier(`pos/receipt?number=${c.number}`), /مرتجعة/);
assert.equal(d0 - balance(drawer), 150000); step("returned by receipt at the price paid, part by part, and never twice");
// exchange: a shirt back, four socks out, the customer gets the rest; then the other way round
d0 = balance(drawer); const x = await sale(cashier, { returnOf: a.id, backs: [{ lineId: one("SELECT id FROM invoice_lines WHERE invoice_id = ?", a.id).id, qty: 1000 }], lines: [line(sock, 4000, 7500)], cash: -20000 }); assert.ok(x.number && x.backNumber); assert.equal(balance(drawer) - d0, -20000);
await sale(cashier, { backs: [line(sock, 1000, 7500)], lines: [line(shirt, 1000, 50000)], card: 40000, cash: 2500 }); assert.equal(balance(drawer) - d0, -17500); await sale(cashier, { backs: [line(sock, 1000, 7500)], lines: [line(sock, 1000, 7500)] });
await refuses(sale(cashier, { backs: [line(sock, 1000, 9000)], cash: -9000 }), /بغير سعرها/); await refuses(sale(cashier, { accountId: customer, backs: [line(sock, 1000, 7500)], cash: 1000, credit: -8500 }), /متعارضة/); let owed = balance(customer); await sale(cashier, { accountId: customer, backs: [line(sock, 1000, 7500)], credit: -7500 }); assert.equal(balance(customer) - owed, -7500); step("exchange, and a return onto the customer's account");
const ph = await sale(office, { lines: [line(phone, 1000, 900000, { serials: ["SN1"] })], card: 900000 }), rp = await cashier(`pos/receipt?number=${ph.number}`); assert.deepEqual(rp.lines.map((l) => l.serial), ["SN1"]); await sale(cashier, { returnOf: rp.id, backs: [{ lineId: rp.lines[0].lineId, qty: 1000, serial: "SN1" }], card: -900000 }); assert.equal(one("SELECT qty FROM lots WHERE code = 'SN1'").qty, 1000); step("serial numbers come back by their receipt");
await office("pos/point", { ...(await office("pos")).points[0], needReceipt: true }); await refuses(sale(cashier, { backs: [line(sock, 1000, 7500)], cash: -7500 }), /برقم الفاتورة/); await refuses(office("pos/point", { ...(await office("pos")).points[0], active: false }), /وردية مفتوحة/); await refuses(sale(other, { backs: [], lines: [] }), /مستخدم آخر/);

// ---- cash in and out
d0 = balance(drawer); const mv = { clientKey: key(), shiftId: shift, kind: "out", accountId: expense, amount: 12000, memo: "ضيافة" }; const m = await cashier("pos/move", mv); assert.equal((await cashier("pos/move", mv)).id, m.id); assert.equal(d0 - balance(drawer), 12000);
await refuses(cashier("pos/move", { ...mv, clientKey: key(), accountId: bank }), /صلاحية/); await office("pos/move", { clientKey: key(), shiftId: shift, kind: "in", accountId: customer, amount: 5000, memo: "" }); assert.equal(one("SELECT kind FROM journal WHERE id = ?", m.id).kind, "payment"); step("cash in and out are ordinary vouchers");
// an invoice cancelled in the office leaves the shift
const v = await sale(office, { lines: [line(shirt, 1000, 50000)], cash: 50000 }); await office(`invoices/${v.id}/void`, { date: DAY });

// ---- closing
assert.deepEqual([(await cashier(`pos/shift?id=${shift}`)).blind, (await cashier(`pos/shift?id=${shift}`)).totals], [true, undefined]); await refuses(other(`pos/shift?id=${shift}`), /غير موجودة/);
const now = await office(`pos/shift?id=${shift}`), T = now.totals; assert.equal(T.expected, 200000 + balance(drawer)); assert.ok(now.docs.some((d) => d.void)); assert.equal(T.net, T.sales.total - T.backs.total); assert.equal(T.card, balance(bank) - b0);
d0 = balance(drawer); const m0 = balance(main), counted = T.expected - 3000, done = await cashier("pos/close", { shiftId: shift, counted, handover: counted - 200000, note: "ناقص" }); assert.equal(done.totals.expected, T.expected); assert.equal(balance(main) - m0, counted - 200000);
const short = one("SELECT id FROM accounts WHERE name = 'فروقات الصندوق'").id; assert.equal(balance(short), 3000); assert.equal(balance(drawer), 0); assert.equal((await cashier("pos/close", { shiftId: shift, counted, handover: counted - 200000, note: "ناقص" })).id, shift);
await refuses(sale(cashier, { lines: [line(shirt, 1000, 50000)], cash: 50000 }), /مغلقة/); assert.equal((await office("pos")).points[0].left, 200000); step("closing posts the shortage and hands the takings over");
const list = await cashier(`pos/shifts?from=${DAY}&to=${DAY}`); assert.equal(list.length, 1); assert.equal((await other(`pos/shifts?from=${DAY}&to=${DAY}`)).length, 0); const slip = await cashier(`pos/slip?sale=${now.docs.find((d) => d.id === x.id).sale}`); assert.deepEqual([slip.total, slip.cash, slip.lines.length, slip.backs.length], [-20000, -20000, 1, 1]);
await office("pos/open", { clientKey: key(), pointId: point, float: 0 }); const s2 = (await office("pos")).points[0].shift; assert.equal(s2.number, 2); const over = await office("pos/close", { shiftId: s2.id, counted: 1000, handover: 0 }); assert.equal(over.number, 2); assert.equal(balance(short), 2000); step("shifts are listed and receipts print again");

// ---- the designs of a type
const des = one("SELECT id FROM print_designs WHERE use = 'document' ORDER BY id LIMIT 1");
if (des) { await office("designs", { 1: [des.id, "own:80mm"], v1: [] }); const c1 = await office("print-designs?use=document"); assert.deepEqual(c1.chosen["1"], [des.id, "own:80mm"]); assert.deepEqual(c1.chosen.v1, []); await refuses(office("designs", { 1: ["own:A9"] }), /غير موجود/); step("a type may have several designs"); }
{ const i = await office("integrity"); assert.equal(i.ok, true); const d = new DatabaseSync(file, { readOnly: true }); assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(), []); d.close(); }
console.log("ALL PASSED"); p.kill(); process.exit(0);
