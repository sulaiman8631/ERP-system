import { call } from "./bridge.ts";
export const saveDetails = (db: any, ...a: any[]) => call("parties.saveDetails", db, ...a);
export const card = (db: any, ...a: any[]) => call("parties.card", db, ...a);
export const removeParty = (db: any, ...a: any[]) => call("parties.removeParty", db, ...a);
export const saveList = (db: any, ...a: any[]) => call("parties.saveList", db, ...a);
export const saveMatch = (db: any, ...a: any[]) => call("parties.saveMatch", db, ...a);
export const lists = (db: any, ...a: any[]) => call("parties.lists", db, ...a);
export const matchesOf = (db: any, ...a: any[]) => call("parties.matchesOf", db, ...a);
