# Unskied (Flare: Empyrean Campaign) as a Yumina card

## Goal
The real game, playable inside a Yumina card: the unmodified game rules and data from
`flare-game`, run by the real `flare-engine` compiled
to WebAssembly. Not a rewrite. Anything that differs from the desktop build is listed in README.md.

Licences: engine GPL-3.0-or-later, art/data CC-BY-SA 3.0 (see flare-game/CREDITS.txt), fonts OFL 1.1.
The card shows credits and ships the licence texts and the engine patch.

## Approaches considered
1. Real engine in WebAssembly, real data (chosen): same mechanics, animation, maps and quests by construction.
2. TypeScript rewrite: 76k lines of C++ to re-create, never truly 1:1.
3. Embed a page hosted elsewhere: not played inside Yumina, needs separate hosting.

## Sandbox facts
- Opaque-origin iframe, `connect-src 'none'`, `script-src https: 'unsafe-inline' 'unsafe-eval'`, `worker-src blob:`.
  No fetch, no IndexedDB, no localStorage.
- Bytes come in only through `api.fetchAsset("@asset:<uuid>")` (32 MB max each, asks the parent page).
- Uploadable binary types: images (20 MB), audio, and `.glb`. So packs are valid glTF-binary files:
  one JSON chunk, one BIN chunk holding concatenated files.
- No threads (not cross-origin isolated).

## Pieces
| Piece | Path | Output |
|---|---|---|
| Engine changes | `src/PlatformEmscripten.cpp` and `#ifdef __EMSCRIPTEN__` blocks | `flare.js`, `flare.wasm` |
| Runtime (plain JS) | `distribution/yumina/runtime/runtime.js` | goes in the `engine` pack |
| Asset packer | `distribution/yumina/tools/pack_assets.py` | `*.glb`, `*.ogg`, `manifest.json` |
| Card | `distribution/yumina/card/index.tsx` | the card's interface file |
| Local harness | `distribution/yumina/tools/harness/` | a page that imitates the sandbox |

## Pack format
GLB: `"glTF"`, u32 2, u32 totalLength, u32 jsonLen, `"JSON"`, json (space padded to 4), u32 binLen, `"BIN\0"`, bin (zero padded to 4).
JSON = `{"asset":{"version":"2.0","generator":"flare-yumina"},"buffers":[{"byteLength":N}]}`.
Each file inside BIN starts at a 4-byte aligned offset, relative to the start of BIN data.
A music track is uploaded as its own `.ogg` and listed as a pack with `"raw": true`.

## manifest.json
```json
{ "version": 1,
  "packs": [ {"name":"base","file":"flare-base.glb","size":123}, {"name":"music-title","file":"flare-music-title.ogg","size":1,"raw":true} ],
  "files": { "mods/fantasycore/images/x.png": [packIndex, offset, length, enc, width, height] },
  "text": [packIndex, offset, length],
  "maps": { "maps/spawn.txt": {"packs":["..."], "next":["maps/other.txt"]} } }
```
- `enc`: 0 stored bytes, 1 gzip, 2 browser-decodable image (WebP). `width`/`height` only for images: the size the engine must see.
- `text`: gzip of a JSON object `{ "mods/.../file.txt": "contents", ... }` with every text file (`.txt`, `.po`, `.pot`) of every mod
  and `flare-engine/mods` (`mods/default`, `mods/mods.txt`). Written to the in-memory filesystem before the engine starts.
- Keys keep the original path and extension (`.png`), so the game data needs no edits.

## Loading model
- Boot: `engine` pack, then `base` pack (menus, icons, Latin fonts, cursor, text), then `main()`.
- Everything in `files` exists in the engine's filesystem as an empty placeholder, so existence checks work.
- `loadImage` creates a texture of the manifest's size at once and asks the runtime for the pixels; the main loop
  holds still while images are outstanding, which is what the desktop engine's blocking load looks like.
- Sounds and music start when their bytes arrive; they never hold the loop.
- After a map loads, packs for the neighbouring maps are fetched in the background.

## Engine pack
`flare-engine.glb` is made by `tools/pack_engine.py`. Its JSON chunk has a directory,
`extras.files = { name: [offset, length] }`, with `runtime.js`, `flare.js`, `flare.wasm`, `manifest.json`,
`LICENSES.txt` and `engine.patch`. A new version of the game data or the engine changes only packs, not the card's code.

## Runtime <-> card
`runtime.js` is a function body: `new Function("host", source)(host)` returns a promise of a controller.
```ts
host = {
  canvas: HTMLCanvasElement,                          // the runtime sets its id
  engineFiles: { js: string, wasm: ArrayBuffer, manifest: object },
  loadPack(name: string): Promise<ArrayBuffer>,       // whole file as uploaded
  loadSaves(): Promise<string|null>,
  storeSaves(full: string, small: string): Promise<void>,   // opaque strings; small has no fog-of-war files
  onProgress({phase, loaded, total, label}), onError(message), onReady(),
  onBusy(isLoading: boolean),
  onTextInput(active, value, maxLength),              // touch devices: show a text field
  onFullscreen(on), onExit(restart),                  // restart: start a new engine on a new canvas
  touch: boolean, language: string
}
controller = {
  resize(), pause(), resume(), setMuted(b), flushSaves(): Promise<void>, dispose(),
  setText(value), endText(),                          // from the text field
  audioState(), startAudio(), exportSaves(), module()
}
```

## Saves
The engine writes its ordinary config and save files to an in-memory folder. Whenever it commits them, the runtime packs
the folder into one string (gzip, base64) and hands it to the card. The card keeps it in `api.storage` and in the
`flare-saves` variable (`persist: "player"`), which Yumina keeps for the account up to 64,000 characters.

Settings that depend on the device (touch controls, mouse movement, cursor) go back to the engine's defaults when a save
moves between a computer and a phone.

## Mods
All mods of both repositories are packed. `fantasycore` and `empyrean_campaign` are active, as in the desktop release;
the others can be switched on in Configuration > Mods.
