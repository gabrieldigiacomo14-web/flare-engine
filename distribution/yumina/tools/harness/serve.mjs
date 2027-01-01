// A small page that imitates Yumina's play sandbox. Usage: node serve.mjs [port]   (see README.md)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { YUMINA, cardFiles, compileCard, fakeId, packList, packTable, realPacksReady } from "./lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] || 8137);

// React and the frame's script, bundled with the esbuild that comes with Yumina. Development React, so that
// StrictMode runs every effect twice.
const fromApp = createRequire(path.join(YUMINA, "packages/app/package.json"));
const esbuild = createRequire(fromApp.resolve("vite"))("esbuild");
const built = await esbuild.build({
  entryPoints: [path.join(HERE, "frame.jsx")],
  bundle: true, write: false, format: "iife", target: "es2020",
  jsx: "transform", nodePaths: [path.join(YUMINA, "packages/app/node_modules")],
  define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning",
});
const frameScript = built.outputFiles[0].text.replace(/<\/script/g, "<\\/script");

// The policy Yumina serves its sandbox with, read from its source so that it stays the real one.
function sandboxPolicy() {
  const source = fs.readFileSync(path.join(YUMINA, "packages/server/src/index.ts"), "utf8");
  const body = /const SANDBOX_CSP = \[([\s\S]*?)\n  \]\.join/.exec(source)[1].replace(/^\s*\/\/.*$/gm, "");
  return new Function(`return [${body}].join("; ")`)();
}
const policy = sandboxPolicy();

// The stylesheet of the real sandbox (Tailwind's reset and the theme), when Yumina has been built.
function sandboxCss() {
  const html = path.join(YUMINA, "packages/app/dist/sandbox/index.html");
  if (!fs.existsSync(html)) return "";
  const page = fs.readFileSync(html, "utf8");
  const inline = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? "";
  const sheets = [...page.matchAll(/rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => fs.readFileSync(path.join(YUMINA, "packages/app/dist", m[1]), "utf8"));
  return (inline + "\n" + sheets.join("\n")).replace(/@font-face\s*\{[^}]*\}/g, ""); // https only under the policy
}

function frameHtml() {
  return `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<style>*,*::before,*::after{box-sizing:border-box}html,body,#sandbox-root{width:100%;height:100%;margin:0;overflow:hidden}
${sandboxCss().replace(/<\/style/g, "<\\/style")}</style></head>
<body><div id="sandbox-root"></div><script>${frameScript}</script></body></html>`;
}

const cache = new Map(); // pack bytes, kept while the files behind them do not change
async function asset(id, fake) {
  for (const [name, pack] of Object.entries(packList(fake))) {
    if (fakeId(name) !== id) continue;
    const key = `${fake}:${name}`;
    if (name === "engine" || !cache.has(key)) cache.set(key, pack.bytes());
    return { name, bytes: cache.get(key) };
  }
  return null;
}
const failures = new Map();

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const q = url.searchParams;
  const fake = q.has("fake") || !realPacksReady();
  const send = (status, type, body, headers = {}) => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers }); res.end(body); };
  try {
    if (url.pathname === "/") return send(200, "text/html; charset=utf-8", fs.readFileSync(path.join(HERE, "parent.html")));
    if (url.pathname === "/sandbox/index.html") return send(200, "text/html; charset=utf-8", frameHtml(), { "Content-Security-Policy": policy });
    if (url.pathname === "/card.json") {
      const ids = Object.fromEntries(Object.keys(packList(fake)).map((name) => [name, fakeId(name)]));
      const files = cardFiles();
      return send(200, "application/json", JSON.stringify({ files, packs: packTable(ids), fake, ...(await compileCard(files)) }));
    }
    const match = /^\/cdn\/([0-9a-f-]{36})\/original$/.exec(url.pathname);
    if (match) {
      const found = await asset(match[1], fake);
      if (!found) return send(404, "text/plain", "no such asset");
      // ?fail=base:2 answers 503 to the first two requests for "base"; ?kbps=800 slows every download down
      const [failName, failTimes] = (q.get("fail") || "").split(":");
      if (failName === found.name) {
        const seen = failures.get(q.get("run")) || 0;
        failures.set(q.get("run"), seen + 1);
        if (seen < Number(failTimes)) return send(503, "text/plain", "told to fail");
      }
      const headers = { "Content-Type": "model/gltf-binary", "Content-Length": found.bytes.length, "Cache-Control": "public, max-age=31536000, immutable" };
      const kbps = Number(q.get("kbps") || 0);
      res.writeHead(200, headers);
      if (!kbps) return res.end(found.bytes);
      const step = Math.ceil((kbps * 1000) / 8 / 10);
      for (let at = 0; at < found.bytes.length && !res.destroyed; at += step) {
        res.write(found.bytes.subarray(at, at + step));
        await new Promise((done) => setTimeout(done, 100));
      }
      return res.end();
    }
    send(404, "text/plain", "not found");
  } catch (e) {
    console.error(e);
    send(500, "text/plain", String(e && e.stack));
  }
}).on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is taken. Give another: node serve.mjs 8140` : e);
  process.exit(1);
}).listen(port, "127.0.0.1", () => {
  console.log(`Flare card harness: http://127.0.0.1:${port}/   packs: ${realPacksReady() ? "real" : "stand-ins (the real ones are not built yet)"}`);
});
