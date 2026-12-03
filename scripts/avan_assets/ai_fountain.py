"""ai_fountain.py - Hunyuan3D-2 fountain shape -> cleaned web prop (decimate, scale, travertine PBR, water discs).
blender -b -P scripts/avan_assets/ai_fountain.py -- <raw.glb>   -> writes Fountain node into a temp glb merged by build_assets"""
import bpy, bmesh, sys, os, math
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_assets as A

def ai_fountain_mesh(raw, diameter=11.6, tris=3500):
    """import the AI mesh into the CURRENT scene, return the cleaned object (centred, base at z=0)"""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=raw)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    for o in meshes:
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    me = ob.data
    # decimate to the web budget, then fix normals (AI meshes are often flipped)
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    d = ob.modifiers.new("dec", "DECIMATE"); d.ratio = min(1, tris / max(n, 1))
    bpy.ops.object.modifier_apply(modifier=d.name)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    xs = [v.co for v in bm.verts]
    mn = Vector((min(c.x for c in xs), min(c.y for c in xs), min(c.z for c in xs)))
    mx = Vector((max(c.x for c in xs), max(c.y for c in xs), max(c.z for c in xs)))
    k = diameter / max(mx.x - mn.x, mx.y - mn.y)
    c = (mn + mx) / 2
    for v in bm.verts:
        v.co = Vector(((v.co.x - c.x) * k, (v.co.y - c.y) * k, (v.co.z - mn.z) * k))
    for f in bm.faces: f.smooth = True
    bm.to_mesh(me); bm.free()
    return ob, (mx.z - mn.z) * k
