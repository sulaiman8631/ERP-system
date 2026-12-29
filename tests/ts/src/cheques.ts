import { call } from "./bridge.ts";
export const addCheques = (db: any, ...a: any[]) => call("cheques.addCheques", db, ...a);
export const voidCheques = (db: any, ...a: any[]) => call("cheques.voidCheques", db, ...a);
export const chequeStep = (db: any, ...a: any[]) => call("cheques.chequeStep", db, ...a);
export const undoStep = (db: any, ...a: any[]) => call("cheques.undoStep", db, ...a);
export const cheques = (db: any, ...a: any[]) => call("cheques.cheques", db, ...a);
export const cheque = (db: any, ...a: any[]) => call("cheques.cheque", db, ...a);
export const readCheques = (db: any, ...a: any[]) => call("cheques.readCheques", db, ...a);
export const pendingCheques = (db: any, ...a: any[]) => call("cheques.pendingCheques", db, ...a);
