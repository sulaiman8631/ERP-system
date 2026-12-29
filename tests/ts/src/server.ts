import { request } from "node:http";
import { call } from "./bridge.ts";
/** Passes each request on to the C# web server as it is, and its answer back. */
export function handler(db: any) {
  const port = call("server.start", db);
  return (req: any, res: any) => {
    const to = request({ port, host: "127.0.0.1", method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    req.pipe(to);
  };
}
