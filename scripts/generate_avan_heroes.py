"""
generate_avan_heroes.py - Gold's Gym Avan + Avan polyclinic (detailed, <= 20k tris each)
-> public/models/golds_gym.glb, public/models/polyclinic.glb (Draco).

Run (terminal, project folder):  blender --background --python scripts/generate_avan_heroes.py
Same convention as generate_avan_glb.py: 1 unit = 1 m, origin = footprint centre on the ground,
long facade along X, front facing -Y.
"""
import bpy, bmesh, math, os, sys, random
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import generate_avan_glb as G  # helpers only (its build runs under __main__)

rnd = random.Random(12)
ARM_FONTS = ["/usr/share/fonts/truetype/noto/NotoSansArmenian-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
LAT_FONTS = ["/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]


def font(paths):
    for p in paths:
        if os.path.isfile(p):
            return bpy.data.fonts.load(p, check_existing=True)
    return None


def text(B, m, body, size, matrix, fnt=None, extrude=0.08):
    t = G.text_object(body, size=size, extrude=extrude)
    t.data.resolution_u = 2
    t.data.bevel_depth = 0.0
    if fnt:
        t.data.font = fnt
    B.mesh_from_object(m, t, matrix)
    bpy.data.objects.remove(t, do_unlink=True)


def mat_pbr(name, img, normal=None, rough=0.85, color="#ffffff"):
    m = G.mat(name, color, rough=rough, image=img)
    if normal is not None:
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = normal
        normal.colorspace_settings.name = "Non-Color"
        nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = 1.0
        nt.links.new(tx.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def glass_mat(name, color, tint=0.8):
    m = G.mat(name, color, metal=0.1, rough=0.05)
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    key = "Transmission Weight" if "Transmission Weight" in bsdf.inputs else "Transmission"
    bsdf.inputs[key].default_value = tint
    return m

# ── procedural images (exportable: glTF keeps images, not node noise) ──
def noise_painter(base, var):
    b = G.srgb(base)
    return lambda x, y: [max(0, min(1, c + (rnd.random() - 0.5) * var)) for c in b]


def tuff_block_painter(base, course=32, block=64):
    b = G.srgb(base)
    def p(x, y):
        row = y // course
        joint = y % course < 2 or (x + (row % 2) * block // 2) % block < 2
        rr = random.Random(row * 977 + (x + (row % 2) * block // 2) // block)
        tone = 1 + (rr.random() - 0.5) * 0.12
        n = (rnd.random() - 0.5) * 0.08
        k = 0.72 if joint else tone
        return [max(0, min(1, c * k + n)) for c in b]
    return p


def tuff_normal_painter(course=32, block=64):
    def p(x, y):
        row = y // course
        nx = ny = 0.0
        if y % course == 2: ny = 0.22
        if y % course == course - 1: ny = -0.22
        xx = (x + (row % 2) * block // 2) % block
        if xx == 2: nx = 0.22
        if xx == block - 1: nx = -0.22
        nx += (rnd.random() - 0.5) * 0.12; ny += (rnd.random() - 0.5) * 0.12
        return [0.5 + nx * 0.5, 0.5 + ny * 0.5, 1.0]
    return p

# ── rounded-rectangle helpers (Gold's Gym has rounded ends) ──
def rr_points(L, D, r, seg=5):
    pts = []
    for cx, cy, a0 in ((L / 2 - r, -D / 2 + r, -90), (L / 2 - r, D / 2 - r, 0), (-L / 2 + r, D / 2 - r, 90), (-L / 2 + r, -D / 2 + r, 180)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def rprism(B, m, L, D, r, z0, h, seg=5):
    vs = [B.bm.verts.new((x, y, z0)) for x, y in rr_points(L, D, r, seg)]
    f = B.bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(B.bm, geom=[f])
    nv = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(B.bm, vec=(0, 0, h), verts=nv)
    faces = list({fc for v in vs + nv for fc in v.link_faces})
    bmesh.ops.recalc_face_normals(B.bm, faces=faces)
    B._finish([], faces, m)


def perimeter_samples(L, D, r, step, seg=5):
    pts = rr_points(L, D, r, seg)
    pts.append(pts[0])
    segs, total = [], 0.0
    for a, b in zip(pts, pts[1:]):
        l = math.dist(a, b); segs.append((a, b, total, l)); total += l
    n = max(4, round(total / step)); out = []
    for i in range(n):
        s = total * i / n
        for a, b, s0, l in segs:
            if s0 <= s <= s0 + l and l > 0:
                t = (s - s0) / l
                out.append(((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), math.atan2(b[1] - a[1], b[0] - a[0])))
                break
    return out, total


def cyl_between(B, m, p0, p1, r, seg=8):
    d = Vector(p1) - Vector(p0)
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    B.cyl(m, r, r, d.length, p0[0], p0[1], p0[2], seg=seg, rot=rot)


def modifier_mesh(B, m, verts, faces, mods):
    """helper object with real Blender modifiers (Solidify / Bevel / Array); merged evaluated into the builder"""
    me = bpy.data.meshes.new("tmp_mod"); me.from_pydata(verts, [], faces); me.update()
    ob = bpy.data.objects.new("tmp_mod", me); bpy.context.scene.collection.objects.link(ob)
    for kind, kw in mods:
        md = ob.modifiers.new(kind, kind)
        for k, v in kw.items():
            setattr(md, k, v)
    B.mesh_from_object(m, ob, Matrix.Identity(4))
    bpy.data.objects.remove(ob, do_unlink=True)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)

# ───────────────────────── Gold's Gym Avan ─────────────────────────
def golds_gym():
    G.clear()
    B = G.Builder()
    white = G.mat("CompositeWhite", "#eef0ef", metal=0.15, rough=0.32)
    grey = G.mat("CompositeGrey", "#c3c7cb", metal=0.2, rough=0.36)
    concrete = G.mat("Concrete", "#a9a59c", rough=0.9)
    steel = G.mat("Steel", "#3c4148", metal=0.85, rough=0.3)
    glass = glass_mat("GymGlass", "#3b5266", 0.8)
    interior = G.mat("Interior", "#26282c", rough=0.8)
    warm = G.mat("CeilingLight", "#ffe2b0", rough=0.4, emit="#ffd08a", emit_strength=4.0)
    gold = G.mat("SignGold", "#e0a91c", metal=0.6, rough=0.3, emit="#ffbe2e", emit_strength=2.2)
    black = G.mat("SignBlack", "#111111", rough=0.4)
    flags = [G.mat("Flag" + c, c, rough=0.7) for c in ("#d6262b", "#1d4fa3", "#f2a900")]

    L, D, R = 57.6, 26.0, 6.5
    rprism(B, concrete, L + 1.0, D + 1.0, R + 0.5, 0.0, 0.8)                 # plinth on the slope
    rprism(B, interior, L - 9, D - 9, R - 3, 0.8, 11.0)                       # interior core (depth behind glass)
    for z0, z1 in ((0.8, 4.6), (5.4, 9.0)):                                   # two panoramic glass tiers
        rprism(B, glass, L - 0.6, D - 0.6, R - 0.3, z0, z1 - z0)
        for (x, y), a in perimeter_samples(L - 0.6, D - 0.6, R - 0.3, 2.4)[0]:  # mullions
            B.box(steel, 0.12, 0.3, z1 - z0, x, y, z0, rz=a)
        for off in (2.0, 4.0):                                                # warm ceiling light lines inside
            for sgn in (-1, 1):
                B.box(warm, L - 14, 0.25, 0.06, 0, sgn * (D / 2 - off), z1 - 0.12)
    rprism(B, white, L, D, R, 4.6, 0.8)                                       # floor slab band
    # composite fascia: panel strips with real Solidify + Bevel modifiers (gaps = panel joints)
    samples, total = perimeter_samples(L + 0.6, D + 0.6, R + 0.3, 2.4)
    for row, (z0, z1, m) in enumerate(((9.0, 10.8, grey), (10.85, 12.6, white))):
        verts, faces = [], []
        for i, ((x, y), a) in enumerate(samples):
            (x2, y2), _ = samples[(i + 1) % len(samples)]
            dx, dy = x2 - x, y2 - y; l = math.hypot(dx, dy); g = 0.025 / max(l, 1e-6)
            p0 = (x + dx * g, y + dy * g); p1 = (x2 - dx * g, y2 - dy * g)
            k = len(verts)
            verts += [(p0[0], p0[1], z0), (p1[0], p1[1], z0), (p1[0], p1[1], z1), (p0[0], p0[1], z1)]
            faces.append((k, k + 1, k + 2, k + 3))
        modifier_mesh(B, m, verts, faces, [("SOLIDIFY", dict(thickness=0.22, offset=0.0)),
                                           ("BEVEL", dict(width=0.025, segments=1, limit_method="ANGLE"))])
    rprism(B, concrete, L - 0.2, D - 0.2, R - 0.1, 11.0, 0.9)                 # roof slab (fascia = parapet)
    # entrance canopy + doors
    B.box(white, 12.0, 3.4, 0.35, 0, -D / 2 - 1.5, 4.0, bevel=0.05)
    for x in (-5.5, 5.5):
        B.cyl(steel, 0.14, 0.14, 4.0, x, -D / 2 - 2.9, 0.0, seg=10)
    B.box(steel, 6.0, 0.2, 3.0, 0, -D / 2 + 0.25, 0.8)
    B.box(interior, 6.0, 0.3, 0.6, 22.5, -D / 2 - 0.2, 0.0)                    # garage entrance (photo, right)
    B.box(steel, 6.4, 0.25, 0.25, 22.5, -D / 2 - 0.3, 3.0)
    # gym machines behind the glass: treadmills (ground tier), bikes (upper tier)
    for i in range(14):
        x = -19.5 + i * 3.0
        y = -D / 2 + 2.2
        B.box(black, 0.8, 1.8, 0.3, x, y, 0.8); B.box(steel, 0.08, 0.08, 1.2, x, y - 0.8, 1.1); B.box(black, 0.7, 0.15, 0.4, x, y - 0.8, 2.2)
        B.box(black, 0.5, 1.2, 0.5, x, y, 5.4); B.box(steel, 0.08, 0.08, 0.9, x, y - 0.5, 5.9); B.box(black, 0.35, 0.3, 0.12, x, y + 0.3, 6.3)
    # sign: 3D GOLD'S GYM letters + round yellow/black logo on the white fascia
    fy = -(D + 0.6) / 2 - 0.11
    text(B, gold, "GOLD'S GYM", 2.4, Matrix.Translation((3.0, fy, 9.95)) @ Matrix.Rotation(math.pi / 2, 4, "X"), font(LAT_FONTS), 0.12)
    toY = Matrix.Rotation(math.pi / 2, 4, "X")
    B.cyl(black, 1.75, 1.75, 0.1, -13.5, fy, 11.7, seg=28, rot=toY)
    B.cyl(gold, 1.5, 1.5, 0.18, -13.5, fy, 11.7, seg=28, rot=toY)
    B.box(black, 1.7, 0.1, 0.16, -13.5, fy - 0.2, 11.62)
    for x in (-14.25, -12.75):
        B.box(black, 0.22, 0.12, 0.8, x, fy - 0.22, 11.3)
    # roof: AC units, ducts, flags
    for (x, y) in ((-18, 4), (-10, -3), (8, 5), (17, -2)):
        B.box(grey, 3.0, 1.8, 1.4, x, y, 11.9, bevel=0.06)
    for y in (-1.0, 1.2):
        B.cyl(steel, 0.32, 0.32, 30, -15, y, 12.4, seg=10, rot=Matrix.Rotation(math.pi / 2, 4, "Y"))
    for i, f in enumerate(flags):
        x = 18 + i * 2.2
        B.cyl(steel, 0.05, 0.05, 4.5, x, -D / 2 + 1.0, 12.6, seg=6)
        B.box(f, 1.4, 0.04, 0.9, x + 0.72, -D / 2 + 1.0, 16.0)
    ob = B.build("GoldsGym", uv_scale=3.0)
    print("GoldsGym tris:", tris(ob))
    G.export("golds_gym.glb")

# ───────────────────────── Avan polyclinic (6 floors) ─────────────────────────
def window_rows(B, frame_m, glass_m, nx, nz, sx, sz, w, h, matrix):
    """one window (protruding frame ring + set-in glass + sill) repeated with two Array modifiers"""
    t = 0.12; d = 0.22
    fv, ff = [], []
    def box(x0, x1, y0, y1, z0, z1):
        k = len(fv)
        fv.extend([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)])
        ff.extend([(k, k + 3, k + 2, k + 1), (k + 4, k + 5, k + 6, k + 7), (k, k + 1, k + 5, k + 4), (k + 1, k + 2, k + 6, k + 5), (k + 2, k + 3, k + 7, k + 6), (k + 3, k, k + 4, k + 7)])
    box(-w / 2, w / 2, -d, 0, 0, t); box(-w / 2, w / 2, -d, 0, h - t, h)
    box(-w / 2, -w / 2 + t, -d, 0, t, h - t); box(w / 2 - t, w / 2, -d, 0, t, h - t)
    box(-0.03, 0.03, -d * 0.6, 0, t, h - t)                                   # centre mullion
    box(-w / 2 - 0.1, w / 2 + 0.1, -d - 0.12, 0, -0.1, 0.0)                    # sill
    arrays = [("ARRAY", dict(count=nx, use_relative_offset=False, use_constant_offset=True, constant_offset_displace=(sx, 0, 0))),
              ("ARRAY", dict(count=nz, use_relative_offset=False, use_constant_offset=True, constant_offset_displace=(0, 0, sz)))]
    for verts, faces, m in ((fv, ff, frame_m), ([(-w / 2 + t, -0.02, t), (w / 2 - t, -0.02, t), (w / 2 - t, -0.02, h - t), (-w / 2 + t, -0.02, h - t)], [(0, 1, 2, 3)], glass_m)):
        me = bpy.data.meshes.new("win"); me.from_pydata(verts, [], faces); me.update()
        ob = bpy.data.objects.new("win", me); bpy.context.scene.collection.objects.link(ob)
        for kind, kw in arrays:
            md = ob.modifiers.new(kind, kind)
            for k, v in kw.items():
                setattr(md, k, v)
        B.mesh_from_object(m, ob, matrix)
        bpy.data.objects.remove(ob, do_unlink=True)


def polyclinic():
    G.clear()
    B = G.Builder()
    tuff_img = G.make_image("PinkTuff", 256, 256, tuff_block_painter("#d4a596"))
    tuff_nrm = G.make_image("PinkTuffN", 256, 256, tuff_normal_painter())
    plaster_img = G.make_image("BeigePlaster", 128, 128, noise_painter("#e6d8bf", 0.05))
    tuff = mat_pbr("PinkTuff", tuff_img, tuff_nrm, rough=0.9)
    plaster = mat_pbr("BeigePlaster", plaster_img, None, rough=0.85)
    frame = G.mat("WindowFrame", "#8a5a46", rough=0.5)
    glass = glass_mat("WindowGlass", "#344a5c", 0.8)
    entr = glass_mat("EntranceGlass", "#4a6578", 0.8)
    steel = G.mat("Steel", "#b8bcc2", metal=0.85, rough=0.25)
    stone = G.mat("Steps", "#9d968c", rough=0.9)
    roof = G.mat("Roof", "#7d7a74", rough=0.95)
    lobby = G.mat("LobbyLight", "#fff1d6", rough=0.5, emit="#ffe6bb", emit_strength=2.5)
    red = G.mat("CrossRed", "#e0161e", rough=0.35, emit="#ff1d26", emit_strength=4.0)
    whitep = G.mat("SignWhite", "#f7f7f5", rough=0.4)

    L, D, FH, GH, N = 32.9, 17.5, 3.3, 4.2, 6
    H = GH + (N - 1) * FH
    B.box(stone, L + 0.6, D + 0.6, 0.35, 0, 0, 0)                              # plinth
    B.box(tuff, L, D, GH - 0.35, 0, 0, 0.35)                                   # pink tuff ground floor
    B.box(plaster, L - 0.1, D - 0.1, H - GH, 0, 0, GH)                         # beige upper floors
    B.box(tuff, L + 0.3, D + 0.3, 0.35, 0, 0, GH - 0.05, bevel=0.04)           # cornice over ground floor
    for i in range(1, N):                                                       # pink tuff spandrel bands
        z = GH + (i - 1) * FH - 0.05
        for (sx, sy, x, y) in ((L + 0.16, 0.08, 0, -D / 2), (L + 0.16, 0.08, 0, D / 2), (0.08, D, -L / 2, 0), (0.08, D, L / 2, 0)):
            B.box(tuff, sx, sy, 0.95, x, y, z)
    for sx in (-1, 1):                                                          # tuff corner pilasters
        for sy in (-1, 1):
            B.box(tuff, 1.0, 1.0, H - GH, sx * (L / 2 - 0.4), sy * (D / 2 - 0.4), GH, bevel=0.03)
    for (sx, sy, x, y) in ((L + 0.7, 0.7, 0, -D / 2), (L + 0.7, 0.7, 0, D / 2), (0.7, D - 0.7, -L / 2, 0), (0.7, D - 0.7, L / 2, 0)):
        B.box(tuff, sx, sy, 0.9, x, y, H - 0.2, bevel=0.04)                    # parapet ring (cornice)
    B.box(roof, L - 0.4, D - 0.4, 0.12, 0, 0, H)                               # flat roof membrane
    B.box(plaster, 5, 4, 2.6, 6, 2, H + 0.3)                                   # lift / stair head
    for x in (-8, -3):
        B.box(steel, 2.2, 1.4, 1.1, x, 3, H + 0.3, bevel=0.05)
    # windows: real Array modifiers, recessed look (frame ring protrudes, glass set in)
    nx, sx = 9, 3.4
    up = N - 1
    for side, rz in ((-1, 0.0), (1, math.pi)):                                  # front (-Y) and back (+Y)
        M = Matrix.Rotation(rz, 4, "Z") @ Matrix.Translation((-(nx - 1) * sx / 2, -D / 2 - 0.08, GH + 1.0))
        window_rows(B, frame, glass, nx, up, sx, FH, 1.7, 1.6, M)
    for rz in (math.pi / 2, -math.pi / 2):                                       # gable sides
        M = Matrix.Rotation(rz, 4, "Z") @ Matrix.Translation((-1.5 * 3.4, -L / 2 - 0.08, GH + 1.0))
        window_rows(B, frame, glass, 4, up, 3.4, FH, 1.5, 1.6, M)
    for x in (-13.6, -10.2, 10.2, 13.6):                                       # ground floor side windows
        window_rows(B, frame, glass, 1, 1, 1, 1, 1.9, 2.0, Matrix.Translation((x, -D / 2 - 0.08, 1.2)))
    window_rows(B, frame, glass, 9, 1, sx, 1, 1.9, 2.0, Matrix.Rotation(math.pi, 4, "Z") @ Matrix.Translation((-(nx - 1) * sx / 2, -D / 2 - 0.08, 1.2)))
    # glazed entrance hall + lit lobby behind it
    B.box(entr, 11.5, 0.15, 3.3, 0, -D / 2 - 0.1, 0.35)
    B.box(lobby, 11.0, 0.05, 0.08, 0, -D / 2 + 0.6, 3.4)
    for i in range(7):
        B.box(steel, 0.1, 0.25, 3.3, -5.75 + i * 11.5 / 6, -D / 2 - 0.15, 0.35)
    B.box(steel, 11.6, 0.25, 0.12, 0, -D / 2 - 0.15, 2.5)
    # canopy on columns + red sign fascia text, steps, ramp with steel rails
    cy = -D / 2 - 2.1
    B.box(whitep, 14.0, 4.2, 0.3, 0, cy, 3.75, bevel=0.04)
    B.box(whitep, 14.0, 0.25, 0.9, 0, cy - 2.1, 3.55, bevel=0.03)
    for x in (-6.4, -2.2, 2.2, 6.4):
        B.cyl(whitep, 0.2, 0.2, 3.4, x, cy - 1.7, 0.35, seg=12)
    fnt = font(ARM_FONTS)
    text(B, red, "ՊՈԼԻԿԼԻՆԻԿԱ", 0.62, Matrix.Translation((0, cy - 2.25, 3.74)) @ Matrix.Rotation(math.pi / 2, 4, "X"), fnt, 0.06)
    for i in range(3):                                                         # entrance steps up to the landing
        dep = (3 - i) * 0.35
        B.box(stone, 10.0, dep, 0.17 * (i + 1), 0.0, -D / 2 - 3.1 - dep / 2, 0.35)
    B.box(stone, 14.0, 3.1, 0.51, 0, -D / 2 - 1.55, 0.35)                     # landing
    # ramp (pandus) from the right, along the facade
    x0, x1, yr0, yr1, zt = 15.5, 7.0, -D / 2 - 3.2, -D / 2 - 1.6, 0.86
    vs = [B.bm.verts.new(c) for c in ((x0, yr0, 0.35), (x1, yr0, 0.35), (x1, yr1, 0.35), (x0, yr1, 0.35), (x0, yr0, 0.38), (x1, yr0, zt), (x1, yr1, zt), (x0, yr1, 0.38))]
    fs = [B.bm.faces.new([vs[i] for i in q]) for q in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))]
    bmesh.ops.recalc_face_normals(B.bm, faces=fs)
    B._finish([], fs, stone)
    for yy in (yr0 + 0.08, yr1 - 0.08):
        cyl_between(B, steel, (x0, yy, 1.28), (x1, yy, zt + 0.9), 0.045)
        cyl_between(B, steel, (x0, yy, 0.88), (x1, yy, zt + 0.5), 0.03)
        for k in range(5):
            t = k / 4
            x = x0 + (x1 - x0) * t
            z = 0.38 + (zt - 0.38) * t
            B.cyl(steel, 0.035, 0.035, 0.92, x, yy, z, seg=6)
    # lit red medical cross on a white board above the entrance
    B.box(whitep, 3.2, 0.3, 3.2, 0, -D / 2 - 0.2, H - 3.6, bevel=0.06)
    B.box(red, 2.4, 0.2, 0.8, 0, -D / 2 - 0.42, H - 2.4)
    B.box(red, 0.8, 0.2, 2.4, 0, -D / 2 - 0.42, H - 3.2)
    ob = B.build("Polyclinic", uv_scale=4.0)
    print("Polyclinic tris:", tris(ob))
    G.export("polyclinic.glb")


if __name__ == "__main__":
    golds_gym()
    polyclinic()
    print("done ->", G.OUT)
