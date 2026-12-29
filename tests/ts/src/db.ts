import { call, Database } from "./bridge.ts";
export const openDb = (path: string): any => new Database(path);
export const seed = (db: any) => call("db.seed", db);
export const setSetting = (db: any, k: string, v: string) => call("db.setSetting", db, k, v);
