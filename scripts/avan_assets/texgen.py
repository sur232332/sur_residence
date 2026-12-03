"""
texgen.py - procedural 1K PBR texture sets for the Avan assets (albedo / normal / ORM + sign cards).
Everything is generated here (no downloaded textures). Lighting detail (window recess AO, joints)
is baked into the albedo so the browser needs no extra AO pass.

Run:  uv run --with numpy --with pillow python scripts/avan_assets/texgen.py
Out:  blender/tex_avan/*.png  (read by build_assets.py)
"""
import os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "blender", "tex_avan")
os.makedirs(OUT, exist_ok=True)
N = 1024
ARM = "/usr/share/fonts/truetype/noto/NotoSansArmenian-Bold.ttf"
LAT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def hx(c):
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32)


def noise(n, cells, seed, octaves=4):
    """smooth value noise 0..1, tileable"""
    rng = np.random.default_rng(seed)
    out = np.zeros((n, n), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        c = cells * (2 ** o)
        g = rng.random((c, c)).astype(np.float32)
        g = np.tile(g, (3, 3))
        im = Image.fromarray((g * 255).astype(np.uint8)).resize((n * 3, n * 3), Image.BICUBIC)
        a = np.asarray(im, np.float32)[n:2 * n, n:2 * n] / 255
        out += a * amp
        tot += amp
        amp *= 0.5
    return out / tot


def normal_from_height(h, strength=4.0):
    gy, gx = np.gradient(np.pad(h, 1, mode="wrap"))
    gx, gy = gx[1:-1, 1:-1], gy[1:-1, 1:-1]
    nx, ny, nz = -gx * strength, gy * strength, np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l, ny / l, nz / l], -1) * 0.5 + 0.5


def save(name, alb, height=None, rough=None, metal=None, strength=4.0, size=N):
    def w(arr, suffix, mode="RGB"):
        im = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8), mode)
        if im.size[0] != size:
            im = im.resize((size, size), Image.LANCZOS)
        im.save(os.path.join(OUT, f"{name}_{suffix}.png"), optimize=True)
    w(alb, "albedo")
    if height is not None:
        w(normal_from_height(height, strength), "normal")
    if rough is not None:
        m = metal if metal is not None else np.zeros_like(rough)
        w(np.stack([np.ones_like(rough), rough, m], -1), "orm")
    print("tex", name)


def grid_xy(n=N):
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    return x / n, 1 - y / n  # u right, v up (v=0 bottom = ground level)


# ───────────── wall materials (u, v in metres inside the tile) ─────────────
def blocks(um, vm, bw, bh, palette, seed, joint=0.012, offset=0.5):
    """ashlar tuff: staggered blocks bw x bh (m), each tinted from the palette"""
    row = np.floor(vm / bh)
    uu = um + (row % 2) * bw * offset
    col = np.floor(uu / bw)
    rng = np.random.default_rng(seed)
    ids = (row * 131 + col * 17).astype(np.int64) % 997
    tints = rng.random((997, 1)).astype(np.float32)
    pal = np.array([hx(c) for c in palette], np.float32)
    pick = (rng.random(997) * len(pal)).astype(int)
    base = pal[pick[ids]] * (0.9 + 0.2 * tints[ids])
    fu, fv = (uu / bw) % 1, (vm / bh) % 1
    ju, jv = joint / bw, joint / bh
    j = (fu < ju) | (fu > 1 - ju) | (fv < jv) | (fv > 1 - jv)
    return base, j


def pores(n, seed, amt=0.12):
    p = noise(n, 128, seed, 2)
    return 1 - amt * (p > 0.62)


# ───────────── window painter ─────────────
def window(alb, h, rgh, met, u, v, x0, x1, y0, y1, seed, frame=0.06, frame_col="#e8e6e0", cols=2, rows=1,
           warm=0.25, recess=0.18, tint=("#2a3f52", "#7f9bb3")):
    """paint one window (u,v in metres) incl. frame, mullions, sky reflection and a dark recess shadow"""
    rng = np.random.default_rng(seed)
    inside = (u >= x0) & (u <= x1) & (v >= y0) & (v <= y1)
    if not inside.any():
        return
    # reveal shadow (top + left darker = baked sun from upper right)
    sh = inside & ((v > y1 - recess) | (u < x0 + recess * 0.6))
    gx0, gx1, gy0, gy1 = x0 + frame, x1 - frame, y0 + frame, y1 - frame
    glass = (u > gx0) & (u < gx1) & (v > gy0) & (v < gy1)
    fr = inside & ~glass
    alb[fr] = hx(frame_col)
    # glass: sky gradient + clouds, sometimes warm curtains
    t = np.clip((v - gy0) / max(gy1 - gy0, 1e-3), 0, 1)
    c0, c1 = hx(tint[0]), hx(tint[1])
    g = c0 * (1 - t[..., None]) + c1 * t[..., None]
    if rng.random() < warm:
        cur = hx(rng.choice(["#d9c7a8", "#c9b79a", "#e3d6bd", "#b89c7e"]))
        mix = 0.55 + 0.25 * rng.random()
        g = g * (1 - mix) + cur * mix
    g = g * (0.92 + 0.16 * rng.random())
    alb[glass] = g[glass]
    # mullions
    for k in range(1, cols):
        mu = gx0 + (gx1 - gx0) * k / cols
        m = glass & (np.abs(u - mu) < frame * 0.45)
        alb[m] = hx(frame_col)
    for k in range(1, rows + 1):
        mv = gy0 + (gy1 - gy0) * (0.68 if rows == 1 else k / (rows + 1))
        m = glass & (np.abs(v - mv) < frame * 0.4)
        alb[m] = hx(frame_col)
    alb[sh & glass] *= 0.6
    h[inside] -= 0.6
    h[fr] += 0.25
    rgh[glass] = 0.08
    met[glass] = 0.55
    rgh[fr] = 0.4


def facade(name, Wm, Hm, wall, wins, extra=None, strength=5.0, seed=1):
    """Wm x Hm metre tile. wall(um, vm) -> (albedo, height, rough). wins = list of window kwargs."""
    u, v = grid_xy()
    um, vm = u * Wm, v * Hm
    alb, hgt, rgh = wall(um, vm)
    met = np.zeros_like(rgh)
    for i, w in enumerate(wins):
        w = dict(w)
        window(alb, hgt, rgh, met, um, vm, seed=seed * 100 + i, **w)
    if extra:
        extra(alb, hgt, rgh, met, um, vm)
    # large-scale weathering + soft vertical streaks
    n = noise(N, 6, seed + 9, 3)
    st = noise(N, 24, seed + 3, 2)
    streak = np.repeat(st[:1, :], N, 0) * 0.0 + np.tile(st[:, :1].T, (N, 1)) * 0
    alb *= (0.9 + 0.2 * n)[..., None]
    save(name, alb, hgt, rgh, met, strength)


def tuff_wall(palette, bw=0.6, bh=0.3, seed=2, rough=0.88):
    def f(um, vm):
        base, j = blocks(um, vm, bw, bh, palette, seed)
        p = pores(N, seed + 1)
        alb = base * p[..., None]
        alb[j] = alb[j] * 0.72
        h = noise(N, 48, seed + 4, 3) * 0.3 - j.astype(np.float32) * 0.5
        r = np.full(h.shape, rough, np.float32)
        return alb, h, r
    return f


def plaster_wall(color, seed=3, rough=0.92):
    def f(um, vm):
        n = noise(N, 96, seed, 3)
        alb = np.ones((N, N, 3), np.float32) * hx(color) * (0.94 + 0.12 * n)[..., None]
        return alb, n * 0.25, np.full(n.shape, rough, np.float32)
    return f


def bays(Wm, Hm, nb, nf, wx, wy0, wh, **kw):
    """regular window grid: nb bays x nf floors; window width wx, sill height wy0, height wh"""
    bw, fh = Wm / nb, Hm / nf
    out = []
    for i in range(nb):
        for j in range(nf):
            cx = (i + 0.5) * bw
            out.append(dict(x0=cx - wx / 2, x1=cx + wx / 2, y0=j * fh + wy0, y1=j * fh + wy0 + wh, **kw))
    return out


def string_course(alb, hgt, um, vm, every, band, col, Hm):
    for k in range(int(Hm / every) + 1):
        m = np.abs(vm - k * every) < band / 2
        alb[m] = hx(col) * 0.97
        hgt[m] += 0.3


def build_all():
    TUFF_PINK = ["#c98f7e", "#bf8574", "#d49c88", "#b97c6c", "#cf9886"]
    TUFF_APRI = ["#d9915f", "#cf8552", "#e09e6b", "#c97c4b", "#dba071"]
    TRAV = ["#efe9dc", "#e8e0cf", "#f3eee4", "#e2d9c6"]

    # 1 residential 9-storey: pink tuff, 2 bays x 2 floors (6.6 x 5.6 m)
    facade("res_wall", 6.6, 5.6, tuff_wall(TUFF_PINK, seed=11),
           bays(6.6, 5.6, 2, 2, 1.5, 0.85, 1.5, frame_col="#ece9e2", cols=2),
           extra=lambda a, h, r, m, u, v: string_course(a, h, u, v, 2.8, 0.12, "#b07868", 5.6), seed=11)
    # loggia back wall: plaster + balcony door + window
    lw = [dict(x0=0.35, x1=1.15, y0=0.05, y1=2.3, cols=1, frame_col="#f0eee8"),
          dict(x0=1.45, x1=2.95, y0=0.9, y1=2.35, cols=2, frame_col="#f0eee8")]
    lw += [dict(w, y0=w["y0"] + 2.8, y1=w["y1"] + 2.8) for w in lw]
    facade("loggia", 3.3, 5.6, plaster_wall("#e7dccb", 12), lw, seed=12)
    # 2 Avan View tower: apricot tuff + white travertine slabs, tall glazing
    facade("avan_tuff", 6.0, 6.0, tuff_wall(TUFF_APRI, 0.9, 0.45, 21),
           bays(6.0, 6.0, 2, 2, 1.7, 0.6, 1.9, frame_col="#3a3d40", cols=2, tint=("#1d2a35", "#6e8698")), seed=21)
    facade("avan_trav", 6.0, 6.0, tuff_wall(TRAV, 1.2, 0.6, 22, rough=0.6), [], seed=22, strength=3)
    # 3 curtain wall (Yerevan City entrance, Gold's Gym panorama, school foyer): 1.5 m mullions, spandrels
    def curtain(um, vm):
        a = np.zeros((N, N, 3), np.float32)
        t = (vm % 4.0) / 4.0
        sky = hx("#2c4456") * (1 - t[..., None]) + hx("#93aec2") * t[..., None]
        n = noise(N, 8, 31, 3)
        a[:] = sky * (0.85 + 0.3 * n)[..., None]
        h = np.zeros((N, N), np.float32)
        r = np.full((N, N), 0.06, np.float32)
        mu = (um % 1.5) < 0.07
        mv = (vm % 4.0) < 0.09
        spandrel = ((vm % 4.0) > 3.3)
        a[spandrel] = hx("#3a434c") * 0.9
        a[mu | mv] = hx("#b9bec4")
        h[mu | mv] = 0.6
        r[mu | mv] = 0.3
        return a, h, r
    def cw_extra(a, h, r, m, u, v):
        glass = r < 0.1
        m[glass] = 0.6
        m[~glass] = 0.8
    facade("curtain", 6.0, 8.0, curtain, [], extra=cw_extra, seed=31, strength=3)
    # 4 metal composite cladding (Yerevan City box): silver panels + vertical ribs
    def metal(um, vm):
        ribs = 0.5 + 0.5 * np.cos((um % 0.25) / 0.25 * 2 * np.pi)
        pj = ((um % 1.5) < 0.02) | ((vm % 1.0) < 0.015)
        n = noise(N, 16, 41, 3)
        a = np.ones((N, N, 3), np.float32) * hx("#c3c7cc") * (0.88 + 0.08 * ribs + 0.08 * n)[..., None]
        a[pj] *= 0.55
        h = ribs * 0.4 - pj.astype(np.float32) * 0.8
        r = 0.32 + 0.1 * n
        return a, h, r
    def metal_extra(a, h, r, m, u, v):
        m[:] = 0.75
    facade("metal", 6.0, 6.0, metal, [], extra=metal_extra, seed=41, strength=2.5)
    # 5 polyclinic: beige plaster, rhythmic windows, tuff plinth band
    facade("clinic", 7.2, 6.6, plaster_wall("#e2d2b0", 51),
           bays(7.2, 6.6, 2, 2, 2.1, 0.95, 1.6, frame_col="#f4f2ec", cols=3),
           extra=lambda a, h, r, m, u, v: string_course(a, h, u, v, 3.3, 0.18, "#cdb894", 6.6), seed=51)
    # 6 school: light pink tuff, big classroom windows (3 per bay)
    facade("school", 7.2, 7.2, tuff_wall(["#d8b7a3", "#cfae99", "#e0c0ad", "#c8a28d"], 0.6, 0.3, 61),
           bays(7.2, 7.2, 2, 2, 2.8, 0.9, 2.1, frame_col="#f2f0ea", cols=3), seed=61)
    # 7 daycare: warm yellow plaster, rounded colourful window frames
    facade("daycare", 6.4, 6.4, plaster_wall("#f0c978", 71),
           [dict(w, frame_col=c) for w, c in zip(bays(6.4, 6.4, 2, 2, 1.8, 0.8, 1.6, cols=2), ["#e8541e", "#3f8fd0", "#6cbf5a", "#9b6fd0"])],
           seed=71)
    # 8 gym walls: dark graphite panels
    def graphite(um, vm):
        n = noise(N, 32, 81, 3)
        pj = ((um % 2.0) < 0.02) | ((vm % 1.2) < 0.02)
        a = np.ones((N, N, 3), np.float32) * hx("#3b3f45") * (0.9 + 0.2 * n)[..., None]
        a[pj] *= 0.6
        return a, pj.astype(np.float32) * -0.8 + n * 0.1, 0.45 + 0.1 * n
    facade("graphite", 6.0, 6.0, graphite, [], seed=81, strength=2)
    # 9 basalt plinth, roof membrane, concrete, paving
    facade("basalt", 4.0, 4.0, tuff_wall(["#4a4746", "#55514f", "#423f3e", "#5b5654"], 0.8, 0.4, 91, rough=0.8), [], seed=91)
    def roof(um, vm):
        n = noise(N, 128, 101, 3)
        seam = (um % 1.0) < 0.012
        a = np.ones((N, N, 3), np.float32) * hx("#77787a") * (0.85 + 0.25 * n)[..., None]
        a[seam] *= 0.8
        return a, n * 0.4 + seam.astype(np.float32) * 0.5, np.full((N, N), 0.9, np.float32)
    facade("roof", 8.0, 8.0, roof, [], seed=101)
    facade("concrete", 4.0, 4.0, plaster_wall("#bdb9b1", 111, 0.85), [], seed=111)

    # ── garage gates: 2x2 atlas of painted ribbed sheet-metal doors (green / blue / brown / grey), rust streaks
    def gates(um, vm):
        a = np.zeros((N, N, 3), np.float32); h = np.zeros((N, N), np.float32); r = np.full((N, N), 0.55, np.float32)
        cols = ["#3f5f45", "#34506e", "#6a4a32", "#6b6f73"]
        n = noise(N, 24, 151, 3); st = noise(N, 64, 152, 2)
        for k, c in enumerate(cols):
            x0, y0 = (k % 2) * 0.5, (k // 2) * 0.5
            m = (u >= x0) & (u < x0 + 0.5) & (v >= y0) & (v < y0 + 0.5)
            lu, lv = (u - x0) * 2, (v - y0) * 2
            rib = 0.5 + 0.5 * np.cos(lu * 2 * np.pi * 14)
            frame = (lu < 0.04) | (lu > 0.96) | (lv < 0.03) | (lv > 0.97) | (np.abs(lu - 0.5) < 0.012)
            rust = (st > 0.62) & (lv < 0.35 + 0.3 * n)
            col = hx(c) * (0.85 + 0.15 * rib + 0.1 * n)[..., None]
            col[rust] = col[rust] * 0.6 + hx("#7a4b2a") * 0.4
            col[frame] = hx("#2a2c2e")
            a[m] = col[m]; h[m] = (rib * 0.4 + frame * 0.6)[m]; r[m] = np.where(rust, 0.85, 0.5)[m]
        return a, h, r
    u, v = grid_xy()
    facade("gates", 1.0, 1.0, gates, [], extra=lambda a, h, r, m, uu, vv: m.__setitem__(slice(None), 0.35), seed=151, strength=3)

    # ── vegetation: bark + leaf cluster cards (RGBA) ──
    u, v = grid_xy(512)
    n = noise(512, 4, 121, 4)
    fib = noise(512, 64, 122, 2)
    stre = np.abs(np.sin((u * 18 + n * 3) * np.pi))
    bark = hx("#5a4636") * (0.6 + 0.5 * stre * fib)[..., None]
    save("bark", bark, stre * fib, np.full((512, 512), 0.9, np.float32), size=512)
    leaf_card("oak_leaves", seed=131, greens=["#3f6a2a", "#4d7a31", "#5d8a3a", "#36602a", "#6b963f"], leaf=(15, 10), count=520)
    leaf_card("poplar_leaves", seed=141, greens=["#58873a", "#6a9a42", "#4b7a33", "#7fa84a", "#8cb052"], leaf=(9, 8), count=700)

    # ── signage (Armenian text rendered with Noto Sans Armenian) ──
    sign("sign_city", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#f5f5f2"),
        d.rectangle([20, 20, 520, H - 20], fill="#1f4fa0"),
        txt(d, "ԵՐԵՎԱՆ", (270, H // 2), 112, ARM, "#ffffff"),
        d.rectangle([540, 20, W - 20, H - 20], fill="#d8232a"),
        txt(d, "CITY", (782, H // 2), 150, LAT, "#ffffff")))
    sign("sign_gym", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#111111"),
        d.ellipse([28, 28, 228, 228], fill="#f3c316"), d.ellipse([48, 48, 208, 208], fill="#111111"),
        txt(d, "G", (128, 124), 120, LAT, "#f3c316"),
        txt(d, "GOLD'S GYM", (630, 108), 92, LAT, "#f3c316"),
        txt(d, "ԱՎԱՆ", (630, 205), 46, ARM, "#ffffff")))
    sign("sign_clinic", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#ffffff"),
        d.rectangle([40, 70, 200, 186], fill="#d8232a"), d.rectangle([62, 40, 178, 216], fill="#d8232a"),
        txt(d, "ՊՈԼԻԿԼԻՆԻԿԱ", (560, 105), 72, ARM, "#1b3c6e"), txt(d, "N12", (900, 105), 64, LAT, "#1b3c6e"),
        txt(d, "ԱՎԱՆ", (620, 188), 46, ARM, "#d8232a")))
    sign("sign_culture", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#7a1f1f"),
        d.rectangle([10, 10, W - 10, H - 10], outline="#e8c77a", width=6),
        txt(d, "ԱՎԱՆԻ ՄՇԱԿՈՒՅԹԻ ՏՈՒՆ", (W // 2, H // 2), 74, ARM, "#f6e7c1")))
    sign("sign_school", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#1b3c6e"),
        txt(d, "ԴՊՐՈՑ", (W // 2, H // 2), 130, ARM, "#ffffff")))
    sign("sign_daycare", 1024, 256, lambda d, W, H: (
        d.rectangle([0, 0, W, H], fill="#ffffff"),
        *[txt(d, ch, (90 + i * 76, H // 2), 96, ARM, c) for i, (ch, c) in
          enumerate(zip("ՄԱՆԿԱՊԱՐՏԵԶ", ["#e8541e", "#3f8fd0", "#6cbf5a", "#f3a51c", "#9b6fd0", "#e8541e", "#3f8fd0", "#6cbf5a", "#f3a51c", "#9b6fd0", "#e8541e"]))]))


def txt(d, s, xy, size, fontp, fill):
    f = ImageFont.truetype(fontp, size)
    d.text(xy, s, font=f, fill=fill, anchor="mm")


def sign(name, W, H, draw):
    im = Image.new("RGB", (W, H), "white")
    draw(ImageDraw.Draw(im), W, H)
    im.save(os.path.join(OUT, f"{name}_albedo.png"))
    print("tex", name)


def leaf_card(name, seed, greens, leaf, count):
    """RGBA card of overlapping leaves on a branchlet skeleton; alpha cut-out on the web"""
    S = 1024
    rng = np.random.default_rng(seed)
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # twigs
    for _ in range(10):
        x0, y0 = S / 2 + rng.normal(0, 40), S * 0.95
        x1, y1 = rng.uniform(0.1, 0.9) * S, rng.uniform(0.08, 0.6) * S
        d.line([x0, y0, x1, y1], fill=(78, 60, 44, 255), width=int(rng.uniform(5, 9)))
    cx, cy, R = S / 2, S * 0.45, S * 0.42
    for i in range(count):
        a, r = rng.uniform(0, 2 * np.pi), R * np.sqrt(rng.random())
        x, y = cx + np.cos(a) * r, cy + np.sin(a) * r * 1.05
        L, Wd = leaf[0] * rng.uniform(1.6, 2.6), leaf[1] * rng.uniform(1.6, 2.6)
        ang = rng.uniform(0, 360)
        col = hx(greens[int(rng.random() * len(greens))]) * rng.uniform(0.8, 1.2)
        # light from top: brighter upper leaves
        col = col * (1.15 - 0.35 * (y / S))
        c = tuple(int(min(1, k) * 255) for k in col) + (255,)
        lf = Image.new("RGBA", (int(L * 2 + 4), int(L * 2 + 4)), (0, 0, 0, 0))
        ld = ImageDraw.Draw(lf)
        ld.ellipse([L - Wd / 2 + 2, 2, L + Wd / 2 + 2, 2 * L + 2], fill=c)
        ld.line([L + 2, 4, L + 2, 2 * L], fill=tuple(int(k * 0.75) for k in c[:3]) + (255,), width=1)
        lf = lf.rotate(ang, resample=Image.BICUBIC)
        im.alpha_composite(lf, (int(x - L), int(y - L)))
    im = im.resize((512, 512), Image.LANCZOS)
    im.save(os.path.join(OUT, f"{name}_albedo.png"))
    print("tex", name)


if __name__ == "__main__":
    import sys
    if "--signs" in sys.argv:
        _f = facade
        globals()["facade"] = lambda *a, **k: None
        globals()["save"] = lambda *a, **k: None
        globals()["leaf_card"] = lambda *a, **k: None
    if "--only" in sys.argv:
        import re
        want = sys.argv[sys.argv.index("--only") + 1]
        _fac, _sv = facade, save
        globals()["facade"] = lambda name, *a, **k: _fac(name, *a, **k) if name == want else None
        globals()["leaf_card"] = lambda *a, **k: None
        globals()["sign"] = lambda *a, **k: None
    build_all()
