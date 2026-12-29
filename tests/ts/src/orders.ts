import { call } from "./bridge.ts";
export const saveOrder = (db: any, ...a: any[]) => call("orders.saveOrder", db, ...a);
export const order = (db: any, ...a: any[]) => call("orders.order", db, ...a);
export const closeOrder = (db: any, ...a: any[]) => call("orders.closeOrder", db, ...a);
export const orders = (db: any, ...a: any[]) => call("orders.orders", db, ...a);
export const demand = (db: any, ...a: any[]) => call("orders.demand", db, ...a);
export const oldDocs = (db: any, ...a: any[]) => call("orders.oldDocs", db, ...a);
export const oldDoc = (db: any, ...a: any[]) => call("orders.oldDoc", db, ...a);
