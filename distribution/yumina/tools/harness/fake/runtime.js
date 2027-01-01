// A stand-in for distribution/yumina/runtime/runtime.js: draws on the canvas, checks what the card hands over and
// uses every part of the contract in DESIGN.md. Keys: X exit, L restart (as a language change does), T text field,
// B busy for a second, E an error, 1-3 load a pack, S save, Z a save whose map shading is too large for
// the account, Y one that is too large without it as well.
// What it saw is in window.fakeFlare.

const seen = (window.fakeFlare = { ready: false, sizes: [], keys: [], mouse: [], pauses: 0, resumes: 0, mutes: [], texts: [], packs: {}, disposed: 0, runs: (window.fakeFlare?.runs || 0) + 1, frames: 0, saves: null, problems: [] });
const check = (ok, what) => { if (!ok) { seen.problems.push(what); console.error("host contract: " + what); } };

check(host.canvas instanceof HTMLCanvasElement && host.canvas.isConnected, "canvas is on the page");
check(typeof host.engineFiles.js === "string", "engineFiles.js is a string");
check(host.engineFiles.wasm instanceof ArrayBuffer, "engineFiles.wasm is an ArrayBuffer");
check(WebAssembly.validate(host.engineFiles.wasm), "engineFiles.wasm is WebAssembly");
check(Array.isArray(host.engineFiles.manifest.packs), "manifest has packs");
check(typeof host.touch === "boolean" && typeof host.language === "string", "touch and language");
for (const name of ["loadPack", "loadSaves", "storeSaves", "onProgress", "onError", "onReady", "onBusy", "onTextInput", "onExit", "onFullscreen"]) check(typeof host[name] === "function", name + " is a function");

const canvas = host.canvas;
canvas.id = "canvas";
canvas.style.width = "300px"; // the real one does this too; the card's CSS has to win
const draw = canvas.getContext("2d");
const audio = new AudioContext();
let paused = false, over = false, held = new Set(), at = { x: 0, y: 0 }, typed = "", save = { count: 0 }, shading = 0, rest = 0;

async function pack(name) {
  const bytes = await host.loadPack(name);
  const entry = host.engineFiles.manifest.packs.find((p) => p.name === name);
  check(bytes.byteLength === entry.size, name + " is complete");
  seen.packs[name] = bytes.byteLength;
}
const store = () => host.storeSaves("fake:" + JSON.stringify({ ...save, shading: "x".repeat(shading), rest: "y".repeat(rest) }), "fake:" + JSON.stringify({ ...save, rest: "y".repeat(rest) }));

const onKey = (e) => {
  if (e.type === "keydown" && !e.repeat) seen.keys.push(e.code);
  if (e.type === "keyup") { seen.keys.push("-" + e.code); held.delete(e.code); return; }
  held.add(e.code);
  if (paused) check(false, "a key arrived while paused: " + e.code);
  const act = {
    KeyX: () => { dispose(); host.onExit(false); },
    KeyL: () => host.onExit(true),
    KeyT: () => host.onTextInput(true, "Hero", 12),
    KeyB: () => { host.onBusy(true); setTimeout(() => host.onBusy(false), 2500); },
    KeyE: () => host.onError("Could not load mods/fantasycore/images/menus/logo.png: http-404"),
    KeyS: () => { save.count++; store(); },
    KeyZ: () => { save.count++; shading = 70000; store(); },
    KeyY: () => { save.count++; rest = 70000; store(); },
    Digit1: () => pack("map-a"), Digit2: () => Promise.all([pack("map-b"), pack("map-b")]), Digit3: () => Promise.all(["map-a", "map-b", "map-c", "map-d", "map-e"].map(pack)),
  }[e.code];
  if (act) act();
};
const onMouse = (e) => {
  e.preventDefault(); // as SDL does; the card has to take the keyboard itself
  const r = canvas.getBoundingClientRect(); at = { x: e.clientX - r.left, y: e.clientY - r.top }; if (e.type === "mousedown") seen.mouse.push([e.button, Math.round(at.x), Math.round(at.y)]); };
window.addEventListener("keydown", onKey);
window.addEventListener("keyup", onKey);
for (const type of ["mousemove", "mousedown"]) canvas.addEventListener(type, onMouse);

function frame() {
  if (over) return;
  requestAnimationFrame(frame);
  if (paused) return;
  seen.frames++;
  const w = canvas.width, h = canvas.height;
  draw.fillStyle = "#26331f"; draw.fillRect(0, 0, w, h);
  draw.strokeStyle = "#3c4f31";
  for (let i = -h; i < w; i += 64) { draw.beginPath(); draw.moveTo(i, 0); draw.lineTo(i + h, h); draw.moveTo(i + h, 0); draw.lineTo(i, h); draw.stroke(); }
  draw.fillStyle = "#b33"; draw.fillRect(8, 8, w * 0.3, 14); draw.fillStyle = "#36c"; draw.fillRect(8, 28, w * 0.3, 14);
  draw.fillStyle = "#222"; draw.fillRect(w * 0.85, 0, w * 0.15, w * 0.15); draw.fillRect(0, h - 40, w, 40);
  draw.fillStyle = "#fff"; draw.font = "14px monospace";
  draw.fillText(`run ${seen.runs}  ${w}x${h}  saves ${save.count}  audio ${audio.state}  keys ${[...held].join(" ")}  ${typed}`, 12, h / 2);
  draw.beginPath(); draw.arc(at.x, at.y, 9, 0, 7); draw.fill();
}
function dispose() {
  over = true; seen.disposed++;
  window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKey);
  audio.close().catch(() => {});
}

return (async () => {
  const text = await host.loadSaves();
  if (text) { check(text.startsWith("fake:"), "the save comes back as it was"); const kept = JSON.parse(text.slice(5)); save = { count: kept.count }; shading = (kept.shading || "").length; rest = (kept.rest || "").length; }
  seen.saves = save.count;
  seen.shading = shading;
  host.onProgress({ phase: "data", loaded: 0, total: 1, label: "Game data" });
  await pack("base");
  for (let i = 1; i <= 5; i++) { host.onProgress({ phase: "fonts", loaded: i, total: 5, label: "Fonts" }); await new Promise((r) => setTimeout(r, 120)); }
  requestAnimationFrame(frame);
  seen.ready = true;
  host.onReady();
  return {
    resize(w, h) { check(w > 0 && h > 0, "resize gets a size"); canvas.width = w; canvas.height = h; seen.sizes.push([w, h]); },
    pause() { check(!paused, "pause only when running"); paused = true; seen.pauses++; audio.suspend(); },
    resume() { check(paused, "resume only when paused"); paused = false; seen.resumes++; audio.resume(); },
    setMuted(on) { seen.mutes.push(on); if (on) audio.suspend(); else audio.resume(); },
    setText(value) { typed = value; seen.texts.push(value); },
    endText() { seen.texts.push("(done)"); },
    async flushSaves() { await new Promise((r) => setTimeout(r, 30)); if (save.count) await store(); },
    dispose,
  };
})();
