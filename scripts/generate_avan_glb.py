"""
generate_avan_glb.py - builds the Avan hero / prop models procedurally with bpy and exports
Draco-compressed .glb files into public/models/ for the hybrid web map.

Run (terminal, project folder):
    blender --background --python scripts/generate_avan_glb.py

Convention (matches src/components/masterplan/hybrid.tsx):
  1 unit = 1 metre, origin at footprint centre on the ground (Z = 0),
  long facade along X, front facing -Y (becomes +Z in three.js). The site auto-fits every model
  to its OpenStreetMap footprint, so exact sizes are not critical.
"""
import bpy
import bmesh
import math
import os
import random
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "public", "models")
os.makedirs(OUT, exist_ok=True)
rnd = random.Random(7)

# ───────────────────────── scene / materials ─────────────────────────
def clear():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.curves):
        for d in list(coll):
            if d.users == 0:
                coll.remove(d)


def make_image(name, w, h, painter):
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        for x in range(w):
            r, g, b = painter(x, y)
            i = (y * w + x) * 4
            px[i:i + 4] = (r, g, b, 1.0)
    img.pixels = px
    img.pack()
    return img


def srgb(hexs):
    hexs = hexs.lstrip("#")
    c = [int(hexs[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def mat(name, color="#ffffff", metal=0.0, rough=0.6, emit=None, emit_strength=0.0, alpha=1.0, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*srgb(color), 1)
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = rough
    if emit:
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*srgb(emit), 1)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emit_strength
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "BLENDED"
        elif hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def tuff_painter(base, var=0.07, course=16):
    b = srgb(base)

    def p(x, y):
        n = (rnd.random() - 0.5) * var
        line = 0.82 if y % course == 0 or (x + (y // course) * 8) % (course * 2) == 0 else 1.0
        return [max(0, min(1, (c + n) * line)) for c in b]
    return p


def mosaic_painter(x, y):
    cell, gap = 16, 2
    if x % cell < gap or y % cell < gap:
        return srgb("#e9e2d4")
    rr = random.Random((x // cell) * 131 + (y // cell) * 17)
    return srgb(rr.choice(["#b07a64", "#a86e58", "#c08a70", "#9c6450", "#b98670", "#d0a088"]))

# ───────────────────────── bmesh builder ─────────────────────────
class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []

    def mi(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def _finish(self, geom_verts, faces, m, bevel=0.0, matrix=None):
        if matrix is not None:
            bmesh.ops.transform(self.bm, matrix=matrix, verts=geom_verts)
        idx = self.mi(m)
        for f in faces:
            f.material_index = idx
            f.smooth = False
        if bevel > 0:
            edges = list({e for f in faces for e in f.edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)

    def box(self, m, sx, sy, sz, x, y, z, bevel=0.0, rz=0.0):
        """box with its base at z (sx along X, sy along Y)"""
        r = bmesh.ops.create_cube(self.bm, size=1.0)
        vs = r["verts"]
        M = Matrix.Translation((x, y, z + sz / 2)) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1))
        faces = list({f for v in vs for f in v.link_faces})
        self._finish(vs, faces, m, bevel, M)

    def cyl(self, m, r1, r2, h, x, y, z, seg=12, rot=None, bevel=0.0):
        r = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=h)
        vs = r["verts"]
        M = Matrix.Translation((x, y, z)) @ (rot if rot is not None else Matrix.Identity(4)) @ Matrix.Translation((0, 0, h / 2))
        faces = list({f for v in vs for f in v.link_faces})
        self._finish(vs, faces, m, bevel, M)

    def blob(self, m, r, x, y, z, sx=1, sy=1, sz=1, sub=2, jitter=0.18):
        res = bmesh.ops.create_icosphere(self.bm, subdivisions=sub, radius=r)
        vs = res["verts"]
        for v in vs:
            v.co *= 1 + (rnd.random() - 0.5) * jitter * 2
        M = Matrix.Translation((x, y, z)) @ Matrix.Diagonal((sx, sy, sz, 1))
        faces = list({f for v in vs for f in v.link_faces})
        self._finish(vs, faces, m, 0, M)
        for f in faces:
            f.smooth = True

    def profile_x(self, m, pts_yz, width, bevel=0.0):
        """closed side profile in the YZ plane, extruded along X (centred)"""
        vs = [self.bm.verts.new((-width / 2, y, z)) for (y, z) in pts_yz]
        f = self.bm.faces.new(vs)
        ext = bmesh.ops.extrude_face_region(self.bm, geom=[f])
        nv = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.translate(self.bm, vec=(width, 0, 0), verts=nv)
        bmesh.ops.recalc_face_normals(self.bm, faces=list({fc for v in vs + nv for fc in v.link_faces}))
        faces = list({fc for v in vs + nv for fc in v.link_faces})
        self._finish([], faces, m, bevel)

    def mesh_from_object(self, m, obj, matrix):
        dg = bpy.context.evaluated_depsgraph_get()
        ev = obj.evaluated_get(dg)
        me = ev.to_mesh()
        tmp = bmesh.new()
        tmp.from_mesh(me)
        bmesh.ops.transform(tmp, matrix=matrix, verts=tmp.verts)
        me2 = bpy.data.meshes.new("tmp")
        tmp.to_mesh(me2)
        tmp.free()
        ev.to_mesh_clear()
        n0 = len(self.bm.faces)
        self.bm.from_mesh(me2)
        self.bm.faces.ensure_lookup_table()
        idx = self.mi(m)
        for f in self.bm.faces[n0:]:
            f.material_index = idx
        bpy.data.meshes.remove(me2)

    def build(self, name, uv_scale=3.0):
        bm = self.bm
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        # box-projected UVs (world metres / uv_scale) so image textures tile at real size
        uv = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            n = f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            for l in f.loops:
                co = l.vert.co
                if ax == 0:
                    l[uv].uv = (co.y / uv_scale, co.z / uv_scale)
                elif ax == 1:
                    l[uv].uv = (co.x / uv_scale, co.z / uv_scale)
                else:
                    l[uv].uv = (co.x / uv_scale, co.y / uv_scale)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def text_object(body, size=1.0, extrude=0.05):
    cu = bpy.data.curves.new("txt", "FONT")
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = "CENTER"
    ob = bpy.data.objects.new("txt", cu)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def export(name):
    path = os.path.join(OUT, name)
    for o in bpy.context.scene.objects:
        o.select_set(True)
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_yup=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)
    except Exception as e:  # Draco missing in this Blender build -> plain glb still works on the site
        print("Draco export failed, exporting without compression:", e)
        bpy.ops.export_scene.gltf(**kw)
    print("wrote", path, os.path.getsize(path) // 1024, "KB")

# ───────────────────────── 1. Yerevan City supermarket ─────────────────────────
def yerevan_city():
    clear()
    B = Builder()
    metal = mat("MetalCladding", "#c9cdd2", metal=0.75, rough=0.32)
    metal_dark = mat("MetalDark", "#5d636b", metal=0.7, rough=0.4)
    glass = mat("Glass", "#2b3d4f", metal=0.9, rough=0.05)
    concrete = mat("Concrete", "#b9b4aa", rough=0.85)
    red = mat("SignRed", "#d6262b", rough=0.4, emit="#ff3036", emit_strength=2.5)
    blue = mat("SignBlue", "#1d4fa3", rough=0.4, emit="#2d6fe0", emit_strength=1.5)
    white = mat("SignWhite", "#ffffff", rough=0.3, emit="#ffffff", emit_strength=3.0)
    L, D, H = 44.0, 40.0, 9.0
    B.box(concrete, L + 0.6, D + 0.6, 0.4, 0, 0, 0)                      # plinth
    B.box(metal, L, D, H, 0, 0, 0.4, bevel=0.05)                          # main volume
    B.box(metal_dark, L + 0.5, D + 0.5, 0.6, 0, 0, H + 0.4, bevel=0.04)  # cornice
    for x in [i * 1.6 - L / 2 + 0.8 for i in range(int(L / 1.6))]:       # vertical cladding fins (front)
        if abs(x) > 9.5:
            B.box(metal_dark, 0.12, 0.25, H - 0.6, x, -D / 2 - 0.12, 0.7)
    B.box(glass, 18.0, 0.3, 5.0, 0, -D / 2 - 0.05, 0.4)                   # glazed entrance
    for x in (-9, -4.5, 0, 4.5, 9):
        B.box(metal_dark, 0.15, 0.4, 5.0, x, -D / 2 - 0.15, 0.4)          # mullions
    B.box(metal_dark, 22.0, 4.5, 0.35, 0, -D / 2 - 2.2, 5.4, bevel=0.06)  # canopy
    for x in (-10, 10):
        B.cyl(metal_dark, 0.15, 0.15, 5.4, x, -D / 2 - 4.0, 0, seg=10)
    # sign: red board, blue band, white CITY letters
    B.box(red, 16.0, 0.5, 2.6, 0, -D / 2 - 0.4, H - 2.4, bevel=0.08)
    B.box(blue, 16.0, 0.55, 0.5, 0, -D / 2 - 0.42, H - 2.4, bevel=0.04)
    t = text_object("CITY", size=1.9, extrude=0.08)
    B.mesh_from_object(white, t, Matrix.Translation((0, -D / 2 - 0.72, H - 1.55)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    bpy.data.objects.remove(t, do_unlink=True)
    for (x, y) in ((-12, 8), (12, 8), (0, 12), (-6, -6)):                # roof AC units
        B.box(metal, 2.6, 1.6, 1.3, x, y, H + 0.4, bevel=0.06)
    for y in (-8, 8):                                                       # side loading doors
        B.box(metal_dark, 0.2, 4.0, 4.2, L / 2 + 0.05, y, 0.4)
    B.build("YerevanCity")
    export("yerevan_city.glb")

# ───────────────────────── 2. Avan View 14-storey new-build ─────────────────────────
def avan_view():
    clear()
    B = Builder()
    trav = mat("Travertine", "#f1eee6", rough=0.7, image=make_image("trav", 96, 96, tuff_painter("#f1eee6", 0.05, 12)))
    tuff = mat("OrangeTuff", "#dc8a4c", rough=0.85, image=make_image("tuffO", 96, 96, tuff_painter("#dc8a4c", 0.1, 12)))
    glass = mat("Glass", "#25313d", metal=0.9, rough=0.05)
    rail = mat("RailGlass", "#9fb8c8", metal=0.2, rough=0.05, alpha=0.4)
    frame = mat("Frame", "#3a3f45", metal=0.6, rough=0.4)
    slab = mat("Slab", "#e7e3da", rough=0.8)
    L, D, F, FH = 30.0, 14.0, 14, 3.0
    H = F * FH
    wing = L / 3
    B.box(glass, L - 1.0, D - 1.0, FH, 0, 0, 0)                             # glazed lobby
    B.box(trav, wing, D, H - FH, -wing, 0, FH, bevel=0.03)                  # left wing
    B.box(trav, wing, D, H - FH, wing, 0, FH, bevel=0.03)                   # right wing
    B.box(tuff, wing, D + 0.6, H - FH + 1.5, 0, 0, FH, bevel=0.05)          # orange tuff core, projecting + taller
    for f in range(1, F):
        z = f * FH
        for side in (-1, 1):
            y = side * (D / 2)
            # core windows
            for x in (-2.2, 2.2):
                B.box(frame, 1.9, 0.2, 1.9, x, y + side * 0.3, z + 0.6)
                B.box(glass, 1.6, 0.22, 1.6, x, y + side * 0.31, z + 0.75)
            # wings: dark glazed balcony strip + slab + glass railing
            for wx in (-wing, wing):
                B.box(glass, wing * 0.55, 0.15, FH - 0.3, wx + wing * 0.12, y + side * 0.02, z + 0.15)
                B.box(slab, wing * 0.62, 1.4, 0.18, wx + wing * 0.12, y + side * 0.7, z)
                B.box(rail, wing * 0.62, 0.05, 1.05, wx + wing * 0.12, y + side * 1.38, z + 0.18)
                B.box(frame, 1.3, 0.2, 1.6, wx - wing * 0.33, y + side * 0.05, z + 0.8)
        for x in (-L / 2, L / 2):                                              # side windows
            sx = 1 if x > 0 else -1
            for yy in (-3.5, 3.5):
                B.box(glass, 0.15, 1.5, 1.6, x + sx * 0.02, yy, z + 0.75)
    B.box(slab, L + 0.4, D + 0.4, 0.35, 0, 0, H - 0.35, bevel=0.05)        # roof slab / cornice
    B.box(trav, 6, 5, 3.2, 0, 1, H)                                         # lift + stair head
    for (x, y) in ((-10, 3), (-7, -3), (9, 3), (11, -2)):
        B.box(slab, 1.4, 0.9, 0.9, x, y, H, bevel=0.05)
    B.build("AvanView", uv_scale=4.0)
    export("avan_view.glb")

# ───────────────────────── 3. typical 9-storey tuff/panel block ─────────────────────────
def residential_tuff():
    clear()
    B = Builder()
    panel = mat("Panel", "#d3c9b8", rough=0.9, image=make_image("panel", 96, 96, tuff_painter("#d3c9b8", 0.06, 24)))
    mosaic = mat("TuffMosaic", "#b07a64", rough=0.9, image=make_image("mosaic", 128, 128, mosaic_painter))
    glass = mat("Glass", "#34485c", metal=0.8, rough=0.08)
    shadow = mat("LoggiaShadow", "#2e3338", rough=1.0)
    slab = mat("Slab", "#ccc3b2", rough=0.9)
    roof = mat("Roof", "#8c8a85", rough=0.95)
    L, D, F, FH = 24.0, 12.0, 9, 3.0
    H = F * FH
    LD = 1.4                                                                 # loggia depth
    B.box(panel, L, D - LD, H, 0, LD / 2, 0)                                 # recessed front wall
    for x in (-L / 2, L / 2):                                                # gable ends with tuff mosaic
        B.box(mosaic, 0.4, D + 0.1, H + 0.4, x, 0, 0)
    bays = 6
    bw = L / bays
    for f in range(F):
        z = f * FH
        B.box(slab, L, LD + 0.1, 0.22, 0, -D / 2 + LD / 2, z + FH - 0.22) if f < F - 1 else None
        for b in range(bays):
            x = -L / 2 + bw * (b + 0.5)
            # deep open loggia: dark back + window, concrete parapet panel in front
            B.box(shadow, bw - 0.3, 0.05, FH - 0.3, x, -D / 2 + LD - 0.02, z + 0.1)
            B.box(glass, bw * 0.42, 0.08, 1.5, x - bw * 0.18, -D / 2 + LD - 0.06, z + 0.8)
            if f > 0:
                B.box(panel, bw - 0.25, 0.14, 1.05, x, -D / 2 + 0.07, z, bevel=0.02)
            # back facade windows
            B.box(glass, bw * 0.5, 0.08, 1.45, x, D / 2 + 0.02, z + 0.8)
            B.box(slab, bw * 0.6, 0.25, 0.08, x, D / 2 + 0.12, z + 0.72)
        for b in range(bays + 1):                                            # loggia dividers
            B.box(panel, 0.22, LD, FH, -L / 2 + bw * b, -D / 2 + LD / 2, z)
    B.box(roof, L, D, 0.25, 0, 0, H)
    for x in (-L / 2 + 0.15, L / 2 - 0.15):
        B.box(slab, 0.3, D, 0.7, x, 0, H)
    for y in (-D / 2 + 0.15, D / 2 - 0.15):
        B.box(slab, L, 0.3, 0.7, 0, y, H)
    B.box(panel, 3.0, 3.0, 2.6, -L / 4, 1.5, H)                              # lift shaft heads
    B.box(panel, 3.0, 3.0, 2.6, L / 4, 1.5, H)
    for x in (-L / 4, L / 4):                                                # entrance canopies (back)
        B.box(slab, 2.6, 1.4, 0.15, x, D / 2 + 0.7, 2.6)
    B.build("ResidentialTuff", uv_scale=3.0)
    export("residential_tuff.glb")

# ───────────────────────── 4. car (front = -Y) ─────────────────────────
def car():
    clear()
    B = Builder()
    body = mat("Body", "#ffffff", metal=0.6, rough=0.25)   # tinted per instance on the site
    glass = mat("Glass", "#10161d", metal=0.8, rough=0.05)
    tyre = mat("Tyre", "#141414", rough=0.9)
    rim = mat("Rim", "#b8bcc2", metal=0.9, rough=0.25)
    head = mat("HeadLight", "#fff6e0", emit="#fff3d6", emit_strength=4.0)
    tail = mat("TailLight", "#c01010", emit="#ff2020", emit_strength=3.0)
    trim = mat("Trim", "#202326", rough=0.6)
    # side silhouette: y forward = -Y, z up
    lower = [(-2.05, 0.34), (-2.14, 0.58), (-1.9, 0.8), (-0.95, 0.93), (1.3, 0.96), (1.95, 0.93), (2.16, 0.62), (2.05, 0.34)]
    B.profile_x(body, lower, 1.66, bevel=0.06)
    roof_p = [(-0.52, 1.32), (-0.3, 1.45), (0.6, 1.46), (1.05, 1.34)]
    B.profile_x(body, roof_p, 1.5, bevel=0.03)
    green = [(-1.0, 0.92), (-0.45, 1.34), (0.85, 1.36), (1.6, 0.94)]
    B.profile_x(glass, green, 1.54)
    B.box(trim, 1.7, 0.18, 0.22, 0, -2.08, 0.3, bevel=0.04)                 # bumpers
    B.box(trim, 1.7, 0.18, 0.22, 0, 2.08, 0.3, bevel=0.04)
    for sx in (-1, 1):
        B.blob(body, 0.1, sx * 0.9, -0.8, 1.0, sx=0.6, sy=1.1, sz=0.8, sub=1, jitter=0)   # mirrors
        B.box(head, 0.4, 0.06, 0.12, sx * 0.6, -2.13, 0.66, bevel=0.02)
        B.box(tail, 0.4, 0.06, 0.12, sx * 0.6, 2.14, 0.7, bevel=0.02)
        for y in (-1.35, 1.35):
            rot = Matrix.Rotation(math.pi / 2, 4, "Y")
            B.cyl(tyre, 0.34, 0.34, 0.24, sx * 0.92 - 0.12, y, 0.34, seg=16, rot=rot)
            B.cyl(rim, 0.2, 0.2, 0.25, sx * 0.92 - 0.125, y, 0.34, seg=10, rot=rot)
    B.build("Car", uv_scale=1.0)
    export("car.glb")

# ───────────────────────── 5. branching tree ─────────────────────────
def tree():
    clear()
    B = Builder()
    bark = mat("Bark", "#5b4331", rough=0.95)
    leaves = mat("Leaves", "#4f7f36", rough=0.85)
    leaves2 = mat("Leaves2", "#5f9040", rough=0.85)
    B.cyl(bark, 0.32, 0.22, 3.0, 0, 0, 0, seg=10)
    tips = []

    def branch(p, d, length, r, depth):
        d = d.normalized()
        rot = Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()
        B.cyl(bark, r, r * 0.65, length, p.x, p.y, p.z, seg=7, rot=rot)
        end = p + d * length
        if depth == 0:
            tips.append(end)
            return
        for k in range(3):
            a = k * 2.1 + rnd.random() * 0.6
            nd = (d * 1.2 + Vector((math.cos(a), math.sin(a), 0.4)) * 0.9)
            branch(end, nd, length * 0.7, r * 0.62, depth - 1)

    for k in range(4):
        a = k * math.pi / 2 + 0.3
        branch(Vector((0, 0, 2.6)), Vector((math.cos(a) * 0.6, math.sin(a) * 0.6, 1)), 2.0, 0.17, 1)
    for i, t in enumerate(tips):
        B.blob(leaves if i % 2 else leaves2, 1.25 + rnd.random() * 0.5, t.x, t.y, t.z + 0.3, sx=1.1, sy=1.1, sz=0.9)
    B.blob(leaves, 2.4, 0, 0, 6.2, sx=1.1, sy=1.1, sz=0.85)
    B.build("Tree", uv_scale=2.0)
    export("tree.glb")


if __name__ == "__main__":
    for fn in (yerevan_city, avan_view, residential_tuff, car, tree):
        print("building", fn.__name__)
        fn()
    print("done ->", OUT)
