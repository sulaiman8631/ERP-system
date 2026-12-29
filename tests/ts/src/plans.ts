import { call } from "./bridge.ts";
export const savePlan = (db: any, ...a: any[]) => call("plans.savePlan", db, ...a);
export const plans = (db: any, ...a: any[]) => call("plans.plans", db, ...a);
export const plan = (db: any, ...a: any[]) => call("plans.plan", db, ...a);
export const closePlan = (db: any, ...a: any[]) => call("plans.closePlan", db, ...a);
export const payPlan = (db: any, ...a: any[]) => call("plans.payPlan", db, ...a);
