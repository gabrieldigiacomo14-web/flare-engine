/* Downloads and saved games. No interface code here. */
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/* Returns load(name): three downloads at a time, one per name. Yumina gives up waiting after 30 seconds while the
   browser goes on downloading into its cache, so "timed out" is asked again many times, other failures twice.
   The variable FILES lists the files: { name: "@asset:id" }. Yumina downloads every file that is named in a card's code
   as soon as the card opens, and this game must only download what the player's map needs. A chat keeps the values it
   was started with, so a new list gets a new id: then older chats get the new files as well. */
var FILES = "game-files-5";
export function packLoader(getApi) {
  var loads = {}, free = 3, queue = [];
  async function turn(work) {
    if (free) free--; else await new Promise((go) => queue.push(go));
    try { return await work(); } finally { if (queue.length) queue.shift()(); else free++; }
  }
  async function download(name) {
    var file = (getApi().variables[FILES] || {})[name];
    var tries = 3, patience = 20, answer = { error: "not part of this card" };
    while (file && tries && patience) {
      answer = await turn(() => getApi().fetchAsset(file)).catch((e) => ({ error: String(e) }));
      if (answer.ok) return answer.bytes;
      if (/timed out/.test(answer.error)) patience--;
      else if (--tries) await wait(tries === 2 ? 1500 : 5000);
    }
    throw new Error('"' + name + '" could not be downloaded (' + answer.error + ").");
  }
  return function load(name) {
    if (!loads[name]) {
      loads[name] = download(name);
      var forget = () => { delete loads[name]; };
      // the engine and the base pack are needed again when the game restarts itself
      loads[name].then(name === "engine" || name === "base" ? null : forget, forget);
    }
    return loads[name];
  };
}

/* The engine pack is a GLB file: a JSON chunk that lists the files, then one binary chunk that holds them. */
export function openEngine(buffer) {
  var head = new DataView(buffer); // "glTF", version, size, then the JSON chunk's size
  if (buffer.byteLength < 28 || head.getUint32(0, true) !== 0x46546c67 || head.getUint32(8, true) > buffer.byteLength) throw new Error("The engine file is damaged.");
  var length = head.getUint32(12, true), read = (bytes) => new TextDecoder().decode(bytes);
  var files = JSON.parse(read(new Uint8Array(buffer, 20, length))).extras.files;
  var bytes = (name) => buffer.slice(28 + length + files[name][0], 28 + length + files[name][0] + files[name][1]);
  var text = (name) => read(bytes(name));
  return { size: buffer.byteLength, text: text, files: { js: text("flare.js"), wasm: bytes("flare.wasm"), manifest: JSON.parse(text("manifest.json")) } };
}

/* Saved games: one string, kept twice. api.storage is this browser; the "flare-saves" variable follows the player to
   other devices and new chats, but Yumina drops it above 64,000 characters, so a long game goes there without the
   shading of explored maps ("small"). The newer copy wins, and this browser's when both are equally new. */
var KEY = "flare-saves", ACCOUNT_LIMIT = 58000, ACCOUNT_EVERY = 10000;

export function saveKeeper(getApi, say) {
  var latest = null, smaller = "", timer = 0, sentAt = 0, unsent = false, localOk = true;
  var signedIn = () => getApi().mode === "session" && !getApi().readOnly && getApi().capabilities.canPersistSession;
  function flush() { // the account copy, at most every ten seconds
    clearTimeout(timer);
    timer = 0;
    if (!unsent) return;
    unsent = false;
    sentAt = Date.now();
    if (!signedIn()) return say(localOk ? "Progress is kept in this browser." : "Progress cannot be kept here.");
    var copy = [latest, smaller && { v: 1, t: latest.t, data: smaller, small: true }].find((c) => c && JSON.stringify(c).length <= ACCOUNT_LIMIT);
    // if even that is too large, leave the last copy that fitted and mark it as out of date
    getApi().setVariable(KEY, copy || Object.assign({}, getApi().variables[KEY], { skipped: latest.t }));
    say(!copy ? "Progress is kept in this browser only: it has grown too large for your account."
      : "Progress is kept in your Yumina account" + (localOk ? " and in this browser." : ".") + (copy.small ? " On another device, explored maps start dark again." : ""));
  }
  async function load() {
    var local = null, cloud = getApi().variables[KEY];
    for (var tries = 0; tries < 3; tries++) {
      try { local = JSON.parse(await getApi().storage.get(KEY)); break; } catch (e) { await wait(300); }
    }
    [local, cloud].forEach((copy) => { if (copy && typeof copy.data === "string" && (!latest || copy.t > latest.t)) latest = copy; });
    // Yumina cuts a toast after about 45 characters
    if (cloud && cloud.skipped > (latest ? latest.t : 0)) getApi().showToast("Newer progress is in your other browser.");
    if (latest && latest.small) getApi().showToast("Explored maps start dark on this device.");
    return latest && latest.data;
  }
  async function store(data, small) {
    if (latest && latest.data === data) return;
    smaller = small || "";
    latest = { v: 1, t: Math.max(Date.now(), latest ? latest.t + 1 : 0), data: data };
    unsent = true;
    if (!timer) timer = setTimeout(flush, Math.max(500, sentAt + ACCOUNT_EVERY - Date.now()));
    try { await getApi().storage.set(KEY, JSON.stringify(latest)); localOk = true; } catch (e) {
      if (localOk && !signedIn()) getApi().showToast("This browser does not keep your progress.", "error");
      localOk = false;
    }
  }
  return { flush: flush, load: load, store: store, latest: () => latest };
}
