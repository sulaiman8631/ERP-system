import { AppError, call } from "./bridge.ts";
export { AppError };
export const today = () => call("util.today", null);
