// Calls the C# program synchronously, so that the tests written for the first version run on it unchanged.
import { spawn } from "node:child_process";
import { openSync, readSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";

export class AppError extends Error { status: number; constructor(m: string, status = 400) { super(m); this.status = status; } }
const name = `ledger-test-${process.pid}-${Math.random().toString(36).slice(2)}`;
const child = spawn(process.env.DOTNET ?? "dotnet", [fileURLToPath(new URL("../../Bridge/bin/Debug/net10.0/Bridge.dll", import.meta.url)), name], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
child.unref();
process.on("exit", () => child.kill());
let fd = 0;
for (let i = 0; !fd; i++) try { fd = openSync(`\\\\.\\pipe\\${name}`, "r+"); } catch (e) { if (i > 200) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }

function read(n: number) { const b = Buffer.alloc(n); for (let at = 0; at < n;) { const k = readSync(fd, b, at, n - at, null); if (!k) throw new Error("the C# program stopped"); at += k; } return b; }
export function call(f: string, db: any, ...a: any[]): any {
  writeSync(fd, JSON.stringify({ f, db: db?.id, a }) + "\n");
  const r = JSON.parse(read(read(4).readInt32LE()).toString("utf8"));
  if ("error" in r) throw r.status ? new AppError(r.error, r.status) : Object.assign(new Error(r.error), { trace: r.trace });
  return r.v;
}
export class Database {
  id: number;
  constructor(path: string) { this.id = call("db.open", null, path); }
  exec(sql: string) { call("db.exec", this, sql); }
  close() { call("db.close", this); }
  prepare(sql: string) { return { get: (...a: any[]) => call("db.get", this, sql, ...a) ?? undefined, all: (...a: any[]) => call("db.all", this, sql, ...a), run: (...a: any[]) => call("db.run", this, sql, ...a) }; }
}
