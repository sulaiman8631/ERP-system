import test from "node:test";
import assert from "node:assert/strict";
import { request, createServer } from "node:http";
import { openDb, seed } from "../src/db.ts";
import { handler } from "../src/server.ts";

test("HTTP: setup, login, sessions, users and request checks", async (t) => {
  const db = openDb(":memory:");
  seed(db);
  const server = createServer(handler(db));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as any).port, base = `http://127.0.0.1:${port}`;
  const call = async (path: string, data?: any, cookie = "", headers = {}) => {
    const r = await fetch(`${base}/api/${path}`, data === undefined ? { headers: { cookie } } : { method: "POST", body: typeof data === "string" ? data : JSON.stringify(data), headers: { "content-type": "application/json", cookie, ...headers } });
    return { status: r.status, body: await r.json() as any, cookie: r.headers.get("set-cookie") ?? "" };
  };
  const sid = (c: string) => c.split(";")[0];

  for (const p of ["/", "/app.js", "/app.css"]) assert.equal((await fetch(base + p)).status, 200);
  assert.equal((await call("boot")).status, 401);
  assert.equal((await call("invoices", {})).status, 401);
  assert.equal((await call("status")).body.setup, true);
  assert.equal((await call("setup", { username: "admin", name: "م", password: "short" })).status, 400);
  const s = await call("setup", { username: "Admin", name: "المدير", password: "correct horse" });
  assert.match(s.cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await call("setup", { username: "x", name: "x", password: "correct horse" })).status, 403);
  const admin = sid(s.cookie);
  const boot = await call("boot", undefined, admin);
  assert.equal(boot.body.user.admin, true);
  assert.ok(!JSON.stringify(boot.body).includes("password"));

  assert.equal((await call("users", { username: "rep", name: "مندوب", password: "password1", perms: ["sale", "bogus"], branchId: 1, warehouseId: 1 }, admin)).status, 200);
  const rep = sid((await call("login", { username: "REP", password: "password1" })).cookie);
  assert.deepEqual((await call("boot", undefined, rep)).body.user.perms, ["sale", "view_sale"]);
  for (const p of ["users", "audit", "trial", "accounts", "integrity"]) assert.equal((await call(p, undefined, rep)).status, 403, p);
  assert.equal((await call("users", { username: "z", name: "z", password: "password1", admin: true }, rep)).status, 403);
  const all = await call("users", undefined, admin);
  assert.deepEqual([all.status, all.body.length], [200, 2]);
  assert.ok(!JSON.stringify(all.body).includes("password"));

  assert.equal((await call("password", { old: "wrong", password: "password2" }, rep)).status, 400);
  assert.equal((await call("password", { old: "password1", password: "password2" }, rep)).status, 200);
  assert.equal((await call("users", { id: 2, username: "rep", name: "مندوب", active: false, perms: [] }, admin)).status, 200);
  assert.equal((await call("boot", undefined, rep)).status, 401);
  assert.equal((await call("users", { id: 1, username: "admin", name: "م", admin: false }, admin)).status, 400);
  assert.equal((await call("boot", undefined, admin)).body.user.admin, true);

  assert.equal((await call("items", "{bad", admin)).status, 400);
  assert.equal((await call("items", "{}", admin, { "content-type": "text/plain" })).status, 400);
  assert.equal((await call("items", "{}", admin, { origin: "http://evil.example" })).status, 403);
  assert.equal((await call("nope", undefined, admin)).status, 404);
  assert.equal((await call("constructor", undefined, admin)).status, 404);
  const foreign = await new Promise((r) => request({ port, host: "127.0.0.1", path: "/api/status", headers: { host: "evil.example" } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(foreign, 403);

  for (let i = 0; i < 5; i++) assert.equal((await call("login", { username: "admin", password: "bad" })).status, 401);
  assert.equal((await call("login", { username: "admin", password: "correct horse" })).status, 429);
  assert.equal((await call("logout", {}, admin)).status, 200);
  assert.equal((await call("boot", undefined, admin)).status, 401);
});
