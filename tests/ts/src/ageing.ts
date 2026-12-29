import { call } from "./bridge.ts";
export const ageing = (db: any, ...a: any[]) => call("ageing.ageing", db, ...a);
