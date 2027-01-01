# Unskied: Flare: Empyrean Campaign in a Yumina card

The card is called **Unskied**. It is the Empyrean Campaign of [Flare](https://flarerpg.org) under a name of its own, made
without the Flare team. The credits in the game and in the card name Flare and its authors.

The real engine (this repository, compiled to WebAssembly) with the real game data (`flare-game`), running inside a
[Yumina](https://yumina.io) card. Rules, maps, quests, enemies, powers, items, animations and sounds are not
re-created: they are the same code and the same files as the desktop game.

[DESIGN.md](DESIGN.md) explains how it works.

## Differences from the desktop game

- **Pictures** are stored as WebP instead of PNG. Interface art and icons are stored losslessly; large animation sheets
  are slightly compressed. The pack report lists the measured difference. The largest sheets (the boss Mez and the
  minicore mod) are laid out again to fit in a browser's textures, which does not change what is drawn.
- **Loading**: a map's pictures are downloaded the first time you go there, so the first visit can take longer. Music
  starts once it has been downloaded.
- **Gamepads** do not work: Yumina does not let cards use them.
- **Saves** are kept in the browser and in the player's Yumina account. The account copy of a long game leaves out the
  fog-of-war shading of explored maps, so on another device that shading starts afresh.
- **First start** suggests the player's Yumina language instead of English.
- **Settings** that a browser decides itself are hidden: renderer, hardware surfaces, V-sync and threaded loading.
- Changing the language or the mods can restart the engine, because other fonts have to be downloaded.
- **Name**: the title screen has its own logo (`branding/`, drawn by `branding/render.mjs`). `tools/pack_assets.py` adds the
  files in `branding/mods` to the mods of the same name. To change the name, edit `branding/logo.svg` and `card/screens.tsx`.
- **Touch controls** are switched on for phones, as in the Android version, but work in another way. The hero goes to the
  place that is touched, or follows the finger, as with the mouse movement of the computer version. Round buttons at the
  lower right use the powers of the action bar on the nearest enemy, and walk up to it first if the power needs that
  (`src/MenuTouchControls.cpp`, `Avatar::getTouchFoe()` and `Avatar::approach()`).
- **Phones have menus of their own**, as those of a big screen would be too small to read and to touch. A file in
  `phone/menus/` or `phone/images/menus/` of a mod replaces the one without `phone/` there (`ModManager::phoneVersion()`).
  They are in `branding/mods/`; `branding/phone_pictures.py` makes the pictures from those of the game. Such a screen is 540
  units high instead of 960, and 64 of them are as wide as a fingertip.

## Build

Needs Emscripten 4.0.9, Python 3 with Pillow and NumPy, `cwebp`, Node.js, and `flare-game` next to this repository.

```sh
tools/build_engine.sh OUT OBJ                             # flare.js, flare.wasm
python3 tools/pack_assets.py --frame-box --out PACKS      # pictures, sounds, music, text -> *.glb, *.ogg, manifest.json
python3 tools/pack_engine.py --out OUT --packs PACKS      # runtime, engine, licences, source patch -> flare-engine.glb
```

Then upload every pack to Yumina, list the asset ids in a variable (see `tools/harness/README.md`), and
use the files in `card/` as the card's interface. `tools/harness/` runs the card on your own computer in a page that
imitates Yumina's sandbox.

## Licences

The engine and everything in this folder are GPL-3.0-or-later. The game's art and data are CC-BY-SA 3.0, by the authors
listed in `flare-game/CREDITS.txt`; the converted pictures and the logo in `branding/` are under the same licence. Fonts are under the SIL Open Font
License 1.1. The card shows the credits and offers the licence texts and the engine changes as a download.
