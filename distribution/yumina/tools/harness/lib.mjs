// Shared by serve.mjs (the light harness) and yumina.mjs (a real local Yumina).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");                       // distribution/yumina
export const CARD = process.env.FLARE_CARD || path.join(ROOT, "card");
export const PACKS = process.env.FLARE_PACKS || "/opt/build/packs";    // *.glb, *.ogg, manifest.json
export const OUT = process.env.FLARE_OUT || "/opt/build/out";          // flare.js, flare.wasm, flare-engine.glb
export const YUMINA = process.env.YUMINA_DIR || "/opt/build/yumina";   // a built checkout of yumina-oss
export const FAKE = path.join(HERE, "fake");

const read = (file, fallback) => (fs.existsSync(file) ? fs.readFileSync(file) : Buffer.from(fallback));

/** The container of every pack: one JSON chunk, one BIN chunk (DESIGN.md, "Pack format"). */
export function glb(parts) {
  const files = {}, chunks = [];
  let at = 0;
  for (const [name, bytes] of Object.entries(parts)) {
    files[name] = [at, bytes.length];
    chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    at += bytes.length + chunks.at(-1).length;
  }
  const bin = Buffer.concat(chunks);
  let json = JSON.stringify({ asset: { version: "2.0", generator: "flare-yumina" }, buffers: [{ byteLength: bin.length }], extras: { files } });
  json = Buffer.from(json);
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, " ")]);
  const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32LE(v, 4 * i)); return b; };
  return Buffer.concat([u32(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, u32(bin.length, 0x004e4942), bin]);
}

/** One file out of the engine pack that tools/pack_engine.py last made. */
function packed(name) {
  const file = path.join(OUT, "flare-engine.glb");
  if (!fs.existsSync(file)) return `${name}: run tools/pack_engine.py first.\n`;
  const pack = fs.readFileSync(file), length = pack.readUInt32LE(12);
  const [at, size] = JSON.parse(pack.subarray(20, 20 + length)).extras.files[name];
  return pack.subarray(28 + length + at, 28 + length + at + size);
}

/** The "engine" pack, from the newest build of each piece; licences and source patch as last packed. */
function enginePack(fake) {
  const manifest = path.join(fake ? FAKE : PACKS, "manifest.json");
  return glb({
    "runtime.js": read(path.join(fake ? FAKE : path.join(ROOT, "runtime"), "runtime.js"), ""),
    "flare.js": fake ? Buffer.from("/* fake engine */") : read(path.join(OUT, "flare.js"), ""),
    "flare.wasm": fake ? Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]) : read(path.join(OUT, "flare.wasm"), ""),
    "manifest.json": fake ? Buffer.from(JSON.stringify(fakeManifest())) : read(manifest, "{}"),
    "LICENSES.txt": Buffer.from(packed("LICENSES.txt")),
    "engine.patch": Buffer.from(packed("engine.patch")),
  });
}

// ---- a stand-in for the real packs, for working on the card alone
const FAKE_SIZES = { base: 3_000_000, "map-a": 400_000, "map-b": 400_000, "map-c": 400_000, "map-d": 400_000, "map-e": 400_000 };
const fakeBytes = (name) => glb({ [name]: Buffer.alloc(FAKE_SIZES[name], name) });
function fakeManifest() {
  return { version: 1, files: {}, text: [0, 0, 0], maps: {}, packs: Object.keys(FAKE_SIZES).map((name) => ({ name, file: `flare-${name}.glb`, size: fakeBytes(name).length })) };
}

export function realPacksReady() {
  return fs.existsSync(path.join(PACKS, "manifest.json")) && fs.existsSync(path.join(OUT, "flare.wasm"));
}

/** name -> { file, bytes() } for every pack the card can ask for. */
export function packList(fake) {
  const manifest = fake ? fakeManifest() : JSON.parse(fs.readFileSync(path.join(PACKS, "manifest.json"), "utf8"));
  const list = { engine: { file: "flare-engine.glb", bytes: () => enginePack(fake) } };
  for (const pack of manifest.packs) {
    list[pack.name] = { file: pack.file, bytes: () => (fake ? fakeBytes(pack.name) : fs.readFileSync(path.join(PACKS, pack.file))) };
  }
  return list;
}

/** A stable made-up asset id for a pack name. */
export function fakeId(name) {
  const h = crypto.createHash("sha1").update("flare:" + name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The card's files with PACKS filled in: ids = { packName: assetId }. */
export function cardFiles(ids) {
  const files = {};
  for (const name of fs.readdirSync(CARD).filter((f) => /\.tsx?$/.test(f))) files[name] = fs.readFileSync(path.join(CARD, name), "utf8");
  const table = Object.entries(ids).map(([name, id]) => `  ${JSON.stringify(name)}: "@asset:${id}",\n`).join("");
  const filled = files["index.tsx"].replace(/var PACKS = \{[\s\S]*?\n\};/, () => `var PACKS = {\n${table}};`);
  if (!filled.includes(table)) throw new Error("index.tsx has no PACKS table");
  files["index.tsx"] = filled;
  return files;
}

/** Yumina's own compiler (Sucrase plus its bundler), from its built packages/shared. */
export async function compileCard(files) {
  const { bundleTSX } = await import(pathToFileURL(path.join(YUMINA, "packages/shared/dist/card-code.js")).href);
  return bundleTSX({ files, entryFile: "index.tsx" });
}
