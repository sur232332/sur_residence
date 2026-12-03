"""
build_assets.py - original Avan map assets, modelled 100% procedurally in Blender (bmesh + bevels +
1K PBR texture sets from texgen.py). Plain .glb, NO Draco (no decode stall on Intel Iris Xe).

Run (project folder):
    uv run --with numpy --with pillow python scripts/avan_assets/texgen.py      # textures (once)
    blender -b -P scripts/avan_assets/build_assets.py                          # all assets
    blender -b -P scripts/avan_assets/build_assets.py -- car_sedan tree_oak    # only some

Convention (matches src/components/masterplan/hybrid.tsx): 1 unit = 1 m, origin = footprint centre on
the ground, long facade along X, FRONT / car nose = Blender -Y (= +Z in three.js, the direction the site
code drives cars and turns facades to the street). Up = +Z.
"""
import bpy, bmesh, math, os, sys, random
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
TEX = os.path.join(ROOT, "blender", "tex_avan")
OUT = os.path.join(ROOT, "public", "models")
rnd = random.Random(5)


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def reset():
    _img.clear()
    bpy.ops.wm.read_factory_settings(use_empty=True)


def purge():
    try:
        bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    except Exception:
        pass

# ───────────────────────── materials ─────────────────────────
_img = {}


def img(name, noncolor=False):
    p = os.path.join(TEX, name + ".png")
    if not os.path.isfile(p):
        return None
    key = (p, noncolor)
    if key not in _img:
        im = bpy.data.images.load(p, check_existing=True)
        if noncolor:
            im.colorspace_settings.name = "Non-Color"
        _img[key] = im
    return _img[key]


class Mat:
    """material + its texture tile size in metres (for box-projected UVs)"""
    def __init__(self, m, tile=(1.0, 1.0)):
        self.m, self.tile = m, tile


def mat(name, color="#ffffff", metal=0.0, rough=0.6, emit=None, emit_strength=1.0, tex=None, tile=(1, 1),
        alpha_clip=False, alpha=1.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*srgb(color), 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.04
    if emit:
        b.inputs["Emission Color"].default_value = (*srgb(emit), 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    if tex:
        a = img(tex + "_albedo")
        if a:
            t = nt.nodes.new("ShaderNodeTexImage"); t.image = a
            nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
            if alpha_clip:
                gt = nt.nodes.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.5
                nt.links.new(t.outputs["Alpha"], gt.inputs[0])
                nt.links.new(gt.outputs[0], b.inputs["Alpha"])
                try:
                    m.surface_render_method = "DITHERED"
                except Exception:
                    pass
        n = img(tex + "_normal", True)
        if n:
            t = nt.nodes.new("ShaderNodeTexImage"); t.image = n
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nt.links.new(t.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
        o = img(tex + "_orm", True)
        if o:
            t = nt.nodes.new("ShaderNodeTexImage"); t.image = o
            sp = nt.nodes.new("ShaderNodeSeparateColor")
            nt.links.new(t.outputs["Color"], sp.inputs["Color"])
            nt.links.new(sp.outputs["Green"], b.inputs["Roughness"])
            nt.links.new(sp.outputs["Blue"], b.inputs["Metallic"])
            # Wire Red channel to glTF Material Output Occlusion so ORM packs AO + Roughness + Metallic
            try:
                ng = bpy.data.node_groups.get("glTF Material Output")
                if ng is None:
                    ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
                    ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
                gnode = nt.nodes.new("ShaderNodeGroup")
                gnode.node_tree = ng
                nt.links.new(sp.outputs["Red"], gnode.inputs["Occlusion"])
            except Exception:
                pass
        em = img(tex + "_emissive")
        if em:
            t = nt.nodes.new("ShaderNodeTexImage"); t.image = em
            nt.links.new(t.outputs["Color"], b.inputs["Emission Color"])
            b.inputs["Emission Strength"].default_value = emit_strength
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            pass
    return Mat(m, tile)

# ───────────────────────── bmesh builder ─────────────────────────
class B:
    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []
        self.fixed_uv = {}   # face -> list of uvs (sign cards etc.)

    def mi(self, M):
        if M not in self.mats:
            self.mats.append(M)
        return self.mats.index(M)

    def _tag(self, faces, M, smooth=False):
        i = self.mi(M)
        for f in faces:
            f.material_index = i
            f.smooth = smooth

    def box(self, M, sx, sy, sz, x=0, y=0, z=0, bevel=0.0, rz=0.0, seg=1):
        """box with its BASE at z"""
        r = bmesh.ops.create_cube(self.bm, size=1.0)
        vs = r["verts"]
        bmesh.ops.transform(self.bm, verts=vs, matrix=Matrix.Translation((x, y, z + sz / 2)) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1)))
        faces = list({f for v in vs for f in v.link_faces})
        if bevel > 0:
            edges = list({e for f in faces for e in f.edges})
            res = bmesh.ops.bevel(self.bm, geom=edges + vs, offset=bevel, segments=seg, profile=0.5, affect="EDGES", clamp_overlap=True)
            faces = list(set(faces) | set(res["faces"]))
            faces = [f for f in faces if f.is_valid]
        self._tag(faces, M)
        return faces

    def cyl(self, M, r1, r2, h, x=0, y=0, z=0, seg=12, rot=None, smooth=True, caps=True):
        r = bmesh.ops.create_cone(self.bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=h)
        vs = r["verts"]
        R = rot if rot is not None else Matrix.Identity(4)
        bmesh.ops.transform(self.bm, verts=vs, matrix=Matrix.Translation((x, y, z)) @ R @ Matrix.Translation((0, 0, h / 2)))
        faces = list({f for v in vs for f in v.link_faces})
        self._tag(faces, M, smooth)
        return faces

    def tube(self, M, pts, r, seg=6, r_end=None):
        """swept tube along a polyline (lamp arms, chains, slide rails, branches)"""
        r_end = r if r_end is None else r_end
        rings = []
        n = len(pts)
        for i, p in enumerate(pts):
            p = Vector(p)
            d = (Vector(pts[min(i + 1, n - 1)]) - Vector(pts[max(i - 1, 0)])).normalized()
            a = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
            u = d.cross(a).normalized(); w = d.cross(u).normalized()
            rr = r + (r_end - r) * i / max(n - 1, 1)
            rings.append([self.bm.verts.new(p + (u * math.cos(k / seg * 2 * math.pi) + w * math.sin(k / seg * 2 * math.pi)) * rr) for k in range(seg)])
        faces = []
        for i in range(n - 1):
            for k in range(seg):
                a, b = rings[i][k], rings[i][(k + 1) % seg]
                c, d = rings[i + 1][(k + 1) % seg], rings[i + 1][k]
                faces.append(self.bm.faces.new((a, b, c, d)))
        faces.append(self.bm.faces.new(list(reversed(rings[0]))))
        faces.append(self.bm.faces.new(rings[-1]))
        self._tag(faces, M, True)
        return faces

    def prism(self, Mside, Mtop, poly, z0, z1, bottom=False):
        """vertical extrusion of a CCW 2D polygon"""
        lo = [self.bm.verts.new((x, y, z0)) for x, y in poly]
        hi = [self.bm.verts.new((x, y, z1)) for x, y in poly]
        n = len(poly)
        side = [self.bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i])) for i in range(n)]
        self._tag(side, Mside)
        top = [self.bm.faces.new(hi)]
        self._tag(top, Mtop or Mside)
        if bottom:
            self._tag([self.bm.faces.new(list(reversed(lo)))], Mtop or Mside)
        return side, top

    def quad(self, M, corners, uvs=((0, 0), (1, 0), (1, 1), (0, 1))):
        """flat card with fixed UVs (signs, leaf cards)"""
        vs = [self.bm.verts.new(c) for c in corners]
        f = self.bm.faces.new(vs)
        self._tag([f], M)
        self.fixed_uv[f] = uvs
        return f

    def sign(self, M, cx, y, cz, w, h, facing=-1):
        """sign card in the XZ plane, facing -Y (front) by default"""
        hw, hh = w / 2, h / 2
        if facing < 0:
            c = [(cx - hw, y, cz - hh), (cx + hw, y, cz - hh), (cx + hw, y, cz + hh), (cx - hw, y, cz + hh)]
        else:
            c = [(cx + hw, y, cz - hh), (cx - hw, y, cz - hh), (cx - hw, y, cz + hh), (cx + hw, y, cz + hh)]
        return self.quad(M, c)

    def loft(self, sections, mat_fn, caps=True, smooth=True):
        """sections: list of closed rings (same vertex count). mat_fn(i_section, j_vertex) -> Mat"""
        rings = [[self.bm.verts.new(p) for p in s] for s in sections]
        m = len(sections[0])
        faces = []
        for i in range(len(rings) - 1):
            for j in range(m):
                f = self.bm.faces.new((rings[i][j], rings[i][(j + 1) % m], rings[i + 1][(j + 1) % m], rings[i + 1][j]))
                self._tag([f], mat_fn(i, j), smooth)
                faces.append(f)
        if caps:
            for ring, rev in ((rings[0], True), (rings[-1], False)):
                f = self.bm.faces.new(list(reversed(ring)) if rev else ring)
                self._tag([f], mat_fn(-1, 0), smooth)
        return faces

    def lathe(self, M, prof, seg=24, x=0, y=0, z=0, smooth=True):
        """revolve (r, z) profile around Z"""
        rings = [[(x + r * math.cos(k / seg * 2 * math.pi), y + r * math.sin(k / seg * 2 * math.pi), z + h) for k in range(seg)] for r, h in prof]
        return self.loft(rings, lambda i, j: M, caps=False, smooth=smooth)

    def build(self, name, parent=None):
        bm = self.bm
        bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces])
        uv = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            if f in self.fixed_uv:
                for l, t in zip(f.loops, self.fixed_uv[f]):
                    l[uv].uv = t
                continue
            tw, th = self.mats[f.material_index].tile
            n = f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            for l in f.loops:
                c = l.vert.co
                if ax == 0:
                    l[uv].uv = ((-c.y if n.x > 0 else c.y) / tw, c.z / th)
                elif ax == 1:
                    l[uv].uv = ((c.x if n.y < 0 else -c.x) / tw, c.z / th)
                else:
                    l[uv].uv = (c.x / tw, c.y / th)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for M in self.mats:
            me.materials.append(M.m)
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        if parent:
            ob.parent = parent
        return ob


def empty(name, loc=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    e.location = loc
    bpy.context.scene.collection.objects.link(e)
    return e


# shared by ai_tree.py / ai_playground.py: import a glb, keep only meshes, join, apply transforms
def import_join(path):
    bpy.ops.import_scene.gltf(filepath=path)
    ms = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    for o in ms:
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for o in ms: o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    if len(ms) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return ob


def tris_of(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs if o.type == "MESH")


def export(fname, fmt="WEBP"):
    path = os.path.join(OUT, fname)
    bpy.ops.object.select_all(action="SELECT")
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
              export_image_format=fmt, export_draco_mesh_compression_enable=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_jpeg_quality=86)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    t = tris_of(bpy.context.scene.objects)
    print(f"EXPORT {fname}: {os.path.getsize(path) // 1024} KB, {t} tris")
    purge()

# ───────────────────────── shared building parts ─────────────────────────
_ROOF = [None]


def std_mats():
    d = dict(
        basalt=mat("Basalt", tex="basalt", tile=(4, 4)),
        roof=mat("RoofMembrane", tex="roof", tile=(8, 8)),
        conc=mat("Concrete", tex="concrete", tile=(4, 4)),
        coping=mat("Coping", "#d9d5cc", rough=0.7),
        steel=mat("Steel", "#9aa0a6", metal=0.85, rough=0.32),
        dark=mat("DarkMetal", "#2e3236", metal=0.6, rough=0.45),
        hvac=mat("HVAC", "#b8bcc0", metal=0.5, rough=0.5),
        glassdoor=mat("DoorGlass", "#1c2a33", metal=0.6, rough=0.06),
    )
    _ROOF[0] = d["roof"]
    return d


def roof_kit(b, S, L, D, H, units=3, parapet=0.9):
    """parapet with coping + roof membrane + HVAC units / vents (no flat box top)"""
    b.box(S["roof"], L - 0.6, D - 0.6, 0.12, 0, 0, H)
    t = 0.3
    for sx, sy, x, y in ((L, t, 0, -D / 2 + t / 2), (L, t, 0, D / 2 - t / 2), (t, D, -L / 2 + t / 2, 0), (t, D, L / 2 - t / 2, 0)):
        b.box(S["coping"], sx + 0.08, sy + 0.08, 0.08, x, y, H + parapet - 0.02, bevel=0.02)
    for i in range(units):
        x = (i - (units - 1) / 2) * L / (units + 0.5)
        y = rnd.uniform(-D / 6, D / 6)
        b.box(S["hvac"], 2.2, 1.4, 1.2, x, y, H + 0.12, bevel=0.05)
        b.cyl(S["dark"], 0.45, 0.45, 0.08, x + 0.5, y, H + 1.32, seg=12)
        b.cyl(S["dark"], 0.45, 0.45, 0.08, x - 0.5, y, H + 1.32, seg=12)
    for i in range(4):
        b.cyl(S["steel"], 0.12, 0.12, 0.7, rnd.uniform(-L / 2.5, L / 2.5), rnd.uniform(-D / 3, D / 3), H + 0.12, seg=8)


def shell(b, Mwall, L, D, z0, z1, Mtop=None, parapet=0.0):
    """four facade walls of a rectangular volume (+ optional parapet height above z1)"""
    poly = [(-L / 2, -D / 2), (L / 2, -D / 2), (L / 2, D / 2), (-L / 2, D / 2)]
    side, top = b.prism(Mwall, Mtop or _ROOF[0], poly, z0, z1)
    if parapet > 0:   # parapet = 4 thin walls, so the roof (membrane + HVAC) stays visible inside
        t = 0.3
        for sx, sy, x, y in ((L, t, 0, -D / 2 + t / 2), (L, t, 0, D / 2 - t / 2), (t, D - 2 * t, -L / 2 + t / 2, 0), (t, D - 2 * t, L / 2 - t / 2, 0)):
            b.box(Mwall, sx, sy, parapet, x, y, z1)
    return side


def rounded_rect(L, D, r, seg=6):
    pts = []
    for cx, cy, a0 in ((L / 2 - r, -D / 2 + r, -90), (L / 2 - r, D / 2 - r, 0), (-L / 2 + r, D / 2 - r, 90), (-L / 2 + r, -D / 2 + r, 180)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def entrance_canopy(b, S, x, y, w, d, h, cols=True):
    b.box(S["dark"], w, d, 0.28, x, y - d / 2, h, bevel=0.03)
    b.box(S["coping"], w - 0.2, d - 0.2, 0.04, x, y - d / 2, h - 0.04)
    if cols:
        for sx in (-1, 1):
            b.cyl(S["steel"], 0.12, 0.12, h, x + sx * (w / 2 - 0.4), y - d + 0.4, 0, seg=10)

# ───────────────────────── 1. Yerevan City supermarket ─────────────────────────
def yerevan_city():
    reset(); S = std_mats(); b = B()
    metal = mat("MetalCladding", tex="metal", tile=(6, 6))
    curtain = mat("CurtainGlass", tex="curtain", tile=(6, 8))
    sign = mat("Sign_City", tex="sign_city", emit="#ffffff", emit_strength=0.0)
    L, D, H = 44.0, 44.0, 9.0
    b.box(S["basalt"], L + 0.2, D + 0.2, 0.7, bevel=0.03)
    shell(b, metal, L, D, 0.7, H, parapet=0.9)
    roof_kit(b, S, L, D, H, units=5)
    # glazed entrance pavilion projecting from the front (-Y)
    ew, ed, eh = 18.0, 5.0, 7.2
    b.box(curtain, ew, ed, eh, 0, -D / 2 - ed / 2 + 0.2, 0.0)
    b.box(S["dark"], ew + 1.2, ed + 1.8, 0.45, 0, -D / 2 - ed / 2 - 0.3, eh, bevel=0.05)   # deep cornice
    for k in range(7):
        b.cyl(S["steel"], 0.16, 0.16, eh, -ew / 2 + 0.5 + k * (ew - 1) / 6, -D / 2 - ed - 0.9, 0, seg=12)
    # sliding doors
    for sx in (-3.2, 3.2):
        b.box(S["glassdoor"], 2.8, 0.12, 2.6, sx, -D / 2 - ed + 0.1, 0)
        b.box(S["steel"], 2.9, 0.16, 0.12, sx, -D / 2 - ed + 0.1, 2.6)
    # big sign above the pavilion + side sign
    b.box(S["dark"], 16.6, 0.3, 4.4, 0, -D / 2 - 0.15, eh + 0.45)
    b.sign(sign, 0, -D / 2 - 0.31, eh + 0.45 + 2.2, 16.0, 4.0)
    b.sign(sign, 0, D / 2 + 0.05, H - 2.2, 12.0, 3.0, facing=1)
    # vertical accent fins on the cladding
    for k in range(-6, 7):
        if abs(k) < 3:
            continue
        b.box(S["coping"], 0.25, 0.4, H - 0.7, k * 3.3, -D / 2 - 0.2, 0.7)
    # loading dock at the back
    for k in range(3):
        b.box(S["dark"], 3.6, 0.12, 3.8, -10 + k * 6, D / 2 + 0.06, 0.7)
    b.box(S["conc"], 20, 3, 1.1, -4, D / 2 + 1.5, 0)
    # trolley shelter + bollards
    b.box(S["steel"], 6, 2.2, 0.08, 14, -D / 2 - 9, 2.4)
    for sx in (-1, 1):
        b.cyl(S["steel"], 0.06, 0.06, 2.4, 14 + sx * 2.8, -D / 2 - 9, 0, seg=8)
    for k in range(10):
        b.cyl(S["dark"], 0.12, 0.12, 0.9, -11 + k * 2.4, -D / 2 - ed - 3.2, 0, seg=8)
    b.build("YerevanCity")
    export("yerevan_city.glb")

# ───────────────────────── 2. Babajanyan 18/13 Complex: 1F Gold's Gym + 2-3F Avan House of Culture ─────────────────────────
def golds_gym():
    """Unified 3-storey ArchViz complex at Marshal Babajanyan 18/13:
    1st floor = Gold's Gym (panoramic reflective glass, dark graphite portal, canopy & signage)
    2nd & 3rd floors = Avan House of Culture (Armenian pink/apricot tuff PBR, recessed emissive windows & upper signage).
    Front facade (-Y in Blender -> +Z in Three.js) faces Marshal Babajanyan Street & the parking lot."""
    reset(); S = std_mats(); b = B()
    curtain = mat("PanoramaGlass", tex="curtain", tile=(6, 8), rough=0.08, metal=0.15, coat=1.0)
    graph = mat("Graphite", tex="graphite", tile=(6, 6))
    tuff = mat("PinkTuffArch", tex="res_tuff_arch", tile=(6.6, 5.6))
    conc = mat("ConcreteArch", tex="res_concrete_arch", tile=(4.0, 4.0))
    win_glass = mat("WindowGlass_Emissive", tex="res_window_glass", tile=(1.0, 1.0),
                    rough=0.08, metal=0.12, coat=1.0, emit_strength=1.0)
    yellow = mat("GymYellow", "#f3c316", rough=0.45)
    porch_led = mat("PorchLED", "#fff0cc", rough=0.2, emit="#ffdfa0", emit_strength=3.5)
    sign_gym = mat("Sign_Gym", tex="sign_gym", emit="#ffffff", emit_strength=0.0)
    sign_cult = mat("Sign_Culture", tex="sign_culture", emit="#ffffff", emit_strength=0.0)

    L, D = 57.5, 26.4
    poly = rounded_rect(L, D, 3.6, seg=5)
    # Basalt plinth + concrete water-table ledge
    b.prism(S["basalt"], S["basalt"], [(x * 1.006, y * 1.01) for x, y in poly], 0, 0.65)
    b.prism(conc, conc, [(x * 1.01, y * 1.014) for x, y in poly], 0.65, 0.78)

    # ── 1st Floor (0.78 .. 5.6 m): Gold's Gym ──
    b.prism(curtain, S["roof"], poly, 0.78, 5.1)
    b.prism(graph, S["roof"], [(x * 1.012, y * 1.016) for x, y in poly], 5.1, 6.1)
    b.prism(yellow, yellow, [(x * 1.016, y * 1.02) for x, y in poly], 5.0, 5.16)

    # ── 2nd & 3rd Floors (6.1 .. 14.5 m): Avan House of Culture (Armenian Tuff + Recessed Emissive Windows) ──
    b.prism(tuff, S["roof"], [(x * 0.996, y * 0.994) for x, y in poly], 6.1, 14.2)
    b.prism(conc, S["roof"], [(x * 1.012, y * 1.016) for x, y in poly], 10.0, 10.45)   # mid cornice band
    b.prism(conc, S["roof"], [(x * 1.016, y * 1.02) for x, y in poly], 14.2, 14.8)     # top cornice
    H = 14.8

    # Tall cultural-hall recessed windows along both long facades (front -Y and back +Y) on 2nd & 3rd floors
    for fy in (-1, 1):
        y_face = fy * (D / 2)
        for fi, z0 in enumerate((6.5, 10.75)):
            wh = 2.85
            for k in range(11):
                cx = -L / 2 + 5.2 + k * 4.7
                ww = 3.1
                # Concrete sill + header lintel + recessed glass pane
                b.box(conc, ww + 0.35, 0.24, 0.14, cx, y_face + fy * 0.04, z0 - 0.12)
                b.box(S["dark"], ww + 0.16, 0.14, 0.12, cx, y_face - fy * 0.04, z0 + wh)
                cu, cv = (fi * 5 + k * 3) % 4, ((fi * 5 + k * 3) // 4) % 4
                u0, u1 = cu * 0.25 + 0.005, (cu + 1) * 0.25 - 0.005
                v0, v1 = cv * 0.25 + 0.005, (cv + 1) * 0.25 - 0.005
                hw = ww / 2
                yg = y_face + fy * 0.04
                if fy < 0:
                    c = [(cx - hw, yg, z0), (cx + hw, yg, z0), (cx + hw, yg, z0 + wh), (cx - hw, yg, z0 + wh)]
                else:
                    c = [(cx + hw, yg, z0), (cx - hw, yg, z0), (cx - hw, yg, z0 + wh), (cx + hw, yg, z0 + wh)]
                b.quad(win_glass, c, uvs=((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    # Rooftop parapet + HVAC units
    b.prism(S["coping"], S["roof"], [(x * 0.985, y * 0.97) for x, y in poly], H, H + 0.65)
    roof_kit_units(b, S, L * 0.55, D * 0.45, H + 0.65)

    # ── Front Entrance Portal (1F Gold's Gym) facing Marshal Babajanyan St (-Y) ──
    b.box(graph, 12.5, 2.2, 5.4, -7.5, -D / 2 - 0.7, 0.65, bevel=0.05)
    b.box(S["glassdoor"], 6.2, 0.12, 3.2, -7.5, -D / 2 - 1.82, 0.78)
    entrance_canopy(b, S, -7.5, -D / 2 - 1.7, 13.5, 3.2, 4.1)
    b.box(porch_led, 8.0, 0.35, 0.05, -7.5, -D / 2 - 2.6, 4.02)
    # 1st-floor Gold's Gym sign + yellow emblem
    b.box(S["dark"], 15.6, 0.28, 3.4, -7.5, -D / 2 - 1.9, 4.6)
    b.sign(sign_gym, -7.5, -D / 2 - 2.06, 6.3, 15.0, 3.2)
    b.cyl(yellow, 1.8, 1.8, 0.22, -L / 2 + 6.5, -D / 2 - 0.25, 3.3, seg=24, rot=Matrix.Rotation(math.pi / 2, 4, "X"))

    # ── 2nd/3rd Floor Cultural Center Entrance & Prominent Armenian Signboard facing Babajanyan St (-Y) ──
    b.box(conc, 9.6, 1.8, 5.2, 11.0, -D / 2 - 0.6, 0.65, bevel=0.04)
    b.box(S["glassdoor"], 4.4, 0.12, 3.1, 11.0, -D / 2 - 1.52, 0.78)
    entrance_canopy(b, S, 11.0, -D / 2 - 1.4, 10.4, 2.6, 4.1)
    b.box(S["dark"], 22.8, 0.32, 3.6, 8.5, -D / 2 - 0.35, H - 3.9)
    b.sign(sign_cult, 8.5, -D / 2 - 0.54, H - 2.1, 22.0, 3.3)
    # Subtle rear sign too
    b.sign(sign_cult, 0, D / 2 + 0.3, H - 2.1, 16.0, 2.8, facing=1)

    b.build("GoldsGym")
    export("golds_gym.glb")


# ───────────────────────── 2b. Adjacent Shop at Babajanyan 18/13 (ArchViz 1K WebP PBR) ─────────────────────────
def shop_18_13():
    """Standalone 1-storey ArchViz commercial shop next to Babajanyan 18/13 (OSM 948242891, ~8.3 x 6.8 m)."""
    reset(); S = std_mats(); b = B()
    tuff = mat("PinkTuffArch", tex="res_tuff_arch", tile=(6.6, 5.6))
    conc = mat("ConcreteArch", tex="res_concrete_arch", tile=(4.0, 4.0))
    win_glass = mat("WindowGlass_Emissive", tex="res_window_glass", tile=(1.0, 1.0),
                    rough=0.08, metal=0.12, coat=1.0, emit_strength=1.2)
    frame_m = mat("ShopFrame", "#2a2e33", rough=0.35, metal=0.65)
    porch_led = mat("PorchLED", "#fff0cc", rough=0.2, emit="#ffdfa0", emit_strength=3.5)
    sign_s = mat("Sign_Shop", tex="sign_shop", emit="#ffffff", emit_strength=0.15)

    L, D, H = 8.4, 6.8, 4.2
    # Basalt plinth + step
    b.box(S["basalt"], L + 0.24, D + 0.24, 0.45, 0, 0, 0, bevel=0.02)
    b.box(S["basalt"], 3.0, 0.85, 0.22, 0, -D / 2 - 0.42, 0, bevel=0.015)

    # Main building body in Armenian pink/apricot tuff PBR + concrete frieze
    b.box(tuff, L, D, H - 0.45, 0, 0, 0.45)
    b.box(conc, L + 0.28, D + 0.28, 0.32, 0, 0, H - 0.12, bevel=0.02)
    # Rooftop parapet + coping + AC unit + downspouts
    for sx, sy, x, y in (
        (L + 0.16, 0.26, 0, -D / 2 + 0.05),
        (L + 0.16, 0.26, 0, D / 2 - 0.05),
        (0.26, D + 0.16, -L / 2 + 0.05, 0),
        (0.26, D + 0.16, L / 2 - 0.05, 0),
    ):
        b.box(tuff, sx, sy, 0.55, x, y, H + 0.20)
        b.box(S["coping"], sx + 0.06, sy + 0.06, 0.06, x, y, H + 0.75)
    b.box(S["roof"], L - 0.3, D - 0.3, 0.06, 0, 0, H + 0.18)
    b.box(S["hvac"], 1.1, 0.7, 0.75, 2.2, 1.4, H + 0.24, bevel=0.03)
    for dx in (-L / 2 + 0.15, L / 2 - 0.15):
        b.cyl(frame_m, 0.055, 0.055, H - 0.1, dx, D / 2 + 0.06, 0.2, seg=8)

    # Front (-Y) 18cm recessed glazed storefront showcase + entrance door + canopy + Armenian sign
    yF = -D / 2
    b.box(frame_m, L - 0.7, 0.22, 2.65, 0, yF - 0.02, 0.50)
    # Two wide glowing showcase windows (left & right) + center glass entrance door
    for cx, ww, cell in ((-2.45, 2.35, 0), (2.45, 2.35, 2)):
        b.box(conc, ww + 0.2, 0.26, 0.09, cx, yF - 0.09, 0.48)
        u0, u1 = cell * 0.25 + 0.01, (cell + 1) * 0.25 - 0.01
        v0, v1 = 0.01, 0.24
        hw = ww / 2
        b.quad(win_glass, [(cx - hw, yF - 0.14, 0.56), (cx + hw, yF - 0.14, 0.56), (cx + hw, yF - 0.14, 3.05), (cx - hw, yF - 0.14, 3.05)],
               uvs=((u0, v0), (u1, v0), (u1, v1), (u0, v1)))
    b.box(S["glassdoor"], 1.55, 0.10, 2.35, 0, yF - 0.12, 0.50)
    # Side showcase window on +X
    b.box(frame_m, 0.18, 3.2, 2.4, L / 2 + 0.02, -0.4, 0.65)
    b.quad(win_glass, [(L / 2 + 0.12, -1.9, 0.72), (L / 2 + 0.12, 1.1, 0.72), (L / 2 + 0.12, 1.1, 2.95), (L / 2 + 0.12, -1.9, 2.95)],
           uvs=((0.26, 0.26), (0.49, 0.26), (0.49, 0.49), (0.26, 0.49)))

    # Projecting storefront canopy + warm LED strip + Armenian shop sign
    b.box(frame_m, L + 0.4, 1.35, 0.22, 0, yF - 0.68, 3.25, bevel=0.02)
    b.box(porch_led, L - 1.2, 0.20, 0.04, 0, yF - 0.75, 3.22)
    b.box(S["dark"], 6.6, 0.22, 1.28, 0, yF - 1.25, 3.45)
    b.sign(sign_s, 0, yF - 1.38, 4.09, 6.4, 1.2)

    b.build("Shop1813")
    export("shop_18_13.glb")


def roof_kit_units(b, S, L, D, z):
    for i in range(3):
        x = (i - 1) * L / 3
        b.box(S["hvac"], 3.0, 2.0, 1.4, x, 0, z, bevel=0.06)
        for s in (-0.7, 0.7):
            b.cyl(S["dark"], 0.55, 0.55, 0.1, x + s, 0, z + 1.4, seg=14)

# ───────────────────────── 3. Polyclinic N12 ─────────────────────────
def polyclinic():
    reset(); S = std_mats(); b = B()
    wall = mat("ClinicPlaster", tex="clinic", tile=(7.2, 6.6))
    tuff = mat("PinkTuff", tex="res_wall", tile=(6.6, 5.6))
    red = mat("RedCross", "#d8232a", emit="#ff2a2a", emit_strength=1.5)
    sign = mat("Sign_Clinic", tex="sign_clinic", emit="#ffffff", emit_strength=0.0)
    rail = mat("Handrail", "#c9ccd0", metal=0.9, rough=0.25)
    L, D, fl = 36.0, 16.0, 3.3
    H = 5 * fl
    b.box(S["basalt"], L + 0.3, D + 0.3, 0.9, bevel=0.03)
    shell(b, tuff, L, D, 0.9, fl)                       # tuff ground floor
    b.box(S["coping"], L + 0.25, D + 0.25, 0.22, 0, 0, fl, bevel=0.03)  # cornice band
    shell(b, wall, L, D, fl + 0.22, H, parapet=0.8)
    roof_kit(b, S, L, D, H, units=3)
    # vertical tuff pilasters framing the central bay
    for sx in (-5.6, 5.6):
        b.box(tuff, 1.0, 0.5, H + 0.8, sx, -D / 2 - 0.25, 0.9, bevel=0.03)
    # entrance: canopy on columns, steps, accessible ramp with handrails
    entrance_canopy(b, S, 0, -D / 2, 9.6, 3.6, 3.4)
    b.box(S["glassdoor"], 3.2, 0.12, 2.5, 0, -D / 2 - 0.06, 0.9)
    for k in range(3):
        b.box(S["conc"], 6 - k * 0.0, 1.2 - k * 0.35, 0.3, 0, -D / 2 - 2.2 + k * 0.4, k * 0.3, bevel=0.02)
    # ramp (rises along +X to the door level)
    rv = [(4.0, -D / 2 - 3.0, 0), (12.0, -D / 2 - 3.0, 0), (12.0, -D / 2 - 1.5, 0), (4.0, -D / 2 - 1.5, 0)]
    vs = [b.bm.verts.new(v) for v in rv]
    vt = [b.bm.verts.new((x, y, 0.9 if x < 8 else 0.12)) for x, y, _ in rv]
    for i in range(4):
        f = b.bm.faces.new((vs[i], vs[(i + 1) % 4], vt[(i + 1) % 4], vt[i])); b._tag([f], S["conc"])
    f = b.bm.faces.new(vt); b._tag([f], S["conc"])
    for yy in (-D / 2 - 3.0, -D / 2 - 1.5):
        b.tube(rail, [(4.0, yy, 1.85), (12.0, yy, 1.05)], 0.035, seg=6)
        for xx in (4.5, 8.0, 11.5):
            b.cyl(rail, 0.03, 0.03, 0.95, xx, yy, 0.9 - (xx - 4) / 8 * 0.78, seg=6)
    # signage: board above canopy + glowing red cross on the corner
    b.box(S["coping"], 12.4, 0.2, 2.6, 0, -D / 2 - 0.1, 3.75)
    b.sign(sign, 0, -D / 2 - 0.21, 5.05, 12.0, 2.4)
    for sx in (-L / 2 + 2.5,):
        b.box(red, 2.4, 0.3, 0.8, sx, -D / 2 - 0.15, H - 2.2)
        b.box(red, 0.8, 0.3, 2.4, sx, -D / 2 - 0.15, H - 3.0)
    b.build("Polyclinic")
    export("polyclinic.glb")

# ───────────────────────── 4. Avan View tower (Acharyan 37/22) ─────────────────────────
def avan_view():
    reset(); S = std_mats(); b = B()
    tuff = mat("ApricotTuff", tex="avan_tuff", tile=(6, 6))
    trav = mat("Travertine", tex="avan_trav", tile=(6, 6))
    bglass = mat("BalconyGlass", "#1a252e", metal=0.6, rough=0.05, alpha=0.82)
    L, D, fl, nf = 30.0, 16.0, 3.0, 14
    H = 1.2 + nf * fl
    b.box(S["basalt"], L + 0.3, D + 0.3, 1.2, bevel=0.03)
    shell(b, tuff, L, D, 1.2, H, parapet=1.2)
    # white travertine frame: vertical piers + crown
    for sx in (-L / 2 + 1.2, -4.5, 4.5, L / 2 - 1.2):
        b.box(trav, 2.4 if abs(sx) > 10 else 1.4, 0.6, H - 1.2 + 1.2, sx, -D / 2 - 0.3, 1.2, bevel=0.04)
        b.box(trav, 2.4 if abs(sx) > 10 else 1.4, 0.6, H - 1.2 + 1.2, sx, D / 2 + 0.3, 1.2, bevel=0.04)
    b.box(trav, L + 1.0, D + 1.4, 1.0, 0, 0, H + 1.2, bevel=0.06)
    # projecting balconies with dark glass railing on both long facades
    for f in range(1, nf):
        z = 1.2 + f * fl
        for side in (-1, 1):
            y0 = side * (D / 2 + 0.75)
            for x0, x1 in ((-L / 2 + 2.4, -5.2), (5.2, L / 2 - 2.4)):
                w = x1 - x0
                b.box(trav, w, 1.5, 0.18, (x0 + x1) / 2, y0, z - 0.18)
                b.box(bglass, w, 0.04, 1.05, (x0 + x1) / 2, y0 + side * 0.72, z)
                b.box(S["steel"], w, 0.08, 0.05, (x0 + x1) / 2, y0 + side * 0.72, z + 1.05)
    # lobby: glass entrance + canopy
    b.box(S["glassdoor"], 7.0, 0.2, 3.0, 0, -D / 2 - 0.1, 0.0)
    entrance_canopy(b, S, 0, -D / 2 - 0.6, 9.0, 2.6, 3.3, cols=False)
    # rooftop: machine room
    b.box(trav, 6, 4, 2.6, 0, 1.5, H + 2.2, bevel=0.05)
    b.build("AvanView")
    export("avan_view.glb")

# ───────────────────────── 5. ArchViz typical 9-storey Yerevan tuff block (one ~26.4 m section) ─────────────────────────
def residential_tuff():
    reset(); S = std_mats(); b = B()
    # 1K WebP PBR materials (Albedo + Normal + ORM with AO + Emissive on glass)
    tuff = mat("PinkTuffArch", tex="res_tuff_arch", tile=(6.6, 5.6))
    conc = mat("ConcreteArch", tex="res_concrete_arch", tile=(4.0, 4.0))
    win_glass = mat("WindowGlass_Emissive", tex="res_window_glass", tile=(1.0, 1.0),
                    rough=0.08, metal=0.12, coat=1.0, emit_strength=1.0)
    frame_m = mat("WindowFrame", "#ebe7de", rough=0.42, metal=0.08)
    rail_m = mat("BalconyRail", "#2f343a", rough=0.38, metal=0.78)
    soffit_m = mat("LoggiaSoffit", "#9c9488", rough=0.92)
    porch_led = mat("PorchLED", "#fff0cc", rough=0.2, emit="#ffdfa0", emit_strength=3.5)

    nb, bw, fl, nf, dep = 8, 3.3, 2.8, 9, 1.35
    L, D = nb * bw, 12.4
    H = nf * fl
    plinth_h = 0.75
    rec = 0.18  # 18 cm real window recess depth

    def glass_quad_y(cx, y, z0, z1, w, facing, cell_idx):
        """Place a single recessed window glass quad mapped to 1 of 16 varied apartment interiors."""
        cu, cv = cell_idx % 4, (cell_idx // 4) % 4
        u0, u1 = cu * 0.25 + 0.004, (cu + 1) * 0.25 - 0.004
        v0, v1 = cv * 0.25 + 0.004, (cv + 1) * 0.25 - 0.004
        hw = w / 2
        if facing < 0:  # faces -Y (front)
            c = [(cx - hw, y, z0), (cx + hw, y, z0), (cx + hw, y, z1), (cx - hw, y, z1)]
        else:           # faces +Y (back)
            c = [(cx + hw, y, z0), (cx - hw, y, z0), (cx - hw, y, z1), (cx + hw, y, z1)]
        b.quad(win_glass, c, uvs=((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    def glass_quad_x(x, cy, z0, z1, w, facing, cell_idx):
        cu, cv = cell_idx % 4, (cell_idx // 4) % 4
        u0, u1 = cu * 0.25 + 0.004, (cu + 1) * 0.25 - 0.004
        v0, v1 = cv * 0.25 + 0.004, (cv + 1) * 0.25 - 0.004
        hw = w / 2
        if facing < 0:  # faces -X
            c = [(x, cy + hw, z0), (x, cy - hw, z0), (x, cy - hw, z1), (x, cy + hw, z1)]
        else:           # faces +X
            c = [(x, cy - hw, z0), (x, cy + hw, z0), (x, cy + hw, z1), (x, cy - hw, z1)]
        b.quad(win_glass, c, uvs=((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    # ── 1. Basalt Plinth & Concrete Water-Table Ledge ──
    b.box(S["basalt"], L + 0.24, D + 0.24, plinth_h, 0, 0, 0, bevel=0.02)
    b.box(conc, L + 0.32, D + 0.32, 0.10, 0, 0, plinth_h, bevel=0.015)

    # ── 2. Core Structural Body (inset by `rec` on back & sides so every window is genuinely recessed 18 cm) ──
    yF = -D / 2 + dep          # front loggia back-wall
    yB_in = D / 2 - rec        # back facade recessed plane
    xL_in = -L / 2 + rec       # left gable recessed plane
    xR_in = L / 2 - rec        # right gable recessed plane
    b.prism(tuff, S["roof"], [(xL_in, yF), (xR_in, yF), (xR_in, yB_in), (xL_in, yB_in)], plinth_h, H)

    # Ground-floor front volume (below floor 2 loggias)
    b.box(tuff, L - 2 * rec, dep - rec, fl - plinth_h, 0, -D / 2 + rec + (dep - rec) / 2, plinth_h)
    # Front ground-floor tuff piers & spandrel (creating 18cm recessed ground-floor windows)
    for k in range(nb + 1):
        px = -L / 2 + k * bw
        pw = 0.55 if (k == 0 or k == nb) else 0.72
        b.box(tuff, pw, rec + 0.04, fl - plinth_h, px, -D / 2 + rec / 2, plinth_h)
    b.box(tuff, L, rec + 0.04, 0.45, 0, -D / 2 + rec / 2, plinth_h)
    b.box(tuff, L, rec + 0.04, 0.42, 0, -D / 2 + rec / 2, fl - 0.42)
    # Ground-floor recessed windows (skip center entrance bay k=3,4)
    for k in range(nb):
        if k in (3, 4):
            continue
        cx = -L / 2 + (k + 0.5) * bw
        ww, wh = 1.65, 1.35
        zs = plinth_h + 0.45
        b.box(conc, ww + 0.24, rec + 0.10, 0.09, cx, -D / 2 + rec / 2 - 0.04, zs - 0.07)
        b.box(frame_m, ww, 0.06, 0.06, cx, -D / 2 + rec - 0.03, zs)
        b.box(frame_m, ww, 0.06, 0.06, cx, -D / 2 + rec - 0.03, zs + wh - 0.06)
        b.box(frame_m, 0.06, 0.06, wh, cx - ww / 2 + 0.03, -D / 2 + rec - 0.03, zs)
        b.box(frame_m, 0.06, 0.06, wh, cx + ww / 2 - 0.03, -D / 2 + rec - 0.03, zs)
        glass_quad_y(cx, -D / 2 + rec - 0.01, zs + 0.05, zs + wh - 0.05, ww - 0.10, -1, k * 3 + 1)

    # ── 3. Back Facade: True 18 cm Recessed Windows (8 bays x 9 floors) + Concrete Sills + Balconies ──
    for k in range(nb + 1):
        px = -L / 2 + k * bw
        pw = 0.60 if (k == 0 or k == nb) else 0.90
        b.box(tuff, pw, rec + 0.02, H - plinth_h, px, D / 2 - rec / 2, plinth_h)
    for f in range(nf):
        zf = f * fl
        # Horizontal tuff spandrel + concrete floor belt course
        sp_z0 = plinth_h if f == 0 else zf
        sp_h = (zf + 0.92) - sp_z0
        if sp_h > 0.05:
            b.box(tuff, L, rec + 0.02, sp_h, 0, D / 2 - rec / 2, sp_z0)
        b.box(tuff, L, rec + 0.02, 0.36, 0, D / 2 - rec / 2, zf + fl - 0.36)
        if f > 0:
            b.box(conc, L + 0.08, 0.08, 0.14, 0, D / 2 + 0.03, zf - 0.07)
        for k in range(nb):
            cx = -L / 2 + (k + 0.5) * bw
            ww, wh = 1.65, 1.52
            zs = zf + 0.92
            # Protruding concrete sill + recessed frame + reflective/emissive glass
            b.box(conc, ww + 0.22, rec + 0.11, 0.09, cx, D / 2 - rec / 2 + 0.04, zs - 0.07)
            b.box(frame_m, ww, 0.06, 0.06, cx, yB_in + 0.03, zs)
            b.box(frame_m, ww, 0.06, 0.06, cx, yB_in + 0.03, zs + wh - 0.06)
            b.box(frame_m, 0.06, 0.06, wh, cx - ww / 2 + 0.03, yB_in + 0.03, zs)
            b.box(frame_m, 0.06, 0.06, wh, cx + ww / 2 - 0.03, yB_in + 0.03, zs)
            glass_quad_y(cx, yB_in + 0.015, zs + 0.05, zs + wh - 0.05, ww - 0.10, +1, (f * 5 + k * 3 + 2) % 16)
            # Back balconies on alternating bays (floors 2..9) with tuff guard + metallic railing
            if f >= 1 and k % 2 == 1:
                b.box(conc, 2.55, 1.05, 0.18, cx, D / 2 + 0.52, zf - 0.16)
                b.box(soffit_m, 2.45, 0.96, 0.02, cx, D / 2 + 0.50, zf - 0.175)
                b.box(tuff, 2.55, 0.11, 0.72, cx, D / 2 + 0.99, zf)
                b.box(conc, 2.59, 0.15, 0.06, cx, D / 2 + 0.99, zf + 0.72)
                b.box(rail_m, 2.55, 0.04, 0.04, cx, D / 2 + 0.99, zf + 1.04)
                for rx in (-1.22, -0.42, 0.42, 1.22):
                    b.box(rail_m, 0.035, 0.035, 0.32, cx + rx, D / 2 + 0.99, zf + 0.75)
                for sx in (-1.22, 1.22):
                    b.box(rail_m, 0.04, 0.98, 0.04, cx + sx, D / 2 + 0.50, zf + 1.04)

    # ── 4. Side Gable Walls (-X & +X): 18 cm Recessed Stairwell / Side Windows ──
    for side in (-1, 1):
        x_out = side * (L / 2 - rec / 2)
        x_in = side * (L / 2 - rec)
        # Solid vertical tuff corners + center pier (leaving 2 recessed vertical window columns)
        b.box(tuff, rec + 0.02, 2.8, H - plinth_h, x_out, yF + 1.4, plinth_h)
        b.box(tuff, rec + 0.02, 2.8, H - plinth_h, x_out, D / 2 - 1.4, plinth_h)
        b.box(tuff, rec + 0.02, 2.9, H - plinth_h, x_out, (yF + D / 2) / 2, plinth_h)
        wy_list = [yF + 3.45, D / 2 - 3.45]
        for f in range(nf):
            zf = f * fl
            sp_z0 = plinth_h if f == 0 else zf
            sp_h = (zf + 0.95) - sp_z0
            if sp_h > 0.05:
                b.box(tuff, rec + 0.02, D - dep, sp_h, x_out, (yF + D / 2) / 2, sp_z0)
            b.box(tuff, rec + 0.02, D - dep, 0.42, x_out, (yF + D / 2) / 2, zf + fl - 0.42)
            for wi, wy in enumerate(wy_list):
                ww, wh = 1.25, 1.43
                zs = zf + 0.95
                b.box(conc, rec + 0.10, ww + 0.18, 0.08, x_out + side * 0.04, wy, zs - 0.06)
                b.box(frame_m, 0.06, ww, 0.06, x_in + side * 0.03, wy, zs)
                b.box(frame_m, 0.06, ww, 0.06, x_in + side * 0.03, wy, zs + wh - 0.06)
                glass_quad_x(x_in + side * 0.015, wy, zs + 0.05, zs + wh - 0.05, ww - 0.10, side, (f * 3 + wi * 5 + (1 if side > 0 else 4)) % 16)

    # ── 5. Front Facade Loggias (Floors 2..9): Deep Recessed Balconies, Doors, Railings & Enclosed Bays ──
    # Vertical tuff fin-walls separating the 8 loggia bays
    for k in range(nb + 1):
        x = -L / 2 + k * bw
        fw = 0.34 if (k == 0 or k == nb) else 0.26
        b.box(tuff, fw, dep, H - fl + 0.20, x, -D / 2 + dep / 2, fl - 0.20)
    for f in range(1, nf):
        z = f * fl
        # Beveled concrete floor slab + darker underside soffit for realistic contact shadow
        b.box(conc, L + 0.14, dep + 0.08, 0.20, 0, -D / 2 + dep / 2 - 0.03, z - 0.20)
        b.box(soffit_m, L - 0.1, dep - 0.05, 0.02, 0, -D / 2 + dep / 2, z - 0.21)
        for k in range(nb):
            cx = -L / 2 + (k + 0.5) * bw
            # Recessed apartment window + balcony door on the loggia back wall (yF)
            glass_quad_y(cx - 0.62, yF - 0.02, z + 0.12, z + 2.25, 0.85, -1, (f * 7 + k * 2) % 16)
            b.box(frame_m, 0.92, 0.06, 0.06, cx - 0.62, yF - 0.03, z + 2.25)
            glass_quad_y(cx + 0.58, yF - 0.02, z + 0.88, z + 2.25, 1.32, -1, (f * 5 + k * 3 + 6) % 16)
            b.box(conc, 1.44, 0.14, 0.07, cx + 0.58, yF - 0.07, z + 0.82)
            b.box(frame_m, 1.38, 0.06, 0.06, cx + 0.58, yF - 0.03, z + 2.25)

            # Tuff parapet wall + concrete coping cap
            b.box(tuff, bw - 0.24, 0.13, 0.82, cx, -D / 2 + 0.07, z)
            b.box(conc, bw - 0.20, 0.17, 0.06, cx, -D / 2 + 0.07, z + 0.82)

            # Alternating authentic Yerevan enclosed glazed loggias vs open balconies with metallic railings
            enclosed = ((f * 3 + k) % 4 == 1)
            if enclosed:
                b.box(frame_m, bw - 0.26, 0.07, 0.06, cx, -D / 2 + 0.07, z + 0.88)
                b.box(frame_m, bw - 0.26, 0.07, 0.06, cx, -D / 2 + 0.07, z + fl - 0.26)
                for mx in (-0.98, 0.0, 0.98):
                    b.box(frame_m, 0.055, 0.07, fl - 1.12, cx + mx, -D / 2 + 0.07, z + 0.88)
                glass_quad_y(cx, -D / 2 + 0.08, z + 0.92, z + fl - 0.26, bw - 0.34, -1, (f * 3 + k * 7 + 9) % 16)
            else:
                # Metallic top handrail + vertical balusters
                b.box(rail_m, bw - 0.22, 0.045, 0.045, cx, -D / 2 + 0.07, z + 1.12)
                for bi in (-1.15, -0.38, 0.38, 1.15):
                    b.box(rail_m, 0.028, 0.028, 0.28, cx + bi, -D / 2 + 0.07, z + 0.86)

    # Top overhanging concrete cornice slab
    b.box(conc, L + 0.32, dep + 0.18, 0.32, 0, -D / 2 + dep / 2 - 0.04, H, bevel=0.025)

    # ── 6. Front Entrance Portal, Steps, Canopy & Warm Porch Light ──
    b.box(S["basalt"], 4.2, 1.5, 0.22, 0, -D / 2 - 0.65, 0, bevel=0.02)
    b.box(S["basalt"], 3.6, 1.0, 0.22, 0, -D / 2 - 0.45, 0.22, bevel=0.02)
    b.box(S["basalt"], 3.2, 0.6, 0.22, 0, -D / 2 - 0.25, 0.44, bevel=0.02)
    # Recessed entrance vestibule door + transom
    b.box(S["dark"], 2.3, 0.24, 2.35, 0, -D / 2 + 0.04, 0.66)
    b.box(S["glassdoor"], 1.9, 0.08, 2.15, 0, -D / 2 + 0.02, 0.72)
    # Steel & concrete entrance canopy + side columns + warm soffit LED strip
    b.box(S["dark"], 3.8, 1.8, 0.24, 0, -D / 2 - 0.88, 2.95, bevel=0.03)
    b.box(porch_led, 2.2, 0.22, 0.04, 0, -D / 2 - 0.75, 2.92)
    for sx in (-1.75, 1.75):
        b.box(rail_m, 0.12, 0.12, 2.75, sx, -D / 2 - 1.55, 0.22)

    # ── 7. Rooftop Parapets, Lift Machine Room, Vent Stacks & Rainwater Downspouts ──
    for sx, sy, x, y in (
        (L + 0.08, 0.32, 0, -D / 2 + 0.16),
        (L + 0.08, 0.32, 0, D / 2 - 0.16),
        (0.32, D, -L / 2 + 0.16, 0),
        (0.32, D, L / 2 - 0.16, 0),
    ):
        b.box(tuff, sx, sy, 0.92, x, y, H)
        b.box(S["coping"], sx + 0.06, sy + 0.06, 0.08, x, y, H + 0.92)

    # Elevator shaft / lift machine room
    b.box(tuff, 4.4, 3.4, 2.75, 0, 1.8, H + 0.15)
    b.box(conc, 4.75, 3.75, 0.22, 0, 1.8, H + 2.90, bevel=0.02)
    b.box(rail_m, 1.0, 0.08, 2.0, -1.2, 0.08, H + 0.25)   # steel service door
    b.box(S["dark"], 1.4, 0.08, 0.75, 0.8, 0.08, H + 1.55)  # louvered vent grille

    # 4 concrete/metal ventilation exhaust chimneys with rain caps
    for k in range(4):
        vx = -L / 2 + 3.2 + k * 6.6
        b.box(conc, 0.85, 0.85, 1.15, vx, 3.4, H + 0.10)
        b.box(S["coping"], 1.05, 1.05, 0.10, vx, 3.4, H + 1.40)
        for dx, dy in ((-0.32, -0.32), (0.32, -0.32), (-0.32, 0.32), (0.32, 0.32)):
            b.box(rail_m, 0.05, 0.05, 0.20, vx + dx, 3.4 + dy, H + 1.22)
    # Rooftop antenna mast
    b.cyl(rail_m, 0.04, 0.03, 3.2, 2.5, 2.0, H + 2.95, seg=6)
    b.box(rail_m, 1.2, 0.03, 0.03, 2.5, 2.0, H + 5.75)

    # 4 vertical rainwater downspouts along building corners
    for dx in (-L / 2 + 0.28, L / 2 - 0.28):
        for dy in (-D / 2 - 0.06, D / 2 + 0.06):
            b.cyl(rail_m, 0.065, 0.065, H - 0.4, dx, dy, 0.4, seg=8)

    b.build("ResidentialTuff")
    export("residential_tuff.glb")

# ───────────────────────── 6. school ─────────────────────────
def school():
    reset(); S = std_mats(); b = B()
    wall = mat("SchoolTuff", tex="school", tile=(7.2, 7.2))
    curtain = mat("FoyerGlass", tex="curtain", tile=(6, 8))
    sign = mat("Sign_School", tex="sign_school", emit="#ffffff", emit_strength=0.0)
    red, blue, orng = mat("FlagRed", "#d90012"), mat("FlagBlue", "#0033a0"), mat("FlagOrange", "#f2a800")
    L, D, fl = 57.6, 14.4, 3.6
    H = 4 * fl
    b.box(S["basalt"], L + 0.3, D + 0.3, 0.6)
    shell(b, wall, L, D, 0.6, H, parapet=0.9)
    roof_kit(b, S, L, D, H, units=2)
    for k in range(1, 4):  # floor cornice lines
        b.box(S["coping"], L + 0.2, D + 0.2, 0.14, 0, 0, k * fl)
    # central glazed stair/foyer block projecting forward
    b.box(curtain, 10.8, 3.2, H + 1.2, 0, -D / 2 - 1.5, 0)
    b.box(S["coping"], 11.4, 3.8, 0.4, 0, -D / 2 - 1.5, H + 1.2, bevel=0.04)
    entrance_canopy(b, S, 0, -D / 2 - 3.1, 8, 2.4, 3.2)
    b.box(S["dark"], 9.2, 0.2, 2.2, 0, -D / 2 - 3.2, 3.6)
    b.sign(sign, 0, -D / 2 - 3.31, 4.7, 8.8, 2.1)
    # lower gym wing at the back
    b.box(wall, 24, 14, 7.2, -10, D / 2 + 7, 0)
    b.box(S["roof"], 23.6, 13.6, 0.15, -10, D / 2 + 7, 7.2)
    # flag pole with the Armenian tricolour
    b.cyl(S["steel"], 0.07, 0.05, 10, 9, -D / 2 - 7, 0, seg=8)
    for k, M in enumerate((red, blue, orng)):
        b.box(M, 0.03, 2.4, 0.5, 9.05, -D / 2 - 7 - 1.2, 9.4 - k * 0.5)
    b.build("School")
    export("school.glb")

# ───────────────────────── 7. daycare ─────────────────────────
def daycare():
    reset(); S = std_mats(); b = B()
    wall = mat("DaycarePlaster", tex="daycare", tile=(6.4, 6.4))
    sign = mat("Sign_Daycare", tex="sign_daycare", emit="#ffffff", emit_strength=0.0)
    cols = [mat(f"Kid_{c}", h, rough=0.5) for c, h in (("Red", "#e8541e"), ("Blue", "#3f8fd0"), ("Green", "#6cbf5a"), ("Yellow", "#f3a51c"))]
    L, D, fl = 38.4, 12.8, 3.2
    H = 2 * fl
    b.box(S["basalt"], L + 0.3, D + 0.3, 0.5)
    shell(b, wall, L, D, 0.5, H, parapet=0.7)
    roof_kit(b, S, L, D, H, units=2)
    # side wing (L-shape) at the back
    b.box(wall, 12.8, 12.8, H, L / 2 - 6.4, D / 2 + 6.4, 0)
    b.box(S["roof"], 12.4, 12.4, 0.15, L / 2 - 6.4, D / 2 + 6.4, H)
    # colourful veranda: thin roof on coloured columns along the front
    b.box(S["coping"], L - 4, 3.2, 0.22, 0, -D / 2 - 1.6, 3.0, bevel=0.03)
    for k in range(9):
        x = -L / 2 + 2.5 + k * (L - 5) / 8
        b.cyl(cols[k % 4], 0.14, 0.14, 3.0, x, -D / 2 - 3.0, 0, seg=10)
    b.box(S["dark"], 13.4, 0.18, 1.6, 0, -D / 2 - 3.25, 3.3)
    b.sign(sign, 0, -D / 2 - 3.35, 4.1, 13.0, 1.5)
    b.box(S["glassdoor"], 2.4, 0.1, 2.4, 0, -D / 2 - 0.05, 0.5)
    b.build("Daycare")
    export("daycare.glb")

# ───────────────────────── 8. Avan House of Culture (Soviet-Armenian modernist, tuff + portico) ─────────────────────────
def culture_house():
    reset(); S = std_mats(); b = B()
    tuff = mat("CultureTuff", tex="avan_tuff", tile=(6, 6))
    trav = mat("CultureTravertine", tex="avan_trav", tile=(6, 6))
    curtain = mat("FoyerGlass", tex="curtain", tile=(6, 8))
    relief = mat("ReliefTuff", tex="res_wall", tile=(6.6, 5.6))
    sign = mat("Sign_Culture", tex="sign_culture", emit="#ffffff", emit_strength=0.0)
    L, D = 40.0, 22.0
    b.box(S["basalt"], L + 4, D + 6, 0.6, 0, -1.5, 0, bevel=0.04)            # podium
    for k in range(4):                                                         # front steps
        b.box(S["basalt"], 18 - k * 0.6, 1.4 - k * 0.3, 0.15, 0, -D / 2 - 4.6 + k * 0.35, k * 0.15)
    shell(b, tuff, L, D, 0.6, 9.0, parapet=0.8)                               # main hall block
    roof_kit(b, S, L, D, 9.0, units=2)
    # auditorium fly tower at the back
    b.box(relief, 18, 12, 15.5, 0, D / 2 - 6, 0.6, bevel=0.05)
    b.box(S["coping"], 18.4, 12.4, 0.3, 0, D / 2 - 6, 16.1)
    # glazed foyer behind a travertine colonnade + deep cornice
    b.box(curtain, 24, 0.3, 8.0, 0, -D / 2 - 0.15, 0.6)
    b.box(trav, 28, 5.0, 1.2, 0, -D / 2 - 2.4, 8.6, bevel=0.06)
    for k in range(8):
        x = -12 + k * (24 / 7)
        b.cyl(trav, 0.42, 0.48, 8.0, x, -D / 2 - 4.2, 0.6, seg=14)
    # tuff relief panels flanking the foyer
    for sx in (-1, 1):
        b.box(relief, 7.0, 0.5, 7.2, sx * 16.2, -D / 2 - 0.25, 1.2, bevel=0.05)
    b.sign(sign, 0, -D / 2 - 4.91, 9.2, 20.0, 5.0 / 1.0 * 0.5 * 1.6)
    b.build("CultureHouse")
    export("culture_house.glb")

# ───────────────────────── 9. Yerevan garage row (8 boxes, concrete + ribbed metal gates) ─────────────────────────
def garage_row():
    """8 typical Soviet/Yerevan lock-up garages: block walls, bitumen roof slab with drip edge, painted
    ribbed metal double gates (2x2 colour atlas). Front (gates) = Blender -Y. 25.6 x 6 m, origin base centre."""
    reset(); S = std_mats(); b = B()
    wall = mat("GarageBlock", tex="concrete", tile=(4, 4))
    gate = mat("GarageGate", tex="gates", tile=(1, 1))
    n, gw, D, H = 8, 3.2, 6.0, 2.6
    L = n * gw
    b.box(wall, L, 0.25, H, 0, D / 2 - 0.125, 0)                                   # back wall
    for k in range(n + 1):                                                           # partition / side walls
        b.box(wall, 0.25, D, H, -L / 2 + k * gw, 0, 0)
    for k in range(n):                                                               # lintels above gates
        b.box(wall, gw - 0.25, 0.25, 0.45, -L / 2 + (k + 0.5) * gw, -D / 2 + 0.125, H - 0.45)
    b.box(S["roof"], L + 0.4, D + 0.5, 0.18, 0, -0.1, H, bevel=0.02)                # roof slab, front overhang
    b.box(S["dark"], L + 0.42, 0.06, 0.08, 0, -D / 2 - 0.36, H + 0.05)             # drip edge
    import random as _r
    rr = _r.Random(3)
    for k in range(n):
        x = -L / 2 + (k + 0.5) * gw
        cell = rr.randrange(4)
        u0, v0 = (cell % 2) * 0.5, (cell // 2) * 0.5
        w2, z1 = (gw - 0.25) / 2, H - 0.45
        y = -D / 2 + 0.06
        b.quad(gate, [(x - w2, y, 0.0), (x + w2, y, 0.0), (x + w2, y, z1), (x - w2, y, z1)],
               uvs=((u0, v0), (u0 + 0.5, v0), (u0 + 0.5, v0 + 0.5), (u0, v0 + 0.5)))
        b.box(S["dark"], 0.04, 0.05, 0.12, x + 0.25, y - 0.03, 1.05)                # handle / padlock
    b.build("GarageRow_mesh", parent=empty("GarageRow"))
    export("garage_row.glb")

# ───────────────────────── cars (lofted curved body, separate wheels) ─────────────────────────
def car(kind):
    reset()
    paint = mat("Car_Paint_Clearcoat", "#ffffff", metal=0.6, rough=0.18, coat=1.0)
    trim = mat("Matte_Trim", "#1b1c1e", metal=0.1, rough=0.55)
    glass = mat("Tinted_Window_Glass", "#0e151b", metal=0.9, rough=0.04)
    chrome = mat("Chrome", "#d0d4d8", metal=1.0, rough=0.15)
    head = mat("Headlight_Emissive", "#f2f4f6", emit="#fff6e0", emit_strength=2.0)
    tail = mat("Taillight_Emissive", "#a0121a", emit="#ff2020", emit_strength=1.5)
    tyre = mat("Tyre", "#141414", rough=0.85)
    rim = mat("Rim", "#b8bcc0", metal=0.9, rough=0.25)
    if kind == "sedan":
        Lc, W, wb, r_w, hood_h, belt, roof, cab = 4.7, 1.84, 2.8, 0.34, 0.92, 1.0, 1.45, (-0.95, 1.25)
    else:
        Lc, W, wb, r_w, hood_h, belt, roof, cab = 4.75, 1.92, 2.85, 0.39, 1.12, 1.2, 1.8, (-1.05, 2.12)
    y_f, y_r = -wb / 2, wb / 2                     # front axle at -Y (nose = -Y)
    clear = 0.18 if kind == "sedan" else 0.24
    b = B()

    # lower body: stations along Y, superellipse cross-sections; bottom edge rises over the wheels (arches)
    ny, nprof = 26, 20
    secs = []
    for i in range(ny + 1):
        t = i / ny
        y = -Lc / 2 + t * Lc
        # top line: hood -> belt -> trunk
        if y < cab[0] - 0.3:
            k = (y + Lc / 2) / (cab[0] - 0.3 + Lc / 2)
            top = hood_h - 0.22 * (1 - k) ** 2 + (belt - hood_h) * k ** 3
        elif y > cab[1] + 0.1:
            k = (y - cab[1] - 0.1) / (Lc / 2 - cab[1] - 0.1)
            top = belt - (0.05 if kind == "sedan" else 0.0) - 0.18 * k ** 2
        else:
            top = belt
        bot = clear
        for yw in (y_f, y_r):
            d = abs(y - yw)
            if d < r_w + 0.12:
                bot = max(bot, clear + math.sqrt(max(0, (r_w + 0.12) ** 2 - d * d)) * 1.0)
        # plan shape: rounded nose and tail
        e = 1 - (abs(2 * t - 1)) ** 6
        w = W / 2 * (0.86 + 0.14 * e)
        ring = []
        for j in range(nprof):
            a = 2 * math.pi * j / nprof
            c, s = math.cos(a), math.sin(a)
            px = w * math.copysign(abs(c) ** 0.4, c)
            pz = (top + bot) / 2 + (top - bot) / 2 * math.copysign(abs(s) ** 0.45, s)
            ring.append((px, y, pz))
        secs.append(ring)

    def low_mat(i, j):
        if i < 0:
            return paint
        jj = j % nprof
        a = 2 * math.pi * jj / nprof
        if math.sin(a) < -0.55:
            return trim                                  # underside / rocker
        return paint
    b.loft(secs, low_mat)

    # cabin (greenhouse): trapezoid sections between A- and C-pillars, glass band with pillars kept in paint
    nc, npr = 10, 12
    csec = []
    for i in range(nc + 1):
        t = i / nc
        y = cab[0] + t * (cab[1] - cab[0])
        if kind == "suv":   # upright windscreen, long flat roof, near-vertical tailgate
            hs = min(1.0, (t + 0.02) / 0.3) ** 0.5 * (1.0 if t < 0.9 else 1.0 - (t - 0.9) * 2.5)
        else:
            hs = math.sin(math.pi * min(1, max(0, (t * 1.25 - 0.06)))) ** 0.35
        zt = belt + (roof - belt) * hs
        wb_ = W / 2 * 0.9
        wt = W / 2 * (0.62 + 0.1 * hs)
        ring = []
        for j in range(npr):
            a = 2 * math.pi * j / npr
            c, s = math.cos(a), math.sin(a)
            px = (wb_ + (wt - wb_) * (s * 0.5 + 0.5)) * math.copysign(abs(c) ** 0.5, c)
            pz = belt - 0.02 + (zt - belt + 0.02) * (0.5 + 0.5 * math.copysign(abs(s) ** 0.6, s))
            ring.append((px, y, pz))
        csec.append(ring)
    pillars = {0, nc - 1, nc // 2 - (1 if kind == "sedan" else 0)}

    def cab_mat(i, j):
        if i < 0:
            return glass
        a = 2 * math.pi * j / npr
        s = math.sin(a)
        if s < -0.3:
            return paint
        if s > 0.8:                         # roof strip: windscreen at the front, rear window at the back
            return glass if (i <= 2 or i >= nc - 2) else paint
        if i in pillars:
            return paint
        return glass
    b.loft(csec, cab_mat)
    # head / tail light clusters at the corners (follow the nose / tail surface)
    for sx in (-1, 1):
        b.box(head, 0.4, 0.12, 0.12, sx * (W / 2 - 0.38), -Lc / 2 + 0.05, hood_h - 0.37, bevel=0.02, rz=sx * 0.18)
        b.box(tail, 0.44, 0.12, 0.11, sx * (W / 2 - 0.36), Lc / 2 - 0.06, belt - 0.36, bevel=0.02, rz=-sx * 0.15)
    # mirrors, grille, bumpers, door handles
    for sx in (-1, 1):
        b.box(paint, 0.22, 0.1, 0.12, sx * (W / 2 + 0.06), cab[0] + 0.2, belt + 0.05, bevel=0.02)
    b.box(trim, W * 0.55, 0.05, 0.18, 0, -Lc / 2 + 0.02, hood_h - 0.36, bevel=0.02)
    b.box(trim, W * 0.92, 0.12, 0.16, 0, -Lc / 2 + 0.08, clear + 0.12, bevel=0.03)
    b.box(trim, W * 0.92, 0.12, 0.16, 0, Lc / 2 - 0.08, clear + 0.12, bevel=0.03)
    if kind == "suv":
        b.box(trim, 0.06, 1.6, 0.05, -W * 0.3, 0.25, roof - 0.12)   # roof rails
        b.box(trim, 0.06, 1.6, 0.05, W * 0.3, 0.25, roof - 0.12)
    for sx in (-1, 1):
        for yy in (cab[0] + 0.7, cab[0] + 0.7 + 1.0):
            b.box(chrome, 0.03, 0.16, 0.035, sx * (W / 2 - 0.01), yy, belt - 0.12)
    body = b.build("Body")
    root = empty("Car")
    body.parent = root

    # wheels: tyre + rim with 5 spokes, origin on the axle, separate objects
    for name, x, y in (("Wheel_FL", -W / 2 + 0.2, y_f), ("Wheel_FR", W / 2 - 0.2, y_f), ("Wheel_RL", -W / 2 + 0.2, y_r), ("Wheel_RR", W / 2 - 0.2, y_r)):
        wb2 = B()
        R = Matrix.Rotation(math.pi / 2, 4, "Y")
        wb2.lathe(tyre, [(r_w * 0.72, -0.11), (r_w * 0.97, -0.115), (r_w, -0.06), (r_w, 0.06), (r_w * 0.97, 0.115), (r_w * 0.72, 0.11)], seg=18)
        bmesh.ops.transform(wb2.bm, verts=list(wb2.bm.verts), matrix=R)
        out = 1 if x > 0 else -1
        wb2.cyl(rim, r_w * 0.72, r_w * 0.72, 0.02, out * 0.1, 0, 0, seg=18, rot=Matrix.Rotation(math.pi / 2, 4, "Y"))
        wb2.cyl(chrome, 0.07, 0.07, 0.03, out * 0.12, 0, 0, seg=10, rot=Matrix.Rotation(math.pi / 2, 4, "Y"))
        ob = wb2.build(name, parent=root)
        ob.location = (x, y, r_w)
    export(f"car_{kind}.glb")

# ───────────────────────── trees (branching trunk + crossed leaf cluster cards) ─────────────────────────
def tree(kind):
    reset()
    rng = random.Random(11 if kind == "oak" else 23)
    bark = mat("Bark", tex="bark", tile=(1.2, 2.0))
    leaves = mat("Leaves_" + kind, tex=f"{kind}_leaves", alpha_clip=True, rough=0.75)
    b = B()
    tips = []

    def branch(p, d, length, r, depth):
        pts, q = [Vector(p)], Vector(p)
        dd = Vector(d).normalized()
        segs = 4 if depth == 0 else 3
        for s in range(segs):
            wob = 0.25 if kind == "oak" else (0.04 if depth == 0 else 0.12)
            dd = (dd + Vector((rng.uniform(-wob, wob), rng.uniform(-wob, wob), 0.3 if kind == "poplar" else 0.02))).normalized()
            q = q + dd * (length / segs)
            pts.append(q.copy())
        b.tube(bark, [tuple(v) for v in pts], r, seg=6 if depth == 0 else 5, r_end=r * 0.55)
        if depth >= (2 if kind == "oak" else 2):
            tips.append((q, dd))
            return
        nkids = (4 if depth == 0 else 3) if kind == "oak" else (6 if depth == 0 else 2)
        for k in range(nkids):
            t = 0.45 + 0.5 * (k + rng.random()) / nkids if kind == "oak" else 0.25 + 0.7 * (k + rng.random()) / nkids
            i = min(int(t * segs), segs - 1)
            base = pts[i].lerp(pts[i + 1], t * segs - i)
            a = rng.uniform(0, 2 * math.pi)
            up = 0.55 if kind == "oak" else 4.0
            nd = Vector((math.cos(a), math.sin(a), up)).normalized()
            kl = length * (0.62 if kind == "oak" else 0.5) * rng.uniform(0.8, 1.15)
            branch(tuple(base), nd, kl, r * 0.55, depth + 1)
            tips.append((base, nd))

    if kind == "oak":
        branch((0, 0, 0), (0, 0, 1), 4.2, 0.28, 0)
        card = 2.6
    else:
        branch((0, 0, 0), (0, 0, 1), 11.0, 0.24, 0)
        card = 1.7
    # leaf clusters: 3 crossed cards per tip + extra fill around the crown volume
    pts = [p for p, _ in tips]
    cen = sum(pts, Vector()) / len(pts)
    if kind == "poplar":
        extra = []
        for _ in range(70):
            zz = rng.uniform(2.8, 14.5)
            rad = 1.6 * math.sin(math.pi * (zz - 2.2) / 13.0) ** 0.7     # spindle-shaped column
            a = rng.uniform(0, 2 * math.pi); rr = rad * math.sqrt(rng.random())
            extra.append(Vector((math.cos(a) * rr, math.sin(a) * rr, zz)))
        pts = [p for p in pts if math.hypot(p.x, p.y) < 1.8]
    else:
        extra = [cen + Vector((rng.gauss(0, 1.8), rng.gauss(0, 1.8), rng.gauss(0.6, 1.0))) for _ in range(26)]
    for p in pts + extra:
        s = card * rng.uniform(0.8, 1.2)
        a0 = rng.uniform(0, math.pi)
        for k in range(3):
            a = a0 + k * math.pi / 3
            ux, uy = math.cos(a) * s / 2, math.sin(a) * s / 2
            tilt = rng.uniform(-0.3, 0.3)
            c = [(p.x - ux, p.y - uy, p.z - s / 2 + tilt), (p.x + ux, p.y + uy, p.z - s / 2 - tilt),
                 (p.x + ux, p.y + uy, p.z + s / 2 - tilt), (p.x - ux, p.y - uy, p.z + s / 2 + tilt)]
            f = b.quad(leaves, c)
            f.smooth = True
        # one near-horizontal card for a fuller top view
        ux, uy = s / 2, s / 2
        b.quad(leaves, [(p.x - ux, p.y - uy, p.z + 0.2), (p.x + ux, p.y - uy, p.z + 0.25), (p.x + ux, p.y + uy, p.z + 0.2), (p.x - ux, p.y + uy, p.z + 0.15)])
    ob = b.build("Tree_" + kind)
    # leaf normals pointing away from the crown centre -> soft, volumetric lighting on alpha cards
    me = ob.data
    export(f"tree_{kind}.glb", fmt="WEBP")

# ───────────────────────── courtyard props (one glb, one root node per prop) ─────────────────────────
def courtyard_props():
    reset(); S = std_mats()
    wood = mat("BenchWood", "#8a5a3a", rough=0.6)
    iron = mat("CastIron", "#23262a", metal=0.7, rough=0.45)
    lampg = mat("LampGlow", "#fff3d6", emit="#ffd9a0", emit_strength=4.0)
    water = mat("FountainWater", "#2f6f86", metal=0.2, rough=0.05, alpha=0.85)
    stone = mat("FountainStone", tex="avan_trav", tile=(6, 6))
    pglass = mat("ShelterGlass", "#9fb5c4", metal=0.3, rough=0.05, alpha=0.35)
    ad = mat("AdLight", "#e9f0f5", emit="#e9f0f5", emit_strength=1.2)
    red, blue, yellow, green = (mat(n, c, rough=0.45) for n, c in (("PlayRed", "#e8541e"), ("PlayBlue", "#3f8fd0"), ("PlayYellow", "#f3c316"), ("PlayGreen", "#6cbf5a")))
    white = mat("GoalWhite", "#f4f4f4", rough=0.4)

    def make(name, fn):
        root = empty(name)
        b = B(); fn(b)
        b.build(name + "_mesh", parent=root)

    def bench(b):
        for k in range(5):     # seat + back slats
            if k < 3:
                b.box(wood, 1.8, 0.11, 0.04, 0, -0.18 + k * 0.13, 0.44, bevel=0.012)
            else:
                b.box(wood, 1.8, 0.04, 0.11, 0, 0.16 + (k - 3) * 0.03, 0.58 + (k - 3) * 0.16, bevel=0.012)
        for sx in (-0.78, 0.78):  # curved cast-iron legs
            b.tube(iron, [(sx, -0.25, 0), (sx, -0.2, 0.25), (sx, -0.22, 0.44), (sx, 0.12, 0.44), (sx, 0.2, 0.7), (sx, 0.24, 0.9)], 0.025, seg=5)
            b.tube(iron, [(sx, 0.22, 0), (sx, 0.18, 0.25), (sx, 0.12, 0.44)], 0.025, seg=5)
            b.tube(iron, [(sx, -0.25, 0.44), (sx, -0.27, 0.6)], 0.022, seg=5)

    def lamp(b):
        b.cyl(iron, 0.16, 0.18, 0.45, seg=10)
        b.cyl(iron, 0.07, 0.05, 4.6, 0, 0, 0.45, seg=8)
        arc = [(0, 0, 4.8), (0, -0.25, 5.05), (0, -0.6, 5.15), (0, -0.95, 5.05), (0, -1.1, 4.85)]   # arched arm
        b.tube(iron, arc, 0.035, seg=5)
        b.cyl(iron, 0.22, 0.06, 0.18, 0, -1.1, 4.65, seg=10)
        b.cyl(lampg, 0.17, 0.2, 0.3, 0, -1.1, 4.35, seg=10)

    def shelter(b):
        for sx in (-1.9, 1.9):
            for sy in (-0.7, 0.7):
                b.box(S["steel"], 0.08, 0.08, 2.5, sx, sy, 0, bevel=0.01)
        prof = [(x, 0.75 * math.cos(x / 2.2 * 1.2)) for x in [-2.2 + 4.4 * i / 8 for i in range(9)]]
        secs = [[(-2.2 + 4.4 * i / 8, -1.05, 2.5 + 0.15 * math.cos((i / 8 - 0.5) * 2.4)), (-2.2 + 4.4 * i / 8, 1.0, 2.5 + 0.15 * math.cos((i / 8 - 0.5) * 2.4)),
                 (-2.2 + 4.4 * i / 8, 1.0, 2.58 + 0.15 * math.cos((i / 8 - 0.5) * 2.4)), (-2.2 + 4.4 * i / 8, -1.05, 2.58 + 0.15 * math.cos((i / 8 - 0.5) * 2.4))] for i in range(9)]
        b.loft(secs, lambda i, j: S["dark"], smooth=False)
        b.box(pglass, 3.7, 0.03, 2.1, 0, 0.7, 0.25)
        b.box(pglass, 0.03, 1.3, 2.1, -1.9, 0, 0.25)
        b.box(ad, 0.06, 1.3, 1.8, 1.9, 0, 0.4)
        b.box(wood, 2.6, 0.38, 0.05, 0, 0.4, 0.45, bevel=0.01)
        for sx in (-1.1, 1.1):
            b.box(S["steel"], 0.05, 0.3, 0.45, sx, 0.45, 0)

    def fountain(b):
        b.lathe(stone, [(5.8, 0), (5.8, 0.55), (5.5, 0.6), (5.2, 0.55), (5.2, 0.2)], seg=40, smooth=False)
        b.cyl(water, 5.2, 5.2, 0.02, 0, 0, 0.42, seg=40)
        b.lathe(stone, [(1.6, 0.2), (1.2, 0.5), (0.8, 1.2), (0.7, 1.5), (2.2, 1.65), (2.3, 1.85), (2.0, 1.9), (0.6, 1.95), (0.45, 2.4), (1.1, 2.6), (1.15, 2.75), (0.3, 2.8), (0.15, 3.3), (0.0, 3.35)], seg=28)
        b.cyl(water, 2.0, 2.0, 0.02, 0, 0, 1.86, seg=28)
        b.cyl(water, 0.18, 0.35, 0.9, 0, 0, 3.2, seg=10)                   # water jet
        for k in range(8):
            a = k / 8 * 2 * math.pi
            b.tube(water, [(math.cos(a) * 2.1, math.sin(a) * 2.1, 1.85), (math.cos(a) * 3.0, math.sin(a) * 3.0, 1.2), (math.cos(a) * 3.4, math.sin(a) * 3.4, 0.45)], 0.05, seg=4)

    def slide(b):
        for sx in (-0.7, 0.7):
            for sy in (-0.7, 0.7):
                b.cyl(blue, 0.06, 0.06, 2.9, sx, sy, 0, seg=8)
        b.box(yellow, 1.6, 1.6, 0.1, 0, 0, 1.4, bevel=0.02)
        roofp = [(0, 0, 3.4)]
        b.cyl(red, 1.15, 0.05, 0.6, 0, 0, 2.9, seg=4, rot=Matrix.Rotation(math.pi / 4, 4, "Z"), smooth=False)
        for k in range(5):   # ladder
            b.box(S["steel"], 0.6, 0.04, 0.04, 0, 1.05 + k * 0.06, 0.3 + k * 0.27)
        for sx in (-0.3, 0.3):
            b.tube(S["steel"], [(sx, 1.4, 0), (sx, 0.75, 1.5)], 0.03, seg=5)
        # curved chute (U-section lofted along a wave)
        secs = []
        for i in range(13):
            t = i / 12
            y = -0.8 - t * 3.2
            z = 1.45 - 1.15 * (t - 0.12 * math.sin(t * 2 * math.pi)) - 0.0
            z = max(0.25, z)
            secs.append([(-0.32, y, z + 0.32), (-0.3, y, z), (0.0, y, z - 0.06), (0.3, y, z), (0.32, y, z + 0.32), (0.26, y, z + 0.32), (0.24, y, z + 0.05), (0.0, y, z), (-0.24, y, z + 0.05), (-0.26, y, z + 0.32)])
        b.loft(secs, lambda i, j: green)

    def swing(b):
        for sx in (-1.6, 1.6):
            b.tube(red, [(sx, -0.8, 0), (sx, 0, 2.4)], 0.06, seg=6)
            b.tube(red, [(sx, 0.8, 0), (sx, 0, 2.4)], 0.06, seg=6)
        b.tube(blue, [(-1.75, 0, 2.4), (1.75, 0, 2.4)], 0.07, seg=8)
        for sx in (-0.7, 0.7):
            for cx in (-0.22, 0.22):
                b.tube(S["steel"], [(sx + cx, 0, 2.38), (sx + cx, 0, 0.5)], 0.012, seg=3)
            b.box(yellow, 0.5, 0.22, 0.05, sx, 0, 0.45, bevel=0.015)

    def goal(b):
        w, h, d = 3.0, 2.0, 1.0
        b.tube(white, [(-w / 2, 0, 0), (-w / 2, 0, h), (w / 2, 0, h), (w / 2, 0, 0)], 0.05, seg=6)
        b.tube(white, [(-w / 2, 0, h), (-w / 2, d, 0.2), (-w / 2, d, 0)], 0.03, seg=5)
        b.tube(white, [(w / 2, 0, h), (w / 2, d, 0.2), (w / 2, d, 0)], 0.03, seg=5)
        b.tube(white, [(-w / 2, d, 0.02), (w / 2, d, 0.02)], 0.03, seg=5)
        net = mat("GoalNet", "#ffffff", rough=0.8, alpha=0.35)
        b.quad(net.m and net, [(-w / 2, d, 0), (w / 2, d, 0), (w / 2, 0, h), (-w / 2, 0, h)])

    for name, fn in (("Bench", bench), ("Lamp", lamp), ("BusShelter", shelter), ("Fountain", fountain), ("Slide", slide), ("Swing", swing), ("Goal", goal)):
        make(name, fn)
    export("courtyard_props.glb", fmt="WEBP")


# ───────────────────────── tree impostor cards (rendered from the real Blender trees) ─────────────────────────
def tree_cards():
    """renders tree_oak / tree_poplar orthographically (transparent film) -> 2 crossed quads per tree.
    4 tris per far tree instead of ~1.3k, so thousands of street / outer trees stay at 60 FPS."""
    sizes = {}
    for kind in ("oak", "poplar"):
        reset()
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, f"tree_{kind}.glb"))
        objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
        mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3)
        for o in objs:
            for c in o.bound_box:
                w = o.matrix_world @ Vector(c); mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
        W = max(mx.x - mn.x, mx.y - mn.y); H = mx.z
        sizes[kind] = (W, H)
        sc = bpy.context.scene
        for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            try:
                sc.render.engine = eng; break
            except TypeError:
                pass
        sc.render.resolution_x = 512; sc.render.resolution_y = int(512 * H / W)
        sc.render.film_transparent = True
        sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
        sc.view_settings.view_transform = "Standard"
        w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
        bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND"); bg.inputs[0].default_value = (0.75, 0.8, 0.85, 1); bg.inputs[1].default_value = 0.9
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.2
        sun.rotation_euler = (0.9, 0.0, 0.5); sc.collection.objects.link(sun)
        cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam
        cam.data.type = "ORTHO"; cam.data.ortho_scale = max(W, H)
        cam.location = ((mn.x + mx.x) / 2, -50, H / 2); cam.rotation_euler = (math.pi / 2, 0, 0)
        sc.render.filepath = os.path.join(TEX, f"{kind}_card_albedo.png")
        bpy.ops.render.render(write_still=True)
    reset()
    for kind, name in (("oak", "Oak_Card"), ("poplar", "Poplar_Card")):
        W, H = sizes[kind]
        m = mat(name + "_Mat", tex=f"{kind}_card", alpha_clip=True, rough=0.9)
        b = B()
        for a in (0.0, math.pi / 2):
            ux, uy = math.cos(a) * W / 2, math.sin(a) * W / 2
            b.quad(m, [(-ux, -uy, 0), (ux, uy, 0), (ux, uy, H), (-ux, -uy, H)])
        root = empty(name)
        b.build(name + "_mesh", parent=root)
    export("tree_cards.glb", fmt="WEBP")


ALL = dict(yerevan_city=yerevan_city, culture_house=culture_house, garage_row=garage_row, golds_gym=golds_gym, shop_18_13=shop_18_13, polyclinic=polyclinic, avan_view=avan_view,
           residential_tuff=residential_tuff, school=school, daycare=daycare,
           car_sedan=lambda: car("sedan"), car_suv=lambda: car("suv"),
           tree_oak=lambda: tree("oak"), tree_poplar=lambda: tree("poplar"), tree_cards=tree_cards, courtyard_props=courtyard_props)

if __name__ == "__main__":
    want = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else list(ALL)
    for k in want:
        ALL[k]()
