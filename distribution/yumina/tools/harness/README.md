# Trying the card on your own computer

Needs Node.js 22, a built checkout of [yumina-oss](https://github.com/lovetimo0421/yumina-oss) and, for `shot.mjs`, Playwright
installed globally with its Chromium. Nothing here is part of the card.

| Variable | Default | Holds |
|---|---|---|
| `YUMINA_DIR` | `/opt/build/yumina` | the built yumina-oss checkout (`pnpm install && pnpm build`) |
| `FLARE_PACKS` | `/opt/build/packs` | `manifest.json` and the packs from `tools/pack_assets.py` |
| `FLARE_OUT` | `/opt/build/out` | `flare.js`, `flare.wasm`, `flare-engine.glb` |

The engine pack is put together on every request from the newest `runtime.js`, `flare.js`, `flare.wasm` and
`manifest.json`, so a rebuild needs only a reload. Licences and source patch come from the last `flare-engine.glb`.

## The light harness

```sh
node distribution/yumina/tools/harness/serve.mjs 8137      # then open http://127.0.0.1:8137/
```

`parent.html` plays Yumina's page and `frame.jsx` its sandbox: the same iframe rights, the same content policy (read from
Yumina's source), the same compiler, the same stylesheet, and the parts of `useYumina()` the card uses. React runs in
development mode with StrictMode, so every effect runs twice. Options go in the address, for example `/?fake&fresh`:

| Option | Does |
|---|---|
| `fake` | a stand-in engine (`fake/runtime.js`) that checks the contract in DESIGN.md; automatic while there are no packs |
| `fresh`, `new` | forget every save first; start a new chat |
| `kbps=8000`, `fail=base:2&run=1` | slow downloads; the first two requests for `base` fail (change `run` to count afresh) |
| `quota`, `guest`, `stay` | browser storage refuses; not signed in; "Back to Yumina" does nothing |
| `lang=de`, `strict=0` | the player's language; no StrictMode |

## Driving it

```sh
node distribution/yumina/tools/harness/shot.mjs --url "http://127.0.0.1:8137/?fresh" --out shots \
  --steps '[{"waitFor":".fl-go"},{"click":".fl-go"},{"waitFor":".fl-corner"},{"wait":1500},{"shot":"title"}]'
```

`--steps` is JSON or a file. Steps: `wait` ms, `waitFor` selector, `until` code, `move`, `click`, `rightclick`, `tap`, `touch` [[x, y, finger], ...] (all fingers that are down now),
`mousedown`, `mouseup`, `down`, `up`, `press`, `type`, `files` [selector, file], `eval` code in the card, `host` code in the
page around it, `clickhost` text, `size` [w, h], `reload`, `goto`, `shot` name. A target is `[x, y]` inside the card or a
selector. Options: `--size 1280x720`, `--mobile` (touch, 375x667), `--sound` (sound needs no click), `--patience` seconds,
`--profile DIR` (keep saves between runs), `--sign-in` (a local Yumina), `--verbose`. Errors and warnings of the page are
printed, and everything goes to `log.txt` beside the pictures. The exit code is 1 when a step failed.

## The real thing

```sh
# 1. Yumina, with the address of step 2 as its own. Single-user mode, no login, its own data folder.
cd /opt/build/yumina && U=https://127.0.0.1:3443
PORT=3977 YUMINA_DATA_DIR=/opt/build/yumina-data APP_URL=$U BETTER_AUTH_URL=$U PUBLIC_ORIGIN=$U node scripts/start.mjs
# 2. https in front of it: Yumina's sandbox policy admits scripts over https only, so over http no card interface starts
node distribution/yumina/tools/harness/https.mjs 3443 http://127.0.0.1:3977
# 3. upload the packs, make the world and a chat, print their ids (--world ID: replace the code and the engine only)
node distribution/yumina/tools/harness/yumina.mjs http://127.0.0.1:3977
# 4. look (a browser warns once about the home-made certificate)
node distribution/yumina/tools/harness/shot.mjs --url https://127.0.0.1:3443/app/chat/SESSION --sign-in --profile /tmp/y --steps steps.json
```

The first visit asks how to open the world: add `{"wait":5000},{"clickhost":"Windowed"}` before the other steps.

What the world needs besides the card's files (`schema()` in `yumina.mjs`):

- The variable `game-files-5`: `type: "json"`, `aiAccess: "none"`, and as its default value the uploaded files by pack name,
  `{"engine": "@asset:…", "base": "@asset:…", …}`. They are not in the code because Yumina downloads every file named there
  as soon as the page opens. A chat keeps the list it was started with, so give a changed list a new id, here and in
  `card/packs.tsx`.
- The variable `flare-saves`: `type: "json"`, `defaultValue: {}`, `persist: "player"`, `aiAccess: "none"`.
