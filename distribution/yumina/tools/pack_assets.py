#!/usr/bin/env python3
"""Pack the Flare: Empyrean Campaign data for the Yumina card.

Reads the mods of flare-game and flare-engine (never writes to them) and produces the packs, the
manifest and REPORT.md described in ../DESIGN.md.

    python3 pack_assets.py                     full quality, cached: a rerun takes about a minute
    python3 pack_assets.py --fast --out DIR    quick first version (lossy images, no repacking)
    python3 pack_assets.py --verify-only       read an existing set of packs back and check it

Needs Python 3.10+, Pillow, numpy and the `cwebp` tool (Debian/Ubuntu package "webp").
"""
import argparse
import collections
import concurrent.futures
import fnmatch
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
BRANDING = os.path.join(os.path.dirname(HERE), "branding")
MODS = ("default", "fantasycore", "empyrean_campaign")      # load order of the campaign, a later mod wins
EXTRA_MODS = {                                               # off unless switched on in the Mods tab -> pack
    "alpha_demo": "extras", "centered_statbars": "extras", "devlab": "extras", "gcw0_defaults": "extras",
    "minicore": "extras-minicore", "minicore_alpha": "extras-minicore"}
EXTRA_MAPS = (("fantasycore", "alpha_demo"), ("fantasycore", "alpha_demo", "devlab"))     # mods with own maps
TEXT_EXT = (".txt", ".po", ".pot")
IMAGE_EXT = (".png", ".jpg", ".jpeg")
DIRECTIONS = 8
MAX_SIDE = 4096


# ------------------------------------------------------------------------------------------------
# The mods as the engine sees them
# ------------------------------------------------------------------------------------------------

class Mods:
    """File lookup and FileParser semantics (ModManager.cpp, FileParser.cpp)."""

    def __init__(self, game, engine, order=MODS):
        self.order = order
        self.root = {m: os.path.join(engine if m in ("default", "gcw0_defaults") else game, "mods", m) for m in order}
        self.files = collections.defaultdict(dict)          # relative path -> {mod: absolute path}
        for mod in order:
            for root in (self.root[mod], os.path.join(BRANDING, "mods", mod)):     # our own title screen comes on top
                for folder, dirs, names in os.walk(root):
                    dirs.sort()
                    for name in sorted(names):
                        path = os.path.join(folder, name)
                        self.files[os.path.relpath(path, root).replace(os.sep, "/")][mod] = path
        self.overrides = {}                                  # key "mods/<mod>/<rel>" -> replaced text

    def key(self, rel, mod=None):
        return "mods/%s/%s" % (mod or self.owner(rel), rel)

    def owner(self, rel):
        """The mod ModManager::locate() picks, or None."""
        have = self.files.get(rel)
        return next((m for m in reversed(self.order) if have and m in have), None)

    def listing(self, folder):
        """ModManager::list() of a folder: relative paths of the .txt files directly inside it."""
        prefix = folder.rstrip("/") + "/"
        return sorted(r for r in self.files
                      if r.startswith(prefix) and "/" not in r[len(prefix):] and r.endswith(".txt"))

    def text(self, rel, mod):
        key = self.key(rel, mod)
        if key in self.overrides:
            return self.overrides[key]
        with open(self.files[rel][mod], "rb") as f:
            return f.read().decode("utf-8")

    def parse(self, rel, section=""):
        """Yields (new_section, section, key, value) like FileParser::next()."""
        have = [m for m in self.order if m in self.files.get(rel, {})]
        first = 0
        for i in range(len(have) - 1, -1, -1):
            lines = self.text(rel, have[i]).split("\n")
            if lines and lines[0].strip() == "APPEND":
                continue
            head = next((x.strip() for x in lines[1:] if x.strip() and not x.strip().startswith("#")), "")
            if head != "APPEND":
                first = i
                break
        new = False
        for n, mod in enumerate(have[first:]):
            new = new or n > 0
            for line in self.text(rel, mod).split("\n"):
                line = line.strip()
                if not line or line[0] == "#":
                    continue
                if line[0] == "[":
                    new, section = True, line[1:].split("]")[0]
                    continue
                if line == "APPEND":
                    continue
                if line.startswith("INCLUDE "):
                    target = line[8:]
                    if target != rel:
                        for item in self.parse(target, section):
                            section = item[1]
                            yield item
                        new = False
                    continue
                key, sep, value = line.partition("=")
                yield (new, section, key.strip() if sep else "", value.strip() if sep else "")
                new = False


def split_list(value):
    return [x.strip() for x in re.split(r"[,;]", value) if x.strip()]


def to_int(text, default=0):
    m = re.match(r"\s*[-+]?\d+", text)
    return int(m.group()) if m else default


# ------------------------------------------------------------------------------------------------
# What each map needs
# ------------------------------------------------------------------------------------------------

PATH_RE = re.compile(r"\b(?:animations|images|soundfx|music|enemies|npcs|maps|books|cutscenes|scripts|"
                     r"tilesetdefs)/[\w./-]*\w\.\w+")
POWER_LINKS = ("pre_power", "post_power", "wall_power", "expire_power", "meta_power", "spawn_power")


class Needs:
    """Walks the data from a map to every image, sound and track it can show or play."""

    def __init__(self, mods):
        self.mods = mods
        self.parsed = {}
        self.categories = collections.defaultdict(list)     # category -> [(level, enemy file)]
        for rel in mods.listing("enemies"):
            level, cats = 0, []
            for _, _, key, value in mods.parse(rel):
                if key == "level":
                    level = to_int(value)
                elif key == "categories":
                    cats = split_list(value)
            for cat in cats:
                self.categories[cat].append((level, rel))
        self.powers = collections.defaultdict(list)         # id -> [(key, value)]
        current = None
        for new, section, key, value in mods.parse("powers/powers.txt"):
            if section != "power":
                current = None
                continue
            if key == "id":
                current = to_int(value)
            elif current is not None:
                self.powers[current].append((key, value))

    def enemies(self, category, low=0, high=0):
        found = self.categories.get(category, [])
        fit = [rel for level, rel in found if low <= level <= high]
        return fit if (low or high) and fit else [rel for _, rel in found]

    def links(self, node):
        """Direct references of a node: a file path, ("power", id) or ("enemy", category, low, high)."""
        if node in self.parsed:
            return self.parsed[node]
        out = set()
        if isinstance(node, tuple) and node[0] == "enemy":
            out.update(self.enemies(*node[1:]))
        elif isinstance(node, tuple):
            for key, value in self.powers.get(node[1], ()):
                out.update(PATH_RE.findall(value))
                if key in ("spawn_type", "transform_type") and value not in ("", "untransform"):
                    out.add(("enemy", value, 0, 0))
                elif key in POWER_LINKS:
                    out.add(("power", to_int(value)))
        elif node.endswith(".txt") and node in self.mods.files:
            group = {}
            is_map = node.startswith("maps/")
            for new, section, key, value in self.mods.parse(node):
                if new and group:
                    self._group(group, out)
                    group = {}
                if key in ("intermap", "intermap_random", "power_stats", "xp_scaling", "loot",
                           "random_stock", "reward_loot", "data"):
                    continue
                if is_map and section == "tilesets":
                    continue                                 # Tiled's own sheets, unknown to the engine
                if is_map and section == "enemy" and key in ("category", "level"):
                    group[key] = value
                    continue
                if key == "spawn":
                    for name in split_list(value)[0::3]:
                        out.add(("enemy", name, 0, 0))
                elif key == "power":
                    numbers = [int(x) for x in split_list(value) if x.isdigit()]
                    out.update(("power", n) for n in numbers[:1])
                elif key == "passive_powers":
                    out.update(("power", int(x)) for x in split_list(value) if x.isdigit())
                elif key == "map" and section in ("", "map") and "halls_of_infinity" in value:
                    continue
                out.update(PATH_RE.findall(value))
            if group:
                self._group(group, out)
        self.parsed[node] = out
        return out

    def _group(self, group, out):
        levels = [to_int(x) for x in split_list(group.get("level", ""))] or [0]
        if "category" in group:
            out.add(("enemy", group["category"], levels[0], levels[-1]))

    def reach(self, start):
        """All assets (images/, soundfx/, music/) reachable from a node, and the files crossed."""
        seen, todo = {start}, [start]
        while todo:
            for item in self.links(todo.pop()):
                if item not in seen:
                    seen.add(item)
                    todo.append(item)
        return seen

    def assets(self, start):
        return {x for x in self.reach(start) if isinstance(x, str) and x in self.mods.files
                and x.split("/")[0] in ("images", "soundfx", "music")}

    def next_maps(self, start):
        """Maps the player can be sent to from this one by any event, script, chunk or dialogue."""
        out = set()
        for node in self.reach(start):
            if not (isinstance(node, str) and node.endswith(".txt") and node in self.mods.files):
                continue
            if node.startswith(("animations/", "enemies/", "books/", "cutscenes/", "tilesetdefs/")):
                continue
            for _, _, key, value in self.mods.parse(node):
                if key == "intermap":
                    out.add(split_list(value)[0])
                elif key == "intermap_random":
                    for _, _, k, v in self.mods.parse(split_list(value)[0]):
                        if k == "map":
                            out.add(split_list(v)[0])
        out.discard(start)
        return sorted(x for x in out if x in self.mods.files)

    def maps(self):
        """Every map the engine can load by name (chunks of generated maps are not maps)."""
        chunks = set()
        for rel in self.mods.files:
            if rel.startswith("maps/procgen_rules/"):
                chunks.update(x for _, _, k, v in self.mods.parse(rel) if k == "filename" for x in [v])
        out = []
        for rel in sorted(self.mods.files):
            if rel.startswith("maps/") and rel.endswith(".txt") and rel not in chunks:
                if any(s == "header" and k == "width" for _, s, k, _ in self.mods.parse(rel)):
                    out.append(rel)
        return out


# ------------------------------------------------------------------------------------------------
# Animation sheets that are too large for the browser
# ------------------------------------------------------------------------------------------------

def read_rgba(source):
    """Pixels as SDL_image would load them: RGBA, straight alpha, colour profiles ignored."""
    return np.array(Image.open(source).convert("RGBA"))


def parse_animation(mods, rel):
    """Images and explicit frames of an animation definition (AnimationSet.cpp).

    frame=index,direction,x,y,w,h,offset_x,offset_y,image: the rectangle x,y,w,h of the sheet is drawn
    with its top left corner at (position - offset). Returns ({id: image}, {(animation, index, direction):
    (image, rect, offset)}); definitions without explicit frames give an empty second part.
    """
    images, first, frames = {}, None, {}
    for _, section, key, value in mods.parse(rel):
        if not section and key == "image":
            parts = [x.strip() for x in value.split(",")]
            ident = parts[1] if len(parts) > 1 else ""
            images[ident] = parts[0]
            first = ident if first is None else first
        elif section and key == "frame":
            parts = value.split(",", 8)
            n = [to_int(x) for x in parts[:8]]
            ident = parts[8].strip() if len(parts) > 8 else ""
            image = images.get(ident, images.get(first))
            frames[(section, n[0], n[1])] = (image, tuple(n[2:6]), tuple(n[6:8]))
    return images, frames


def place(sizes, order, width, pad, rule):
    """Puts rectangles into free space (maximal rectangles), in the given order. Returns positions, height."""
    free = [(0, 0, width, 1 << 20)]
    where, height, limit = {}, 0, MAX_SIDE + pad
    for i in order:
        w, h = sizes[i][0] + pad, sizes[i][1] + pad
        best = None
        for x, y, fw, fh in free:
            if w <= fw and h <= fh:
                if rule == "low":
                    score = (y + h, x)
                elif y + h > limit:
                    score = (1 << 40, y)
                elif rule == "side":
                    score = (min(fw - w, limit - y - h), y)
                elif rule == "width":
                    score = (fw - w, y)
                else:
                    score = (fw * min(fh, limit - y) - w * h, y)
                if best is None or score < best[0]:
                    best = (score, x, y)
        if best is None:
            return None, 1 << 30
        _, x, y = best
        where[i] = (x, y)
        height = max(height, y + h)
        split = set()
        for fx, fy, fw, fh in free:
            if x >= fx + fw or x + w <= fx or y >= fy + fh or y + h <= fy:
                split.add((fx, fy, fw, fh))
                continue
            if x > fx:
                split.add((fx, fy, x - fx, fh))
            if x + w < fx + fw:
                split.add((x + w, fy, fx + fw - x - w, fh))
            if y > fy:
                split.add((fx, fy, fw, y - fy))
            if y + h < fy + fh:
                split.add((fx, y + h, fw, fy + fh - y - h))
        free = []
        for r in sorted(split, key=lambda r: (-r[2] * r[3], r)):
            if not any(r[0] >= k[0] and r[1] >= k[1] and r[0] + r[2] <= k[0] + k[2] and r[1] + r[3] <= k[1] + k[3]
                       for k in free):
                free.append(r)
    return where, height - pad


def arrange(sizes, pad, tries=1000):
    """Smallest sheet found for the rectangles: a sweep of orders and widths, then a seeded local search."""
    orders = [sorted(range(len(sizes)), key=lambda n: (key(*sizes[n]), n)) for key in (
        lambda w, h: (-max(w, h), -min(w, h)), lambda w, h: (-h, -w), lambda w, h: (-w, -h),
        lambda w, h: (-w * h, 0), lambda w, h: (-w - h, 0))]
    found = []
    for width in range(max(w for w, _ in sizes) + pad, MAX_SIDE + pad + 1, 32):
        for order in orders:
            for rule in ("low", "side", "width", "area"):
                where, height = place(sizes, order, width, pad, rule)
                if where:
                    found.append((width * height, height, width, rule, order))
    found.sort(key=lambda f: f[:4])
    start = [f for f in found if f[1] <= MAX_SIDE][:3] + [f for f in found if MAX_SIDE < f[1] <= MAX_SIDE * 1.06][:3]
    random = np.random.default_rng(1)
    best = None
    for _, height, width, rule, order in start:
        for _ in range(tries):
            trial = list(order)
            for _ in range(random.integers(1, 4)):
                i, j = (int(n) for n in random.integers(0, len(sizes), 2))
                trial.insert(j, trial.pop(i))
            where, tall = place(sizes, trial, width, pad, rule)
            if where and tall <= height:
                height, order = tall, trial
        where, height = place(sizes, order, width, pad, rule)
        used = max(where[i][0] + sizes[i][0] for i in where)
        if height <= MAX_SIDE and used <= MAX_SIDE and (best is None or used * height < best[0]):
            best = (used * height, where, used, height)
    if best is None:
        raise RuntimeError("the frames do not fit a sheet of %d px" % MAX_SIDE)
    return best[1:]


def repack_sheet(pixels, rects, pad=1):
    """Trims every frame rectangle and packs the remains. Returns (new pixels, {rect: (new rect, dx, dy)}).

    A sheet that is only too long, not too large (the one-row sheets of minicore), is laid out again untrimmed.
    """
    alpha = pixels[..., 3]
    area = sum((w + pad) * (h + pad) for _, _, w, h in rects)
    roomy = area < 0.5 * MAX_SIDE ** 2
    boxes, unique = {}, {}
    for x, y, w, h in sorted(rects):
        part = alpha[y:y + h, x:x + w]
        rows, cols = np.flatnonzero(part.any(1)), np.flatnonzero(part.any(0))
        if roomy:
            box = (0, 0, w, h)
        elif len(rows):
            box = (int(cols[0]), int(rows[0]), int(cols[-1] - cols[0] + 1), int(rows[-1] - rows[0] + 1))
        else:
            box = (0, 0, 1, 1)                               # an empty frame keeps one clear pixel
        crop = pixels[y + box[1]:y + box[1] + box[3], x + box[0]:x + box[0] + box[2]]
        digest = (box[2], box[3], hashlib.sha1(crop.tobytes()).digest())
        unique.setdefault(digest, crop)
        boxes[(x, y, w, h)] = (box, digest)
    order = list(unique)
    if roomy:
        order.sort(key=lambda d: (-d[1], -d[0], d[2]))
        width = max(max(d[0] for d in order) + pad, int(area ** 0.5 * 1.05) + 1)
        where, height = place(order, range(len(order)), width, pad, "low")
    else:
        where, width, height = arrange([(d[0], d[1]) for d in order], pad)
    sheet = np.zeros((height, width, 4), np.uint8)
    at = {}
    for i, digest in enumerate(order):
        x, y = where[i]
        sheet[y:y + digest[1], x:x + digest[0]] = unique[digest]
        at[digest] = (x, y)
    moved = {rect: (at[digest] + (box[2], box[3]), box[0], box[1]) for rect, (box, digest) in boxes.items()}
    return sheet, moved


def draw(pixels, rect, offset, canvas, origin):
    x, y, w, h = rect
    cx, cy = origin[0] - offset[0], origin[1] - offset[1]
    canvas[cy:cy + h, cx:cx + w] = pixels[y:y + h, x:x + w]


def compare_frames(old, new, old_pixels, new_pixels):
    """Composites every frame of both definitions on its own canvas; returns the number compared."""
    if set(old) != set(new):
        raise SystemExit("repacking changed the list of frames")
    for name in old:
        (image, r1, o1), (image2, r2, o2) = old[name], new[name]
        left, top = max(o1[0], o2[0]), max(o1[1], o2[1])
        size = (top + max(r1[3] - o1[1], r2[3] - o2[1]), left + max(r1[2] - o1[0], r2[2] - o2[0]), 4)
        a, b = np.zeros(size, np.uint8), np.zeros(size, np.uint8)
        draw(old_pixels[image], r1, o1, a, (left, top))
        draw(new_pixels[image2], r2, o2, b, (left, top))
        a[a[..., 3] == 0] = 0
        b[b[..., 3] == 0] = 0
        if not np.array_equal(a, b):
            raise SystemExit("repacking changed the picture of frame %r" % (name,))
    return len(old)


def repack_file(job):
    source, rects, target = job
    sheet, moved = repack_sheet(read_rgba(source), rects)
    Image.fromarray(sheet).save(target, compress_level=1)
    return [[list(k), list(v[0]), v[1], v[2]] for k, v in moved.items()]


def repack_oversized(mods, cache, frame_box, jobs, log):
    """Repacks the animation sheets larger than MAX_SIDE. Fills mods.overrides, returns {key: png path}, notes."""
    users, big = collections.defaultdict(list), set()
    for rel in mods.files:
        if rel.startswith("animations/") and rel.endswith(".txt"):
            for image in set(parse_animation(mods, rel)[0].values()):
                users[image].append(rel)
    for rel in mods.files:
        if rel.startswith("images/") and rel.endswith(IMAGE_EXT):
            if max(Image.open(mods.files[rel][mods.owner(rel)]).size) > MAX_SIDE:
                if not users[rel]:
                    raise SystemExit("%s is over %d px and is not an animation sheet" % (rel, MAX_SIDE))
                big.add(rel)
    replaced, notes = {}, []
    for definition in sorted({u for rel in big for u in users[rel]}):
        images, frames = parse_animation(mods, definition)
        sheets = sorted(set(images.values()) & big)
        if any(users[s] != [definition] for s in sheets) or len(mods.files[definition]) != 1:
            raise SystemExit("%s shares an oversized sheet, not handled" % definition)
        mod = mods.owner(definition)
        source = {s: mods.files[s][mods.owner(s)] for s in set(images.values())}
        stamp = hashlib.sha1(b"repack-3")
        for s in sheets:
            stamp.update(file_hash(source[s]).encode())
        stamp.update(mods.text(definition, mod).encode())
        folder = os.path.join(cache, "repack", stamp.hexdigest())
        if not os.path.exists(os.path.join(folder, "moved.json")):
            os.makedirs(folder, exist_ok=True)
            work = [(source[s], sorted({f[1] for f in frames.values() if f[0] == s}),
                     os.path.join(folder, os.path.basename(s))) for s in sheets]
            with concurrent.futures.ProcessPoolExecutor(jobs) as pool:
                table = dict(zip(sheets, pool.map(repack_file, work)))
            with open(os.path.join(folder, "moved.json"), "w") as f:
                json.dump(table, f)
        with open(os.path.join(folder, "moved.json")) as f:
            table = {s: {tuple(a): (b, dx, dy) for a, b, dx, dy in rows} for s, rows in json.load(f).items()}

        boxes = {(f[1][2], f[1][3]) + f[2] for f in frames.values() if f[0] in table}
        first = next(iter(images))
        out = []
        for line in mods.text(definition, mod).split("\n"):
            key, _, value = line.strip().partition("=")
            parts = value.split(",", 8)
            if key.strip() == "frame" and len(parts) >= 8:
                image = images.get(parts[8].strip() if len(parts) > 8 else "", images[first])
                if image in table:
                    n = [to_int(x) for x in parts[:8]]
                    rect, dx, dy = table[image][tuple(n[2:6])]
                    n[2:] = list(rect) + [n[6] - dx, n[7] - dy]
                    line = "frame=" + ",".join(map(str, n)) + ("," + parts[8] if len(parts) > 8 else "")
            out.append(line)
        if frame_box and len(boxes) == 1:
            out.insert(0, "frame_box=%d,%d,%d,%d" % next(iter(boxes)))
        before = frames
        mods.overrides[mods.key(definition, mod)] = "\n".join(out)
        after = parse_animation(mods, definition)[1]
        old_pixels = {s: read_rgba(source[s]) for s in source}
        new_pixels = dict(old_pixels)
        for s in sheets:
            path = os.path.join(folder, os.path.basename(s))
            replaced[mods.key(s)] = path
            new_pixels[s] = read_rgba(path)
        count = compare_frames(before, after, old_pixels, new_pixels)
        for s in sheets:
            log("%s: %dx%d to %dx%d" % (s, *old_pixels[s].shape[1::-1], *new_pixels[s].shape[1::-1]))
            notes.append({"image": mods.key(s), "definition": definition, "before": old_pixels[s].shape[1::-1],
                          "after": new_pixels[s].shape[1::-1]})
        log("%s: %d frames composited before and after, all identical" % (definition, count))
        notes[-1]["frames"] = count
        if any(dx or dy or tuple(b[2:]) != a[2:] for rows in table.values() for a, (b, dx, dy) in rows.items()):
            notes[-1]["box"] = sorted(boxes)
            notes[-1]["kept"] = frame_box and len(boxes) == 1
    return replaced, notes


# ------------------------------------------------------------------------------------------------
# Image encoding
# ------------------------------------------------------------------------------------------------

def file_hash(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha1").hexdigest()


def image_mode(key, fast):
    """How a picture is stored: a tag that is also part of the cache key."""
    _, mod, rel = key.split("/", 2)
    if rel.endswith((".jpg", ".jpeg")):
        return "photo"                                       # already lossy: high quality lossy WebP
    if mod in EXTRA_MODS:
        return "lossless"
    if re.match(r"images/(enemies|avatar|tilesets)/", rel):
        return "fast" if fast else "near40"
    if re.match(r"images/(powers|npcs)/", rel):
        return "fast" if fast else "near60"
    return "lossless"


CWEBP = {
    "lossless": ["-lossless", "-exact", "-m", "6", "-q", "100"],
    "near60": ["-near_lossless", "60", "-m", "5", "-q", "90"],
    "near40": ["-near_lossless", "40", "-m", "5", "-q", "90"],
    "photo": ["-q", "95", "-m", "6", "-sharp_yuv"],
}


def psnr(mse):
    return 99.0 if mse <= 0 else round(min(99.0, 10 * float(np.log10(65025 / mse))), 2)


def quality(a, b):
    """Error of premultiplied colour over the visible pixels: what ends up on the screen over black."""
    total, count, alpha_max = 0.0, 0, 0
    histogram = np.zeros(2601, np.int64)                     # largest channel error of a pixel, in tenths
    for y in range(0, a.shape[0], 256):
        pa, pb = a[y:y + 256].astype(np.float32), b[y:y + 256].astype(np.float32)
        seen = (pa[..., 3] > 0) | (pb[..., 3] > 0)
        pa, pb = pa[seen], pb[seen]
        if not len(pa):
            continue
        diff = np.abs(pa[:, :3] * (pa[:, 3:] / 255) - pb[:, :3] * (pb[:, 3:] / 255))
        total += float((diff.astype(np.float64) ** 2).sum())
        count += len(pa)
        alpha_max = max(alpha_max, int(np.abs(pa[:, 3] - pb[:, 3]).max()))
        histogram += np.bincount(np.round(diff.max(1) * 10).astype(np.int64), minlength=2601)
    if not count:
        return {"psnr": 99.0, "p999": 0.0, "max": 0.0, "alpha_max": 0}
    steps = np.flatnonzero(np.cumsum(histogram) >= 0.999 * count)
    return {"psnr": psnr(total / (3 * count)), "p999": float(steps[0]) / 10,
            "max": float(np.flatnonzero(histogram)[-1]) / 10, "alpha_max": alpha_max}


def encode_image(job):
    """Worker: encodes one picture, reads it back and measures it. Results are cached by content."""
    source, mode, cache = job
    name = os.path.join(cache, "webp", "%s-%s" % (file_hash(source), mode))
    if os.path.exists(name + ".json"):
        with open(name + ".json") as f:
            return json.load(f)
    started = time.time()
    pixels = read_rgba(source)
    opaque = bool((pixels[..., 3] == 255).all())
    picture = Image.fromarray(pixels[..., :3] if opaque else pixels)
    if mode == "fast":
        picture.save(name + ".webp", "WEBP", quality=85, method=2, alpha_quality=100)
    else:
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            picture.save(os.path.join(tmp, "in.png"), compress_level=0)
            subprocess.run(["cwebp", "-quiet", *CWEBP[mode], os.path.join(tmp, "in.png"), "-o",
                            os.path.join(tmp, "out.webp")], check=True)
            shutil.move(os.path.join(tmp, "out.webp"), name + ".webp")
    with open(name + ".webp", "rb") as f:
        head = f.read(12)
    if head[:4] != b"RIFF" or head[8:] != b"WEBP":
        raise RuntimeError("not a WebP file: " + source)
    back = read_rgba(name + ".webp")
    if back.shape != pixels.shape:
        raise RuntimeError("size changed: " + source)
    if mode == "lossless" and not np.array_equal(back, pixels):
        raise RuntimeError("lossless copy differs: " + source)
    info = {"webp": name + ".webp", "mode": mode, "width": pixels.shape[1], "height": pixels.shape[0],
            "size": os.path.getsize(name + ".webp"), "source_size": os.path.getsize(source),
            "seconds": round(time.time() - started, 1), **quality(pixels, back)}
    with open(name + ".tmp", "w") as f:
        json.dump(info, f)
    os.replace(name + ".tmp", name + ".json")
    return info


# ------------------------------------------------------------------------------------------------
# Packs
# ------------------------------------------------------------------------------------------------

def avatar(body, names):
    return ["images/avatar/%s/%s.png" % (body, n) for n in names.split()]


STARTER = "default_* head_* cloth_* dagger slingshot wand buckler club smith_hammer"
MAGE = "mage_* rod staff greatstaff"

# (name, what it holds, patterns). A file goes to the first pack with a matching pattern; a file that
# matches nothing stops the build, so nothing can be left out by accident.
PACKS = [
    ("base", "title, options, new game and load screens, Latin fonts, icons, cursors, portraits, all text", [
        "fonts/BonaNovaSC-*", "fonts/Liberation*", "fonts/MarckScript-*",
        "images/icons/*", "images/cursors/*", "images/portraits/*", "images/logo/*", "images/credits/*",
        "images/menus/buttons/*", "images/menus/backgrounds/*",
        *("images/menus/%s.png" % n for n in
          "logo logo_unskied touch_* config confirm_bg modal_window tooltips input tab_active tab_inactive portrait_border "
          "game_slots game_slot_select frame_background credits_fantasycore movement_type* dev_console "
          "slot_selected slot_empty disabled attention_glow powers_unlock".split()),
        "phone/images/menus/*",
        "soundfx/widget_activate.ogg"]),
    ("common", "play-time menus, powers, loot, people, books, cutscene pictures, weather", [
        "images/menus/*", "images/powers/*", "images/loot/*", "images/npcs/*", "images/books/*",
        "images/cutscenes/*", "images/parallax/fog.png", "images/parallax/rain.png",
        "images/parallax/nebula.png", "images/parallax/space.png",
        "images/enemies/boulder.png", "images/enemies/goblin_minecart.png"]),
    ("sfx", "every sound effect", ["soundfx/*"]),
    ("tiles-grassland", "grassland tileset", ["images/tilesets/tileset_grassland*"]),
    ("tiles-dungeon", "dungeon and cave tilesets", [
        "images/tilesets/tileset_dungeon.png", "images/tilesets/tileset_cave.png"]),
    ("tiles-snow", "snow tileset, falling snow", [
        "images/tilesets/tileset_snowplains*", "images/parallax/snow.png"]),
    ("tiles-ruins", "Iron Labyrinth tileset and its boss", [
        "images/tilesets/tileset_ruins.png", "images/enemies/antlion_armored.png"]),
    ("avatar-male-start", "male hero: body, cloth set, first weapons", avatar("male", STARTER)),
    ("avatar-male-mage", "male hero: mage sets and staves", avatar("male", MAGE)),
    ("avatar-male-gear", "male hero: leather, chain and plate, other weapons, shields", ["images/avatar/male/*"]),
    ("avatar-female-start", "female hero: body, cloth set, first weapons", avatar("female", STARTER)),
    ("avatar-female-mage", "female hero: mage sets and staves", avatar("female", MAGE)),
    ("avatar-female-gear", "female hero: leather, chain and plate, other weapons, shields",
     ["images/avatar/female/*"]),
    ("avatar-female-dark", "layers that differ for the portrait Ayah; the rest comes from avatar-female-*",
     ["images/avatar/female_dark/*"]),
    ("enemies-zombies", "zombies, goblins", [
        "images/enemies/zombie.png", "images/enemies/goblin.png"]),
    ("enemies-skeletons", "skeletons, elite goblins", [
        "images/enemies/skeleton.png", "images/enemies/skeleton_weak.png",
        "images/enemies/skeleton_archer.png", "images/enemies/goblin_elite.png"]),
    ("enemies-antlions", "antlions", [
        "images/enemies/antlion.png", "images/enemies/antlion_small.png", "images/enemies/ice_ant.png",
        "images/enemies/fire_ant.png"]),
    ("enemies-minotaur", "minotaurs", ["images/enemies/minotaur/*"]),
    ("enemies-mages", "skeleton mages, cursed graves, the St. Maria boss", [
        "images/enemies/skeleton_mage.png", "images/enemies/cursed_grave.png",
        "images/enemies/skeleton_knight_boss.png"]),
    ("enemies-late", "hobgoblins, the bosses of the Wizard's Tower and the Pit", [
        "images/enemies/hobgoblin*.png", "images/enemies/skeleton_mage_boss.png",
        "images/enemies/skeleton_mage_high_boss.png"]),
    ("enemies-wyverns", "wyverns, water wyverns", ["images/enemies/wyvern/*", "images/enemies/wyvern_water/*"]),
    ("enemies-wyverns-fire", "fire wyverns, dark zombie", [
        "images/enemies/wyvern_fire/*", "images/enemies/zombie_dark.png"]),
    ("enemies-mez-1", "Mez, first half", [
        "images/enemies/wyvern_air_boss/wyvern_air_boss_%s.png" % n for n in ("stance", "run", "swing", "cast")]),
    ("enemies-mez-2", "Mez, second half, air wyverns", [
        "images/enemies/wyvern_air_boss/*", "images/enemies/wyvern_air/*"]),
    ("font-ja", "Japanese font", ["fonts/NotoSerifJP-*"]),
    ("font-ko", "Korean font", ["fonts/NotoSerifKR-*"]),
    ("font-zh", "Chinese font", ["fonts/NotoSerifSC-*"]),
    ("extras", "mods that are off by default: alpha_demo, devlab, centered_statbars, gcw0_defaults", []),
    ("extras-minicore", "mods that are off by default: minicore, minicore_alpha (half-scale art)", []),
    ("font-other", "Devanagari and Thai fonts", ["fonts/NotoSerifDevanagari-*", "fonts/NotoSerifThai-*"]),
    ("font-unifont", "font of the `default` mod for Asian languages; used only when fantasycore is switched off",
     ["fonts/unifont-*"]),
]
ALWAYS = ("common", "sfx")                                   # listed for every map
HARD_LIMIT = 19_000_000
FIRST_PLAY = ("maps/spawn.txt", "maps/arrival.txt", "maps/river_trail.txt")


def music_pack(rel):
    name = os.path.basename(rel).rsplit(".", 1)[0]
    return "music-" + re.sub(r"_theme$", "", name).replace("_", "-")


def pack_of(rel, mod="fantasycore"):
    if mod in EXTRA_MODS:
        return EXTRA_MODS[mod]
    if rel.startswith("music/"):
        return music_pack(rel)
    for name, _, patterns in PACKS:
        if any(fnmatch.fnmatchcase(rel, p) for p in patterns):
            return name
    raise SystemExit("no pack for " + rel)


def gz(data):
    return gzip.compress(data, 9, mtime=0)


def text_bundle(views, game, engine):
    """Key -> contents of every text file, byte for byte, plus mods.txt and the licences."""
    out = {}
    for mods in views:
        for rel in sorted(mods.files):
            if rel.endswith(TEXT_EXT):
                for mod in mods.files[rel]:
                    out[mods.key(rel, mod)] = mods.text(rel, mod)
    out["mods/mods.txt"] = "fantasycore\nempyrean_campaign\n"
    for key, path in (("flare-game/CREDITS.txt", os.path.join(game, "CREDITS.txt")),
                      ("flare-game/LICENSE.txt", os.path.join(game, "LICENSE.txt")),
                      ("flare-game/README.md", os.path.join(game, "README.md")),     # names the font licences
                      ("flare-engine/COPYING", os.path.join(engine, "COPYING")),
                      ("flare-engine/CREDITS.engine.txt", os.path.join(engine, "CREDITS.engine.txt"))):
        with open(path, "rb") as f:
            out["licenses/" + key] = f.read().decode("utf-8")
    return out


def glb(chunks):
    """A glTF-binary file around already aligned chunks."""
    size = sum(map(len, chunks))
    head = json.dumps({"asset": {"version": "2.0", "generator": "flare-yumina"},
                       "buffers": [{"byteLength": size}]}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    tail = b"\0" * (-size % 4)
    total = 12 + 8 + len(head) + 8 + size + len(tail)
    return b"".join([struct.pack("<4sII", b"glTF", 2, total), struct.pack("<I4s", len(head), b"JSON"), head,
                     struct.pack("<I4s", size + len(tail), b"BIN\0"), *chunks, tail])


def read_glb(data):
    """Checks the headers and returns the BIN data."""
    magic, version, total = struct.unpack_from("<4sII", data)
    length, kind = struct.unpack_from("<I4s", data, 12)
    assert (magic, version, total, kind) == (b"glTF", 2, len(data), b"JSON") and length % 4 == 0
    info = json.loads(data[20:20 + length])
    size, kind = struct.unpack_from("<I4s", data, 20 + length)
    start = 28 + length
    assert kind == b"BIN\0" and start + size == len(data) and size % 4 == 0
    assert info["asset"]["version"] == "2.0" and 0 <= size - info["buffers"][0]["byteLength"] < 4
    return data[start:]


class Builder:
    def __init__(self, folder):
        self.folder, self.packs, self.files, self.detail = folder, [], {}, []

    def pack(self, name, entries):
        """entries: [(keys, data, enc, extra)]; files with the same data are stored once."""
        index, offset, chunks, seen, gpu = len(self.packs), 0, [], {}, 0
        for keys, data, enc, extra in entries:
            digest = hashlib.sha1(data).digest()
            if digest not in seen:
                seen[digest] = offset
                chunks += [data, b"\0" * (-len(data) % 4)]
                offset += len(data) + (-len(data) % 4)
                if enc == 2:
                    gpu += extra[0] * extra[1] * 4
            for key in keys:
                self.files[key] = [index, seen[digest], len(data), enc, *extra]
        self._write(name, "flare-%s.glb" % name, glb(chunks), {}, sum(len(e[0]) for e in entries), gpu)
        return index

    def raw(self, name, key, data):
        self.files[key] = [len(self.packs), 0, len(data), 0]
        self._write(name, "flare-%s.ogg" % name, data, {"raw": True}, 1, 0)

    def _write(self, name, file, data, extra, count, gpu):
        with open(os.path.join(self.folder, file), "wb") as f:
            f.write(data)
        self.packs.append({"name": name, "file": file, "size": len(data), **extra})
        self.detail.append({"files": count, "gpu": gpu})


# ------------------------------------------------------------------------------------------------
# Reading the result back
# ------------------------------------------------------------------------------------------------

def check_image(job):
    path, offset, length, width, height, source, exact = job
    with open(path, "rb") as f:
        data = read_glb(f.read())[offset:offset + length]
    pixels, back = read_rgba(source), np.array(Image.open(io.BytesIO(data)).convert("RGBA"))
    if back.shape != (height, width, 4) or pixels.shape != back.shape:
        raise RuntimeError("wrong size: " + source)
    if exact and not np.array_equal(back, pixels):
        raise RuntimeError("not identical: " + source)
    return quality(pixels, back)


def verify(folder, views, sources, texts, overrides, fast, jobs, log):
    """Every entry of the manifest against the source files. Returns {key: quality}, one key per picture."""
    with open(os.path.join(folder, "manifest.json")) as f:
        manifest = json.load(f)
    assert manifest["version"] == 1 and set(manifest) == {"version", "packs", "files", "text", "maps"}
    body = []
    for pack in manifest["packs"]:
        path = os.path.join(folder, pack["file"])
        with open(path, "rb") as f:
            data = f.read()
        assert len(data) == pack["size"] <= HARD_LIMIT, pack["name"]
        body.append(data if pack.get("raw") else read_glb(data))
    index, offset, length = manifest["text"]
    bundle = json.loads(gzip.decompress(body[index][offset:offset + length]))
    assert bundle == texts
    for key, text in bundle.items():
        if key.startswith("mods/") and key not in overrides and key != "mods/mods.txt":
            _, mod, rel = key.split("/", 2)
            with open(next(v for v in views if mod in v.order).files[rel][mod], "rb") as f:
                assert f.read() == text.encode("utf-8"), key
    spans, images = collections.defaultdict(set), {}
    assert set(sources) == set(manifest["files"]), sorted(set(sources) ^ set(manifest["files"]))[:5]
    spans[index].add((offset, length))
    for key, entry in manifest["files"].items():
        pack, offset, length, enc = entry[:4]
        assert offset % 4 == 0 and offset + length <= len(body[pack]), key
        spans[pack].add((offset, length))
        if enc == 2:
            exact = image_mode(key, fast) == "lossless"
            images.setdefault((pack, offset, length, entry[4], entry[5], sources[key], exact), key)
        else:
            data = body[pack][offset:offset + length]
            with open(sources[key], "rb") as f:
                assert (gzip.decompress(data) if enc == 1 else data) == f.read(), key
    for taken in spans.values():
        end = 0
        for offset, length in sorted(taken):
            assert offset >= end, "overlap"
            end = offset + length
    for name, need in manifest["maps"].items():
        assert set(need["packs"]) <= {p["name"] for p in manifest["packs"]} and set(need["next"]) <= set(manifest["maps"])
    with concurrent.futures.ProcessPoolExecutor(jobs) as pool:
        work = [(os.path.join(folder, manifest["packs"][k[0]]["file"]), *k[1:]) for k in images]
        out = dict(zip(images.values(), pool.map(check_image, work, chunksize=4)))
    log("verified %d packs, %d files, %d pictures, %d texts" % (len(body), len(manifest["files"]), len(out), len(bundle)))
    return out


# ------------------------------------------------------------------------------------------------
# Report and main
# ------------------------------------------------------------------------------------------------

def mb(n):
    return "%.2f" % (n / 1e6)


def report(folder, manifest, detail, gpu, measured, modes, notes, fast):
    size = {p["name"]: p["size"] for p in manifest["packs"]}
    holds = {name: what for name, what, _ in PACKS}
    out = ["# Flare asset packs", "",
           "Generated by distribution/yumina/tools/pack_assets.py%s. Sizes in MB (1,000,000 bytes)." %
           (" --fast (first rough version)" if fast else ""), ""]
    main = [p for p in manifest["packs"] if not p.get("raw")]
    music = [p for p in manifest["packs"] if p.get("raw")]
    fonts = [p for p in main if p["name"].startswith("font-")]
    out += ["%d packs (%d of them fonts) with %s MB, %d music tracks with %s MB, text %s MB gzip inside `base`." % (
        len(main), len(fonts), mb(sum(p["size"] for p in main)), len(music), mb(sum(p["size"] for p in music)),
        mb(manifest["text"][2])), "",
        "| Pack | MB | Files | GPU MB if all loaded | Holds |", "|---|---:|---:|---:|---|"]
    for pack, more in zip(manifest["packs"], detail):
        out.append("| %s | %s | %d | %s | %s |" % (
            pack["name"], mb(pack["size"]), more["files"], "%.0f" % (more["gpu"] / 1e6) if more["gpu"] else "",
            holds.get(pack["name"], "music, original bytes")))

    need = manifest["maps"]
    first = set().union(*(need[m]["packs"] for m in FIRST_PLAY))
    hero = {"avatar-male-start"}
    def total(names):
        return sum(size[n] for n in names)
    out += ["", "## First play", "",
            "| Step | New packs | MB |", "|---|---|---:|",
            "| Title, options, new game | base, music-title | %s |" % mb(total({"base", "music-title"}))]
    have = {"base", "music-title"}
    for label, names in (("Arrival (prologue and first map)", set(need["maps/arrival.txt"]["packs"]) | hero),
                         ("River Trail (first fights)", set(need["maps/river_trail.txt"]["packs"])),
                         ("Perdition Harbor (first town)", set(need["maps/perdition_harbor.txt"]["packs"]))):
        new = names - have
        out.append("| %s | %s | %s |" % (label, ", ".join(sorted(new)) or "none", mb(total(new))))
        have |= new
    first |= hero | {"base", "music-title"}
    out += ["", "First-play download, title to the end of River Trail: **%s MB**, or %s MB without music and sound." % (
        mb(total(first)), mb(total(n for n in first if not n.startswith(("music-", "sfx")))))]
    out += ["", "`maps[].packs` leaves out `base` (always loaded) and the `avatar-*` packs, which depend on the hero: "
            "`images/avatar/male` needs avatar-male-start, plus -mage or -gear when such items are worn; "
            "`female` likewise; `female_dark` needs avatar-female-dark as well as the avatar-female-* packs. "
            "The player's own summons (skeleton, zombie) and cutscenes replayed from a book are also fetched on demand."]
    out += ["", "## Per map", "", "GPU MB counts the map's own pictures (tiles, enemies, people, powers, weather), not the hero, loot or menus.", "",
            "| Map | MB without music | Music MB | GPU MB | Packs | Next |", "|---|---:|---:|---:|---|---|"]
    for name, item in need.items():
        tracks = [p for p in item["packs"] if p.startswith("music-")]
        rest = [p for p in item["packs"] if p not in tracks]
        out.append("| %s | %s | %s | %.0f | %s | %s |" % (
            name[5:-4], mb(total(rest)), mb(total(tracks)), gpu[name] / 1e6, ", ".join(item["packs"]),
            ", ".join(n[5:-4] for n in item["next"])))

    out += ["", "## Picture quality", "",
            "Read back from the packs and compared with the source pixels, colour premultiplied by alpha, over the "
            "visible pixels only (so empty areas do not flatter the figure).", "",
            "| Setting | Pictures | Source MB | Packed MB | PSNR lowest | PSNR median | 99.9 % of pixels within | Largest error | Largest alpha error |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    label = {"lossless": "lossless", "near60": "near-lossless 60", "near40": "near-lossless 40",
             "photo": "lossy 95, sharp YUV (source is JPEG)", "fast": "lossy 85 (rough version)"}
    for mode in label:
        rows = [(rel, q) for rel, q in measured.items() if modes[rel]["mode"] == mode]
        if rows:
            values = sorted(q["psnr"] for _, q in rows)
            exact = mode == "lossless"
            out.append("| %s | %d | %s | %s | %s | %s | %s/255 | %s/255 | %d/255 |" % (
                label[mode], len(rows), mb(sum(modes[r]["source_size"] for r, _ in rows)),
                mb(sum(modes[r]["size"] for r, _ in rows)), "identical" if exact else "%.1f dB" % values[0],
                "identical" if exact else "%.1f dB" % values[len(values) // 2],
                max(q["p999"] for _, q in rows), max(q["max"] for _, q in rows), max(q["alpha_max"] for _, q in rows)))
    worst = sorted((q["psnr"], rel) for rel, q in measured.items())[:8]
    out += ["", "Lowest: " + ", ".join("%s %.1f dB" % (rel.split("/images/")[1], v) for v, rel in worst) + "."]

    out += ["", "## Changed from the originals", ""]
    if notes:
        saved = sum(n["before"][0] * n["before"][1] - n["after"][0] * n["after"][1] for n in notes) * 4
        out += ["Animation sheets over 4096 px, laid out again (Mez also trimmed); only the `frame=` numbers of the definition change. "
                "Every frame was composited from the old and the new sheet and compared: identical. GPU memory saved: "
                "%.0f MB." % (saved / 1e6), "", "| Sheet | Before | After | GPU MB before | after |", "|---|---|---|---:|---:|"]
        for n in notes:
            (w1, h1), (w2, h2) = n["before"], n["after"]
            out.append("| %s | %dx%d | %dx%d | %.0f | %.0f |" % (n["image"], w1, h1, w2, h2, w1 * h1 * 4e-6, w2 * h2 * 4e-6))
        out += ["", "The engine uses the frame rectangle as the mouse hover area (Entity::getRenderBounds). For the Mez "
                "sheets that was the whole untrimmed frame (%s); %s The minicore frames keep their size and offset." % (
                    ", ".join("%dx%d at offset %d,%d" % tuple(b) for n in notes for b in n.get("box", [])),
                    "`frame_box` in the definition keeps it, for an engine that reads that key."
                    if any(n.get("kept") for n in notes) else
                    "it is now the visible outline box, as for every other enemy.")]
    else:
        out.append("Nothing repacked in this version.")
    out += ["", "- Pictures are WebP under their original names; see the table above for the settings.",
            "- `mods/mods.txt` lists fantasycore and empyrean_campaign; `default` is always loaded first by the engine.",
            "- The mods that are off by default are in `extras` and `extras-minicore`; no campaign map lists those packs. "
            "Maps that only alpha_demo or devlab have list `extras` and the fantasycore packs they use.",
            "- Text, sounds, music and fonts are byte-identical (fonts gzip where that saves space).", "",
            "## Left out", "", "Nothing: every file of the three campaign mods and of the %d other mods is in a pack "
            "or in the text bundle. The build stops if a file has no pack." % len(EXTRA_MODS)]
    with open(os.path.join(folder, "REPORT.md"), "w") as f:
        f.write("\n".join(out) + "\n")
    return total(first)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--game", default=os.path.join(os.path.dirname(ENGINE), "flare-game"))
    ap.add_argument("--engine", default=ENGINE)
    ap.add_argument("--out", default="/opt/build/packs")
    ap.add_argument("--cache", default="/opt/build/cache")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--fast", action="store_true", help="rough lossy pictures, no repacking")
    ap.add_argument("--frame-box", action="store_true",
                    help="add frame_box=w,h,offset_x,offset_y (the untrimmed frame) to repacked definitions, "
                         "for an engine that knows the key")
    ap.add_argument("--verify-only", action="store_true")
    args = ap.parse_args()
    started = time.time()

    def log(text):
        print("[%5.0fs] %s" % (time.time() - started, text), flush=True)

    os.makedirs(os.path.join(args.cache, "webp"), exist_ok=True)
    mods = Mods(args.game, args.engine)
    views = [mods] + [Mods(args.game, args.engine, (mod,)) for mod in EXTRA_MODS]
    replaced, notes, overrides = {}, [], {}
    for view in views if not args.fast else []:
        more = repack_oversized(view, args.cache, args.frame_box, args.jobs, log)
        replaced.update(more[0])
        notes += more[1]
        overrides.update(view.overrides)

    # every file that is not text: key -> path of the bytes to pack
    known, sources, groups = TEXT_EXT + IMAGE_EXT + (".ttf", ".ogg"), {}, collections.defaultdict(list)
    for view in views:
        for rel in sorted(view.files):
            if not rel.endswith(known):
                raise SystemExit("unknown kind of file: " + rel)
            if rel.endswith(TEXT_EXT):
                continue
            for mod, path in view.files[rel].items():
                key = view.key(rel, mod)
                sources[key] = replaced.get(key, path)
                groups[pack_of(rel, mod)].append(key)
    hashes = {key: file_hash(path) for key, path in sources.items()}

    # encode every picture, each distinct content once
    pictures, jobs = {}, {}                                  # key -> job id, job id -> (path, mode)
    for key, path in sources.items():
        if key.endswith(IMAGE_EXT):
            pictures[key] = ident = (hashes[key], image_mode(key, args.fast))
            jobs.setdefault(ident, (path, ident[1], args.cache))
    log("%d pictures, %d distinct" % (len(pictures), len(jobs)))
    encoded, done = {}, 0
    with concurrent.futures.ProcessPoolExecutor(args.jobs) as pool:
        order = sorted(jobs, key=lambda i: -os.path.getsize(jobs[i][0]))
        futures = {pool.submit(encode_image, jobs[i]): i for i in order}
        for future in concurrent.futures.as_completed(futures):
            encoded[futures[future]] = future.result()
            done += 1
            if done % 20 == 0 or done == len(jobs):
                log("encoded %d of %d" % (done, len(jobs)))
    modes = {key: encoded[ident] for key, ident in pictures.items()}
    texts = text_bundle(views, args.game, args.engine)

    if args.verify_only:
        verify(args.out, views, sources, texts, overrides, args.fast, args.jobs, log)
        return

    # write the packs; a large file that an extra mod shares with the campaign is not stored again
    target = tempfile.mkdtemp(prefix=".packs-", dir=os.path.dirname(os.path.abspath(args.out)))
    os.chmod(target, 0o755)
    build, placed = Builder(target), {}
    text = gz(json.dumps(texts, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    where = None
    for name, _, _ in PACKS:
        entries = [([], text, 1, [])] if name == "base" else []
        for key in groups[name]:
            if name.startswith("extras") and hashes[key] in placed and os.path.getsize(sources[key]) > 100_000:
                build.files[key] = build.files[placed[hashes[key]]]
                log("%s is the same file as %s" % (key, placed[hashes[key]]))
                continue
            placed.setdefault(hashes[key], key)
            if key in pictures:
                info = encoded[pictures[key]]
                with open(info["webp"], "rb") as f:
                    entries.append(([key], f.read(), 2, [info["width"], info["height"]]))
            else:
                with open(sources[key], "rb") as f:
                    data = f.read()
                small = gz(data) if key.endswith(".ttf") else data
                entries.append(([key], small, 1, []) if len(small) < 0.97 * len(data) else ([key], data, 0, []))
        index = build.pack(name, entries)
        if name == "base":
            where = [index, 0, len(text)]
    for name in sorted(n for n in groups if n.startswith("music-")):
        key, = groups[name]
        with open(sources[key], "rb") as f:
            build.raw(name, key, f.read())

    names, table, gpu = [p["name"] for p in build.packs], {}, {}
    for view in [mods] + [Mods(args.game, args.engine, ("default",) + chain) for chain in EXTRA_MAPS]:
        needs = Needs(view)
        for rel in needs.maps():
            if rel not in table:                             # a map the campaign has keeps the campaign's entry
                assets = needs.assets(rel)
                packs = {pack_of(a, view.owner(a)) for a in assets} - {"base"} | set(ALWAYS)
                gpu[rel] = sum(w * h * 4 for w, h in (build.files[view.key(a)][4:] for a in assets if a.endswith(IMAGE_EXT)))
                if view is not mods:
                    packs.add("extras")
                table[rel] = {"packs": sorted(packs, key=names.index), "next": needs.next_maps(rel)}
    for item in table.values():
        item["next"] = [n for n in item["next"] if n in table]
    manifest = {"version": 1, "packs": build.packs, "files": build.files, "text": where, "maps": table}
    with open(os.path.join(target, "manifest.json"), "w") as f:
        json.dump(manifest, f, separators=(",", ":"))
    log("written, reading back")
    measured = verify(target, views, sources, texts, overrides, args.fast, args.jobs, log)
    first = report(target, manifest, build.detail, gpu, measured, modes, notes, args.fast)
    with open(os.path.join(target, "READY"), "w") as f:
        f.write("%s: %d packs, %s MB, first play %s MB, built %s\n" % (
            "rough version (lossy 85, nothing repacked)" if args.fast else "full quality, oversized sheets repacked",
            len(build.packs), mb(sum(p["size"] for p in build.packs)), mb(first),
            time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())))
    old = None
    if os.path.exists(args.out):
        old = target + "-old"
        os.rename(args.out, old)
    os.rename(target, args.out)
    if old:
        shutil.rmtree(old)
    for pack, more in zip(build.packs, build.detail):
        log("%-22s %7s MB %4d files %5.0f GPU MB" % (pack["name"], mb(pack["size"]), more["files"], more["gpu"] / 1e6))
    log("done: %s, first play %s MB" % (args.out, mb(first)))


if __name__ == "__main__":
    main()
