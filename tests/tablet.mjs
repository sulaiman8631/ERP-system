// Plays the office and a salesperson's tablet against a copy of a company: linking, copying the lists, sending work twice, settings and routes.
// node tests/tablet.mjs "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const [source, exe, work] = process.argv.slice(2), file = `${work}/t/data/company.db`, PORT = 4793;
rmSync(`${work}/t`, { recursive: true, force: true }); mkdirSync(`${work}/t/data`, { recursive: true });
{ const s = new DatabaseSync(source, { readOnly: true }); s.prepare("VACUUM INTO ?").run(file); s.close(); }
{ const d = new DatabaseSync(file); d.prepare("INSERT OR REPLACE INTO sessions VALUES (?,1,?)").run(createHash("sha256").update("office").digest("hex"), Date.now() + 4e7); d.exec("DELETE FROM settings WHERE key = 'dist_on'"); d.close(); }
const p = spawn(exe, ["--port", `${PORT}`, "--tablet-port", "0", "--data", file], { stdio: ["ignore", "ignore", "inherit"] });
process.on("exit", () => p.kill());
for (let i = 0; ; i++) { try { await fetch(`http://localhost:${PORT}/api/status`); break; } catch { if (i > 150) throw Error("did not start"); await new Promise((r) => setTimeout(r, 100)); } }
const db = () => new DatabaseSync(file, { readOnly: true }), one = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const office = async (path, body) => { const r = await fetch(`http://localhost:${PORT}/api/${path}`, { method: body ? "POST" : "GET", headers: { cookie: "sid=office", ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw Error(`${path}: ${r.status} ${j.error}`); return j; };
let base = `http://localhost:${PORT}`, device = {}, token = "";
const tablet = async (method, path, body, more = {}) => { const r = await fetch(base + path, { method, headers: { ...device, ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }), ...more }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const ok = async (...a) => { const r = await tablet(...a); assert.equal(r.status, 200, `${a[1]}: ${r.status} ${r.body?.error}`); return r.body; };
const step = (t) => console.log(`✓ ${t}`);

// ---- closed until the office opens it
assert.equal((await tablet("GET", "/dist/ping")).status, 404); step("closed until opened");
await office("dist/open", { on: true });
let o; for (let i = 0; i < 50 && !(o = await office("dist")).on; i++) await new Promise((r) => setTimeout(r, 100));
assert.ok(o.on && o.port > 0, o.error); base = `http://localhost:${o.port}`;
assert.equal((await fetch(`${base}/api/status`)).status, 404); step("the tablets' port does not serve the office screens");
const ping = await ok("GET", "/dist/ping"); assert.deepEqual([ping.service, ping.paired, ping.autoPair], ["crystal-dist", false, true]);
assert.equal((await tablet("GET", "/auth/databases")).body.code, "device_not_paired");

// ---- linking by approval
const own = "tablet-code-0123456789", ask = () => tablet("POST", "/dist/pair", { code: null, deviceName: "جهاز سامي", platform: "Android", deviceCode: own });
assert.equal((await ask()).body.code, "pairing_pending"); assert.equal((await office("dist")).waiting[0].name, "جهاز سامي");
await office("dist/accept", { code: own, yes: true }); const made = (await ask()).body; assert.ok(made.deviceKey); step("linked by approval");
device = { "x-dist-device-id": made.deviceId, "x-dist-device-key": made.deviceKey };
// ---- linking by code, and wrong codes
const code = (await office("dist/code", {})); assert.equal(JSON.parse(code.qr).code, code.code);
assert.equal((await tablet("POST", "/dist/pair", { code: "??????", deviceName: "x" })).body.code, "invalid_pairing_code");
const second = await ok("POST", "/dist/pair", { code: code.code.toLowerCase(), deviceName: "جهاز ثانٍ", deviceCode: "another-tablet-0001" }); assert.notEqual(second.deviceId, made.deviceId);
assert.equal((await tablet("POST", "/dist/pair", { code: code.code, deviceName: "x" })).body.code, "pairing_code_expired"); step("linked by code, once");
for (let i = 0; i < 1; i++) { await office("dist/code", {}); let last; for (let k = 0; k < 5; k++) last = await tablet("POST", "/dist/pair", { code: "AAAAAA" }); assert.equal(last.status, 429); } step("guessing the code stops it");

// ---- a salesperson with few rights
const agent = one("SELECT agent_id AS id, COUNT(*) n FROM parties WHERE agent_id IS NOT NULL GROUP BY 1 ORDER BY 2 LIMIT 1"), wh = one("SELECT MIN(id) id FROM warehouses").id;
await office("users", { username: "rep", name: "مندوب تجربة", password: "rep-password", active: true, admin: false, perms: ["sale", "order", "receipt", "balance", "quantity", "view_sale_return", "void_sale", "parties", "stock_reports", "sale_return"], warehouseId: wh, maxDiscount: 0 });
const rep = one("SELECT id FROM users WHERE username = 'rep'").id;
assert.ok((await ok("GET", "/dist/users")).some((u) => u.loginName === "rep"));
const company = (await ok("GET", "/auth/databases"))[0].name; assert.match(company, /^ledger_[0-9a-f]{12}$/);
await office("dist/plan", { user: rep, agents: [agent.id], groups: [], accounts: [], route: {}, dated: [] });
assert.equal((await tablet("POST", "/auth/login", { database: company, username: "rep", password: "wrong-one" })).status, 401);
token = (await ok("POST", "/auth/login", { database: company, username: "rep", password: "rep-password" })).accessToken; step("signed in by name and password");
const perms = await ok("GET", "/auth/permissions"); assert.equal(perms.canViewProfit, false); assert.ok(perms.invoiceTypeIds.length);

// ---- every list, page by page
const feeds = ["price_tiers", "categories", "customers", "vendors", "items", "last_purchase", "item_value", "item_cost_layers", "invoices", "invoice_lines", "invoice_types", "bond_types", "bonds", "bond_lines", "stores", "item_store_stock", "accounts", "banks", "offers", "statement_openings", "statement_lines", "statement_items"].map((f) => `catalog_${f}`).concat("last_price");
const got = {}, times = {};
for (const f of feeds) {
  const from = performance.now(), rows = []; for (let page = 1; ; page++) { const r = await ok("GET", `/sync/${f}?page=${page}&pageSize=2000`); rows.push(...r.rows); if (!r.hasMore) break; }
  const print = await ok("GET", `/sync/${f}/fingerprint`); assert.equal(print.rows, rows.length, f); got[f] = rows; times[f] = Math.round(performance.now() - from);
}
console.log(feeds.map((f) => `  ${f.replace("catalog_", "")} ${got[f].length} (${times[f]}ms)`).join("\n"));
assert.equal(got.catalog_customers.length, agent.n + 1); assert.ok(got.catalog_items.every((i) => i.buy_price === 0 && i.cost_price === 0)); assert.equal(got.catalog_last_purchase.length, 0); step("only own customers, no costs");
for (const s of got.catalog_statement_openings) {
  const l = got.catalog_statement_lines.filter((x) => x.customer_id === s.customer_id), sum = l.reduce((a, x) => a + Math.round(1000 * x.debit) - Math.round(1000 * x.credit), 0);
  assert.equal(l.length, s.line_count); assert.equal(sum, Math.round(s.line_total * 1000)); assert.equal(l.reduce((a, x) => a + (x.line_id % 1000003), 0), s.line_check); assert.equal(l.filter((x) => String(x.invoice_id) !== "0").length, s.line_invoices);
  assert.equal(Math.round(s.opening_balance * 1000) + sum, Math.round(1000 * got.catalog_customers.find((c) => c.customer_id === s.customer_id).balance));
} step("statements add up to the balances");
// Crystal's invoices whose entry came in under a voucher's name: tied to that entry, and no longer among the vouchers.
if (one("SELECT COUNT(*) n FROM old_docs").n) {
  assert.equal(one("SELECT COUNT(*) n FROM old_docs WHERE journal_id IS NULL AND total > 0 AND kind IN ('sale','sale_return','purchase','purchase_return')").n, 0);
  assert.equal(one("SELECT COUNT(*) n FROM (SELECT journal_id FROM old_docs WHERE journal_id IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)").n, 0);
  const docs = new Set(got.catalog_invoices.map((x) => String(x.invoice_id))), bonds = new Set(got.catalog_bonds.map((x) => String(x.bond_id)));
  const lines = got.catalog_statement_lines.filter((x) => String(x.invoice_id) !== "0"); assert.ok(lines.length); assert.ok(lines.every((x) => !bonds.has(String(x.batch_id))));
  console.log("  invoice rows in statements", lines.length, "openable", lines.filter((x) => docs.has(String(x.invoice_id))).length);
} step("every archived invoice has its entry");

// ---- sending work
const cust = got.catalog_customers[0].customer_id, item = got.catalog_items.find((i) => i.is_base_unit && i.stock_qty > 10 && i.price_a > 0), type = got.catalog_invoice_types.find((t) => t.type_const === 102);
const stock = () => one("SELECT qty FROM stock WHERE item_id = ? AND warehouse_id = ?", Number(item.item_id), Number(type.store_id)).qty, bal = () => one("SELECT COALESCE(SUM(debit - credit),0) v FROM journal_lines WHERE account_id = ?", Number(cust)).v;
const doc = (key, x = {}) => ({ clientKey: key, invoiceTypeId: type.id, customerId: cust, paymentType: 2, paidAmount: 0, discount: 0, note: "من التجربة", createdAtDevice: new Date().toISOString(), lines: [{ itemId: item.item_id, unitId: item.unit_id, quantity: 2, price: item.price_a, discount: 0, bonus: 0, note: "" }], ...x });
let s0 = stock(), b0 = bal();
let r = await ok("POST", "/documents/batch", { documents: [doc("one"), doc("one"), doc("cash", { customerId: "900000001", paymentType: 1 }), doc("cheap", { lines: [{ itemId: item.item_id, unitId: item.unit_id, quantity: 1, price: item.price_a / 2, discount: 0, bonus: 0 }] }), doc("bad", { customerId: "999999" })] });
assert.deepEqual(r.results.map((x) => x.status), ["Inserted", "Duplicate", "Inserted", "Inserted", "Rejected"], JSON.stringify(r.results));
assert.equal(s0 - stock(), 5000); assert.equal(bal() - b0, Math.round(item.price_a * 2000) + Math.round(item.price_a * 500)); step("invoices saved once; a wrong one refused");
r = await ok("POST", "/documents/batch", { documents: [doc("one"), doc("bad")] }); assert.deepEqual(r.results.map((x) => x.status), ["Duplicate", "Inserted"]); step("the refused one is saved once corrected");
const sent = await office(`dist/docs?from=${new Date().toLocaleDateString("en-CA")}&to=${new Date().toLocaleDateString("en-CA")}`); assert.ok(sent.find((d) => d.key === "t:cheap").note); step("the office sees the price that was not allowed");
b0 = bal();
r = await ok("POST", "/vouchers/batch", { vouchers: [{ clientKey: "v1", kind: "receipt", customerId: cust, amount: 100, discount: 5, paymentMethod: "cash", createdAtDevice: new Date().toISOString() }, { clientKey: "v2", kind: "receipt", customerId: cust, amount: 50, paymentMethod: "cheque", chequeNumber: "123", chequeBank: "بنك", chequeOwner: "صاحبه", chequeDueDate: "2027-03-01", createdAtDevice: new Date().toISOString() }, { clientKey: "v3", kind: "payment", customerId: cust, amount: 1, createdAtDevice: new Date().toISOString() }] });
assert.deepEqual(r.results.map((x) => x.status), ["Inserted", "Inserted", "Rejected"], JSON.stringify(r.results)); assert.equal(b0 - bal(), 155000);
const paid = one("SELECT id FROM journal WHERE client_key = 't:v1'").id, shown = await office(`vouchers/${paid}`); assert.equal(shown.discount, 5000); assert.deepEqual(shown.lines.map((l) => l.v).sort((a, b) => a - b), [-100000, -5000, 5000, 100000]); assert.equal(one("SELECT COUNT(*) n FROM journal WHERE client_key LIKE 't:v1:%'").n, 0);
{ const b = (await ok("GET", "/sync/catalog_bonds?page=1&pageSize=5000")).rows.find((x) => `${x.bond_id}` === `${paid}`); assert.deepEqual([b.amount, b.discount], [100, 5]); assert.ok(got.catalog_bonds.some((x) => x.discount > 0)); } step("the discount stands in the receipt itself, as Crystal writes it");
{ const cash = { clientKey: "v4", kind: "receipt", customerId: "900000001", amount: 25, discount: 22, paymentMethod: "cash", createdAtDevice: new Date().toISOString() }; let x = await ok("POST", "/vouchers/batch", { vouchers: [cash] }); assert.match(x.results[0].error, /النقدي/); const b1 = bal(); x = await ok("POST", "/vouchers/batch", { vouchers: [{ ...cash, customerId: cust }] }); assert.equal(x.results[0].status, "Inserted"); assert.equal(b1 - bal(), 47000);
  const w = { kind: "receipt", clientKey: "dw", date: "2026-12-29", discount: 3000, lines: [{ accountId: Number(cust), amount: 10000 }] }, b2 = bal(), v = await office("vouchers", w); assert.equal((await office("vouchers", w)).id, v.id); assert.equal(b2 - bal(), 13000); await office(`vouchers/${v.id}/void`, { date: "2026-12-29" }); assert.equal(bal(), b2); await assert.rejects(office("vouchers", { ...w, clientKey: "dw2", lines: [...w.lines, ...w.lines] }), /لحساب واحد/); } step("a refused receipt goes in once corrected; a discount from the office, and cancelled whole");
step("receipts, a discount and a cheque; no right to pay out");
const order = got.catalog_invoice_types.find((t) => t.type_const === 201); r = await ok("POST", "/documents/batch", { documents: [doc("ord", { invoiceTypeId: order.id })] }); assert.equal(r.insertedCount, 1, JSON.stringify(r));
const mine = (await ok("GET", "/sync/catalog_invoices?page=1&pageSize=2000")).rows.filter((x) => x.from_tablet); assert.ok(mine.length >= 4, `${mine.length}`);
const inv = mine.find((x) => x.kind === "sale" && x.customer_id === cust), ord = mine.find((x) => x.kind === "order");
const detail = await ok("GET", `/operations/invoices/${inv.invoice_id}`); assert.ok(detail.lines.length); await ok("POST", "/documents/close-order", { invoiceId: ord.invoice_id });
await ok("DELETE", `/operations/invoices/${inv.invoice_id}`); step("own invoice shown and voided, order closed");
const st = await ok("GET", `/customers/${cust}/statement?from=2026-01-01&to=2026-12-31&detailed=true`); assert.equal(Math.round(st.closingBalance * 1000), one("SELECT COALESCE(SUM(l.debit - l.credit),0) v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date <= '2026-12-31'", Number(cust)).v);
await ok("GET", "/operations/daily"); await ok("GET", `/items/${item.item_id}/movements?from=2026-01-01&to=2026-12-31`); assert.equal((await tablet("GET", "/cheques/incoming")).status, 403);
const foreign = one("SELECT account_id id FROM parties WHERE kind='customer' AND (agent_id IS NULL OR agent_id <> ?) LIMIT 1", agent.id).id; assert.equal((await tablet("GET", `/customers/${foreign}/statement?from=2026-01-01&to=2026-12-31`)).status, 404); step("live reports, and no one else's customers");
const fresh = await ok("POST", "/customers", { name: "عميل من الجهاز", mobile: "0599000000" }); assert.ok((await ok("GET", "/sync/catalog_customers?page=1&pageSize=2000")).rows.some((c) => c.customer_id === fresh.id)); await ok("PUT", `/customers/${fresh.id}`, { name: "عميل من الجهاز", mobile: "0599111111", phone: "", address: "نابلس" }); step("a new customer is the salesperson's own");

// ---- settings, routes, visits
await office("dist/settings", { device: "", values: { showQuantities: false, balanceStyle: "signed", settingsPassword: "1234" } }); const pol = await ok("GET", "/dist/device/policy");
assert.equal(pol.pushed.showQuantities.value, false); assert.equal(pol.pushed.settingsPassword.value.hash, createHash("sha256").update(`crystaldist-settings-v1|${pol.pushed.settingsPassword.value.salt}|1234`).digest("hex"));
let set = await office(`dist/settings?device=${made.deviceId}`); assert.equal(set.items.find((i) => i.key === "showQuantities").state, "waiting");
await ok("PUT", "/dist/device/settings", { values: { showQuantities: false, balanceStyle: "words", settingsPassword: true }, applied: Object.fromEntries(Object.entries(pol.pushed).map(([k, v]) => [k, v.stamp])) });
set = await office(`dist/settings?device=${made.deviceId}`); assert.deepEqual(["showQuantities", "balanceStyle", "settingsPassword"].map((k) => set.items.find((i) => i.key === k).state), ["done", "changed", "done"]); step("settings arrive and are reported back");
const agents = (await office("boot")).agents ?? []; const week = await office(`dist/suggest?agents=${(agents.length ? agents.map((a) => a.id) : [agent.id]).join(",")}&groups=`); console.log(`  route names give a day for ${week.length} customers`);
const today = new Date(); await office("dist/plan", { user: rep, agents: [agent.id], groups: [], accounts: [], route: { [today.getDay()]: [Number(cust), Number(fresh.id)] }, dated: [{ date: today.toLocaleDateString("en-CA"), accountId: Number(cust), note: "قبض" }] });
const plan = await ok("GET", "/visits/plan?days=8"); assert.deepEqual(plan.visits.map((v) => v.source), ["dated", "route", "route", "route"]); step("the week's route");
const sticker = (await office(`dist/stickers?account=${cust}`))[0].text, visit = (uid, x = {}) => ({ uid, customerId: cust, customerName: "ع", startedAt: new Date().toISOString(), method: "qr", qrCode: sticker, locationStatus: "ok", location: { latitude: 32.22, longitude: 35.26, accuracy: 10, mocked: false }, ...x });
const v = await ok("POST", "/visits/batch", { sentAt: new Date().toISOString(), visits: [visit("visit-0001"), visit("visit-0002", { location: { latitude: 32.3, longitude: 35.26, accuracy: 10 } }), visit("visit-0003", { qrCode: "CDV1:ledger:1:AAAAAAAA" })] }); assert.equal(v.accepted.length, 3);
const day = today.toLocaleDateString("en-CA"), seen = Object.fromEntries((await office(`dist/visits?from=${day}&to=${day}`)).map((x) => [x.uid, x.verdict])); assert.deepEqual(seen, { "visit-0001": "confirmed", "visit-0002": "unconfirmed", "visit-0003": "unconfirmed" }); step("visits judged");

// ---- print designs
{
  const w = new DatabaseSync(file); w.exec("DELETE FROM print_designs"); w.prepare("INSERT INTO print_designs VALUES ('77','مبيع','document','2026-01-01',?)").run(JSON.stringify({ page: { widthMm: 148 }, bands: [] })); w.close();
  await office("designs", { 1: "77", 9001: "" }); await assert.rejects(office("designs", { v1: "77" }));
  const list = await ok("GET", "/report-designs"); assert.deepEqual(list.map((d) => [d.id, d.kind, d.invoiceTypeIds]), [["77", "Invoice", ["1"]]]);
  const one_ = await ok("GET", "/report-designs/77"); assert.equal(one_.version, list[0].version); assert.equal(one_.page.widthMm, 148); assert.ok(one_.companyName);
  await office("designs", { 2: "77" }); assert.notEqual((await ok("GET", "/report-designs"))[0].version, one_.version); assert.equal((await tablet("GET", "/report-designs/5")).status, 404); step("print designs follow the types they are given to");
}

// ---- colours and sizes
{ const axes = await office("variants"), [color, size] = ["color", "size"].map((k) => axes.find((a) => a.kind === k)), PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", pic = `data:image/png;base64,${PNG}`;
  const { id } = await office("items", { name: "قميص الجهاز", code: "", units: [{ name: "حبة", factor: 1000, price: 50000, barcode: "" }], card: {}, picture: pic }), reds = [color.values[0].id, color.values[1].id];
  await office("item-variants", { id, picks: [{ axisId: color.id, values: reds }, { axisId: size.id, values: size.sets[0].values.slice(0, 2) }], barcodes: true }); await office("item-variants/save", { id, pictures: { [reds[0]]: pic } });
  const rows = (await ok("GET", "/sync/catalog_items?page=1&pageSize=5000")).rows, mine = rows.filter((x) => `${x.variant_parent}` === `${id}`); assert.equal(mine.length, 4); assert.ok(!rows.some((x) => `${x.item_id}` === `${id}`)); assert.equal(mine[0].variant_name, "قميص الجهاز"); assert.deepEqual(JSON.parse(mine[0].variant_values).map((v) => v.kind), ["color", "size"]);
  const list = await ok("GET", "/sync/images/manifest"), pics = mine.map((m) => list.find((x) => x.itemId === `${m.item_id}`)); assert.ok(pics.every(Boolean)); assert.equal(pics.filter((x) => x.id.startsWith("v")).length, 2); assert.equal(new Set(list.map((x) => x.id)).size, list.length); assert.ok(!list.some((x) => x.itemId === `${id}`));
  for (const x of pics) { const r = await fetch(`${base}/sync/images/${x.id}`, { headers: { ...device, authorization: `Bearer ${token}` } }); assert.equal(r.headers.get("content-type"), "image/png"); assert.equal(Buffer.from(await r.arrayBuffer()).toString("base64"), PNG); } assert.equal((await tablet("GET", "/sync/images/i999999-1")).status, 404); assert.equal((await tablet("GET", "/sync/images/x")).status, 404);
  const r = await ok("POST", "/documents/batch", { documents: [doc("shirt", { lines: [{ itemId: mine[0].item_id, unitId: mine[0].unit_id, quantity: 1, price: 50, discount: 0, bonus: 0 }] })] }); assert.equal(r.results[0].status, "Inserted", JSON.stringify(r.results)); step("colours and sizes go to the tablet with their pictures, and are sold from it"); }

// ---- leaving
const integrity = await office("integrity"); assert.ok(!JSON.stringify(integrity).includes('"ok":false'), JSON.stringify(integrity)); step("the books still balance");
await office("dist/device", { id: made.deviceId, label: "سامي", active: false, users: [], types: null, vouchers: null }); assert.equal((await tablet("GET", "/auth/permissions")).body.code, "device_revoked"); step("a stopped tablet is refused");
await office("dist/open", { on: false }); console.log("ALL PASSED"); process.exit(0);
