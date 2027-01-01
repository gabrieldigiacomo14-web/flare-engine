#!/usr/bin/env python3
"""Makes the pictures for the menus on phones from the ones of the game. They are smaller, and have larger things to touch.

    python3 phone_pictures.py [flare-game]

Writes to mods/fantasycore/phone/images/menus/ next to this file, where tools/pack_assets.py picks them up. The engine uses
them in place of those in images/menus/, see ModManager::phoneVersion(). Needs Pillow.
"""
import os
import sys

from PIL import Image, ImageDraw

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


def shorten(image, width, soft=16):
    """Cuts out the middle. The two halves meet in a soft seam."""
    w, h = image.size
    left, right = (width + 1) // 2, width // 2
    soft = min(soft, left // 2)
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

# the windows. All of them fill the smallest screen, and have the same side on the right: the button to close it, then
# tabs or what belongs to the whole window
W, H = 960, 540
GOLD = (100, 74, 42, 255)
stone = load("character").crop((0, 332, 640, 832))            # a part without anything on it, except the frame at the sides and below
stone.paste(stone.crop((4, 400, 636, 440)).transpose(Image.FLIP_TOP_BOTTOM), (4, 440))
dark = load("powers").crop((68, 112, 572, 776))
cell = load("storage_generic").crop((64, 112, 128, 176))


def window(width=W, height=H):
    """Stone in the frame of the game's windows"""
    edge = load("character")
    out = frame(edge, width, height, (6, 6, 6, 6))
    fill = frame(stone.crop((8, 20, 632, 420)), width - 12, height - 12, (0, 0, 0, 0))
    out.paste(fill, (6, 6))
    return out


def panel(image, x, y, width, height):
    """A darker part for content, with a thin line around it"""
    draw = ImageDraw.Draw(image)
    draw.rectangle((x - 2, y - 2, x + width + 1, y + height + 1), outline=GOLD, width=2)
    image.paste(frame(dark, width, height, (0, 0, 0, 0)), (x, y))


def slots(image, x, y, columns, rows):
    draw = ImageDraw.Draw(image)
    draw.rectangle((x - 2, y - 2, x + columns * 64 + 1, y + rows * 64 + 1), outline=GOLD, width=2)
    for row in range(rows):
        for column in range(columns):
            image.paste(cell, (x + column * 64, y + row * 64))


def buttons(name, width, height, source=None, to=None):
    """The four states of a button, scaled to another height. Of the width, the middle is cut out if necessary."""
    old = load("buttons/" + (source or name))
    h = old.height // 4
    new = Image.new("RGBA", (width, height * 4))
    for i in range(4):
        state = old.crop((0, i * h, old.width, (i + 1) * h))
        state = state.resize((round(state.width * height / h), height), Image.LANCZOS)
        new.paste(shorten(state, width) if state.width > width else state, (0, i * height))
    save(new, "buttons/" + (to or name))


buttons("button_x", 80, 48)
buttons("button_sort", 80, 48)
buttons("button_side", 208, 60, source="button_default")

# tabs that are below each other have an edge on all sides
for name in ("tab_active", "tab_inactive"):
    old = load(name)
    top = old.crop((0, 0, old.width, 30))
    new = Image.new("RGBA", (old.width, 60))
    new.paste(top, (0, 0))
    new.paste(top.transpose(Image.FLIP_TOP_BOTTOM), (0, 30))
    save(new, name)

# bag: the pictures of what goes where are the ones of the game
old = load("inventory")
new = window()
slots(new, 16, 16, 11, 5)
panel(new, 728, 78, 224, 296)
for (x, y) in ((376, 136), (552, 136), (376, 224), (552, 224), (376, 312), (552, 312), (464, 72), (464, 160), (464, 248), (464, 336)):
    to = (736 + (x - 376) * 72 // 88, 86 + (y - 72) * 72 // 88)
    new.paste(old.crop((x, y, x + 64, y + 64)), (round(to[0]), round(to[1])))
save(new, "inventory")

new = window()
slots(new, 16, 14, 10, 8)
save(new, "storage_generic")

# the skill tree lies on its side: four rows of five powers
buttons("button_plus", 72, 43)
new = window()
panel(new, 16, 14, 710, 452)
draw = ImageDraw.Draw(new)
for row in range(4):
    for column in range(5):
        x, y = 28 + column * 140, 30 + row * 112
        new.paste(cell, (x, y))
        draw.rectangle((x - 2, y - 2, x + 65, y + 65), outline=GOLD, width=2)
save(new, "powers")

# the hero's values on the left, all numbers on the right
buttons("upgrade", 94, 56)
old = load("buttons/listbox_char")
save(shorten(old, 472), "buttons/listbox_char")
new = window()
panel(new, 472, 72, 472, 448)
draw = ImageDraw.Draw(new)
for row in range(4):
    draw.rectangle((134, 132 + row * 80, 217, 187 + row * 80), fill=(10, 9, 8, 255), outline=GOLD, width=2)
save(new, "character")

new = window()
panel(new, 16, 14, 704, 510)
save(new, "log")

# conversations: picture, text, and big buttons for what can be said
new = window(960, 332)
panel(new, 20, 38, 256, 256)
panel(new, 292, 50, 652, 266)
save(new, "dialog_box")
old = load("tab_inactive")
row = Image.new("RGBA", (604, 56 * 4))
for i, light in enumerate((0, -20, 36, -40)):
    state = Image.new("RGBA", (604, 56), (38 + light // 2, 33 + light // 2, 28 + light // 2, 255))
    ImageDraw.Draw(state).rectangle((0, 0, 603, 55), outline=GOLD, width=2)
    row.paste(state, (0, i * 56))
save(row, "buttons/button_topic")

# settings, and a new game
new = window()
panel(new, 12, 14, 716, 510)
save(new, "config")
save(frame(load("buttons/listbox_default"), 456, 156, (2, 2, 2, 2)), "buttons/listbox_default")
save(load("buttons/checkbox_default").resize((52, 104), Image.LANCZOS), "buttons/checkbox_default")
old = load("input")
new = Image.new("RGBA", (320, 96))
for i in range(2):
    new.paste(frame(old.crop((0, i * 32, 256, i * 32 + 32)), 320, 48, (2, 2, 2, 2)), (0, i * 48))
save(new, "input")

# questions, with one big button for each answer
green = load("modal_window")
save(frame(shorten(green, 520, 64), 520, 320, (6, 60, 6, 60)), "modal_window")
save(frame(shorten(green, 640, 64), 640, 320, (6, 60, 6, 60)), "num_picker")
save(frame(shorten(green, 416, 64), 416, 540, (6, 60, 6, 60)), "action_picker")
