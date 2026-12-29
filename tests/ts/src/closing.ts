import { call } from "./bridge.ts";
export const ensureRoles = (db: any, ...a: any[]) => call("closing.ensureRoles", db, ...a);
export const results = (db: any, ...a: any[]) => call("closing.results", db, ...a);
export const closeYear = (db: any, ...a: any[]) => call("closing.closeYear", db, ...a);
export const reopenYear = (db: any, ...a: any[]) => call("closing.reopenYear", db, ...a);
export const closings = (db: any, ...a: any[]) => call("closing.closings", db, ...a);
