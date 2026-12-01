import { createServer } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { json, publicHeaders } from "./server/config.js";

if (existsSync(".env")) process.loadEnvFile();

const [{ default: coach }, { default: config }] = await Promise.all([
  import("./api/coach.js"),
  import("./api/config.js"),
]);
const routes = new Map([
  ["/api/coach", coach.fetch],
  ["/api/config", config.fetch],
]);
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
]);
const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");

async function writeResponse(res, response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) await pipeline(Readable.fromWeb(response.body), res);
  else res.end();
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 5000 }, async (req, res) => {
  try {
    // Use the browser's loopback host when present, so localhost and 127.0.0.1 both work.
    const host = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host)
      ? req.headers.host
      : `127.0.0.1:${port}`;
    const url = new URL(req.url, `http://${host}`);
    const route = routes.get(url.pathname);
    if (route) {
      const method = req.method;
      const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(req);
      const request = new Request(url, { method, headers: req.headers, body, duplex: "half" });
      await writeResponse(res, await route(request));
      return;
    }

    if (!["GET", "HEAD"].includes(req.method)) {
      await writeResponse(res, json(405, { error: "Use GET or HEAD." }, { Allow: "GET, HEAD" }));
      return;
    }
    const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
    const type = contentTypes.get(extname(pathname));
    if (!type || !/^\/(?:js\/)?[a-z][a-z0-9-]*\.(?:html|css|js)$/.test(pathname)) {
      await writeResponse(res, json(404, { error: "Not found." }));
      return;
    }
    const file = new URL(`./public${pathname}`, import.meta.url);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      await writeResponse(res, json(404, { error: "Not found." }));
      return;
    }
    res.writeHead(200, { ...publicHeaders, "Content-Type": type, "Content-Length": info.size });
    if (req.method === "HEAD") res.end();
    else await pipeline(createReadStream(file), res);
  } catch {
    if (res.headersSent) res.destroy();
    else await writeResponse(res, json(500, { error: "Server error." }));
  }
});

server.listen(port, "127.0.0.1", () => console.log(`Morning Sudoku Arena at http://127.0.0.1:${port}`));
