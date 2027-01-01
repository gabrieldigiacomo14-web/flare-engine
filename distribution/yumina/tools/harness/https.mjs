// https in front of a local Yumina. Usage: node https.mjs [3443] [http://127.0.0.1:3000]
// Yumina's sandbox policy only lets scripts in over https, so over plain http no card interface starts.
// The certificate is made on the spot and trusted by nobody: shot.mjs ignores that, a browser asks once.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const port = Number(process.argv[2] || 3443), target = new URL(process.argv[3] || "http://127.0.0.1:3000");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flare-https-")), file = (name) => path.join(dir, name);
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
  "-keyout", file("key.pem"), "-out", file("cert.pem")], { stdio: "ignore" });
const keys = { key: fs.readFileSync(file("key.pem")), cert: fs.readFileSync(file("cert.pem")) };
fs.rmSync(dir, { recursive: true });

const forward = (req) => http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-proto": "https" } });
https.createServer(keys, (req, res) => {
  const out = forward(req);
  out.on("response", (answer) => { res.writeHead(answer.statusCode, answer.rawHeaders); answer.pipe(res); });
  out.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(out);
}).on("upgrade", (req, socket, head) => {
  const out = forward(req);
  out.on("upgrade", (answer, other, first) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(answer.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    socket.write(first); other.write(head); other.pipe(socket).pipe(other);
    for (const s of [socket, other]) s.on("error", () => { socket.destroy(); other.destroy(); });
  });
  out.on("error", () => socket.destroy());
  out.end();
}).listen(port, "127.0.0.1", () => console.log(`https://127.0.0.1:${port}/ -> ${target.origin}`));
