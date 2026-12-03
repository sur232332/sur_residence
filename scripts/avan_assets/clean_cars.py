"""
clean_cars.py - clean, symmetric modern sedan + SUV for the Avan web map (replaces the deformed AI cars).

Method (blender-pro-3d, no AI mesh): ONE smooth loft of half cross-sections (x >= 0) along the car ->
X-axis Mirror modifier (merge) -> angle-limited Bevel -> shade smooth by angle (30 deg).
The greenhouse is part of the same surface, so hood -> windscreen -> roof -> rear window flow without seams.
Separate round wheels (tyre + 5-spoke rim) named Wheel_FL/FR/RL/RR with the origin on the axle.
Nose = Blender -Y (site convention: three.js +Z = driving direction). Plain .glb, no Draco.

    blender -b -P scripts/avan_assets/clean_cars.py
"""
import bpy, bmesh, sys, os, math
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_assets as A

SPECS = {
    # L, W, wheelbase, wheel r, clearance, belt, roof, cabin (y windscreen base, y roof start, y roof end, y rear base), deck heights (hood, trunk)
    "sedan": dict(L=4.72, W=1.84, wb=2.80, rw=0.335, clr=0.16, belt=0.92, roof=1.44,
                  cab=(-0.78, 0.02, 0.95, 1.62), hood=0.86, deck=0.95, tail_h=0.98),
    "suv": dict(L=4.62, W=1.90, wb=2.78, rw=0.38, clr=0.22, belt=1.10, roof=1.72,
                cab=(-0.95, -0.25, 1.95, 2.18), hood=1.06, deck=1.10, tail_h=1.20),
}


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def build_car(kind):
    A.reset()
    sp = SPECS[kind]
    L, W, wb, rw, clr = sp["L"], sp["W"], sp["wb"], sp["rw"], sp["clr"]
    cw0, cr0, cr1, cw1 = sp["cab"]
    yF, yR = -wb / 2, wb / 2                         # axles (front at -Y)

    paint = A.mat("Car_Paint_Clearcoat", "#ffffff", metal=0.55, rough=0.2, coat=1.0)
    glass = A.mat("Tinted_Window_Glass", "#0b1016", metal=0.9, rough=0.08)
    trim = A.mat("Matte_Trim", "#16171a", metal=0.1, rough=0.6)
    led = A.mat("Headlight_LED", "#f4f7ff", emit="#eef4ff", emit_strength=3.0)
    tail = A.mat("Taillight_Red", "#8a0d14", emit="#ff1a1a", emit_strength=2.0)
    chrome = A.mat("Rim_Alloy", "#c3c7cc", metal=1.0, rough=0.2)
    tyre = A.mat("Tyre", "#141414", rough=0.88)

    # ── half cross-sections along Y ──
    NS = 18
    ys = []
    for i in range(NS + 1):          # denser stations at nose and tail for round ends
        t = i / NS
        ys.append(-L / 2 + L * (0.5 - 0.5 * math.cos(math.pi * t)))

    def top_line(y):
        """height of the upper surface at y and greenhouse factor g (0 = hood/deck, 1 = roof)"""
        if y < cw0:                                   # hood, slightly rising to the cowl
            k = (y + L / 2) / (cw0 + L / 2)
            return sp["hood"] - 0.10 * (1 - k) ** 2 + 0.04 * k, 0.0
        if y < cr0:                                   # windscreen
            g = smoothstep(cw0, cr0, y) ** 0.9
            return sp["belt"] + (sp["roof"] - sp["belt"]) * g, g
        if y <= cr1:                                  # roof (gentle crown)
            k = (y - cr0) / (cr1 - cr0)
            return sp["roof"] + 0.025 * math.sin(math.pi * k), 1.0
        if y < cw1:                                   # rear window / tailgate
            g = 1 - smoothstep(cr1, cw1, y)
            return sp["deck"] + (sp["roof"] - sp["deck"]) * g, g
        k = (y - cw1) / (L / 2 - cw1)                 # trunk deck
        return sp["deck"] - 0.05 * k ** 2, 0.0

    def bottom(y):
        z = clr
        for yw in (yF, yR):                           # wheel arches: bottom edge follows a circle around the wheel
            d = abs(y - yw)
            ra = rw + 0.07
            if d < ra:
                z = max(z, rw + math.sqrt(ra * ra - d * d) * 0.92)
        return z

    def half_width(y):
        e = (abs(2 * (y + L / 2) / L - 1))           # 0 centre .. 1 ends
        return W / 2 * (1 - 0.13 * e ** 4)

    sections = []
    for y in ys:
        zt, g = top_line(y)
        zb = bottom(y)
        w = half_width(y)
        endk = abs(2 * (y + L / 2) / L - 1)
        belt = min(zt, sp["belt"] - 0.08 * endk ** 3)
        if g <= 0.0:
            belt = min(belt, zt - 0.02)
        # body side (rocker -> belt), then greenhouse blending from deck shape (g=0) to cabin shape (g=1)
        body = [(0.0, zb), (w * 0.9, zb), (w, zb + 0.10), (w, belt - 0.16), (w * 0.985, belt - 0.03)]
        deck = [(w * 0.93, belt + (zt - belt) * 0.35), (w * 0.7, zt - 0.01), (w * 0.38, zt), (0.0, zt + 0.01)]
        cabin = [(w * 0.86, belt + 0.02), (w * 0.72, zt - 0.08), (w * 0.55, zt - 0.005), (0.0, zt + 0.02)]
        top = [(d[0] * (1 - g) + c[0] * g, d[1] * (1 - g) + c[1] * g) for d, c in zip(deck, cabin)]
        prof = body + top
        sections.append([(x, y, z) for x, z in prof])

    # side-window band = profile segment 5->6, screens = 6->7/7->8 where 0 < g < 1
    gs = [top_line(y)[1] for y in ys]
    ymid = [(ys[i] + ys[i + 1]) / 2 for i in range(NS)]
    bpil = (cr0 + cr1) / 2 + (0.15 if kind == "sedan" else 0.35)

    def face_mat(i, j):
        if i < 0:
            return trim
        g = min(gs[i], gs[i + 1]); gm = max(gs[i], gs[i + 1]); y = ymid[i]
        if j == 0:
            return trim                                            # underside
        if j == 5 and g > 0.55 and abs(y - bpil) > 0.07:
            return glass                                           # side windows (B-pillar kept in paint)
        if j in (6, 7) and 0.04 < gm and g < 0.97:
            return glass                                           # windscreen + rear window
        return paint

    b = A.B()
    rings = [[b.bm.verts.new(p) for p in s] for s in sections]
    m = len(sections[0])
    for i in range(NS):
        for j in range(m - 1):                                     # open profile (x=0 seam closed by Mirror)
            f = b.bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1]))
            b._tag([f], face_mat(i, j), smooth=True)
    for ring, rev in ((rings[0], False), (rings[-1], True)):     # half end caps (nose / tail panels)
        vs = ring + [b.bm.verts.new((0.0, ring[0].co.y, ring[-1].co.z))] if False else ring
        f = b.bm.faces.new(list(reversed(vs)) if rev else vs)
        b._tag([f], paint, smooth=False)

    # lights, grille, plate, mirrors, side skirt (built on the +X half, mirrored with the body)
    zn = sections[0][4][2]
    zt_end = sections[-1][4][2]
    nose_y, tail_y = ys[0], ys[-1]
    wn = sections[0][3][0]
    b.box(led, wn * 0.55, 0.05, 0.07, wn * 0.55, nose_y - 0.012, zn - 0.13, bevel=0.012)        # LED strip / headlamp
    b.box(trim, wn * 0.62, 0.05, 0.16, wn * 0.31, nose_y - 0.01, clr + 0.18, bevel=0.01)         # lower grille (half)
    b.box(tail, wn * 0.5, 0.05, 0.08, wn * 0.62, tail_y + 0.012, zt_end - 0.16, bevel=0.012)     # tail lamp
    b.box(trim, 0.26, 0.03, 0.12, 0.13, tail_y + 0.01, clr + 0.32)                              # plate recess (half)
    ym = cw0 + 0.12
    wm = half_width(ym)
    b.box(paint, 0.17, 0.08, 0.1, wm * 0.88 + 0.1, ym, sp["belt"] + 0.03, bevel=0.02)            # mirror housing on the door
    b.box(trim, 0.08, 0.05, 0.035, wm * 0.88 + 0.01, ym, sp["belt"] + 0.04)                     # mirror stalk

    body = b.build("Body")
    # X mirror (merge on the centre seam) -> angle-limited bevel -> smooth by angle
    mir = body.modifiers.new("Mirror", "MIRROR")
    mir.use_axis[0] = True; mir.use_clip = True; mir.use_mirror_merge = True; mir.merge_threshold = 0.002
    bev = body.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.006; bev.segments = 1; bev.limit_method = "ANGLE"; bev.angle_limit = math.radians(50)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bpy.ops.object.modifier_apply(modifier="Mirror")
    bpy.ops.object.modifier_apply(modifier="Bevel")
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30))
    except Exception:
        try:
            bpy.ops.object.shade_auto_smooth(angle=math.radians(30))
        except Exception:
            pass
    root = A.empty("Car")
    body.parent = root

    # ── wheels: one shared mesh (tyre + 5-spoke alloy), 4 objects ──
    wbld = A.B()
    tw = 0.22
    prof = [(rw * 0.70, -tw / 2), (rw * 0.93, -tw / 2 - 0.005), (rw, -tw / 2 + 0.04), (rw, tw / 2 - 0.04), (rw * 0.93, tw / 2 + 0.005), (rw * 0.70, tw / 2)]
    rings_w = [[(z * 1.0, r * math.cos(a), r * math.sin(a)) for a in [k / 14 * 2 * math.pi for k in range(14)]] for r, z in prof]
    wbld.loft(rings_w, lambda i, j: tyre, caps=False, smooth=True)
    ox = tw / 2 - 0.01                                                    # outer face at +X
    wbld.cyl(trim, rw * 0.70, rw * 0.70, 0.02, ox - 0.03, 0, 0, seg=14, rot=Matrix.Rotation(math.pi / 2, 4, "Y"))   # rim barrel face
    for k in range(5):
        a = k / 5 * 2 * math.pi
        f = wbld.box(chrome, 0.03, 0.075, rw * 0.6, 0, 0, 0)
        vs = list({v for fc in f for v in fc.verts})
        bmesh.ops.transform(wbld.bm, verts=vs, matrix=Matrix.Translation((ox + 0.012, 0, 0)) @ Matrix.Rotation(a, 4, "X"))
    wbld.cyl(chrome, 0.07, 0.06, 0.04, ox, 0, 0, seg=10, rot=Matrix.Rotation(math.pi / 2, 4, "Y"))                  # hub cap
    wobj = wbld.build("WheelMesh")
    wme = wobj.data
    bpy.data.objects.remove(wobj, do_unlink=True)
    track = W / 2 - tw / 2 - 0.04
    for name, x, y in (("Wheel_FL", -track, yF), ("Wheel_FR", track, yF), ("Wheel_RL", -track, yR), ("Wheel_RR", track, yR)):
        o = bpy.data.objects.new(name, wme)
        bpy.context.scene.collection.objects.link(o)
        o.location = (x, y, rw)
        if x < 0:
            o.rotation_euler = (0, 0, math.pi)                            # alloy face outwards on the left side
        o.parent = root
    bpy.context.view_layer.update()
    A.export(f"car_{kind}.glb")


if __name__ == "__main__":
    for k in (sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["sedan", "suv"]):
        build_car(k)
