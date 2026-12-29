import { call } from "./bridge.ts";
export const saveOptions = (db: any, ...a: any[]) => call("options.saveOptions", db, ...a);
export const printOptions = (db: any, ...a: any[]) => call("options.printOptions", db, ...a);
export const taxOptions = (db: any, ...a: any[]) => call("options.taxOptions", db, ...a);
