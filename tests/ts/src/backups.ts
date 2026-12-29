import { call } from "./bridge.ts";
export const backup = (db: any, ...a: any[]) => call("backups.backup", db, ...a);
export const lastBackup = (db: any, ...a: any[]) => call("backups.lastBackup", db, ...a);
