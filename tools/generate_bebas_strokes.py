import json
import math
import os
import numpy as np
import cv2
from scipy import ndimage
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

FONT_PATH = r"d:\my-portfolio\tools\BebasNeue-Regular.ttf"
OUT_JSON = r"d:\my-portfolio\public\data\bebas-strokes.json"
OUT_PREVIEW = r"d:\my-portfolio\tools\bebas-strokes-preview.png"

os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)

# 1. Read exact font metrics via fontTools
tt = TTFont(FONT_PATH)
upm = tt["head"].unitsPerEm
ascent = tt["OS/2"].sTypoAscender
descent = tt["OS/2"].sTypoDescender
cap_height = getattr(tt["OS/2"], "sCapHeight", 700) or 700
cmap = tt.getBestCmap()
hmtx = tt["hmtx"].metrics
print(f"Bebas Neue metrics: upm={upm}, ascent={ascent}, descent={descent}, capHeight={cap_height}")

RENDER_PX = 1000
PAD = 160
BASELINE_Y = PAD + int(round(ascent * (RENDER_PX / upm))) + 60
CANVAS_H = BASELINE_Y + abs(int(round(descent * (RENDER_PX / upm)))) + PAD

CHARS = list("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,'-&/")
pil_font = ImageFont.truetype(FONT_PATH, RENDER_PX)


# 2. Fast vectorized Zhang-Suen thinning to exact 1-pixel center line
def zhang_suen_thin(img_bool):
    img = img_bool.astype(np.uint8)
    changed = True
    while changed:
        changed = False
        for step in (0, 1):
            p = img[1:-1, 1:-1]
            if not p.any():
                break
            p2 = img[:-2, 1:-1]
            p3 = img[:-2, 2:]
            p4 = img[1:-1, 2:]
            p5 = img[2:, 2:]
            p6 = img[2:, 1:-1]
            p7 = img[2:, :-2]
            p8 = img[1:-1, :-2]
            p9 = img[:-2, :-2]

            neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            transitions = (
                ((p2 == 0) & (p3 == 1)).astype(np.uint8)
                + ((p3 == 0) & (p4 == 1)).astype(np.uint8)
                + ((p4 == 0) & (p5 == 1)).astype(np.uint8)
                + ((p5 == 0) & (p6 == 1)).astype(np.uint8)
                + ((p6 == 0) & (p7 == 1)).astype(np.uint8)
                + ((p7 == 0) & (p8 == 1)).astype(np.uint8)
                + ((p8 == 0) & (p9 == 1)).astype(np.uint8)
                + ((p9 == 0) & (p2 == 1)).astype(np.uint8)
            )

            cond_common = (p == 1) & (neighbors >= 2) & (neighbors <= 6) & (transitions == 1)
            if step == 0:
                cond = cond_common & ((p2 * p4 * p6) == 0) & ((p4 * p6 * p8) == 0)
            else:
                cond = cond_common & ((p2 * p4 * p8) == 0) & ((p2 * p6 * p8) == 0)

            if cond.any():
                p[cond] = 0
                changed = True
    return img


# 3. Clean 8-connected graph pruning & stroke tracing
NEIGHBORS = [(-1, -1), (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0)]


def neighbor_list(skel, x, y):
    h, w = skel.shape
    out = []
    for dx, dy in NEIGHBORS:
        nx, ny = x + dx, y + dy
        if 0 <= nx < w and 0 <= ny < h and skel[ny, nx]:
            out.append((nx, ny))
    return out


def polyline_length(pts):
    if len(pts) < 2:
        return 0.0
    total = 0.0
    for i in range(1, len(pts)):
        total += math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    return total


def prune_spurs(skel, min_spur_len=34):
    """Iteratively remove short endpoint-to-junction spurs caused by sharp corners."""
    s = skel.copy()
    for _ in range(4):
        ys, xs = np.where(s > 0)
        deg = {}
        for y, x in zip(ys, xs):
            deg[(int(x), int(y))] = len(neighbor_list(s, int(x), int(y)))

        to_remove = []
        endpoints = [pt for pt, d in deg.items() if d == 1]
        for ep in endpoints:
            path = [ep]
            prev = None
            cur = ep
            hit_junction = False
            while len(path) < min_spur_len:
                nbs = [n for n in neighbor_list(s, cur[0], cur[1]) if n != prev]
                if not nbs:
                    break
                nxt = nbs[0]
                if deg.get(nxt, 0) >= 3:
                    hit_junction = True
                    break
                if deg.get(nxt, 0) == 1:
                    path.append(nxt)
                    break
                path.append(nxt)
                prev, cur = cur, nxt
            if hit_junction and polyline_length(path) < min_spur_len:
                to_remove.extend(path)

        if not to_remove:
            break
        for x, y in to_remove:
            s[y, x] = 0
    return s


def collapse_junction_clusters(pts_set):
    """Group adjacent junction pixels (degree>=3) into a single centroid node."""
    adj = {}
    for p in pts_set:
        adj[p] = [n for n in ((p[0] + dx, p[1] + dy) for dx, dy in NEIGHBORS) if n in pts_set]
    seen = set()
    clusters = []
    for p in pts_set:
        if p in seen:
            continue
        stack = [p]
        comp = []
        seen.add(p)
        while stack:
            c = stack.pop()
            comp.append(c)
            for n in adj[c]:
                if n not in seen:
                    seen.add(n)
                    stack.append(n)
        clusters.append(comp)
    return clusters


def trace_strokes(skel):
    """Split skeleton at junctions into clean edge polylines, including closed loops."""
    ys, xs = np.where(skel > 0)
    if len(xs) == 0:
        return []

    pixels = set((int(x), int(y)) for y, x in zip(ys, xs))
    deg = {p: len(neighbor_list(skel, p[0], p[1])) for p in pixels}

    # Nodes = endpoints (deg 1) + junctions (deg >= 3)
    node_pixels = {p for p, d in deg.items() if d != 2}
    # Merge adjacent junction pixels so tiny 2x2 T-clusters act as one junction
    junction_only = {p for p, d in deg.items() if d >= 3}
    cluster_map = {}
    for comp in collapse_junction_clusters(junction_only):
        cx = int(round(sum(p[0] for p in comp) / len(comp)))
        cy = int(round(sum(p[1] for p in comp) / len(comp)))
        for p in comp:
            cluster_map[p] = (cx, cy)

    visited_edges = set()
    strokes = []

    def edge_key(a, b):
        return (a, b) if a <= b else (b, a)

    # 1. Trace from every node pixel (endpoints first, then junctions)
    ordered_nodes = sorted(node_pixels, key=lambda p: (0 if deg[p] == 1 else 1, p[0], p[1]))
    for start in ordered_nodes:
        for nb in neighbor_list(skel, start[0], start[1]):
            ek = edge_key(start, nb)
            if ek in visited_edges:
                continue
            # Ignore internal micro-edges inside same junction cluster
            if start in cluster_map and nb in cluster_map and cluster_map[start] == cluster_map[nb]:
                visited_edges.add(ek)
                continue

            visited_edges.add(ek)
            path = [cluster_map.get(start, start)]
            prev = start
            cur = nb
            while True:
                path.append(cluster_map.get(cur, cur) if cur in node_pixels else cur)
                if cur in node_pixels:
                    break
                nbs = [n for n in neighbor_list(skel, cur[0], cur[1]) if n != prev and edge_key(cur, n) not in visited_edges]
                if not nbs:
                    break
                # Avoid hopping through another edge of a cluster prematurely
                nxt = nbs[0]
                visited_edges.add(edge_key(cur, nxt))
                prev, cur = cur, nxt

            # Deduplicate consecutive identical points
            clean = [path[0]]
            for p in path[1:]:
                if p != clean[-1]:
                    clean.append(p)
            if len(clean) >= 2 and polyline_length(clean) >= 12:
                strokes.append(clean)

    # 2. Trace remaining pure closed loops (e.g. O, 0)
    for p in sorted(pixels, key=lambda pt: (pt[1], pt[0])):
        for nb in neighbor_list(skel, p[0], p[1]):
            ek = edge_key(p, nb)
            if ek in visited_edges:
                continue
            visited_edges.add(ek)
            loop = [p]
            prev = p
            cur = nb
            while True:
                loop.append(cur)
                if cur == p:
                    break
                nbs = [n for n in neighbor_list(skel, cur[0], cur[1]) if n != prev and edge_key(cur, n) not in visited_edges]
                if not nbs:
                    break
                nxt = nbs[0]
                visited_edges.add(edge_key(cur, nxt))
                prev, cur = cur, nxt
            if len(loop) >= 4 and polyline_length(loop) >= 24:
                strokes.append(loop)

    return strokes


def unit_vec(p_from, p_to):
    dx = p_to[0] - p_from[0]
    dy = p_to[1] - p_from[1]
    l = math.hypot(dx, dy)
    if l < 1e-6:
        return (0.0, 0.0)
    return (dx / l, dy / l)


def tangent_at(stroke, at_start=True, look=28.0):
    if at_start:
        acc = 0.0
        for i in range(1, len(stroke)):
            acc += math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1])
            if acc >= look or i == len(stroke) - 1:
                return unit_vec(stroke[0], stroke[i])
    else:
        acc = 0.0
        for i in range(len(stroke) - 2, -1, -1):
            acc += math.hypot(stroke[i + 1][0] - stroke[i][0], stroke[i + 1][1] - stroke[i][1])
            if acc >= look or i == 0:
                return unit_vec(stroke[-1], stroke[i])
    return (0.0, 0.0)


def merge_plain_bends(strokes, dist_tol=16.0, cos_threshold=-0.52):
    """Join two strokes that meet at a plain smooth bend (collinear/gentle curve)."""
    # cos_threshold = -0.52 => outgoing directions oppose by >= ~121 deg (bend angle <= ~59 deg)
    merged = [list(s) for s in strokes]
    changed = True
    while changed:
        changed = False
        best = None
        best_score = -2.0

        for i in range(len(merged)):
            for j in range(i + 1, len(merged)):
                si, sj = merged[i], merged[j]
                # Skip closed loops
                if math.hypot(si[0][0] - si[-1][0], si[0][1] - si[-1][1]) < 14:
                    continue
                if math.hypot(sj[0][0] - sj[-1][0], sj[0][1] - sj[-1][1]) < 14:
                    continue

                combos = [
                    ("end", "start", si[-1], sj[0], tangent_at(si, False), tangent_at(sj, True)),
                    ("end", "end", si[-1], sj[-1], tangent_at(si, False), tangent_at(sj, False)),
                    ("start", "start", si[0], sj[0], tangent_at(si, True), tangent_at(sj, True)),
                    ("start", "end", si[0], sj[-1], tangent_at(si, True), tangent_at(sj, False)),
                ]
                for ei, ej, pi, pj, ti, tj in combos:
                    if math.hypot(pi[0] - pj[0], pi[1] - pj[1]) <= dist_tol:
                        # Count how many stroke ends share this junction; only merge plain 2-way bends!
                        share = 0
                        for k, sk in enumerate(merged):
                            if math.hypot(sk[0][0] - pi[0], sk[0][1] - pi[1]) <= dist_tol:
                                share += 1
                            if math.hypot(sk[-1][0] - pi[0], sk[-1][1] - pi[1]) <= dist_tol:
                                share += 1
                        if share != 2:
                            continue
                        dot = ti[0] * tj[0] + ti[1] * tj[1]
                        if dot < cos_threshold and -dot > best_score:
                            best_score = -dot
                            best = (i, j, ei, ej)

        if best is not None:
            i, j, ei, ej = best
            si, sj = merged[i], merged[j]
            if ei == "end" and ej == "start":
                comb = si + sj[1:]
            elif ei == "end" and ej == "end":
                comb = si + list(reversed(sj))[1:]
            elif ei == "start" and ej == "start":
                comb = list(reversed(sj)) + si[1:]
            else:
                comb = sj + si[1:]
            merged[i] = comb
            merged.pop(j)
            changed = True
    return merged


def rdp_simplify(pts, epsilon=5.0):
    if len(pts) <= 2:
        return pts
    arr = np.array(pts, dtype=np.float32).reshape((-1, 1, 2))
    approx = cv2.approxPolyDP(arr, epsilon, False)
    return [(float(p[0][0]), float(p[0][1])) for p in approx]


def orient_and_sort_strokes(strokes):
    """Orient strokes downward or left-to-right; sort left-to-right."""
    oriented = []
    for s in strokes:
        if len(s) < 2:
            continue
        x0, y0 = s[0]
        x1, y1 = s[-1]
        dx = x1 - x0
        dy = y1 - y0
        if abs(dy) >= abs(dx) * 0.85:
            # Predominantly vertical -> pull downward
            if y1 < y0:
                s = list(reversed(s))
        else:
            # Predominantly horizontal -> pull left to right
            if x1 < x0:
                s = list(reversed(s))
        oriented.append(s)

    # Sort left-to-right by minimum/average X, breaking ties top-to-bottom
    oriented.sort(key=lambda s: (min(p[0] for p in s) * 0.65 + (sum(p[0] for p in s) / len(s)) * 0.35, min(p[1] for p in s)))
    return oriented


# 4. Process every glyph
glyph_data = {}
stroke_widths = []

for ch in CHARS:
    gname = cmap.get(ord(ch))
    adv_font = hmtx[gname][0] if gname and gname in hmtx else int(round(pil_font.getlength(ch) * (upm / RENDER_PX)))

    # Render glyph cleanly
    bbox = pil_font.getbbox(ch, anchor="ls")
    canvas_w = max(int(round(adv_font * (RENDER_PX / upm))) + PAD * 2, (bbox[2] - bbox[0] if bbox else 200) + PAD * 2)
    img = Image.new("L", (canvas_w, CANVAS_H), 0)
    draw = ImageDraw.Draw(img)
    origin_x = PAD
    draw.text((origin_x, BASELINE_Y), ch, font=pil_font, fill=255, anchor="ls")

    mask = np.array(img) > 127
    if not mask.any():
        print(f"WARNING: empty glyph '{ch}'")
        continue

    # Estimate stroke width via distance transform
    dist = ndimage.distance_transform_edt(mask)
    max_half = float(dist.max())
    stroke_widths.append(max_half * 2.0)

    # Special case for tiny solid punctuation (. , ' -) whose skeleton would collapse too short
    ys_m, xs_m = np.where(mask)
    bh = int(ys_m.max() - ys_m.min())
    bw = int(xs_m.max() - xs_m.min())

    if ch == ".":
        cx = (xs_m.min() + xs_m.max()) / 2.0
        strokes_px = [[(cx, float(ys_m.min() + bw * 0.25)), (cx, float(ys_m.max() - bw * 0.25))]]
    elif ch == "-":
        cy = (ys_m.min() + ys_m.max()) / 2.0
        strokes_px = [[(float(xs_m.min() + 14), cy), (float(xs_m.max() - 14), cy)]]
    else:
        # Thin to exact 1px center line
        skel = zhang_suen_thin(mask)
        # Slightly shorter spur pruning for small punctuation (comma, apostrophe)
        min_spur = 16 if ch in (",", "'") else 42
        skel = prune_spurs(skel, min_spur_len=min_spur)

        # Remove tiny isolated dust specks
        num_l, lbls, stats, _ = cv2.connectedComponentsWithStats(skel, connectivity=8)
        for lbl in range(1, num_l):
            if stats[lbl, cv2.CC_STAT_AREA] < 8:
                skel[lbls == lbl] = 0

        raw_strokes = trace_strokes(skel)
        merged_strokes = merge_plain_bends(raw_strokes, dist_tol=18.0, cos_threshold=-0.45)
        simplified = [rdp_simplify(s, epsilon=5.5) for s in merged_strokes if polyline_length(s) >= 14]
        strokes_px = orient_and_sort_strokes(simplified)

        # Fallback if a comma/apostrophe thinned to almost nothing
        if not strokes_px:
            cx = (xs_m.min() + xs_m.max()) / 2.0
            strokes_px = [[(cx, float(ys_m.min() + 12)), (cx, float(ys_m.max() - 12))]]

    # Special clean ordering check for closed loops like O, 0: ensure clockwise/down-left start cleanly
    # Convert px -> exact font units relative to origin_x (left=0) and BASELINE_Y (baseline=0, negative=up)
    scale = upm / RENDER_PX
    strokes_font = []
    for s in strokes_px:
        pts_u = [
            [round((x - origin_x) * scale, 1), round((y - BASELINE_Y) * scale, 1)]
            for x, y in s
        ]
        strokes_font.append(pts_u)

    # Calculate bounding box in font units
    glyph_data[ch] = {
        "advance": adv_font,
        "bbox": [
            round((int(xs_m.min()) - origin_x) * scale, 1),
            round((int(ys_m.min()) - BASELINE_Y) * scale, 1),
            round((int(xs_m.max()) - origin_x) * scale, 1),
            round((int(ys_m.max()) - BASELINE_Y) * scale, 1),
        ],
        "strokes": strokes_font,
    }

avg_sw = round(float(np.median(stroke_widths)) * (upm / RENDER_PX), 1)
print(f"Processed {len(glyph_data)} glyphs. Median stroke width (font units): {avg_sw}")

output = {
    "font": "Bebas Neue Regular",
    "upm": upm,
    "ascent": ascent,
    "descent": descent,
    "capHeight": cap_height,
    "strokeWidth": avg_sw,
    "glyphs": glyph_data,
}

with open(OUT_JSON, "w", encoding="utf-8") as f:
    json.dump(output, f, separators=(",", ":"))
print(f"Saved JSON: {OUT_JSON} ({os.path.getsize(OUT_JSON)} bytes)")

# 5. Build visual verification contact sheet of ALL glyphs & strokes
CELL_W, CELL_H = 180, 220
COLS = 7
ROWS = math.ceil(len(CHARS) / COLS)
sheet = Image.new("RGB", (COLS * CELL_W, ROWS * CELL_H), (255, 240, 220))
sdraw = ImageDraw.Draw(sheet)

STROKE_COLORS = [
    (121, 11, 19),   # burgundy
    (28, 102, 138),  # teal-blue (debug contrast)
    (184, 118, 42),  # ochre
    (43, 20, 22),    # dark ink
    (160, 68, 92),   # rose
]

label_font = ImageFont.load_default()
small_scale = 0.165
base_font = ImageFont.truetype(FONT_PATH, int(round(upm * small_scale)))

for idx, ch in enumerate(CHARS):
    r, c = divmod(idx, COLS)
    ox = c * CELL_W
    oy = r * CELL_H
    sdraw.rectangle([ox + 4, oy + 4, ox + CELL_W - 4, oy + CELL_H - 4], outline=(216, 198, 178), width=1)

    g = glyph_data.get(ch)
    if not g:
        continue

    adv_px = g["advance"] * small_scale
    gx = ox + (CELL_W - adv_px) / 2
    gy = oy + 170

    # Faint actual font glyph behind strokes
    sdraw.text((gx, gy), ch, font=base_font, fill=(232, 212, 190), anchor="ls")
    # Baseline hairline
    sdraw.line([ox + 16, gy, ox + CELL_W - 16, gy], fill=(224, 205, 185), width=1)

    # Draw extracted strokes with start dots & order numbers
    for si, stroke in enumerate(g["strokes"]):
        col = STROKE_COLORS[si % len(STROKE_COLORS)]
        pts = [(gx + x * small_scale, gy + y * small_scale) for x, y in stroke]
        if len(pts) >= 2:
            sdraw.line(pts, fill=col, width=4)
        # Start dot
        sx, sy = pts[0]
        sdraw.ellipse([sx - 4, sy - 4, sx + 4, sy + 4], fill=(255, 255, 255), outline=col, width=2)

    sdraw.text((ox + 10, oy + 10), f"{ch} ({len(g['strokes'])})", font=label_font, fill=(43, 20, 22))

sheet.save(OUT_PREVIEW)
print("Saved preview:", OUT_PREVIEW)
