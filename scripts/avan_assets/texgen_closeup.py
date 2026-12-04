"""
texgen_closeup.py - 1K WebP PBR sets for the close-up ArchViz pass of the procedural Avan buildings.

  tuff_wall      pale ashlar tuff (tinted per building by vertex colour), deep joints + volcanic pores
  basalt         dark porous basalt plinth, rough-hewn blocks with vesicles
  apron          concrete building apron (otmostka) with expansion joints + aggregate
  glass_room     2x2 interior-depth atlas behind the window glass (sheer curtain / blinds / room / half curtain)
                 + emissive map (warm 2700-3500K lit cells only, used at twilight/night)

All maps are generated here (no downloads). Albedo + normal (OpenGL, +Y up) + ORM (R=AO, G=rough, B=metal).

Run:  uv run --with numpy --with pillow python scripts/avan_assets/texgen_closeup.py
Out:  public/textures/avan/*.webp
"""
import os
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from texgen import noise, normal_from_height, blocks, hx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "public", "textures", "avan")
os.makedirs(OUT, exist_ok=True)
N = 1024


def grid(tile_m):
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    return x / N * tile_m, (1 - y / N) * tile_m


def save(name, alb=None, height=None, strength=4.0, ao=None, rough=None, metal=None, emissive=None):
    def w(arr, suffix):
        im = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8), "RGB")
        im.save(os.path.join(OUT, f"{name}_{suffix}.webp"), quality=88, method=6)
    if alb is not None:
        w(alb, "albedo")
    if height is not None:
        w(normal_from_height(height, strength), "normal")
    if rough is not None:
        occ = ao if ao is not None else np.ones_like(rough)
        w(np.stack([occ, rough, metal if metal is not None else np.zeros_like(rough)], -1), "orm")
    if emissive is not None:
        w(emissive, "emissive")
    print("tex", name)


def joint_profile(um, vm, bw, bh, offset=0.5, width=0.014):
    """0 inside the joint -> 1 on the block face, with a 2 cm chamfer (gives the bevel in the normal map)"""
    row = np.floor(vm / bh)
    uu = um + (row % 2) * bw * offset
    du = np.minimum(uu % bw, bw - uu % bw)
    dv = np.minimum(vm % bh, bh - vm % bh)
    d = np.minimum(du, dv)
    return np.clip((d - width * 0.5) / 0.02, 0, 1)


def vesicles(seed, cells, thresh, n=N):
    p = noise(n, cells, seed, 2)
    return np.clip((p - thresh) / (1 - thresh), 0, 1)


# ───────────── 1. pale Armenian tuff ashlar (2.4 m tile, 0.8 x 0.4 m blocks) ─────────────
def tuff():
    T = 2.4
    um, vm = grid(T)
    pal = ["#f4efe6", "#ebe3d6", "#f7f3ec", "#e6ddcf", "#efe8dc"]
    base, _ = blocks(um, vm, 0.8, 0.4, pal, 11)
    face = joint_profile(um, vm, 0.8, 0.4, width=0.008)
    big = noise(N, 6, 21, 3)
    chisel = noise(N, 64, 22, 3)
    pore_s = vesicles(23, 160, 0.66)
    pore_l = vesicles(24, 48, 0.78)
    alb = base * (0.93 + 0.1 * big)[..., None]
    alb *= (1 - 0.28 * pore_s - 0.35 * pore_l)[..., None]
    alb = alb * (0.8 + 0.2 * face)[..., None]
    height = face * 0.9 + chisel * 0.35 + big * 0.2 - pore_s * 0.45 - pore_l * 0.7
    ao = np.clip(0.7 + 0.3 * face, 0, 1) * (1 - 0.25 * pore_l)
    rough = np.clip(0.80 + 0.06 * chisel + 0.06 * (1 - face), 0.78, 0.9)
    save("tuff_wall", alb, height, strength=9.0, ao=ao, rough=rough)


# ───────────── 2. dark porous basalt plinth (2.4 m tile, 0.8 x 0.4 m rough-hewn blocks) ─────────────
def basalt():
    T = 2.4
    um, vm = grid(T)
    pal = ["#4a4a4d", "#424346", "#505052", "#3d3e42", "#47484b"]
    base, _ = blocks(um, vm, 0.8, 0.4, pal, 31)
    face = joint_profile(um, vm, 0.8, 0.4, width=0.02)
    hewn = noise(N, 24, 32, 4)
    grain = noise(N, 256, 33, 2)
    ves = vesicles(34, 200, 0.6)
    ves_l = vesicles(35, 64, 0.74)
    alb = base * (0.85 + 0.25 * hewn + 0.12 * (grain - 0.5))[..., None]
    alb *= (1 - 0.45 * ves - 0.5 * ves_l)[..., None]
    alb *= (0.55 + 0.45 * face)[..., None]
    height = face * 1.0 + hewn * 0.6 + grain * 0.15 - ves * 0.6 - ves_l * 0.9
    ao = np.clip(0.5 + 0.5 * face, 0, 1) * (1 - 0.3 * ves_l)
    rough = np.clip(0.84 + 0.1 * grain - 0.06 * hewn, 0.8, 0.96)
    save("basalt", alb, height, strength=10.0, ao=ao, rough=rough)


# ───────────── 3. concrete apron / otmostka (u along the wall, v across; 2.4 m tile, joints every 1.2 m) ─────────────
def apron():
    T = 2.4
    um, vm = grid(T)
    agg = noise(N, 300, 41, 1)
    mott = noise(N, 8, 42, 4)
    stain = noise(N, 3, 43, 3)
    col = hx("#b9b6ae")
    alb = np.ones((N, N, 3), np.float32) * col
    alb *= (0.9 + 0.12 * mott + 0.08 * (agg - 0.5))[..., None]
    alb *= (1 - 0.12 * np.clip((stain - 0.55) * 4, 0, 1))[..., None]
    dj = np.minimum(um % 1.2, 1.2 - um % 1.2)
    joint = np.clip((dj - 0.008) / 0.012, 0, 1)
    alb *= (0.45 + 0.55 * joint)[..., None]
    height = joint * 0.8 + agg * 0.25 + mott * 0.15
    rough = np.clip(0.8 + 0.1 * mott - 0.08 * np.clip((stain - 0.55) * 4, 0, 1), 0.7, 0.95)
    ao = 0.6 + 0.4 * joint
    save("apron", alb, height, strength=5.0, ao=ao, rough=rough)


# ───────────── 4. glass interior-depth atlas (2 x 2 cells) + emissive ─────────────
def glass_room():
    C = N // 2
    alb = np.zeros((N, N, 3), np.float32)
    emi = np.zeros((N, N, 3), np.float32)
    y, x = np.mgrid[0:C, 0:C].astype(np.float32)
    u, v = x / C, 1 - y / C
    warm_hi, warm_lo = hx("#ffc27a"), hx("#ff9f4a")  # ~3200 K / ~2700 K

    def room(seed):
        # perspective room: darker back wall, lighter ceiling band, floor, a sofa/cabinet silhouette
        back = np.ones((C, C, 3), np.float32) * hx("#2c3036")
        back[v > 0.82] = hx("#4a4d52")  # ceiling
        back[v < 0.16] = hx("#2a2420")  # floor
        rng = np.random.default_rng(seed)
        fx = rng.uniform(0.15, 0.5)
        furn = (u > fx) & (u < fx + 0.38) & (v > 0.16) & (v < 0.34)
        back[furn] = hx("#1b1c1f")
        n = noise(C, 16, seed, 2)
        return back * (0.85 + 0.3 * n)[..., None]

    def sheer(seed, cover=1.0):
        folds = 0.5 + 0.5 * np.sin(u * np.pi * 22 + noise(C, 8, seed, 2) * 3)
        c = hx("#8f8c86") * (0.6 + 0.12 * folds)[..., None]
        return c, (u < cover)

    cells = []
    # 0: sheer curtain, lit
    c, m = sheer(51)
    cells.append((c, 1.0, 0.9))
    # 1: horizontal blinds, dark
    sl = (np.sin(v * np.pi * 46) > -0.2).astype(np.float32)
    cells.append((hx("#6f757b") * (0.45 + 0.15 * sl)[..., None], 0.0, 0.0))
    # 2: open room, lit (ceiling lamp glow)
    r = room(53)
    cells.append((r, 1.0, 0.6))
    # 3: half curtain + dark room
    r2 = room(54)
    c2, m2 = sheer(55, 0.42)
    r2[m2] = c2[m2]
    cells.append((r2, 0.0, 0.0))

    for k, (img, lit, cur) in enumerate(cells):
        ox, oy = (k % 2) * C, (k // 2) * C
        alb[oy:oy + C, ox:ox + C] = img
        if lit:
            # warm interior light: brightest at the ceiling lamp, falls off to the floor; curtain glows evenly
            glow = np.clip(1.15 - ((u - 0.5) ** 2 * 2.2 + (v - 0.78) ** 2 * 1.6), 0, 1)
            g = glow * (1 - cur) + cur * 0.85
            mix = warm_hi * g[..., None] + warm_lo * (1 - g)[..., None]
            emi[oy:oy + C, ox:ox + C] = mix * (0.25 + 0.75 * g)[..., None]
    save("glass_room", alb, emissive=emi)


if __name__ == "__main__":
    tuff()
    basalt()
    apron()
    glass_room()
