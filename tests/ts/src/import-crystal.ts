import { call } from "./bridge.ts";
// The test's stand-in for Crystal is asked first; its answers then go to the C# program in the same order.
const answers = (q: any) => { const all: any[] = []; for (const w of ["tbl_cust_group", "FROM tbl_agent", "FROM tbl_cust JOIN"]) all.push(q(w)); return all; };
export const agentsByRoute = (db: any) => call("import.agentsByRoute", db);
export const importCards = (db: any, q: any) => call("import.importCards", db, answers(q));
export const importHistory = (db: any, q: any) => call("import.importHistory", db, [q("tbl_invoice_list"), q("tbl_invoice_det")]);
