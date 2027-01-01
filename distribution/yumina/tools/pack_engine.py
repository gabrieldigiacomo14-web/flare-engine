#!/usr/bin/env python3
"""Puts the built engine, the runtime, the manifest, the licences and the source patch in one pack (flare-engine.glb).

Usage: pack_engine.py [--out /opt/build/out] [--packs /opt/build/packs] [--base <git revision of the unmodified engine>]
"""
import argparse, json, pathlib, struct, subprocess

HERE = pathlib.Path(__file__).resolve()
ENGINE = HERE.parents[3]
GAME = ENGINE.parent / "flare-game"

INTRO = """Unskied: the game Flare: Empyrean Campaign under a new name, running on the FLARE engine in your browser.

Homepage:      https://flarerpg.org
Game source:   https://github.com/flareteam/flare-game
Engine source: https://github.com/flareteam/flare-engine (revision {base})

Flare: Empyrean Campaign is Copyright (c) 2010-2013 Clint Bellanger. Contributors retain copyrights to their original
contributions. This is an unofficial port; the Flare team did not make it and does not endorse it.

Engine: GNU General Public License, version 3 or later. This build changes the engine so it can run inside a web page.
The changes are in engine.patch, which applies to the revision above; together they are the complete source.
Art, sound, music and data: Creative Commons Attribution-ShareAlike 3.0. The pictures were re-encoded as WebP, and the
largest animation sheets were repacked without changing any frame. The logo on the title screen is new, under the same
licence; the pictures of the movement stick are part of the engine.
Fonts: SIL Open Font License 1.1.
"""


def read(path):
    return pathlib.Path(path).read_text(encoding="utf-8", errors="replace")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/opt/build/out", type=pathlib.Path)
    ap.add_argument("--packs", default="/opt/build/packs", type=pathlib.Path)
    ap.add_argument("--base", default="1969bae")
    a = ap.parse_args()

    def git(*args):
        return subprocess.run(["git", "-C", str(ENGINE), *args], check=True, capture_output=True).stdout

    base = git("rev-parse", a.base).decode().strip()
    # new files have to be known to git to show up in the patch
    git("add", "--intent-to-add", "src", "distribution/yumina")
    patch = git("diff", base, "--", "src", "distribution/yumina")
    licences = "\n\n".join([
        INTRO.format(base=base),
        "=" * 20 + " CREDITS: Flare: Empyrean Campaign " + "=" * 20 + "\n\n" + read(GAME / "CREDITS.txt"),
        "=" * 20 + " CREDITS: FLARE engine " + "=" * 20 + "\n\n" + read(ENGINE / "CREDITS.engine.txt"),
        "=" * 20 + " Art and data: CC BY-SA 3.0 " + "=" * 20 + "\n\n" + read(GAME / "LICENSE.txt"),
        "=" * 20 + " Engine: GPL v3 " + "=" * 20 + "\n\n" + read(ENGINE / "COPYING"),
    ]).encode()

    files = {
        "runtime.js": (HERE.parents[1] / "runtime/runtime.js").read_bytes(),
        "flare.js": (a.out / "flare.js").read_bytes(),
        "flare.wasm": (a.out / "flare.wasm").read_bytes(),
        "manifest.json": (a.packs / "manifest.json").read_bytes(),
        "LICENSES.txt": licences,
        "engine.patch": patch,
    }
    blob, where = bytearray(), {}
    for name, data in files.items():
        where[name] = [len(blob), len(data)]
        blob += data + b"\0" * (-len(data) % 4)
    head = json.dumps({"asset": {"version": "2.0", "generator": "flare-yumina"}, "buffers": [{"byteLength": len(blob)}],
                       "extras": {"files": where}}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    body = struct.pack("<I4s", len(head), b"JSON") + head + struct.pack("<I4s", len(blob), b"BIN\0") + blob
    target = a.out / "flare-engine.glb"
    target.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)
    print(target, target.stat().st_size, {k: v[1] for k, v in where.items()})


if __name__ == "__main__":
    main()
