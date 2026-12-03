"""
ai_cars.py - Hunyuan3D-2 car shapes (generated with tools/gen_3d_free.py from our own reference renders)
-> web-ready instanced cars: PCA-aligned (nose = Blender -Y, the site convention), real-size, decimated to
~2,800 tris, materials assigned by region (paint / glass / tyres / trim / head + tail lights). No Draco.

    blender -b -P scripts/avan_assets/ai_cars.py -- <sedan_raw.glb> <suv_raw.glb>
"""
import bpy, bmesh, sys, os, math
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_assets as A

SPEC = {"sedan": dict(L=4.7, tris=2800, belt=0.56), "suv": dict(L=4.6, tris=2800, belt=0.55)}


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


def pca_angle(pts):
    n = len(pts); mx = sum(p.x for p in pts) / n; my = sum(p.y for p in pts) / n
    sxx = sum((p.x - mx) ** 2 for p in pts); syy = sum((p.y - my) ** 2 for p in pts); sxy = sum((p.x - mx) * (p.y - my) for p in pts)
    return 0.5 * math.atan2(2 * sxy, sxx - syy)   # angle of the major axis from +X


def process(kind, raw):
    A.reset()
    sp = SPEC[kind]
    hi = import_join(raw)
    me = hi.data
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    a = pca_angle([v.co for i, v in enumerate(bm.verts) if i % 7 == 0])
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2 - a, 3, "Z"))
    zs = [v.co.z for v in bm.verts]; ys = [v.co.y for v in bm.verts]
    z0, y0, y1 = min(zs), min(ys), max(ys)
    def top_at(lo, hi_):
        h = sorted(v.co.z for v in bm.verts if lo <= v.co.y <= hi_)
        return h[int(len(h) * 0.9)] if h else 0
    Ly = y1 - y0
    if top_at(y0, y0 + 0.22 * Ly) > top_at(y1 - 0.22 * Ly, y1):   # nose (lower end) -> -Y
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi, 3, "Z"))
    xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]
    c = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, z0))
    k = sp["L"] / (max(ys) - min(ys))
    for v in bm.verts:
        v.co = (v.co - c) * k
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    H = max(v.co.z for v in bm.verts); W = max(abs(v.co.x) for v in bm.verts); L2 = sp["L"] / 2

    # region materials on the HIGH-res mesh (crisp borders), later baked into one 1K albedo
    cols = dict(paint="#f2f2f2", glass="#101821", tyre="#1a1a1a", trim="#2a2b2d", head="#fbfbf5", tail="#b3141c")
    mats = {n: A.mat("hi_" + n, c, rough=0.5).m for n, c in cols.items()}
    order = list(cols)
    me.materials.clear()
    for n in order: me.materials.append(mats[n])
    belt = sp["belt"] * H
    for f in bm.faces:
        p = f.calc_center_median(); nz = f.normal.z; ny = f.normal.y
        m = "paint"
        if p.z < 0.07 * H:
            m = "trim"
        elif p.z < 0.37 * H and abs(p.x) > 0.5 * W and abs(p.y) > 0.4 * L2 and (abs(f.normal.x) > 0.35 or p.z < 0.3 * H):
            m = "tyre"
        elif belt < p.z < 0.94 * H and nz < 0.88 and abs(p.y) < 0.8 * L2:
            m = "glass"
        elif p.y < -0.88 * L2 and 0.36 * H < p.z < belt and abs(p.x) > 0.5 * W and ny < -0.3:
            m = "head"
        elif p.y > 0.9 * L2 and 0.48 * H < p.z < 0.72 * H and abs(p.x) > 0.6 * W and ny > 0.4:
            m = "tail"
        f.material_index = order.index(m)
    bm.to_mesh(me); bm.free()

    # low-poly copy: decimate + UVs
    lo = hi.copy(); lo.data = hi.data.copy(); bpy.context.scene.collection.objects.link(lo)
    n = sum(len(p.vertices) - 2 for p in lo.data.polygons)
    d = lo.modifiers.new("dec", "DECIMATE"); d.ratio = min(1, sp["tris"] / max(n, 1)); d.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = lo
    bpy.ops.object.modifier_apply(modifier=d.name)
    bpy.ops.object.select_all(action="DESELECT"); lo.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    for poly in lo.data.polygons: poly.use_smooth = True

    # bake hi -> lo (diffuse colour only)
    img = bpy.data.images.new(f"car_{kind}_albedo", 1024, 1024)
    paint = A.mat("Car_Paint_Baked", "#ffffff", metal=0.45, rough=0.28, coat=1.0).m
    nt = paint.node_tree
    bsdf = next(nn for nn in nt.nodes if nn.type == "BSDF_PRINCIPLED")
    tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = img
    nt.links.new(tx.outputs["Color"], bsdf.inputs["Base Color"])
    nt.nodes.active = tx
    lo.data.materials.clear(); lo.data.materials.append(paint)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.samples = 4; sc.cycles.device = "CPU"
    bpy.ops.object.select_all(action="DESELECT"); hi.select_set(True); lo.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.03, max_ray_distance=0.1, margin=4)
    img.pack()
    bpy.data.objects.remove(hi, do_unlink=True)
    lo.name = "Body"
    root = A.empty("Car"); lo.parent = root
    A.export(f"car_{kind}.glb")


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    process("sedan", args[0])
    process("suv", args[1])
