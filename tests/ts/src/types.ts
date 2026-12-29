import { call } from "./bridge.ts";
export const typesFor = (db: any, ...a: any[]) => call("types.typesFor", db, ...a);
export const typeOf = (db: any, ...a: any[]) => call("types.typeOf", db, ...a);
export const checkType = (db: any, ...a: any[]) => call("types.checkType", db, ...a);
export const nextInvoiceNumber = (db: any, ...a: any[]) => call("types.nextInvoiceNumber", db, ...a);
export const saveType = (db: any, ...a: any[]) => call("types.saveType", db, ...a);
