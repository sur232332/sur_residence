# Noyer & Lin Residence - procedural complex generator (Blender, run inside scene "Residence")
import bpy, math, random
from mathutils import Vector, Euler

H = 3.2      # floor height
NF = 14      # floors
SLAB = 0.3
ZB = 0.15    # site pad top
M = {}

def srgb(h):
    c = [int(h[i:i+2], 16)/255 for i in (1, 3, 5)]
    return [(x/12.92 if x <= 0.04045 else ((x+0.055)/1.055)**2.4) for x in c]

def mat(key, name, col, rough=0.7, metal=0.0, alpha=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    o = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(b.outputs[0], o.inputs[0])
    lin = srgb(col)
    b.inputs['Base Color'].default_value = (*lin, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
        try: m.surface_render_method = 'BLENDED'
        except Exception: pass
        m.use_backface_culling = False
    m.diffuse_color = (*lin, alpha)
    M[key] = m
    return m

def setup_materials():
    mat('Facade', 'Mat_Facade', '#ebe4d6', 0.75)
    mat('Slab', 'Mat_Slab', '#f7f5f0', 0.6)
    mat('Glass', 'Mat_Glass', '#22303b', 0.05, 0.8)
    mat('Frame', 'Mat_Frame', '#2b2e33', 0.45, 0.4)
    mat('Rail', 'Mat_Railing', '#bfdbe4', 0.05, 0.0, 0.32)
    mat('Wood', 'Mat_FloorWood', '#b08359', 0.6)
    mat('Wall', 'Mat_WallWhite', '#f2efe9', 0.85)
    mat('Sofa', 'Mat_Sofa', '#8d8c88', 0.9)
    mat('Bed', 'Mat_Bed', '#e9e3d8', 0.9)
    mat('Dark', 'Mat_DarkWood', '#5a3e2b', 0.55)
    mat('Kitchen', 'Mat_Kitchen', '#d9d4cb', 0.5)
    mat('Stone', 'Mat_Stone', '#e6e3de', 0.3)
    mat('Rug', 'Mat_Rug', '#a79a86', 0.95)
    mat('CityGround', 'Mat_CityGround', '#8e949c', 0.95)
    mat('Grass', 'Mat_Grass', '#5d8a3c', 0.95)
    mat('Paving', 'Mat_Paving', '#d2d3d0', 0.85)
    mat('Sidewalk', 'Mat_Sidewalk', '#c2c5ca', 0.9)
    mat('Asphalt', 'Mat_Asphalt', '#36383c', 0.9)
    mat('Line', 'Mat_LineWhite', '#f4f4f0', 0.6)
    mat('Water', 'Mat_Water', '#3fc1f0', 0.3, 0.0)
    mat('Deck', 'Mat_Deck', '#9c6b43', 0.7)
    mat('Court', 'Mat_CourtGreen', '#3f8a4c', 0.8)
    mat('CourtRed', 'Mat_CourtRed', '#b4473b', 0.8)
    mat('FenceMesh', 'Mat_FenceMesh', '#2d3136', 0.6, 0.3, 0.35)
    mat('Rubber', 'Mat_Rubber', '#c75a3d', 0.95)
    mat('Yellow', 'Mat_PlayYellow', '#f2c230', 0.5)
    mat('Blue', 'Mat_PlayBlue', '#2f6fd1', 0.5)
    mat('Cushion', 'Mat_Cushion', '#f1ede4', 0.9)
    mat('Umbrella', 'Mat_Umbrella', '#efe6d2', 0.9)
    mat('CityGlass', 'Mat_CityGlass', '#3a4a5a', 0.1, 0.6)
    for i, c in enumerate(['#d6d6d2', '#b4b8bc', '#9aa1a8', '#e2e2de', '#c4c6c8'], 1):
        mat('City%d' % i, 'Mat_City%d' % i, c, 0.8)
    for i, c in enumerate(['#c0392b', '#ecf0f1', '#2c3e50', '#7f8c8d', '#1f4e79', '#d4ac0d'], 1):
        mat('Car%d' % i, 'Mat_Car%d' % i, c, 0.3, 0.5)

FACES = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))

class MB:
    def __init__(s): s.v = []; s.f = []; s.mi = []; s.mats = []
    def k(s, m):
        if m not in s.mats: s.mats.append(m)
        return s.mats.index(m)
    def box(s, m, x0, x1, y0, y1, z0, z1):
        x0, x1 = min(x0, x1), max(x0, x1); y0, y1 = min(y0, y1), max(y0, y1); z0, z1 = min(z0, z1), max(z0, z1)
        if x1-x0 < 1e-4 or y1-y0 < 1e-4 or z1-z0 < 1e-4: return
        i = len(s.v); k = s.k(m)
        s.v += [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        for q in FACES: s.f.append(tuple(i+a for a in q)); s.mi.append(k)
    def obox(s, m, c, size, rot):
        i = len(s.v); k = s.k(m); hx, hy, hz = [a/2 for a in size]
        R = Euler(rot).to_matrix(); C = Vector(c)
        for p in [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz), (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]:
            s.v.append(tuple(C + R @ Vector(p)))
        for q in FACES: s.f.append(tuple(i+a for a in q)); s.mi.append(k)
    def build(s, name, loc=(0, 0, 0), rotz=0.0):
        old = bpy.data.objects.get(name)
        if old: bpy.data.objects.remove(old)
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f)
        for m in s.mats: me.materials.append(m)
        me.polygons.foreach_set('material_index', s.mi); me.update()
        o = bpy.data.objects.new(name, me); o.location = loc; o.rotation_euler = (0, 0, rotz)
        col().objects.link(o)
        return o

def col():
    c = bpy.data.collections.get('Residence')
    if not c:
        c = bpy.data.collections.new('Residence'); bpy.context.scene.collection.children.link(c)
    return c

# ---------------- buildings ----------------
def facade(mb, L, D, i):
    z0 = i*H; wz0 = z0+SLAB; wz1 = z0+H
    mb.box(M['Slab'], -L/2-0.4, L/2+0.4, -D/2-1.0, D/2+1.0, z0, z0+SLAB)
    nb = max(4, round(L/4.4)); bw = L/nb
    for s in (-1, 1):
        Yf = s*D/2; yr = s*(D/2-1.5); yrl = s*(D/2+0.95)
        for j in range(nb):
            bx0 = -L/2+j*bw; bx1 = bx0+bw
            if j % 2 == 0:   # recessed balcony bay
                mb.box(M['Glass'], bx0+0.12, bx1-0.12, yr, yr+s*0.05, wz0, wz1)
                for q in range(4):
                    x = bx0+0.12+q*(bw-0.24)/3
                    mb.box(M['Frame'], x-0.035, x+0.035, yr, yr+s*0.12, wz0, wz1)
                mb.box(M['Frame'], bx0+0.12, bx1-0.12, yr, yr+s*0.12, wz1-0.12, wz1)
                mb.box(M['Frame'], bx0+0.12, bx1-0.12, yr, yr+s*0.12, wz0+2.25, wz0+2.31)
                mb.box(M['Facade'], bx0, bx0+0.14, yr, Yf, wz0, wz1)
                mb.box(M['Facade'], bx1-0.14, bx1, yr, Yf, wz0, wz1)
                mb.box(M['Rail'], bx0+0.1, bx1-0.1, yrl, yrl-s*0.03, wz0, wz0+1.05)
                mb.box(M['Frame'], bx0+0.1, bx1-0.1, yrl+s*0.02, yrl-s*0.05, wz0+1.05, wz0+1.1)
                mb.box(M['Rail'], bx0+0.1, bx0+0.13, Yf, yrl, wz0, wz0+1.05)
                mb.box(M['Rail'], bx1-0.13, bx1-0.1, Yf, yrl, wz0, wz0+1.05)
            else:            # solid clad bay with punched window
                yi = Yf-s*0.25
                mb.box(M['Facade'], bx0, bx1, yi, Yf, wz0, wz0+0.8)
                mb.box(M['Facade'], bx0, bx1, yi, Yf, wz0+2.35, wz1)
                mb.box(M['Facade'], bx0, bx0+0.7, yi, Yf, wz0+0.8, wz0+2.35)
                mb.box(M['Facade'], bx1-0.7, bx1, yi, Yf, wz0+0.8, wz0+2.35)
                yg = Yf-s*0.18
                mb.box(M['Glass'], bx0+0.7, bx1-0.7, yg, yg-s*0.04, wz0+0.8, wz0+2.35)
                xm = (bx0+bx1)/2
                for (a, b, c, d) in [(bx0+0.7, bx1-0.7, wz0+0.8, wz0+0.87), (bx0+0.7, bx1-0.7, wz0+2.28, wz0+2.35),
                                     (bx0+0.7, bx0+0.77, wz0+0.8, wz0+2.35), (bx1-0.77, bx1-0.7, wz0+0.8, wz0+2.35),
                                     (xm-0.035, xm+0.035, wz0+0.8, wz0+2.35)]:
                    mb.box(M['Frame'], a, b, yg+s*0.03, yg-s*0.08, c, d)
                for x in (bx0, bx1):
                    mb.box(M['Frame'], x-0.06, x+0.06, Yf, Yf+s*0.55, wz0, wz1)
    for e in (-1, 1):
        xf = e*L/2; xi = xf-e*0.25
        mb.box(M['Facade'], xi, xf, -D/2, -1.6, wz0, wz1); mb.box(M['Facade'], xi, xf, 1.6, D/2, wz0, wz1)
        mb.box(M['Facade'], xi, xf, -1.6, 1.6, wz0, wz0+0.6); mb.box(M['Facade'], xi, xf, -1.6, 1.6, wz0+2.4, wz1)
        mb.box(M['Glass'], xf-e*0.15, xf-e*0.19, -1.6, 1.6, wz0+0.6, wz0+2.4)
        for y in (-1.6, 0, 1.6):
            mb.box(M['Frame'], xf-e*0.12, xf-e*0.2, y-0.035, y+0.035, wz0+0.6, wz0+2.4)

def roof(mb, L, D):
    zt = NF*H; z = zt+0.35
    mb.box(M['Slab'], -L/2-0.4, L/2+0.4, -D/2-1.0, D/2+1.0, zt, z)
    t = 0.25; h = 1.1; X = L/2+0.4; Y = D/2+1.0
    mb.box(M['Facade'], -X, X, -Y, -Y+t, z, z+h); mb.box(M['Facade'], -X, X, Y-t, Y, z, z+h)
    mb.box(M['Facade'], -X, -X+t, -Y, Y, z, z+h); mb.box(M['Facade'], X-t, X, -Y, Y, z, z+h)
    mb.box(M['Frame'], -X, X, -Y-0.02, -Y+t+0.02, z+h, z+h+0.06); mb.box(M['Frame'], -X, X, Y-t-0.02, Y+0.02, z+h, z+h+0.06)
    mb.box(M['Facade'], -5, 5, -3.2, 3.2, z, z+3.6)              # lift / machine room
    for q in range(5):
        zz = z+0.6+q*0.55
        mb.box(M['Frame'], -5.05, 5.05, -3.25, 3.25, zz, zz+0.14)
    mb.box(M['Slab'], -5.3, 5.3, -3.5, 3.5, z+3.6, z+3.85)
    for x in (-L/2+4, -L/2+7, L/2-7, L/2-4):
        mb.box(M['Frame'], x-1, x+1, -1.2, 1.2, z, z+1.2)

def interior(name, L, D, floor, x0, x1, loc, rotz):
    mb = MB(); z0 = (floor-1)*H+SLAB
    ya = 0.3; yb = D/2-1.55; t = 0.12; wh = 2.6
    mb.box(M['Wood'], x0, x1, ya, yb, z0, z0+0.03)
    mb.box(M['Wall'], x0, x0+t, ya, yb, z0, z0+wh); mb.box(M['Wall'], x1-t, x1, ya, yb, z0, z0+wh)
    mb.box(M['Wall'], x0, x1, ya, ya+t, z0, z0+wh)
    w = x1-x0; xa = x0+w*0.33; xb = x0+w*0.68
    for xw in (xa, xb): mb.box(M['Wall'], xw-t/2, xw+t/2, ya+1.1, yb, z0, z0+wh)
    f = z0+0.03
    # living
    mb.box(M['Rug'], xa+0.6, xb-0.6, ya+1.3, yb-1.1, f, f+0.01)
    mb.box(M['Sofa'], xa+0.7, xb-0.7, ya+1.4, ya+2.3, f, f+0.42)
    mb.box(M['Sofa'], xa+0.7, xb-0.7, ya+1.4, ya+1.65, f, f+0.85)
    mb.box(M['Sofa'], xa+0.7, xa+0.95, ya+1.4, ya+2.3, f, f+0.62); mb.box(M['Sofa'], xb-0.95, xb-0.7, ya+1.4, ya+2.3, f, f+0.62)
    xm = (xa+xb)/2
    mb.box(M['Dark'], xm-0.6, xm+0.6, ya+2.8, ya+3.5, f, f+0.38)
    mb.box(M['Dark'], xm-0.9, xm+0.9, yb-1.6, yb-0.8, f+0.72, f+0.76)
    for dx in (-0.8, 0.8):
        for dy in (-1.55, -0.85):
            mb.box(M['Dark'], xm+dx-0.03, xm+dx+0.03, yb+dy-0.03, yb+dy+0.03, f, f+0.72)
    for dx in (-0.45, 0.45):
        for dy in (-2.0, -0.4):
            mb.box(M['Cushion'], xm+dx-0.22, xm+dx+0.22, yb+dy-0.2, yb+dy+0.2, f, f+0.46)
    # bedroom
    mb.box(M['Bed'], x0+0.7, x0+2.5, ya+1.0, ya+3.1, f, f+0.5)
    mb.box(M['Dark'], x0+0.6, x0+2.6, ya+0.9, ya+1.05, f, f+1.1)
    for x in (x0+0.25, x0+2.65): mb.box(M['Dark'], x, x+0.45, ya+1.0, ya+1.45, f, f+0.5)
    mb.box(M['Kitchen'], x0+t, x0+0.75, yb-2.2, yb-0.2, f, f+2.3)
    # kitchen
    mb.box(M['Kitchen'], x1-0.75, x1-t, ya+1.2, yb-0.4, f, f+0.88); mb.box(M['Stone'], x1-0.78, x1-t, ya+1.2, yb-0.4, f+0.88, f+0.92)
    mb.box(M['Kitchen'], x1-0.65, x1-t, ya+1.2, yb-0.4, f+1.5, f+2.3)
    xk = (xb+x1-0.75)/2
    mb.box(M['Kitchen'], xk-0.5, xk+0.5, ya+2.0, ya+3.6, f, f+0.88); mb.box(M['Stone'], xk-0.55, xk+0.55, ya+1.95, ya+3.65, f+0.88, f+0.93)
    for dy in (2.3, 2.8, 3.3): mb.box(M['Dark'], xk-0.95, xk-0.7, ya+dy-0.12, ya+dy+0.12, f, f+0.7)
    return mb.build(name, loc, rotz)

BLOCKS = [  # name, L, D, location, rotz, cut floor, apartment name
    ('Block_A', 40, 16, (-38, 6, ZB), math.pi/2, 12, 'Apartment_1202_Interior'),
    ('Block_B', 40, 16, (38, 6, ZB), -math.pi/2, 8, 'Apartment_804'),
    ('Block_C', 44, 16, (0, 38, ZB), 0.0, 10, 'Apartment_1001'),
]

def build_blocks():
    for name, L, D, loc, rz, cut, apt in BLOCKS:
        a = MB(); c = MB()
        for i in range(NF):
            facade(c if i == cut-1 else a, L, D, i)
        roof(a, L, D)
        # ground plinth / lobby canopy
        a.box(M['Frame'], -6, 6, -D/2-1.0, -D/2-3.0, 3.0, 3.25)
        a.build(name, loc, rz)
        c.build('%s_Floor_%d' % (name, cut), loc, rz)
        interior(apt, L, D, cut, -7, 7, loc, rz+math.pi)   # +pi => apartment faces the courtyard

# ---------------- site ----------------
def fence(mb, pts, h=1.8, step=2.5, gaps=()):
    for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
        Lg = math.hypot(x1-x0, y1-y0); n = max(1, int(Lg/step))
        for q in range(n):
            a = q/n; b = (q+1)/n
            ax, ay = x0+(x1-x0)*a, y0+(y1-y0)*a; bx, by = x0+(x1-x0)*b, y0+(y1-y0)*b
            mx, my = (ax+bx)/2, (ay+by)/2
            if any(g[0] <= mx <= g[1] and g[2] <= my <= g[3] for g in gaps): continue
            mb.box(M['Frame'], ax-0.05, ax+0.05, ay-0.05, ay+0.05, ZB, ZB+h)
            if abs(x1-x0) > abs(y1-y0):
                [mb.box(M['Frame'], ax, bx, ay-0.015, ay+0.015, ZB+h*f, ZB+h*f+0.05) for f in (0.12, 0.4, 0.68)]
                mb.box(M['Frame'], ax, bx, ay-0.03, ay+0.03, ZB+h-0.06, ZB+h)
            else:
                [mb.box(M['Frame'], ax-0.015, ax+0.015, ay, by, ZB+h*f, ZB+h*f+0.05) for f in (0.12, 0.4, 0.68)]
                mb.box(M['Frame'], ax-0.03, ax+0.03, ay, by, ZB+h-0.06, ZB+h)

def build_site():
    g = MB()
    g.box(M['CityGround'], -320, 320, -320, 320, -0.3, -0.03)
    # roads (centre lines x=+-72,+-184 ; y=-58,64,-174,176), width 12
    for cx in (-184, -72, 72, 184): g.box(M['Asphalt'], cx-6, cx+6, -300, 300, -0.03, 0.0)
    for cy in (-174, -58, 64, 176): g.box(M['Asphalt'], -300, 300, cy-6, cy+6, -0.03, 0.0)
    for cx in (-184, -72, 72, 184):
        for y in range(-296, 296, 10):
            if any(abs(y+1.5-cy) < 8 for cy in (-174, -58, 64, 176)): continue
            g.box(M['Line'], cx-0.08, cx+0.08, y, y+3, 0.0, 0.012)
    for cy in (-174, -58, 64, 176):
        for x in range(-296, 296, 10):
            if any(abs(x+1.5-cx) < 8 for cx in (-184, -72, 72, 184)): continue
            g.box(M['Line'], x, x+3, cy-0.08, cy+0.08, 0.0, 0.012)
    # zebra crossings at site corners
    for cx in (-72, 72):
        for cy in (-58, 64):
            for q in range(6):
                g.box(M['Line'], cx-6, cx+6, cy+(8.5 if cy < 0 else -11.5)+q*0.5, cy+(8.5 if cy < 0 else -11.5)+q*0.5+0.25, 0.0, 0.013) if False else None
    # sidewalk pads for each city cell
    xs = [(-300, -190), (-178, -78), (-66, 66), (78, 178), (190, 300)]
    ys = [(-300, -180), (-168, -64), (-52, 58), (70, 170), (182, 300)]
    for x0, x1 in xs:
        for y0, y1 in ys:
            g.box(M['Sidewalk'], x0, x1, y0, y1, -0.03, ZB)
    g.build('City_Ground')

    s = MB()
    s.box(M['Grass'], -61, 61, -47, 55, ZB, ZB+0.02)
    P = M['Paving']; z = ZB+0.02; zp = ZB+0.05
    s.box(P, -3.5, 3.5, -52, -22, z, zp)                      # entrance
    s.box(P, -28, 28, -24, -20, z, zp)                         # front promenade
    s.box(P, -29.5, -25.5, -24, 29, z, zp); s.box(P, 25.5, 29.5, -24, 29, z, zp)
    s.box(P, -25.5, 25.5, 25, 29, z, zp)
    s.box(P, -3, 3, -20, 25, z, zp)                            # central spine
    s.box(P, -46, -30, -24, -20, z, zp); s.box(P, 30, 46, -24, -20, z, zp)
    # entrance gate
    for x in (-4.2, 3.6):
        s.box(M['Facade'], x, x+0.6, -47.6, -46.4, ZB, ZB+3.2)
    s.box(M['Frame'], -4.6, 4.6, -48, -46, ZB+3.2, ZB+3.45)
    # perimeter fence (front gate gap, parking gate gap)
    fence(s, [(-61, -47), (61, -47), (61, 55), (-61, 55), (-61, -47)], gaps=[(-4.5, 4.5, -48, -46), (-50, -44, -48, -46)])
    # ---- pool (centre 12,6) ----
    D_ = M['Deck']; zd = ZB+0.3
    s.box(D_, 1, 23, -1, 2.5, ZB, zd); s.box(D_, 1, 23, 9.5, 13, ZB, zd)
    s.box(D_, 1, 4, 2.5, 9.5, ZB, zd); s.box(D_, 20, 23, 2.5, 9.5, ZB, zd)
    s.box(M['Water'], 4, 20, 2.5, 9.5, ZB, ZB+0.2)
    for (a, b, c, d) in [(3.7, 20.3, 2.2, 2.5), (3.7, 20.3, 9.5, 9.8), (3.7, 4, 2.5, 9.5), (20, 20.3, 2.5, 9.5)]:
        s.box(M['Stone'], a, b, c, d, zd, zd+0.04)
    # ---- sports court (centre -14,2) ----
    s.box(M['CourtRed'], -21, -7, -11.5, 15.5, ZB, ZB+0.06)
    s.box(M['Court'], -19.5, -8.5, -10, 14, ZB+0.06, ZB+0.08)
    zl = ZB+0.08; zl2 = zl+0.006; Lw = 0.08
    for (a, b, c, d) in [(-19.5, -8.5, -10, -10+Lw), (-19.5, -8.5, 14-Lw, 14), (-19.5, -19.5+Lw, -10, 14), (-8.5-Lw, -8.5, -10, 14),
                         (-19.5, -8.5, 2-Lw/2, 2+Lw/2), (-16.5, -11.5, -4.2, -4.2+Lw), (-16.5, -11.5, 8.2-Lw, 8.2),
                         (-16.5, -16.5+Lw, -10, -4.2), (-11.5-Lw, -11.5, -10, -4.2), (-16.5, -16.5+Lw, 8.2, 14), (-11.5-Lw, -11.5, 8.2, 14)]:
        s.box(M['Line'], a, b, c, d, zl, zl2)
    for q in range(28):
        ang = q/28*2*math.pi
        s.obox(M['Line'], (-14+1.8*math.cos(ang), 2+1.8*math.sin(ang), zl+0.003), (Lw, 0.42, 0.006), (0, 0, ang))
    for yy, sg in ((-10.9, 1), (14.9, -1)):
        s.box(M['Frame'], -14.08, -13.92, yy-0.08, yy+0.08, ZB, ZB+3.3)
        s.box(M['Frame'], -14.05, -13.95, yy, yy+sg*0.9, ZB+3.2, ZB+3.3)
        s.box(M['Line'], -14.9, -13.1, yy+sg*0.9, yy+sg*0.95, ZB+2.85, ZB+3.9)
        s.box(M['CourtRed'], -14.25, -13.75, yy+sg*0.95, yy+sg*1.4, ZB+3.03, ZB+3.07)
    fence(s, [(-21, -11.5), (-7, -11.5), (-7, 15.5), (-21, 15.5), (-21, -11.5)], h=3.0, gaps=[(-7.5, -6.5, 0, 3)])
    # ---- playground (centre 12,-14) ----
    s.box(M['Rubber'], 5, 19, -19.5, -9, ZB, ZB+0.08); zr = ZB+0.08
    for x in (7.5, 9.5):
        for y in (-16, -14):
            s.box(M['Yellow'], x-0.07, x+0.07, y-0.07, y+0.07, zr, zr+2.8)
    s.box(M['Blue'], 7.4, 9.6, -16.1, -13.9, zr+1.4, zr+1.55)
    s.box(M['CourtRed'], 7.3, 9.7, -16.2, -13.8, zr+2.8, zr+3.0)
    s.obox(M['Blue'], (11.1, -15, zr+0.75), (3.4, 0.7, 0.08), (0, math.radians(26), 0))
    s.obox(M['Yellow'], (6.6, -15, zr+0.75), (0.5, 0.6, 1.8) if False else (1.7, 0.6, 0.06), (0, math.radians(-60), 0))
    for x in (13.5, 17.5):
        for sgn in (-1, 1):
            s.obox(M['Frame'], (x, -11+sgn*0.55, zr+1.15), (0.09, 0.09, 2.45), (sgn*math.radians(14), 0, 0))
    s.box(M['Frame'], 13.4, 17.6, -11.06, -10.94, zr+2.28, zr+2.4)
    for x in (14.6, 16.4):
        for dx in (-0.22, 0.22): s.box(M['Frame'], x+dx-0.01, x+dx+0.01, -11.01, -10.99, zr+0.45, zr+2.28)
        s.box(M['CourtRed'], x-0.28, x+0.28, -11.12, -10.88, zr+0.42, zr+0.47)
    s.box(M['Yellow'], 14.9, 15.1, -17.2, -16.8, zr, zr+0.45)
    s.obox(M['Blue'], (15, -17, zr+0.55), (3.2, 0.3, 0.07), (0, math.radians(9), 0))
    for x, y in ((10.5, -10.5), (17.5, -18)):
        s.box(M['Frame'], x-0.05, x+0.05, y-0.05, y+0.05, zr, zr+0.4)
        s.box(M['Yellow'], x-0.35, x+0.35, y-0.15, y+0.15, zr+0.4, zr+0.85)
    # ---- social lounge pergola (centre -6,23) ----
    s.box(P, -11, -1, 19.5, 25, z, zp)
    for x in (-10.5, -1.5):
        for y in (20, 24.5): s.box(M['Dark'], x-0.1, x+0.1, y-0.1, y+0.1, zp, zp+2.8)
    for q in range(23): s.box(M['Dark'], -10.8+q*0.42, -10.7+q*0.42, 19.8, 24.7, zp+2.8, zp+3.0)
    s.box(M['Dark'], -10.8, -1.2, 19.9, 20.1, zp+2.6, zp+2.8); s.box(M['Dark'], -10.8, -1.2, 24.4, 24.6, zp+2.6, zp+2.8)
    s.box(M['Sofa'], -9.5, -4.5, 23.4, 24.3, zp, zp+0.42); s.box(M['Sofa'], -9.5, -4.5, 24.0, 24.3, zp, zp+0.8)
    s.box(M['Sofa'], -9.8, -9.0, 20.8, 23.4, zp, zp+0.42); s.box(M['Cushion'], -8, -6, 21.4, 22.6, zp, zp+0.36)
    # ---- gourmet / BBQ (centre 12,23) ----
    s.box(P, 6, 18, 19.5, 25, z, zp)
    s.box(M['Stone'], 7, 12, 23.6, 24.5, zp, zp+0.92); s.box(M['Frame'], 7, 12, 23.6, 24.5, zp+0.92, zp+0.98)
    s.box(M['Frame'], 8, 9, 23.7, 24.4, zp+0.98, zp+1.25)
    s.box(M['Dark'], 12.5, 16.5, 20.8, 22, zp+0.74, zp+0.8)
    for x in (12.7, 16.3):
        s.box(M['Dark'], x-0.05, x+0.05, 21.35, 21.45, zp, zp+0.74)
    for y in (20.3, 22.5): s.box(M['Dark'], 12.5, 16.5, y-0.18, y+0.18, zp+0.42, zp+0.47); s.box(M['Dark'], 13, 16, y-0.03, y+0.03, zp, zp+0.42)
    # ---- parking (front-left) ----
    s.box(M['Asphalt'], -58, -28, -45.5, -26.5, ZB+0.02, ZB+0.04)
    for q in range(12):
        x = -57.5+q*2.6
        s.box(M['Line'], x, x+0.1, -45.5, -40.5, ZB+0.04, ZB+0.05); s.box(M['Line'], x, x+0.1, -31.5, -26.5, ZB+0.04, ZB+0.05)
    rnd = random.Random(4)
    for q in [0, 1, 3, 4, 6, 8, 9, 10]:
        for row, yc in ((0, -43), (1, -29)):
            if (q+row) % 3 == 2: continue
            x = -56.2+q*2.6; cm = M['Car%d' % rnd.randint(1, 6)]
            s.box(cm, x-0.9, x+0.9, yc-2.2, yc+2.2, ZB+0.35, ZB+1.0)
            s.box(M['Glass'], x-0.8, x+0.8, yc-1.1, yc+1.0, ZB+1.0, ZB+1.5)
            for wy in (-1.4, 1.4): s.box(M['Frame'], x-0.95, x+0.95, yc+wy-0.33, yc+wy+0.33, ZB+0.05, ZB+0.6)
    s.build('Site')
    # named amenity zones (invisible-ish thin pick surfaces for the web scene)
    zones = {'Swimming_Pool': (1, 23, -1, 13), 'Sports_Court': (-21, -7, -11.5, 15.5), 'Social_Lounge': (-11, -1, 19.5, 25),
             'Gourmet_Area': (6, 18, 19.5, 25), 'Parking_Lot': (-58, -28, -45.5, -26.5), 'Garden': (28, 58, -45, -26), 'Playground': (5, 19, -19.5, -9)}
    for nm, (a, b, c, d) in zones.items():
        z_ = MB(); z_.box(M['Grass'] if nm == 'Garden' else M['Paving'], a, b, c, d, ZB+0.005, ZB+0.015); z_.build(nm)

# ---------------- city ----------------
def city_bldg(mb, cx, cy, w, d, h, style, r):
    base = M['City%d' % r.randint(1, 5)]; fh = 3.4; n = max(4, int(h/fh)); H_ = n*fh
    x0, x1, y0, y1 = cx-w/2, cx+w/2, cy-d/2, cy+d/2
    if style == 0:
        mb.box(M['CityGlass'], x0+0.4, x1-0.4, y0+0.4, y1-0.4, ZB, ZB+H_)
        for k in range(n+1):
            z = ZB+k*fh; mb.box(base, x0, x1, y0, y1, z, z+0.5)
    elif style == 1:
        mb.box(base, x0, x1, y0, y1, ZB, ZB+H_)
        for k in range(n):
            z = ZB+k*fh+1.0
            mb.box(M['CityGlass'], x0+0.8, x1-0.8, y0-0.05, y1+0.05, z, z+1.6)
            mb.box(M['CityGlass'], x0-0.05, x1+0.05, y0+0.8, y1-0.8, z, z+1.6)
    else:
        mb.box(base, x0, x1, y0, y1, ZB, ZB+H_)
        nx = int(w/3.2); ny = int(d/3.2)
        for q in range(nx):
            x = x0+(q+0.5)*w/nx
            mb.box(M['CityGlass'], x-0.75, x+0.75, y0-0.05, y1+0.05, ZB+3.4, ZB+H_-1.0)
        for q in range(ny):
            y = y0+(q+0.5)*d/ny
            mb.box(M['CityGlass'], x0-0.05, x1+0.05, y-0.75, y+0.75, ZB+3.4, ZB+H_-1.0)
    mb.box(M['Frame'], cx-w*0.2, cx+w*0.2, cy-d*0.2, cy+d*0.2, ZB+H_, ZB+H_+2.5)

def build_city():
    r = random.Random(7); mb = MB()
    xs = [(-178, -78), (-66, 66), (78, 178)]; ys = [(-168, -64), (-52, 58), (70, 170)]
    cells = [(a, b) for a in xs for b in ys if not (a == (-66, 66) and b == (-52, 58))]
    n = 0
    for (x0, x1), (y0, y1) in cells:
        k = 2 if r.random() < 0.6 else 3
        for q in range(k):
            w = r.uniform(18, 30); d = r.uniform(16, 26); h = r.choice([18, 24, 30, 36, 45, 55, 66, 78])
            if y0 < -60: h = r.choice([12, 15, 18]) if (x0, x1) != (-66, 66) else r.choice([9, 12])
            span = (x1-x0-12-w); cx = x0+6+w/2+(q+0.5)/k*span if span > 0 else (x0+x1)/2
            cy = r.uniform(y0+6+d/2, y1-6-d/2)
            city_bldg(mb, cx, cy, w, d, h, r.randint(0, 2), r); n += 1
    mb.build('City_Buildings')
    return n

# ---------------- scatter (linked duplicates) ----------------
def inst(src, name, x, y, rz=0.0, sc=1.0, z=ZB):
    o = bpy.data.objects.new(name, bpy.data.objects[src].data)
    o.location = (x, y, z); o.rotation_euler = (0, 0, rz); o.scale = (sc, sc, sc)
    col().objects.link(o); return o

def scatter():
    for o in list(col().objects):
        if o.name.startswith(('Tree_', 'Shrub_', 'Bench_', 'Lamp_', 'Lounger_', 'Umbrella_')) and not o.name.endswith('_src'):
            bpy.data.objects.remove(o)
    r = random.Random(11); t = 0
    pts = [(x, -49.5) for x in range(-55, 56, 11) if abs(x) > 6]
    pts += [(sx*63.5, y) for sx in (-1, 1) for y in range(-38, 53, 15)]
    pts += [(-24, -14), (-24, 14), (24, -6), (2, 16), (-8, 17), (20, 17), (-2, -14), (24, 14)]
    pts += [(36, -30), (44, -40), (52, -32), (40, -42), (54, -42), (-52, -22), (52, -22)]
    for x, y in pts:
        t += 1; inst('Tree_src', 'Tree_%02d' % t, x+r.uniform(-0.6, 0.6), y+r.uniform(-0.6, 0.6), r.uniform(0, 6.28), r.uniform(1.9, 2.4))
    s = 0
    for x, y in [(0, 15), (5, -1.5), (21, -1.5), (24.5, 4), (-23, -11), (-23, 13), (-12, 19), (19.5, 18.5), (6, 26.5), (-18, 26.5),
                 (33, -34), (47, -30), (56, -38), (-5.5, -45), (5.5, -45), (-26, -24.5)]:
        s += 1; inst('Shrub_src', 'Shrub_%02d' % s, x, y, r.uniform(0, 6.28), r.uniform(0.7, 0.95))
    b = 0
    for x, y, rz in [(-26, -10, math.pi/2), (-26, 10, math.pi/2), (26, -10, -math.pi/2), (26, 10, -math.pi/2),
                     (-6, -22.5, 0), (6, -22.5, 0), (38, -33, 0), (48, -36, math.pi)]:
        b += 1; inst('Bench_src', 'Bench_%02d' % b, x, y, rz, 1.0, ZB+0.05)
    l = 0
    for x, y in [(-4.5, -40), (4.5, -40), (-4.5, -30), (4.5, -30), (-27.5, -18), (27.5, -18), (-27.5, 0), (27.5, 0),
                 (-27.5, 18), (27.5, 18), (-12, 27), (12, 27), (40, -28), (-40, -24.5)]:
        l += 1; inst('Lamp_src', 'Lamp_%02d' % l, x, y, 0, 1.0, ZB+0.05)
    # pool loungers + umbrellas
    lm = MB()
    lm.box(M['Frame'], -0.35, 0.35, -1.0, 0.6, 0.2, 0.3)
    lm.box(M['Cushion'], -0.33, 0.33, -0.98, 0.58, 0.3, 0.38)
    lm.obox(M['Cushion'], (0, 0.85, 0.62), (0.66, 0.08, 0.75), (math.radians(-35), 0, 0))
    for x in (-0.3, 0.3):
        for y in (-0.9, 0.5): lm.box(M['Frame'], x-0.03, x+0.03, y-0.03, y+0.03, 0, 0.2)
    if not bpy.data.objects.get('Lounger_src'):
        o = lm.build('Lounger_src', (0, 0, -50))
    lo = 0
    for x in (6, 8.2, 10.4, 14.0, 16.2, 18.4):
        lo += 1; inst('Lounger_src', 'Lounger_%02d' % lo, x, 11.4, math.pi, 1.0, ZB+0.3)
    um = MB()
    um.box(M['Frame'], -0.04, 0.04, -0.04, 0.04, 0, 2.5)
    um.obox(M['Umbrella'], (0, 0, 2.45), (2.6, 2.6, 0.06), (0, 0, math.radians(45)))
    um.box(M['Umbrella'], -0.9, 0.9, -0.9, 0.9, 2.42, 2.5)
    if not bpy.data.objects.get('Umbrella_src'):
        um.build('Umbrella_src', (0, 0, -50))
    for i, x in enumerate((9.3, 15.1)):
        inst('Umbrella_src', 'Umbrella_%02d' % (i+1), x, 11.6, 0, 1.0, ZB+0.3)
    for nm in ('Tree_src', 'Shrub_src', 'Bench_src', 'Lamp_src'):
        o = bpy.data.objects[nm]
        if o.name not in col().objects: col().objects.link(o)
        o.location = (0, 0, -50)   # hidden source sits under ground
    return t, s, b, l

def hide_sources():
    for nm in ('Tree_src', 'Shrub_src', 'Bench_src', 'Lamp_src', 'Lounger_src', 'Umbrella_src'):
        o = bpy.data.objects.get(nm)
        if o: o.hide_render = True; o.hide_set(True)
