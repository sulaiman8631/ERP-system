// The cost methods, on a copy of a company: hand-worked figures, then the costs Crystal itself saved.
// node tests/costs.mjs "<company.db>" "<LedgerNext.Server.exe>" "<work folder>"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const [source, exe, work] = process.argv.slice(2), file = `${work}/data/company.db`, base = "http://localhost:4796/api/";
rmSync(work, { recursive: true, force: true }); mkdirSync(`${work}/data`, { recursive: true });
{ const s = new DatabaseSync(source, { readOnly: true }); s.prepare("VACUUM INTO ?").run(file); s.close(); }
let d = new DatabaseSync(file);
d.prepare("INSERT INTO sessions VALUES (?,1,?)").run(createHash("sha256").update("t").digest("hex"), Date.now() + 4e7);
// Hide Crystal's own costs, so that they are worked out and can be compared.
const known = d.prepare("SELECT l.id, l.cost, l.base_qty, d.kind FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE l.cost > 0 AND l.cost_src = 'crystal' AND l.item_id IS NOT NULL AND d.kind IN ('sale','sale_return')").all();
d.exec("DELETE FROM settings WHERE key = 'dist_on'"); d.exec("UPDATE old_lines SET cost_src = 'estimate' WHERE cost_src = 'crystal'"); d.close();
let from = performance.now(); const p = spawn(exe, ["--port", "4796", "--tablet-port", "0", "--data", file], { stdio: ["ignore", "ignore", "inherit"] }); process.on("exit", () => p.kill());
for (let i = 0; ; i++) { try { await fetch(base + "status"); break; } catch { if (i > 200) throw new Error("did not start"); await new Promise((r) => setTimeout(r, 50)); } }
console.log("first start, all costs worked out:", Math.round(performance.now() - from), "ms");
d = new DatabaseSync(file, { readOnly: true });
let bad = 0; const is = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log("WRONG", name, got, "expected", want); } };
{
  const ours = new Map(d.prepare("SELECT line_id, cost, src FROM old_costs").all().map((r) => [r.line_id, r])); let same = 0, near = 0, a = 0, b = 0;
  for (const k of known) { const c = ours.get(k.id)?.cost ?? 0; a += k.cost; b += c; if (Math.abs(c - k.cost) <= Math.max(2, k.cost * 1e-4)) same++; if (Math.abs(c - k.cost) <= Math.max(2, k.cost * .02)) near++; }
  console.log(`against ${known.length} costs saved by Crystal: ${(same / known.length * 100).toFixed(1)}% equal, ${(near / known.length * 100).toFixed(1)}% within 2%, total ${(b / a * 100).toFixed(2)}%`);
  if (near / known.length < .9) { bad++; console.log("WRONG: too far from Crystal"); }
}
const call = async (path, body) => { const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { cookie: "sid=t", "content-type": "application/json" }, body: body && JSON.stringify(body) }), v = await r.json(); if (!r.ok) throw new Error(`${path}: ${JSON.stringify(v)}`); return v; };
const item = (await call("items", { code: "TESTCOST", name: "مادة فحص الكلفة", buyPrice: 9000, units: [{ name: "حبة", factor: 1000, price: 20000 }] })).id, unit = d.prepare("SELECT id FROM item_units WHERE item_id = ?").get(item).id;
let n = 0; const cash = d.prepare("SELECT value FROM settings WHERE key = 'acc_cash'").get();
const doc = (kind, date, qty, price, more = {}) => call("invoices", { kind, date, clientKey: `cost-${++n}`, warehouseId: 1, branchId: 1, lines: [{ itemId: item, unitId: unit, qty: qty * 1000, price: price * 1000, ...more }] });
const costs = () => d.prepare("SELECT i.kind, l.cost, i.cost AS whole, i.profit, i.total - i.tax AS net FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.item_id = ? AND i.kind IN ('sale','sale_return') AND i.void_journal_id IS NULL ORDER BY i.date, i.id").all(item).map((r) => { is("invoice total", r.whole, r.cost); is("profit", r.profit, r.kind === "sale" ? r.net - r.cost : r.cost - r.net); return r.cost / 1000; });
const card = d.prepare("SELECT buy_price FROM items WHERE id = ?").get(item).buy_price / 1000;
await doc("sale", "2027-01-01", 1, 20); is("sold before any purchase: the card", costs(), [card]);
await doc("purchase", "2027-01-02", 11, 10);            // 10 in stock at 10
await doc("sale", "2027-01-03", 4, 20);                 // 6 left
await doc("purchase", "2027-01-04", 6, 16);             // average 13, 12 left
await doc("sale", "2027-01-05", 8, 20);                 // 4 left
await doc("sale_return", "2027-01-06", 1, 20);
await doc("sale", "2027-01-07", 5, 20);                 // none left
await doc("purchase", "2027-01-08", 2, 30);             // starts again
await doc("sale", "2027-01-09", 1, 20);
is("moving", costs().slice(1), [40, 104, 13, 65, 30]);
const profit = async () => { const r = await call(`profits?by=item&itemId=${item}&from=2027-01-02&to=2027-12-31`); return [r.method, r.total.cost / 1000]; };
is("report", await profit(), ["moving", 40 + 104 - 13 + 65 + 30]);
is("shown while selling", (await call(`find/items?q=TESTCOST`))[0].avg_cost, 30000);
is("offline pack", (await call("offline/pack")).items.find((i) => i.id === item).avg_cost, 30000);
const worth = async (date) => (await call(`results?date=${date}`)).stock.net, left = async () => [(await worth("2027-01-05") - await worth("2026-12-31")) / 1000, (await worth("2027-01-09") - await worth("2026-12-31")) / 1000];
is("closing stock, moving", await left(), [52, 30]);
is("value in the movements report", (await call("movements?from=2027-01-01&to=2027-12-31")).rows.find((r) => r.id === item).value, 30000);
is("value in the stock report", (await call("stock?q=TESTCOST"))[0].value, 30000);
const options = (await call("boot")).file; is("setting", options.costMethod, "moving");
const use = async (m) => { from = performance.now(); await call("options", { costMethod: m }); console.log(`change to ${m}: ${Math.round(performance.now() - from)} ms`); return costs().slice(1); };
is("last", await use("last"), [40, 128, 16, 80, 30]);
is("closing stock, last", await left(), [64, 30]);
is("general", (await use("general")).map((v) => Math.round(v * 100) / 100), [40, Math.round(8 * 206 / 17 * 100) / 100, Math.round(206 / 17 * 100) / 100, Math.round(5 * 206 / 17 * 100) / 100, Math.round(266 / 19 * 100) / 100]);
is("fifo", (await use("fifo")).filter((_, i) => i !== 2), [40, 6 * 10 + 2 * 16, 80, 30]);
is("closing stock, fifo", await left(), [64, 30]);
is("card", (await use("card")).every((v, i) => v === [4, 8, 1, 5, 1][i] * d.prepare("SELECT buy_price FROM items WHERE id = ?").get(item).buy_price / 1000), true);
is("back to moving", await use("moving"), [40, 104, 13, 65, 30]);
const late = await doc("purchase", "2027-01-02", 10, 20);  // entered late: 20 in stock at 15, then 16 + 6 at 16
is("a late purchase corrects what follows", costs()[1], 60);
await call(`invoices/${late.id}/void`, { date: "2027-01-10" }).catch(() => call(`invoices/void/${late.id}`, { date: "2027-01-10" })); is("cancelling it undoes that", costs().slice(1), [40, 104, 13, 65, 30]);
await doc("purchase", "2027-02-01", 9, 10, { gift: 1000 }); is("a gift lowers the cost", (await call(`find/items?q=TESTCOST`))[0].avg_cost, Math.round((30 + 90) / 11 * 1000));
is("lastbuy ignores the gift", (await use("lastbuy")).length, 5); is("lastbuy", (await call(`find/items?q=TESTCOST`))[0].avg_cost, 10000);
{ const r = await fetch(base + "options", { method: "POST", headers: { cookie: "sid=t", "content-type": "application/json" }, body: '{"costMethod":"x"}' }); is("unknown method refused", r.status, 400); }
console.log(bad ? `${bad} WRONG` : "ALL PASSED"); p.kill(); process.exit(bad ? 1 : 0);
