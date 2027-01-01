#!/usr/bin/env python3
"""Makes the pictures for the menus on phones from the ones of the game. They are smaller, and have larger things to touch.

    python3 phone_pictures.py [flare-game]

Writes to mods/fantasycore/phone/images/menus/ next to this file, where tools/pack_assets.py picks them up. The engine uses
them in place of those in images/menus/, see ModManager::phoneVersion(). Needs Pillow.
"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "..", "..", "..", "flare-game")
FROM = os.path.join(GAME, "mods", "fantasycore", "images", "menus")
TO = os.path.join(HERE, "mods", "fantasycore", "phone", "images", "menus")


def load(name):
    return Image.open(os.path.join(FROM, name + ".png")).convert("RGBA")


def save(image, name):
    path = os.path.join(TO, name + ".png")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.save(path, optimize=True)


def shorten(image, width):
    """Cuts out the middle. The two halves meet in a soft seam."""
    w, h = image.size
    left, right = (width + 1) // 2, width // 2
    soft = min(16, left // 2)
    out = Image.new("RGBA", (width, h))
    out.paste(image.crop((w - right, 0, w, h)), (left, 0))
    out.paste(image.crop((0, 0, left, h)), (0, 0))
    for i in range(soft):                                     # the last columns of the left half fade into what the right half had there
        a = image.crop((left - soft + i, 0, left - soft + i + 1, h))
        b = image.crop((w - right - soft + i, 0, w - right - soft + i + 1, h))
        out.paste(Image.blend(a, b, (i + 1) / (soft + 1)), (left - soft + i, 0))
    return out


def frame(image, width, height, border):
    """The same frame around another size. What is inside is cut off or repeated in mirror image, and not scaled."""
    w, h = image.size
    l, t, r, b = border
    out = Image.new("RGBA", (width, height))

    def strip(length, start, end):                            # pieces (source position, length, mirrored) that fill a length
        at, flip = 0, False
        while at < length:
            n = min(end - start, length - at)
            yield at, n, flip
            at, flip = at + n, not flip

    for y, n, fy in strip(height - t - b, t, h - b):
        for x, m, fx in strip(width - l - r, l, w - r):
            tile = image.crop((l, t, w - r, h - b))
            tile = tile.transpose(Image.FLIP_LEFT_RIGHT) if fx else tile
            tile = tile.transpose(Image.FLIP_TOP_BOTTOM) if fy else tile
            out.paste(tile.crop((0, 0, m, n)), (l + x, t + y))
    for x, m, fx in strip(width - l - r, l, w - r):
        for y0, y1, to in ((0, t, 0), (h - b, h, height - b)):
            edge = image.crop((l, y0, w - r, y1))
            edge = edge.transpose(Image.FLIP_LEFT_RIGHT) if fx else edge
            out.paste(edge.crop((0, 0, m, y1 - y0)), (l + x, to))
    for y, n, fy in strip(height - t - b, t, h - b):
        for x0, x1, to in ((0, l, 0), (w - r, w, width - r)):
            edge = image.crop((x0, t, x1, h - b))
            edge = edge.transpose(Image.FLIP_TOP_BOTTOM) if fy else edge
            out.paste(edge.crop((0, 0, x1 - x0, n)), (to, t + y))
    for x0, x1, tx in ((0, l, 0), (w - r, w, width - r)):
        for y0, y1, ty in ((0, t, 0), (h - b, h, height - b)):
            out.paste(image.crop((x0, y0, x1, y1)), (tx, ty))
    return out


# while playing
for bar in ("hp", "mp"):
    save(shorten(load("bar_%s_background" % bar), 340), "bar_%s_background" % bar)
    save(shorten(load("bar_" + bar), 306), "bar_" + bar)

old = load("minimap")                                         # a shade behind the name of the map, and a frame below
new = Image.new("RGBA", (176, 208))
new.paste(old.crop((0, 0, 256, 32)).resize((176, 32), Image.LANCZOS), (0, 0))
new.paste(frame(old.crop((0, 32, 256, 288)), 176, 176, (8, 8, 8, 8)), (0, 32))
save(new, "minimap")

# load a game
slot_w, slot_h = 504, 168
old = load("game_slots")
new = Image.new("RGBA", (slot_w, slot_h * 4))
for i in range(4):
    new.paste(old.crop((0, i * 288, 864, (i + 1) * 288)).resize((slot_w, slot_h), Image.LANCZOS), (0, i * slot_h))
save(new, "game_slots")
save(frame(load("game_slot_select"), slot_w, slot_h, (24, 24, 24, 24)), "game_slot_select")

# behind the menus that fill the screen
save(frame(load("frame_background"), 1440, 560, (24, 24, 24, 24)), "frame_background")
