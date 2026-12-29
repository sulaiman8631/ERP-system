import { call } from "./bridge.ts";
export const estimateCosts = (db: any, ...a: any[]) => call("analysis.estimateCosts", db, ...a);
export const profits = (db: any, ...a: any[]) => call("analysis.profits", db, ...a);
export const sales = (db: any, ...a: any[]) => call("analysis.sales", db, ...a);
export const movement = (db: any, ...a: any[]) => call("analysis.movement", db, ...a);
export const movements = (db: any, ...a: any[]) => call("analysis.movements", db, ...a);
