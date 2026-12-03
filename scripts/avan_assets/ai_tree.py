"""
ai_tree.py - decorative park tree: Hunyuan3D-2 crown SHAPE (from our own reference render) decimated into a hull,
leaf-cluster cards scattered on its surface (alpha cut-out), procedural trunk + branches reaching into the crown.
    blender -b -P scripts/avan_assets/ai_tree.py -- <tree_raw.glb>      -> public/models/tree_park.glb
"""
import bpy, bmesh, sys, os, math, random
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_assets as A
from build_assets import import_join

rng = random.Random(7)


def run(raw, height=9.5, crown_w=7.6, hull_tris=700, cards=150):
    A.reset()
    ob = import_join(raw)
    me = ob.data
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    d = ob.modifiers.new("dec", "DECIMATE"); d.ratio = min(1, hull_tris / max(n, 1))
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=d.name)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]; zs = [v.co.z for v in bm.verts]
    c = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)))
    k = crown_w / max(max(xs) - min(xs), max(ys) - min(ys))
    ch = (max(zs) - min(zs)) * k
    base = height - ch
    for v in bm.verts:
        v.co = (v.co - c) * k + Vector((0, 0, base))
    hull_faces = [(f.calc_center_median().copy(), f.normal.copy(), f.calc_area()) for f in bm.faces]

    b = A.B()
    bark = A.mat("Bark", tex="bark", tile=(1.2, 2.0))
    leaves = A.mat("Leaves_park", tex="oak_leaves", alpha_clip=True, rough=0.75)
    inner = A.mat("CrownShade", "#2f4a22", rough=0.9)
    # hull shrunk 6 % = dark inner volume, so gaps between cards never show the sky
    for v in bm.verts:
        v.co = Vector((0, 0, base + ch * 0.45)) + (v.co - Vector((0, 0, base + ch * 0.45))) * 0.9
    me2 = bpy.data.meshes.new("hull"); bm.to_mesh(me2); bm.free()
    hb = bmesh.new(); hb.from_mesh(me2)
    for f in hb.faces:
        f.material_index = 0; f.smooth = True
    off = len(b.bm.verts)
    b.bm.from_mesh(me2)
    b.bm.faces.ensure_lookup_table()
    i_inner = b.mi(inner)
    for f in b.bm.faces:
        f.material_index = i_inner; f.smooth = True
    hb.free(); bpy.data.meshes.remove(me2); bpy.data.objects.remove(ob, do_unlink=True)

    # trunk + 5 main branches into the crown
    b.tube(bark, [(0, 0, 0), (0.05, 0.02, base * 0.5), (0, -0.04, base + 0.6)], 0.3, seg=8, r_end=0.2)
    for i in range(5):
        a = i / 5 * 2 * math.pi + rng.uniform(-0.3, 0.3)
        r = crown_w * 0.28
        b.tube(bark, [(0, 0, base * 0.8), (math.cos(a) * r * 0.5, math.sin(a) * r * 0.5, base + ch * 0.25), (math.cos(a) * r, math.sin(a) * r, base + ch * 0.5)], 0.13, seg=5, r_end=0.05)

    # leaf cards on the hull, area-weighted, facing outwards
    tot = sum(a for _, _, a in hull_faces)
    for _ in range(cards):
        t = rng.random() * tot
        for p, nrm, a in hull_faces:
            t -= a
            if t <= 0:
                break
        s = rng.uniform(1.6, 2.4)
        nn = nrm.normalized() if nrm.length > 1e-6 else Vector((0, 0, 1))
        u = nn.cross(Vector((0, 0, 1)))
        u = u.normalized() if u.length > 1e-3 else Vector((1, 0, 0))
        w = nn.cross(u).normalized()
        for rot in (0.0, math.pi / 2):
            uu = u * math.cos(rot) + w * math.sin(rot)
            ww = nn * 0.6 + (w * math.cos(rot) - u * math.sin(rot)) * 0.8
            ww.normalize()
            q = p + nn * 0.15
            cs = [q - uu * s / 2 - ww * s / 2, q + uu * s / 2 - ww * s / 2, q + uu * s / 2 + ww * s / 2, q - uu * s / 2 + ww * s / 2]
            f = b.quad(leaves, [tuple(v) for v in cs])
            f.smooth = True
    b.build("Tree_park")
    A.export("tree_park.glb")


if __name__ == "__main__":
    run(sys.argv[sys.argv.index("--") + 1])
