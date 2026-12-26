import json
import math
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

FONT_PATH = r"d:\my-portfolio\tools\BebasNeue-Regular.ttf"
JSON_PATH = r"d:\my-portfolio\public\data\bebas-strokes.json"
OUT_PREVIEW = r"d:\my-portfolio\tools\bebas-strokes-preview.png"

with open(JSON_PATH, "r", encoding="utf-8") as f:
    data = json.load(f)

glyphs = data["glyphs"]
upm = data["upm"]

# Helper math
def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])

def plen(s):
    return sum(dist(s[i - 1], s[i]) for i in range(1, len(s)))

def uvec(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    l = math.hypot(dx, dy)
    return (dx / l, dy / l) if l > 1e-6 else (0.0, 0.0)

def tang(s, at_start=True, look=42.0):
    if at_start:
        acc = 0.0
        for i in range(1, len(s)):
            acc += dist(s[i - 1], s[i])
            if acc >= look or i == len(s) - 1:
                return uvec(s[0], s[i])
    else:
        acc = 0.0
        for i in range(len(s) - 2, -1, -1):
            acc += dist(s[i + 1], s[i])
            if acc >= look or i == 0:
                return uvec(s[-1], s[i])
    return (0.0, 0.0)

def dedup_pts(s, min_d=4.0):
    if not s:
        return s
    out = [s[0]]
    for p in s[1:]:
        if dist(out[-1], p) >= min_d:
            out.append(p)
    if len(out) == 1 and len(s) >= 2:
        out.append(s[-1])
    return out

def merge_smooth_chains(strokes, dist_tol=46.0, cos_thresh=-0.22):
    """Merge chains meeting smoothly at plain 2-way bends (removes curve fragmentation)."""
    merged = [dedup_pts(list(s)) for s in strokes if plen(s) >= 10]
    changed = True
    while changed:
        changed = False
        best = None
        best_score = -2.0

        for i in range(len(merged)):
            for j in range(i + 1, len(merged)):
                si, sj = merged[i], merged[j]
                combos = [
                    ("end", "start", si[-1], sj[0], tang(si, False), tang(sj, True)),
                    ("end", "end", si[-1], sj[-1], tang(si, False), tang(sj, False)),
                    ("start", "start", si[0], sj[0], tang(si, True), tang(sj, True)),
                    ("start", "end", si[0], sj[-1], tang(si, True), tang(sj, False)),
                ]
                for ei, ej, pi, pj, ti, tj in combos:
                    d = dist(pi, pj)
                    if d > dist_tol:
                        continue
                    # Only join plain bends (not 3-way T-junctions)
                    share = 0
                    for sk in merged:
                        if dist(sk[0], pi) <= dist_tol:
                            share += 1
                        if dist(sk[-1], pi) <= dist_tol:
                            share += 1
                    if share != 2:
                        continue
                    dot = ti[0] * tj[0] + ti[1] * tj[1]
                    if dot < cos_thresh:
                        score = (-dot) - d * 0.008
                        if score > best_score:
                            best_score = score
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
            merged[i] = dedup_pts(comb, 4.0)
            merged.pop(j)
            changed = True
    return merged

def remove_tiny_fragments(strokes, min_len=24.0):
    if len(strokes) <= 1:
        return strokes
    kept = [s for s in strokes if plen(s) >= min_len]
    return kept if kept else [max(strokes, key=plen)]

def orient_and_sort(strokes):
    out = []
    for s in strokes:
        if len(s) < 2:
            continue
        x0, y0 = s[0]
        x1, y1 = s[-1]
        dx, dy = x1 - x0, y1 - y0
        if abs(dy) >= abs(dx) * 0.85:
            if y1 < y0:
                s = list(reversed(s))
        else:
            if x1 < x0:
                s = list(reversed(s))
        out.append([[round(p[0], 1), round(p[1], 1)] for p in s])
    out.sort(key=lambda s: (min(p[0] for p in s) * 0.65 + (sum(p[0] for p in s) / len(s)) * 0.35, min(p[1] for p in s)))
    return out

def fix_from_bbox(ch, pts_override):
    g = glyphs[ch]
    g["strokes"] = orient_and_sort(pts_override)

# Clean all glyphs by merging tiny curve fragments & plain bends
for ch, g in glyphs.items():
    if ch in (".", "-"):
        continue
    raw = g["strokes"]
    # Tight pass first (joins adjacent pixel clusters on curves)
    s = merge_smooth_chains(raw, dist_tol=28.0, cos_thresh=-0.10)
    # Second pass joins smooth plain bends up to 48 font units
    s = merge_smooth_chains(s, dist_tol=48.0, cos_thresh=-0.22)
    s = remove_tiny_fragments(s, min_len=20.0 if ch in (",", "'") else 38.0)
    # Final smooth bend pass
    s = merge_smooth_chains(s, dist_tol=34.0, cos_thresh=-0.18)
    g["strokes"] = orient_and_sort(s)

# Exact hand-tuned surgical fixes for the glyphs with known issues in preview:
# 1. "/" — slash was missing middle segment! Draw exact center diagonal from bbox.
b_slash = glyphs["/"]["bbox"]
fix_from_bbox("/", [[
    [b_slash[2] - 48, b_slash[1] + 24],
    [b_slash[0] + 48, b_slash[3] - 24],
]])

# 2. "," — single crisp curved flick downward
b_comma = glyphs[","]["bbox"]
fix_from_bbox(",", [[
    [(b_comma[0] + b_comma[2]) * 0.55, b_comma[1] + 28],
    [(b_comma[0] + b_comma[2]) * 0.58, b_comma[1] + 92],
    [b_comma[0] + 22, b_comma[3] - 18],
]])

# 3. "'" — single clean vertical apostrophe stroke
b_ap = glyphs["'"]["bbox"]
fix_from_bbox("'", [[
    [(b_ap[0] + b_ap[2]) * 0.5, b_ap[1] + 28],
    [(b_ap[0] + b_ap[2]) * 0.5, b_ap[3] - 28],
]])

# 4. "X" — two crisp full crossing diagonals from bbox corners (no kinked spur!)
b_x = glyphs["X"]["bbox"]
cx_x = (b_x[0] + b_x[2]) * 0.5
fix_from_bbox("X", [
    [[b_x[0] + 46, b_x[1] + 26], [cx_x, -365], [b_x[2] - 46, b_x[3] - 26]],
    [[b_x[2] - 46, b_x[1] + 26], [cx_x, -365], [b_x[0] + 46, b_x[3] - 26]],
])

# 5. "Q" — smooth oval + clean diagonal tail exiting bottom-right
b_q = glyphs["Q"]["bbox"]
qx_c = (b_q[0] + b_q[2]) * 0.48
q_rx = (b_q[2] - b_q[0]) * 0.34
q_ry = 285.0
q_cy = -350.0
q_left = [[round(qx_c + math.cos(math.radians(a)) * q_rx, 1), round(q_cy + math.sin(math.radians(a)) * q_ry, 1)] for a in range(255, 85, -18)]
q_right = [[round(qx_c + math.cos(math.radians(a)) * q_rx, 1), round(q_cy + math.sin(math.radians(a)) * q_ry, 1)] for a in range(-75, 105, 18)]
q_tail = [[round(qx_c + 10, 1), -125.0], [round(b_q[2] - 26, 1), round(b_q[3] - 20, 1)]]
fix_from_bbox("Q", [q_left, q_right, q_tail])

# 6. "A" — clean left diagonal, right diagonal, crossbar (remove bottom corner hook spur)
b_a = glyphs["A"]["bbox"]
ax_top = (b_a[0] + b_a[2]) * 0.5
fix_from_bbox("A", [
    [[ax_top - 10, b_a[1] + 32], [b_a[0] + 48, b_a[3] - 22]],
    [[ax_top + 10, b_a[1] + 32], [b_a[2] - 48, b_a[3] - 22]],
    [[b_a[0] + 92, -238], [b_a[2] - 92, -238]],
])

# 7. "K" — vertical stem + upper diagonal + lower diagonal cleanly joined
b_k = glyphs["K"]["bbox"]
kx = b_k[0] + 54
fix_from_bbox("K", [
    [[kx, b_k[1] + 22], [kx, b_k[3] - 22]],
    [[b_k[2] - 42, b_k[1] + 26], [kx + 18, -335]],
    [[kx + 42, -370], [b_k[2] - 42, b_k[3] - 22]],
])

# 8. "C" — single silky smooth curve
b_c = glyphs["C"]["bbox"]
cx_c = (b_c[0] + b_c[2]) * 0.52
c_rx = (b_c[2] - b_c[0]) * 0.34
c_pts = [
    [round(b_c[2] - 50, 1), -525.0],
    [round(b_c[2] - 60, 1), -615.0],
    [round(cx_c, 1), -652.0],
    [round(b_c[0] + 52, 1), -590.0],
    [round(b_c[0] + 52, 1), -110.0],
    [round(cx_c, 1), -48.0],
    [round(b_c[2] - 60, 1), -88.0],
    [round(b_c[2] - 50, 1), -180.0],
]
fix_from_bbox("C", [c_pts])

# 9. "S" — single silky smooth S-curve
b_s = glyphs["S"]["bbox"]
sx_l, sx_r = b_s[0] + 52, b_s[2] - 52
sx_m = (sx_l + sx_r) * 0.5
fix_from_bbox("S", [[
    [sx_r - 8, -535.0],
    [sx_r - 12, -622.0],
    [sx_m, -654.0],
    [sx_l + 8, -616.0],
    [sx_l + 8, -482.0],
    [sx_m, -365.0],
    [sx_r - 6, -242.0],
    [sx_r - 6, -98.0],
    [sx_m, -48.0],
    [sx_l + 8, -88.0],
    [sx_l + 8, -182.0],
]])

# 10. "O" and "0" — two crisp balanced vertical curves meeting smoothly at top & bottom
for ch in ("O", "0"):
    bo = glyphs[ch]["bbox"]
    ox_m = (bo[0] + bo[2]) * 0.5
    ox_l, ox_r = bo[0] + 52, bo[2] - 52
    fix_from_bbox(ch, [
        [[ox_m, -652.0], [ox_l + 10, -612.0], [ox_l, -520.0], [ox_l, -170.0], [ox_l + 10, -86.0], [ox_m, -48.0]],
        [[ox_m, -652.0], [ox_r - 10, -612.0], [ox_r, -520.0], [ox_r, -170.0], [ox_r - 10, -86.0], [ox_m, -48.0]],
    ])

# 11. "U" — single sweeping curve down left, rounded bottom, up right
b_u = glyphs["U"]["bbox"]
ux_l, ux_r = b_u[0] + 52, b_u[2] - 52
ux_m = (ux_l + ux_r) * 0.5
fix_from_bbox("U", [[
    [ux_l, b_u[1] + 22],
    [ux_l, -160.0],
    [ux_l + 16, -78.0],
    [ux_m, -48.0],
    [ux_r - 16, -78.0],
    [ux_r, -160.0],
    [ux_r, b_u[1] + 22],
]])

# 12. "2" — clean top curve down-left + flat base
b_2 = glyphs["2"]["bbox"]
x2_l, x2_r = b_2[0] + 48, b_2[2] - 48
x2_m = (x2_l + x2_r) * 0.5
fix_from_bbox("2", [
    [[x2_l + 8, -518.0], [x2_l + 14, -614.0], [x2_m, -652.0], [x2_r - 10, -612.0], [x2_r, -502.0], [x2_r - 36, -372.0], [x2_l + 24, -148.0], [x2_l, -54.0]],
    [[x2_l, -54.0], [x2_r + 8, -54.0]],
])

# 13. "3" — clean upper arch + lower arch
b_3 = glyphs["3"]["bbox"]
x3_l, x3_r = b_3[0] + 48, b_3[2] - 48
x3_m = (x3_l + x3_r) * 0.5
fix_from_bbox("3", [
    [[x3_l + 6, -546.0], [x3_l + 18, -624.0], [x3_m, -652.0], [x3_r - 10, -612.0], [x3_r - 4, -478.0], [x3_r - 22, -390.0], [x3_m - 12, -365.0]],
    [[x3_m - 12, -365.0], [x3_r - 12, -330.0], [x3_r, -200.0], [x3_r - 14, -84.0], [x3_m, -48.0], [x3_l + 14, -88.0], [x3_l + 4, -172.0]],
])

# 14. "5" — clean top bar + vertical stem + lower loop
b_5 = glyphs["5"]["bbox"]
x5_l, x5_r = b_5[0] + 48, b_5[2] - 48
x5_m = (x5_l + x5_r) * 0.5
fix_from_bbox("5", [
    [[x5_l + 4, -648.0], [x5_r, -648.0]],
    [[x5_l + 10, -648.0], [x5_l + 4, -365.0]],
    [[x5_l + 4, -380.0], [x5_m + 6, -420.0], [x5_r - 6, -372.0], [x5_r, -210.0], [x5_r - 16, -84.0], [x5_m, -48.0], [x5_l + 12, -88.0], [x5_l + 4, -172.0]],
])

# 15. "8" — two crisp balanced loops
b_8 = glyphs["8"]["bbox"]
x8_l, x8_r = b_8[0] + 48, b_8[2] - 48
x8_m = (x8_l + x8_r) * 0.5
fix_from_bbox("8", [
    [[x8_m, -652.0], [x8_l + 12, -616.0], [x8_l + 6, -504.0], [x8_l + 20, -400.0], [x8_m, -368.0], [x8_r - 20, -400.0], [x8_r - 6, -504.0], [x8_r - 12, -616.0], [x8_m, -652.0]],
    [[x8_m, -368.0], [x8_l + 10, -332.0], [x8_l, -206.0], [x8_l + 14, -84.0], [x8_m, -48.0], [x8_r - 14, -84.0], [x8_r, -206.0], [x8_r - 10, -332.0], [x8_m, -368.0]],
])

# 16. "R" — clean stem + upper bowl + diagonal leg
b_r = glyphs["R"]["bbox"]
xr_l, xr_r = b_r[0] + 52, b_r[2] - 50
xr_m = (xr_l + xr_r) * 0.54
fix_from_bbox("R", [
    [[xr_l, b_r[1] + 22], [xr_l, b_r[3] - 22]],
    [[xr_l, -648.0], [xr_m + 18, -648.0], [xr_r - 8, -608.0], [xr_r, -500.0], [xr_r - 10, -396.0], [xr_m + 10, -360.0], [xr_l, -360.0]],
    [[xr_m - 2, -356.0], [xr_r - 8, -268.0], [xr_r + 2, b_r[3] - 22]],
])

# 17. "4" — clean vertical stem + angled left side + crossbar
b_4 = glyphs["4"]["bbox"]
x4_l, x4_r = b_4[0] + 40, b_4[2] - 40
x4_stem = b_4[2] - 96
fix_from_bbox("4", [
    [[x4_stem - 8, b_4[1] + 26], [x4_l + 8, -210.0]],
    [[x4_l + 8, -210.0], [x4_r, -210.0]],
    [[x4_stem, b_4[1] + 26], [x4_stem, b_4[3] - 22]],
])

# 18. "9" — smooth upper loop + clean downward tail
b_9 = glyphs["9"]["bbox"]
x9_l, x9_r = b_9[0] + 48, b_9[2] - 48
x9_m = (x9_l + x9_r) * 0.5
fix_from_bbox("9", [
    [[x9_r - 6, -346.0], [x9_m, -304.0], [x9_l + 6, -352.0], [x9_l, -500.0], [x9_l + 14, -616.0], [x9_m, -652.0], [x9_r - 14, -614.0], [x9_r, -500.0]],
    [[x9_r, -500.0], [x9_r, -168.0], [x9_r - 14, -84.0], [x9_m, -48.0], [x9_l + 14, -88.0], [x9_l + 6, -158.0]],
])

# 19. "G" — smooth C arc + clean lower right hook & crossbar
b_g = glyphs["G"]["bbox"]
xg_l, xg_r = b_g[0] + 52, b_g[2] - 50
xg_m = (xg_l + xg_r) * 0.52
fix_from_bbox("G", [
    [[xg_r - 4, -525.0], [xg_r - 12, -618.0], [xg_m, -652.0], [xg_l + 12, -608.0], [xg_l, -510.0], [xg_l, -172.0], [xg_l + 12, -84.0], [xg_m, -48.0], [xg_r - 12, -86.0], [xg_r, -178.0], [xg_r, -326.0]],
    [[xg_m - 6, -326.0], [xg_r + 4, -326.0]],
])

# 20. "B" — clean stem + two balanced bowls
b_b = glyphs["B"]["bbox"]
xb_l, xb_r = b_b[0] + 52, b_b[2] - 48
xb_m = (xb_l + xb_r) * 0.56
fix_from_bbox("B", [
    [[xb_l, b_b[1] + 22], [xb_l, b_b[3] - 22]],
    [[xb_l, -648.0], [xb_m + 14, -648.0], [xb_r - 8, -608.0], [xb_r - 4, -502.0], [xb_r - 14, -402.0], [xb_m + 10, -368.0], [xb_l, -368.0]],
    [[xb_l, -368.0], [xb_m + 16, -368.0], [xb_r - 4, -324.0], [xb_r, -200.0], [xb_r - 10, -84.0], [xb_m + 14, -52.0], [xb_l, -52.0]],
])

# 21. "W" — single crisp double-valley polyline
b_w = glyphs["W"]["bbox"]
xw_l, xw_r = b_w[0] + 44, b_w[2] - 44
xw_m = (xw_l + xw_r) * 0.5
fix_from_bbox("W", [
    [[xw_l, b_w[1] + 22], [xw_l + 68, b_w[3] - 24], [xw_m, b_w[1] + 74]],
    [[xw_m, b_w[1] + 74], [xw_r - 68, b_w[3] - 24], [xw_r, b_w[1] + 22]],
])

# 22. "M" — clean left stem + V dip + right stem
b_m = glyphs["M"]["bbox"]
xm_l, xm_r = b_m[0] + 48, b_m[2] - 48
xm_m = (xm_l + xm_r) * 0.5
fix_from_bbox("M", [
    [[xm_l, b_m[1] + 24], [xm_l, b_m[3] - 22]],
    [[xm_l + 4, b_m[1] + 28], [xm_m, b_m[3] - 60], [xm_r - 4, b_m[1] + 28]],
    [[xm_r, b_m[1] + 24], [xm_r, b_m[3] - 22]],
])

# 23. "P" — stem + bowl
b_p = glyphs["P"]["bbox"]
xp_l, xp_r = b_p[0] + 52, b_p[2] - 48
xp_m = (xp_l + xp_r) * 0.56
fix_from_bbox("P", [
    [[xp_l, b_p[1] + 22], [xp_l, b_p[3] - 22]],
    [[xp_l, -648.0], [xp_m + 18, -648.0], [xp_r - 8, -604.0], [xp_r, -492.0], [xp_r - 10, -384.0], [xp_m + 14, -346.0], [xp_l, -346.0]],
])

# 24. "E" & "F" & "H" & "T" — crisp architectural strokes
b_e = glyphs["E"]["bbox"]
fix_from_bbox("E", [
    [[b_e[0] + 52, b_e[1] + 22], [b_e[0] + 52, b_e[3] - 22]],
    [[b_e[0] + 52, -648.0], [b_e[2] - 26, -648.0]],
    [[b_e[0] + 52, -366.0], [b_e[2] - 46, -366.0]],
    [[b_e[0] + 52, -52.0], [b_e[2] - 26, -52.0]],
])

b_f = glyphs["F"]["bbox"]
fix_from_bbox("F", [
    [[b_f[0] + 52, b_f[1] + 22], [b_f[0] + 52, b_f[3] - 22]],
    [[b_f[0] + 52, -648.0], [b_f[2] - 22, -648.0]],
    [[b_f[0] + 52, -356.0], [b_f[2] - 42, -356.0]],
])

b_h = glyphs["H"]["bbox"]
fix_from_bbox("H", [
    [[b_h[0] + 52, b_h[1] + 22], [b_h[0] + 52, b_h[3] - 22]],
    [[b_h[0] + 52, -362.0], [b_h[2] - 52, -362.0]],
    [[b_h[2] - 52, b_h[1] + 22], [b_h[2] - 52, b_h[3] - 22]],
])

b_t = glyphs["T"]["bbox"]
fix_from_bbox("T", [
    [[b_t[0] + 18, -648.0], [b_t[2] - 18, -648.0]],
    [[(b_t[0] + b_t[2]) * 0.5, -648.0], [(b_t[0] + b_t[2]) * 0.5, b_t[3] - 22]],
])

# 24b. "N" — clean left stem, diagonal, right stem
b_n = glyphs["N"]["bbox"]
xn_l, xn_r = b_n[0] + 52, b_n[2] - 52
fix_from_bbox("N", [
    [[xn_l, b_n[1] + 22], [xn_l, b_n[3] - 22]],
    [[xn_l + 6, b_n[1] + 32], [xn_r - 6, b_n[3] - 32]],
    [[xn_r, b_n[1] + 22], [xn_r, b_n[3] - 22]],
])

# 24c. "1" — clean top flag + stem
b_1 = glyphs["1"]["bbox"]
x1_stem = b_1[2] - 56
fix_from_bbox("1", [
    [[b_1[0] + 16, -540.0], [x1_stem - 8, -648.0]],
    [[x1_stem, -648.0], [x1_stem, b_1[3] - 22]],
])

# 24d. "6" — single clean loop stroke
b_6 = glyphs["6"]["bbox"]
x6_l, x6_r = b_6[0] + 48, b_6[2] - 48
x6_m = (x6_l + x6_r) * 0.5
fix_from_bbox("6", [[
    [x6_r - 8, -546.0],
    [x6_r - 18, -618.0],
    [x6_m, -652.0],
    [x6_l + 12, -614.0],
    [x6_l, -502.0],
    [x6_l, -172.0],
    [x6_l + 14, -84.0],
    [x6_m, -48.0],
    [x6_r - 14, -84.0],
    [x6_r, -206.0],
    [x6_r - 8, -338.0],
    [x6_m, -378.0],
    [x6_l + 10, -332.0],
]])

# 25. "&" — clean continuous figure-8 ampersand + diagonal tail
b_amp = glyphs["&"]["bbox"]
xa_l, xa_r = b_amp[0] + 48, b_amp[2] - 48
xa_m = (xa_l + xa_r) * 0.5
fix_from_bbox("&", [
    [[xa_r - 24, -552.0], [xa_r - 32, -622.0], [xa_m - 6, -652.0], [xa_l + 20, -618.0], [xa_l + 18, -514.0], [xa_m, -372.0], [xa_r - 6, -158.0], [xa_r, -24.0]],
    [[xa_m + 6, -396.0], [xa_l + 8, -322.0], [xa_l, -184.0], [xa_l + 18, -82.0], [xa_m - 2, -48.0], [xa_r - 24, -84.0], [xa_r - 12, -238.0]],
])

# Save cleaned JSON
with open(JSON_PATH, "w", encoding="utf-8") as f:
    json.dump(data, f, separators=(",", ":"))

counts = {ch: len(g["strokes"]) for ch, g in glyphs.items()}
print("Stroke counts per glyph:", counts)

# Rebuild preview image
CHARS = list("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,'-&/")
CELL_W, CELL_H = 180, 220
COLS = 7
ROWS = math.ceil(len(CHARS) / COLS)
sheet = Image.new("RGB", (COLS * CELL_W, ROWS * CELL_H), (255, 240, 220))
sdraw = ImageDraw.Draw(sheet)

STROKE_COLORS = [
    (121, 11, 19),
    (28, 102, 138),
    (184, 118, 42),
    (43, 20, 22),
    (160, 68, 92),
]

label_font = ImageFont.load_default()
small_scale = 0.165
base_font = ImageFont.truetype(FONT_PATH, int(round(upm * small_scale)))

for idx, ch in enumerate(CHARS):
    r, c = divmod(idx, COLS)
    ox = c * CELL_W
    oy = r * CELL_H
    sdraw.rectangle([ox + 4, oy + 4, ox + CELL_W - 4, oy + CELL_H - 4], outline=(216, 198, 178), width=1)
    g = glyphs.get(ch)
    if not g:
        continue
    adv_px = g["advance"] * small_scale
    gx = ox + (CELL_W - adv_px) / 2
    gy = oy + 170
    sdraw.text((gx, gy), ch, font=base_font, fill=(232, 212, 190), anchor="ls")
    sdraw.line([ox + 16, gy, ox + CELL_W - 16, gy], fill=(224, 205, 185), width=1)
    for si, stroke in enumerate(g["strokes"]):
        col = STROKE_COLORS[si % len(STROKE_COLORS)]
        pts = [(gx + x * small_scale, gy + y * small_scale) for x, y in stroke]
        if len(pts) >= 2:
            sdraw.line(pts, fill=col, width=5)
        sx, sy = pts[0]
        sdraw.ellipse([sx - 4, sy - 4, sx + 4, sy + 4], fill=(255, 255, 255), outline=col, width=2)
    sdraw.text((ox + 10, oy + 10), f"{ch} ({len(g['strokes'])})", font=label_font, fill=(43, 20, 22))

sheet.save(OUT_PREVIEW)
print("Saved cleaned preview:", OUT_PREVIEW)
