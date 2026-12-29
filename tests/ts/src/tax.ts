import { call } from "./bridge.ts";
export const taxOf = (...a: any[]) => call("tax.taxOf", null, ...a);
export const taxReport = (db: any, ...a: any[]) => call("tax.taxReport", db, ...a);
export const withoutTax = (db: any, ...a: any[]) => call("tax.withoutTax", db, ...a);
