"""ai_playground.py - Hunyuan3D-2 play-house shape (own reference render) -> colourful web prop:
real size, decimated to ~5k tris, colour zones painted on the high-res mesh and baked into one 1K albedo.
    blender -b -P scripts/avan_assets/ai_playground.py -- <playground_raw.glb>   -> public/models/playhouse.glb"""
import bpy, bmesh, sys, os, math
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_assets as A
from build_assets import import_join


def run(raw, length=8.0, tris=5000):
    A.reset()
    hi = import_join(raw)
    me = hi.data
    bm = bmesh.new(); bm.from_mesh(me)
    xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]; zs = [v.co.z for v in bm.verts]
    c = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)))
    k = length / max(max(xs) - min(xs), max(ys) - min(ys))
    for v in bm.verts: v.co = (v.co - c) * k
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    H = max(v.co.z for v in bm.verts)
    cols = dict(roof="#e8541e", deck="#f3c316", rubber="#3f8fd0", slide="#6cbf5a", frame="#2f7fc4", wall="#f4efe4")
    order = list(cols)
    me.materials.clear()
    for n_, c_ in cols.items(): me.materials.append(A.mat("hi_" + n_, c_, rough=0.5).m)
    for f in bm.faces:
        p = f.calc_center_median(); nz = f.normal.z
        if p.z < 0.04 * H: m = "rubber"
        elif p.z > 0.72 * H: m = "roof"
        elif nz > 0.8: m = "deck"
        elif 0.2 < nz < 0.8 and p.z < 0.6 * H: m = "slide"
        elif f.calc_area() < 0.02: m = "frame"
        else: m = "wall"
        f.material_index = order.index(m)
    bm.to_mesh(me); bm.free()
    lo = hi.copy(); lo.data = hi.data.copy(); bpy.context.scene.collection.objects.link(lo)
    n = sum(len(p.vertices) - 2 for p in lo.data.polygons)
    d = lo.modifiers.new("dec", "DECIMATE"); d.ratio = min(1, tris / max(n, 1)); d.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = lo
    bpy.ops.object.modifier_apply(modifier=d.name)
    bpy.ops.object.select_all(action="DESELECT"); lo.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    img = bpy.data.images.new("playhouse_albedo", 1024, 1024)
    m = A.mat("PlayHouse_Baked", "#ffffff", rough=0.45).m
    nt = m.node_tree; bsdf = next(x for x in nt.nodes if x.type == "BSDF_PRINCIPLED")
    tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = img
    nt.links.new(tx.outputs["Color"], bsdf.inputs["Base Color"]); nt.nodes.active = tx
    lo.data.materials.clear(); lo.data.materials.append(m)
    sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.samples = 4
    bpy.ops.object.select_all(action="DESELECT"); hi.select_set(True); lo.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.04, max_ray_distance=0.12, margin=4)
    img.pack()
    bpy.data.objects.remove(hi, do_unlink=True)
    lo.name = "PlayHouse_mesh"
    root = A.empty("PlayHouse"); lo.parent = root
    A.export("playhouse.glb")


if __name__ == "__main__":
    run(sys.argv[sys.argv.index("--") + 1])
