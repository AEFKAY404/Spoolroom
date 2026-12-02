// Static server for the Kiri:Moto PoC: / -> web, /lib -> src, /wasm -> src/wasm. Cross-origin isolated.
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = process.argv[2]; const port = +process.argv[3] || 8787;
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".wasm": "application/wasm", ".json": "application/json", ".stl": "model/stl" };
http.createServer((req, res) => {
  let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = u.startsWith("/lib/") ? path.join(root, "src", u.slice(5)) : u.startsWith("/wasm/") ? path.join(root, "src/wasm", u.slice(6)) : u.startsWith("/poc/") ? path.join(process.cwd(), u.slice(5)) : path.join(root, "web", u);
  if (!file.startsWith(root) && !file.startsWith(process.cwd())) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, b) => {
    if (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream", ...(process.env.NO_ISOLATION ? {} : { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }) });
    res.end(b);
  });
}).listen(port, () => console.log("listening", port));
