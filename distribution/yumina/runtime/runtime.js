// Runs the WebAssembly build of Flare inside a page that can only hand over whole asset packs.
// This file is a function body: new Function("host", source)(host) returns a promise of a controller.
// The contract with the page is in ../DESIGN.md. Part of FLARE, GPL-3.0-or-later.

const SAVE_ROOT = "/flare_data";
const IDLE_PREFETCH_DELAY = 1500;
const manifest = host.engineFiles.manifest;
const canvas = host.canvas;
canvas.id = "canvas";

let M = null;            // the Emscripten module
let disposed = false;
let paused = false;
let running = false;

// ---------------------------------------------------------------- packs

const packNames = manifest.packs.map((p) => p.name);
const packLoads = new Map(); // name -> Promise<Blob-like {slice}>

function parsePack(pack, bytes) {
  if (pack.raw) return new Blob([bytes]);
  const head = new DataView(bytes);
  if (head.getUint32(0, true) !== 0x46546c67) throw new Error("Pack " + pack.name + " is damaged");
  const jsonLength = head.getUint32(12, true);
  const start = 20 + jsonLength + 8;
  return new Blob([bytes]).slice(start, start + head.getUint32(20 + jsonLength, true));
}

function openPack(index) {
  const pack = manifest.packs[index];
  let load = packLoads.get(pack.name);
  if (!load) {
    load = Promise.resolve(host.loadPack(pack.name)).then((bytes) => parsePack(pack, bytes));
    load.catch(() => packLoads.delete(pack.name));
    packLoads.set(pack.name, load);
  }
  return load;
}

async function gunzip(blob) {
  return new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

// Paths from the engine look like "./mods/a/b.png"
const keyOf = (path) => path.replace(/^\.?\/+/, "").replace(/\/{2,}/g, "/");

async function readFile(key) {
  const entry = manifest.files[key];
  if (!entry) throw new Error("Not in any pack: " + key);
  const [index, offset, length, enc] = entry;
  const pack = await openPack(index);
  const blob = manifest.packs[index].raw && !length ? pack : pack.slice(offset, offset + length);
  return enc === 1 ? new Blob([await gunzip(blob)]) : blob;
}

// ---------------------------------------------------------------- images

const images = new Map(); // request id -> { bitmap }
let busy = false;
let busyTimer = 0;

function updateBusy() {
  const now = images.size > 0;
  if (now === busy) return;
  busy = now;
  clearTimeout(busyTimer);
  // short waits are not worth a spinner
  if (busy) busyTimer = setTimeout(() => host.onBusy && host.onBusy(true), 250);
  else if (host.onBusy) host.onBusy(false);
}

async function decodeImage(blob) {
  // straight alpha and untouched colours: exactly the numbers in the file
  try {
    return await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  } catch (e) {
    return await createImageBitmap(blob);
  }
}

async function loadImage(id, path) {
  const key = keyOf(path);
  for (let attempt = 0; ; attempt++) {
    try {
      const bitmap = await decodeImage(new Blob([await readFile(key)], { type: "image/webp" }));
      if (disposed || !images.has(id)) { bitmap.close(); return; }
      images.get(id).bitmap = bitmap;
      M._web_image_ready(id);
      break;
    } catch (e) {
      if (disposed || !images.has(id)) return;
      if (attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
      // carry on without the picture rather than freezing the game
      console.error("Flare: image failed", key, e);
      if (host.onError) host.onError("Could not load " + key + ": " + (e && e.message ? e.message : e));
      M._web_image_ready(id);
      break;
    }
  }
  images.delete(id);
  updateBusy();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- sounds and music

const placeholders = new Set(); // keys that exist only as empty files
const fileLoads = new Map();

function withString(text, call) {
  const size = text.length * 4 + 1;
  const pointer = M._malloc(size);
  const bytes = new TextEncoder().encode(text);
  new Uint8Array(M.HEAPU8.buffer).set(bytes, pointer);
  new Uint8Array(M.HEAPU8.buffer)[pointer + bytes.length] = 0;
  try { return call(pointer); } finally { M._free(pointer); }
}

function fetchToDisk(key) {
  let load = fileLoads.get(key);
  if (!load) {
    load = readFile(key).then((blob) => blob.arrayBuffer()).then((bytes) => {
      if (disposed) return;
      M.FS.writeFile("/" + key, new Uint8Array(bytes));
      placeholders.delete(key);
    });
    load.catch(() => fileLoads.delete(key));
    fileLoads.set(key, load);
  }
  return load;
}

// ---------------------------------------------------------------- saves

// skip: leave out the files whose path matches
async function packSaves(skip) {
  const files = {};
  const walk = (dir) => {
    for (const name of M.FS.readdir(dir)) {
      if (name === "." || name === "..") continue;
      const path = dir + "/" + name;
      if (M.FS.isDir(M.FS.stat(path).mode)) walk(path);
      else if (!/\.log$|flare_log|\/flare_lock$/.test(path) && !(skip && skip.test(path))) files[path.slice(SAVE_ROOT.length + 1)] = M.FS.readFile(path, { encoding: "utf8" });
    }
  };
  walk(SAVE_ROOT);
  const stream = new Blob([JSON.stringify(files)]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return "flare1:" + btoa(text);
}

async function unpackSaves(text) {
  if (!text || !text.startsWith("flare1:")) return {};
  const raw = atob(text.slice(7));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(await gunzip(new Blob([bytes]))));
}

let saveTimer = 0;
let saving = Promise.resolve();
let lastSaved = "";

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  saving = saving.then(async () => {
    const text = await packSaves();
    if (text === lastSaved) return;
    // Explored-map shading (fog of war) is most of a long game's save. The second copy, for storage that is short on
    // space, goes without it: the engine starts that shading afresh.
    await host.storeSaves(text, text.length > 20000 ? await packSaves(/\/fow\/[^/]*$/) : text);
    lastSaved = text;
  }).catch((e) => console.error("Flare: saving failed", e));
  return saving;
}

// ---------------------------------------------------------------- what the engine calls (src/WebHost.cpp)

let currentMap = "";
let prefetchTimer = 0;

const webHost = {
  touch: !!host.touch,
  imageSize(path) {
    const entry = manifest.files[keyOf(path)];
    return entry && entry.length >= 6 ? [entry[4], entry[5]] : null;
  },
  requestImage(id, path) {
    images.set(id, { bitmap: null });
    updateBusy();
    loadImage(id, path);
  },
  cancelImage(id) {
    images.delete(id);
    updateBusy();
  },
  takeImage(id) {
    const image = images.get(id);
    return image ? image.bitmap : null;
  },
  requestFile(kind, path) {
    const key = keyOf(path);
    if (!placeholders.has(key)) return false;
    fetchToDisk(key).then(() => true, (e) => { console.error("Flare: download failed", key, e); return false; }).then((ok) => {
      if (!disposed && running) withString(path, (p) => M._web_file_ready(kind, p, ok ? 1 : 0));
    });
    return true;
  },
  fontsMissing: () => fontsInUse().some((key) => placeholders.has(key)),
  mapLoaded(path) {
    currentMap = path;
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(prefetch, IDLE_PREFETCH_DELAY);
  },
  beginText(value, maxLength) { if (host.onTextInput) host.onTextInput(true, value, maxLength); },
  windowOpen(on) { if (host.onWindow) host.onWindow(on); },
  setFullscreen(on) { if (host.onFullscreen) host.onFullscreen(on); },
  commit() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  },
  exited(restart) {
    running = false;
    saveNow().then(() => { if (!disposed && host.onExit) host.onExit(restart); });
  },
};

// Download what the neighbouring maps need while the player is busy on this one.
async function prefetch() {
  const names = [];
  const add = (map) => {
    const info = manifest.maps && manifest.maps[map];
    if (info) for (const name of info.packs) if (!names.includes(name)) names.push(name);
    return info ? info.next || [] : [];
  };
  const started = currentMap;
  for (const next of add(started)) add(next);
  for (const name of names) {
    if (disposed || currentMap !== started) return;
    const index = packNames.indexOf(name);
    if (index >= 0 && !packLoads.has(name)) await openPack(index).catch(() => {});
  }
}

// ---------------------------------------------------------------- start

function progress(phase, loaded, total, label) {
  if (host.onProgress) host.onProgress({ phase, loaded, total, label });
}

function makeDirs(path) {
  let dir = "";
  for (const part of path.split("/").slice(1, -1)) {
    dir += "/" + part;
    if (!M.FS.analyzePath(dir).exists) M.FS.mkdir(dir);
  }
}

async function start() {
  progress("data", 0, 1, "Game data");
  const textEntry = manifest.text;
  const [savedText, text] = await Promise.all([
    Promise.resolve(host.loadSaves()).catch(() => null),
    openPack(textEntry[0]).then((pack) => gunzip(pack.slice(textEntry[1], textEntry[1] + textEntry[2]))).then((bytes) => JSON.parse(new TextDecoder().decode(bytes))),
  ]);
  const saves = await unpackSaves(savedText).catch((e) => { console.error("Flare: the save could not be read", e); return {}; });
  lastSaved = savedText || "";

  progress("engine", 0, 1, "Starting the engine");
  const createFlare = new Function(host.engineFiles.js + "\nreturn createFlare;")();
  let aborted = null;
  M = await createFlare({
    canvas,
    webHost,
    print: (line) => console.log(line),
    printErr: (line) => console.warn(line),
    onAbort: (reason) => { aborted = reason; running = false; if (host.onError) host.onError("The engine stopped: " + reason); },
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(host.engineFiles.wasm, imports).then((result) => done(result.instance, result.module), (e) => { aborted = e; if (host.onError) host.onError("WebAssembly could not start: " + e.message); });
      return {};
    },
  });
  if (aborted) throw new Error(String(aborted));

  for (const key in text) {
    makeDirs("/" + key);
    M.FS.writeFile("/" + key, text[key]);
  }
  for (const key in manifest.files) {
    makeDirs("/" + key);
    M.FS.writeFile("/" + key, "");
    placeholders.add(key);
  }
  for (const path of ["config", "userdata/mods", "userdata/saves"]) makeDirs(SAVE_ROOT + "/" + path + "/x");
  for (const path in saves) {
    makeDirs(SAVE_ROOT + "/" + path);
    M.FS.writeFile(SAVE_ROOT + "/" + path, saves[path]);
  }

  prepareSettings();
  const fonts = fontsInUse();
  let loaded = 0;
  progress("fonts", 0, fonts.length, "Fonts");
  await Promise.all(fonts.map((key) => fetchToDisk(key).then(() => progress("fonts", ++loaded, fonts.length, "Fonts"))));

  // Sound effects arrive behind the title screen.
  for (const pack of manifest.packs) if (/^sfx/.test(pack.name)) openPack(packNames.indexOf(pack.name)).catch(() => {});

  if (disposed) return;
  running = true;
  try {
    M.callMain([]);
  } catch (e) {
    if (e !== "unwind" && !(e && e.name === "ExitStatus")) throw e;
  }
  canvas.addEventListener("webglcontextlost", onContextLost);
  await firstFrame();
  if (host.onReady) host.onReady();
}

const readText = (path) => (M.FS.analyzePath(path).exists ? M.FS.readFile(path, { encoding: "utf8" }) : "");

// Saves travel between computers and phones. The controls that suit one don't suit the other, so they go back to
// the engine's defaults (Settings::loadMobileDefaults) when the kind of device changes.
function prepareSettings() {
  const path = SAVE_ROOT + "/config/settings.txt", devicePath = SAVE_ROOT + "/config/web_device.txt";
  const device = host.touch ? "touch" : "mouse";
  const changed = { fullscreen: 0 }; // full screen needs a click, so it never starts by itself
  const settings = readText(path);
  if (!/^language=/m.test(settings)) changed.language = pickLanguage();
  if ((readText(devicePath) || "mouse") !== device) {
    const touch = host.touch ? 1 : 0;
    Object.assign(changed, { touch_controls: touch, dpi_scaling: touch, hardware_cursor: touch });
    if (touch) Object.assign(changed, { mouse_move: 0, no_mouse: 0, enable_joystick: 0 });
  }
  const lines = settings.split("\n").filter((line) => !(line.split("=")[0] in changed));
  for (const name in changed) lines.push(name + "=" + changed[name]);
  M.FS.writeFile(path, lines.join("\n") + "\n");
  M.FS.writeFile(devicePath, device);
}

// The player's Yumina language, if the game has it. English players get the game's own language question.
function pickLanguage() {
  const wanted = String(host.language || "en").replace("-", "_");
  const codes = readText("/mods/default/engine/languages.txt").split(/\r?\n/).map((line) => line.split("=")[0].trim()).filter((code) => /^\w+$/.test(code));
  return codes.find((c) => c.toLowerCase() === wanted.toLowerCase()) || codes.find((c) => c.split("_")[0] === wanted.split("_")[0].toLowerCase()) || "en";
}

// The font files that the saved language and mods use. The engine opens them while it starts, so they have to be
// on its disk before that.
function fontsInUse() {
  const language = (/^language=(\w+)/m.exec(readText(SAVE_ROOT + "/config/settings.txt")) || [0, "en"])[1];
  const mods = (readText(SAVE_ROOT + "/config/mods.txt") || readText("/mods/mods.txt")).split(/\r?\n/).map((line) => line.trim());
  const found = new Set();
  for (const mod of ["default", ...mods]) {
    for (const block of readText("/mods/" + mod + "/engine/font_settings.txt").split("[font]")) {
      const styles = {};
      for (const match of block.matchAll(/^style=([^,\s]+),([^,\s]+)/gm)) styles[match[1]] = match[2];
      for (const file of [styles[language], styles.default]) if (file) found.add(file);
    }
  }
  return Object.keys(manifest.files).filter((key) => key.includes("/fonts/") && found.has(key.split("/").pop()));
}

function firstFrame() {
  return new Promise((resolve) => {
    const check = () => {
      if (disposed || !running || images.size === 0) resolve();
      else setTimeout(check, 50);
    };
    setTimeout(check, 100);
  });
}

function onContextLost(event) {
  event.preventDefault();
  // the engine cannot rebuild its textures, so keep the save and start over
  saveGame();
  running = false;
  saveNow().then(() => { if (!disposed && host.onExit) host.onExit(true); });
}

function saveGame() {
  if (!M || !running) return;
  try { M._web_save_game(); } catch (e) { console.error("Flare: could not save", e); }
}

// ---------------------------------------------------------------- controller

const audio = () => (M && M.SDL2 && M.SDL2.audioContext) || null;

const controller = {
  resize() {
    // SDL follows the canvas' CSS size on window resize events
    if (running) window.dispatchEvent(new Event("resize"));
  },
  pause() {
    if (paused || !running) return;
    paused = true;
    saveGame();
    M._web_pause(1);
    if (audio()) audio().suspend();
    saveNow();
  },
  resume() {
    if (!paused) return;
    paused = false;
    if (!running) return;
    M._web_pause(0);
    if (audio()) audio().resume();
  },
  setMuted(muted) {
    const context = audio();
    if (!context) return;
    if (muted) context.suspend(); else context.resume();
  },
  audioState: () => (audio() ? audio().state : "none"),
  startAudio: () => (audio() ? audio().resume() : Promise.resolve()),
  setText(value) { if (running) withString(value, (p) => M._web_set_text(p)); },
  endText() { if (running) M._web_end_text(); },
  flushSaves() { saveGame(); return saveNow(); },
  exportSaves: () => packSaves(),
  dispose() {
    if (disposed) return;
    if (running) { saveGame(); saveNow(); }
    disposed = true;
    running = false;
    clearTimeout(saveTimer);
    clearTimeout(prefetchTimer);
    clearTimeout(busyTimer);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    try { M && M._web_pause(1); } catch (e) { /* already stopped */ }
    const context = audio();
    if (context) context.close().catch(() => {});
  },
  module: () => M,
};

return start().then(() => controller);
