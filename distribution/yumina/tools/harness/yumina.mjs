// Puts the card in a real Yumina running on this computer and prints its address.
// Usage: node yumina.mjs [http://127.0.0.1:3000] [--fake] [--world ID]      (see README.md)
// With --world ID only the card's code is replaced, the packs stay.
import { cardFiles, packList, packTable, realPacksReady } from "./lib.mjs";

const args = process.argv.slice(2);
const origin = (args.find((a) => /^http/.test(a)) || "http://127.0.0.1:3000").replace(/\/$/, "");
const fake = args.includes("--fake") || !realPacksReady();
let worldId = args.includes("--world") ? args[args.indexOf("--world") + 1] : "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(origin)) throw new Error("This script is only for a Yumina on this computer.");

let cookie = "";
async function call(method, path, body) {
  const answer = await fetch(origin + path, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 400)}`);
  if (path.endsWith("/sign-in")) cookie = answer.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return JSON.parse(text).data;
}

/** Everything the card needs from its world. */
function schema(files, ids) {
  return {
    version: "21.0.0", name: "Flare: Empyrean Campaign", description: "", author: "", entries: [], rules: [], components: [], audioTracks: [], customUI: [],
    variables: [
      { id: "flare-saves", name: "Saved games", type: "json", defaultValue: {}, persist: "player", aiAccess: "none" },
      { id: "game-files-3", name: "Game files", type: "json", defaultValue: packTable(ids), aiAccess: "none" },
    ],
    rootComponent: { id: "flare", name: "Flare", entryFile: "index.tsx", files, updatedAt: new Date().toISOString() },
    settings: { maxTokens: 12000, maxContext: 200000, temperature: 1, playerName: "User" },
  };
}

await call("POST", "/api/local-auth/sign-in", {});
const ids = {};
if (worldId) {
  const assets = await call("GET", `/api/worlds/${worldId}/assets`);
  for (const [name, pack] of Object.entries(packList(fake))) ids[name] = assets.filter((a) => a.filename === pack.file).at(-1)?.id;
} else {
  worldId = (await call("POST", "/api/worlds", { name: "Flare: Empyrean Campaign", schema: {} })).id;
}
for (const [name, pack] of Object.entries(packList(fake))) {
  if (ids[name] && name !== "engine") continue;
  const bytes = pack.bytes(), contentType = /\.ogg$/.test(pack.file) ? "audio/ogg" : "model/gltf-binary", type = contentType === "audio/ogg" ? "audio" : "other";
  const { uploadUrl, key } = await call("POST", `/api/worlds/${worldId}/assets/upload-url`, { filename: pack.file, contentType, type, sizeBytes: bytes.length });
  const to = new URL(uploadUrl, origin); // Yumina writes the address it was set up with, which can differ from the port in use
  const put = await fetch(origin + to.pathname + to.search, { method: "PUT", headers: { "Content-Type": contentType }, body: bytes });
  if (!put.ok) throw new Error(`upload of ${pack.file}: ${put.status} ${await put.text()}`);
  ids[name] = (await call("POST", `/api/worlds/${worldId}/assets`, { key, filename: pack.file, type, mimeType: contentType, sizeBytes: bytes.length })).id;
  console.log("uploaded", name, bytes.length);
}
await call("PATCH", `/api/worlds/${worldId}`, { schema: schema(cardFiles(), ids) });
const session = await call("POST", "/api/sessions", { worldId });
console.log(JSON.stringify({ worldId, session: session.id, play: `${origin}/app/chat/${session.id}` }, null, 1));
