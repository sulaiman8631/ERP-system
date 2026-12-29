import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup, lastBackup } from "../src/backups.ts";
import { openDb, seed, setSetting } from "../src/db.ts";
import { handler } from "../src/server.ts";

const names = (db: any) => db.prepare("SELECT name FROM invoice_types ORDER BY id").all().map((r: any) => r.name);

test("backup: a checked copy beside the data, and the newest one is reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"));
  mkdirSync(join(dir, "data"));
  const db = openDb(join(dir, "data", "company.db"));
  try {
    seed(db); setSetting(db, "company", "نسخة"); assert.equal(lastBackup(db), null);
    const r = backup(db);
    assert.deepEqual(readdirSync(join(dir, "backups")), [r.file]); assert.equal(lastBackup(db), r.at);
    const copy = openDb(join(dir, "backups", r.file));
    assert.equal(copy.prepare("SELECT value FROM settings WHERE key = 'company'").get()!.value, "نسخة"); copy.close();
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
test("invoice types: short names once, and a type the user changed is left alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-")), path = join(dir, "c.db");
  try {
    let db = openDb(path); seed(db); db.close(); db = openDb(path);
    assert.deepEqual(names(db), ["مبيع", "مرتجع مبيع", "شراء", "مرتجع شراء"]);
    db.exec("DELETE FROM settings WHERE key = 'types_named'; UPDATE invoice_types SET name = 'فاتورة بيع', options = '{\"auto\":true}' WHERE id = 1; UPDATE invoice_types SET name = 'فاتورة شراء', options = '{}' WHERE id = 3");
    db.close(); db = openDb(path);
    assert.deepEqual(names(db), ["فاتورة بيع", "مرتجع مبيع", "شراء", "مرتجع شراء"]);
    db.exec("UPDATE invoice_types SET name = 'فاتورة شراء' WHERE id = 3"); db.close(); db = openDb(path);
    assert.equal(names(db)[2], "فاتورة شراء"); db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("HTTP: pictures are served, nothing else is, and only an admin makes a backup", async (t) => {
  const db = openDb(":memory:"); seed(db);
  const server = createServer(handler(db)); await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const pic = await fetch(`${base}/icons/sale.png`); assert.deepEqual([pic.status, pic.headers.get("content-type")], [200, "image/png"]);
  assert.match(pic.headers.get("content-security-policy") ?? "", /img-src 'self' data:/);
  for (const p of ["/icons/", "/icons/none.png", "/icons/..%2f..%2fpackage.json", "/icons.js/x"]) assert.equal((await fetch(base + p)).status, 404, p);
  const send = (path: string, data: any, cookie = "") => fetch(`${base}/api/${path}`, { method: "POST", body: JSON.stringify(data), headers: { "content-type": "application/json", cookie } }), sid = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
  const admin = sid(await send("setup", { username: "admin", name: "م", password: "correct horse", company: "س" }));
  await send("users", { username: "rep", name: "ر", password: "password1", perms: ["sale"] }, admin);
  assert.equal((await send("backup", {}, sid(await send("login", { username: "rep", password: "password1" })))).status, 403);
  assert.equal((await send("backup", {})).status, 401);
});
