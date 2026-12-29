import { call } from "./bridge.ts";
export const saveOffer = (db: any, ...a: any[]) => call("offers.saveOffer", db, ...a);
export const offers = (db: any, ...a: any[]) => call("offers.offers", db, ...a);
export const offerOf = (db: any, ...a: any[]) => call("offers.offerOf", db, ...a);
export const offersFor = (db: any, ...a: any[]) => call("offers.offersFor", db, ...a);
