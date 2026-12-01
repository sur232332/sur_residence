"""
Noerling — Residential Complex + Neighborhood + Showroom Apartment generator.
8GB RAM / Intel Iris Xe safe: bmesh-merged meshes, linked-duplicate instancing,
orphans purge after every stage, baked lightmaps (WebP) + Draco/WebP .glb export.

Usage inside Blender (MCP execute_blender_code):
    g = {}
    exec(compile(open(PATH).read(), PATH, 'exec'), g)
    g['stage_clear'](); g['stage_hero'](); g['stage_showroom'](); g['stage_courtyard']()
    g['stage_neighborhood'](); g['stage_bake']('Hero_Shell', 2048) ... ; g['stage_export']()

Blender axes: X east, Y north, Z up  ->  glTF/three: (x, y, z) = (X, Z, -Y)
"""
import bpy
import bmesh
import math
import os
import random

PROJECT = '/home/sur2004/Downloads/Noyer-Lin'
GLB_OUT = os.path.join(PROJECT, 'public/models/noerling/noerling_complex.glb')
LIGHTMAP_DIR = os.path.join(PROJECT, 'public/textures/noerling_lightmaps')

# ---------------------------------------------------------------- layout constants
BX0, BX1, BY0, BY1 = -18.0, 18.0, 6.0, 20.0      # hero footprint (south facade at BY0)
GROUND_H = 4.0
FLOOR_H = 3.2
FLOORS = 9                                        # ground + 8 residential
SHOWROOM_FLOOR = 4                                # index -> "5th floor"
SR_X0, SR_X1 = -6.0, 6.0                          # showroom span (south half)
SR_Y0, SR_Y1 = BY0 + 0.4, 13.0
SITE_X0, SITE_X1, SITE_Y0, SITE_Y1 = -26.0, 26.0, -24.0, 26.0
CITY_HALF = 250.0
STREET_W = 12.0
SIDEWALK_W = 3.5


def floor_base(k):
    return 0.0 if k == 0 else GROUND_H + (k - 1) * FLOOR_H


def floor_height(k):
    return GROUND_H if k == 0 else FLOOR_H


ROOF_Z = floor_base(FLOORS)


# ---------------------------------------------------------------- utilities
def purge():
    for _ in range(3):
        try:
            bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
        except Exception:
            bpy.ops.outliner.orphans_purge()


def get_col(name):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def _bsdf(m):
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    if b is None:
        b = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = nt.nodes.get('Material Output') or nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(b.outputs[0], out.inputs[0])
    return b


def mat(name, color, rough=0.7, metal=0.0, transmission=0.0, alpha=1.0,
        emission=None, strength=0.0, noise=0.0):
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    b = _bsdf(m)
    b.inputs['Base Color'].default_value = (*color, 1.0)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if transmission:
        b.inputs['Transmission Weight'].default_value = transmission
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
    if emission:
        b.inputs['Emission Color'].default_value = (*emission, 1.0)
        b.inputs['Emission Strength'].default_value = strength
    if noise > 0:
        # subtle stone/plaster tonal variation so baked lightmaps carry surface life
        nt = m.node_tree
        tex = nt.nodes.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = 1.8
        tex.inputs['Detail'].default_value = 6.0
        ramp = nt.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].color = (color[0] * (1 - noise), color[1] * (1 - noise), color[2] * (1 - noise), 1)
        ramp.color_ramp.elements[1].color = (min(1, color[0] * (1 + noise)), min(1, color[1] * (1 + noise)), min(1, color[2] * (1 + noise)), 1)
        nt.links.new(tex.outputs['Fac'], ramp.inputs['Fac'])
        nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    return m


def M():
    """Shared material library (names are the contract with the web loader)."""
    return {
        'tuff': mat('Mat_Tuff', (0.62, 0.36, 0.25), rough=0.88, noise=0.12),
        'concrete': mat('Mat_Concrete', (0.80, 0.79, 0.76), rough=0.8, noise=0.06),
        'metal': mat('Mat_Metal', (0.06, 0.065, 0.075), rough=0.35, metal=0.9),
        'glass': mat('Glass_Facade_Mat', (0.08, 0.12, 0.16), rough=0.05, transmission=0.6),
        'glass_clear': mat('Glass_Clear_Mat', (0.85, 0.92, 0.95), rough=0.03, transmission=0.95),
        'plaster_in': mat('Mat_InteriorPlaster', (0.92, 0.90, 0.86), rough=0.9),
        'oak': mat('Mat_OakFloor', (0.55, 0.38, 0.24), rough=0.45, noise=0.08),
        'cabinet': mat('Mat_Cabinet', (0.90, 0.89, 0.86), rough=0.4),
        'worktop': mat('Mat_Worktop', (0.15, 0.15, 0.16), rough=0.25),
        'led': mat('Mat_LED', (1.0, 0.85, 0.65), rough=0.5, emission=(1.0, 0.82, 0.6), strength=8.0),
        'grass': mat('Mat_Grass', (0.18, 0.32, 0.10), rough=0.95, noise=0.15),
        'pavers': mat('Mat_Pavers', (0.62, 0.60, 0.56), rough=0.8, noise=0.08),
        'asphalt': mat('Mat_Asphalt', (0.10, 0.10, 0.11), rough=0.9, noise=0.05),
        'sidewalk': mat('Mat_Sidewalk', (0.55, 0.54, 0.52), rough=0.85),
        'line': mat('Mat_LineWhite', (0.9, 0.9, 0.88), rough=0.6),
        'rubber': mat('Mat_Rubber', (0.55, 0.20, 0.14), rough=0.9),
        'soil': mat('Mat_Soil', (0.20, 0.14, 0.09), rough=1.0),
    }


class MB:
    """bmesh accumulator: many boxes -> ONE mesh object (minimal RAM & draw calls)."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.mats = []

    def _mi(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def _uv(self, face, axis):
        for loop in face.loops:
            co = loop.vert.co
            if axis == 'z':
                loop[self.uv].uv = (co.x, co.y)
            elif axis == 'y':
                loop[self.uv].uv = (co.x, co.z)
            else:
                loop[self.uv].uv = (co.y, co.z)

    def box(self, x0, y0, z0, x1, y1, z1, m, skip=()):
        x0, x1 = min(x0, x1), max(x0, x1)
        y0, y1 = min(y0, y1), max(y0, y1)
        z0, z1 = min(z0, z1), max(z0, z1)
        if x1 - x0 < 1e-4 or y1 - y0 < 1e-4 or z1 - z0 < 1e-4:
            return
        v = [self.bm.verts.new(p) for p in (
            (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
            (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
        faces = {'-z': ((0, 3, 2, 1), 'z'), '+z': ((4, 5, 6, 7), 'z'),
                 '-y': ((0, 1, 5, 4), 'y'), '+y': ((2, 3, 7, 6), 'y'),
                 '-x': ((3, 0, 4, 7), 'x'), '+x': ((1, 2, 6, 5), 'x')}
        idx = self._mi(m)
        for key, (ids, axis) in faces.items():
            if key in skip:
                continue
            f = self.bm.faces.new([v[i] for i in ids])
            f.material_index = idx
            self._uv(f, axis)

    def quad_y(self, x0, x1, y, z0, z1, m):
        v = [self.bm.verts.new(p) for p in ((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))]
        f = self.bm.faces.new(v)
        f.material_index = self._mi(m)
        self._uv(f, 'y')

    def quad_x(self, x, y0, y1, z0, z1, m):
        v = [self.bm.verts.new(p) for p in ((x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1))]
        f = self.bm.faces.new(v)
        f.material_index = self._mi(m)
        self._uv(f, 'x')

    def finish(self, col, recalc=True):
        if recalc:
            bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(self.name, me)
        col.objects.link(ob)
        return ob


# ---------------------------------------------------------------- stages
def stage_clear():
    """Never factory-reset (it disconnects the MCP addon) — unlink data instead."""
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for me in list(bpy.data.meshes):
        bpy.data.meshes.remove(me)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    for img in list(bpy.data.images):
        if img.users == 0 or img.name.startswith('LM_'):
            bpy.data.images.remove(img)
    purge()
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    return 'cleared'


def stage_hero():
    mt = M()
    col = get_col('Hero_Building')
    shell = MB('Hero_Shell')
    glass_f = MB('Glass_Facade')
    glass_s = MB('Glass_Showroom')
    rail = MB('Glass_Railing')
    metal = MB('Hero_Metal')

    bays = int((BX1 - BX0) / 3.0)
    for k in range(FLOORS):
        zb = floor_base(k)
        zt = zb + floor_height(k)
        # floor plate
        shell.box(BX0, BY0, max(0.0, zb - 0.15), BX1, BY1, zb + 0.15, mt['concrete'])
        # spandrel band (concrete) on long facades
        shell.box(BX0 - 0.05, BY0 - 0.05, zb - 0.15 if k else 0.0, BX1 + 0.05, BY0 + 0.4, zb + 0.35, mt['concrete'])
        shell.box(BX0 - 0.05, BY1 - 0.4, zb - 0.15 if k else 0.0, BX1 + 0.05, BY1 + 0.05, zb + 0.35, mt['concrete'])
        for b in range(bays):
            bx0 = BX0 + b * 3.0
            gx0, gx1 = bx0 + 0.6, bx0 + 3.0
            # tuff piers south / north
            shell.box(bx0, BY0, zb + 0.35, bx0 + 0.6, BY0 + 0.45, zt - 0.15, mt['tuff'])
            shell.box(bx0, BY1 - 0.45, zb + 0.35, bx0 + 0.6, BY1, zt - 0.15, mt['tuff'])
            # north sill wall (tuff) + window
            shell.box(gx0, BY1 - 0.3, zb + 0.35, gx1, BY1, zb + 1.0, mt['tuff'])
            glass_f.quad_y(gx0, gx1, BY1 - 0.22, zb + 1.0, zt - 0.15, mt['glass'])
            # south floor-to-ceiling glazing
            is_showroom = (k == SHOWROOM_FLOOR and gx0 >= SR_X0 - 1e-6 and gx1 <= SR_X1 + 0.6 + 1e-6)
            if k == SHOWROOM_FLOOR and SR_X0 <= bx0 < SR_X1:
                glass_s.quad_y(gx0, min(gx1, SR_X1 + 0.6), BY0 + 0.25, zb + 0.35, zt - 0.15, mt['glass_clear'])
            elif not is_showroom:
                glass_f.quad_y(gx0, gx1, BY0 + 0.25, zb + 0.35, zt - 0.15, mt['glass'])
            # mullion
            metal.box(gx0 + 1.17, BY0 + 0.22, zb + 0.35, gx0 + 1.23, BY0 + 0.3, zt - 0.15, mt['metal'])
        shell.box(BX1 - 0.6, BY0, zb + 0.35, BX1, BY0 + 0.45, zt - 0.15, mt['tuff'])
        shell.box(BX1 - 0.6, BY1 - 0.45, zb + 0.35, BX1, BY1, zt - 0.15, mt['tuff'])
        # east / west tuff walls with a vertical window strip (Y 12..14)
        for (xa, xb, gx) in ((BX0, BX0 + 0.45, BX0 + 0.22), (BX1 - 0.45, BX1, BX1 - 0.22)):
            shell.box(xa, BY0, zb + 0.15, xb, 12.0, zt - 0.15, mt['tuff'])
            shell.box(xa, 14.0, zb + 0.15, xb, BY1, zt - 0.15, mt['tuff'])
            shell.box(xa, 12.0, zb + 0.15, xb, 14.0, zb + 0.9, mt['tuff'])
            glass_f.quad_x(gx, 12.0, 14.0, zb + 0.9, zt - 0.15, mt['glass'])
        # south balconies (floors 2..9)
        if k >= 1:
            for (ax0, ax1) in ((-15.0, -9.0), (SR_X0, SR_X1), (9.0, 15.0)):
                shell.box(ax0, BY0 - 2.0, zb - 0.15, ax1, BY0, zb + 0.15, mt['concrete'])
                rail.quad_y(ax0, ax1, BY0 - 1.95, zb + 0.15, zb + 1.1, mt['glass_clear'])
                rail.quad_x(ax0 + 0.05, BY0 - 1.95, BY0, zb + 0.15, zb + 1.1, mt['glass_clear'])
                rail.quad_x(ax1 - 0.05, BY0 - 1.95, BY0, zb + 0.15, zb + 1.1, mt['glass_clear'])
                metal.box(ax0, BY0 - 2.0, zb + 1.08, ax1, BY0 - 1.9, zb + 1.14, mt['metal'])
    # roof slab, parapet, penthouse plant room
    shell.box(BX0, BY0, ROOF_Z - 0.15, BX1, BY1, ROOF_Z + 0.25, mt['concrete'])
    for (a, b_, c, d) in ((BX0, BY0, BX1, BY0 + 0.3), (BX0, BY1 - 0.3, BX1, BY1),
                          (BX0, BY0, BX0 + 0.3, BY1), (BX1 - 0.3, BY0, BX1, BY1)):
        shell.box(a, b_, ROOF_Z + 0.25, c, d, ROOF_Z + 1.2, mt['tuff'])
    shell.box(-5.0, 12.0, ROOF_Z + 0.25, 5.0, 18.0, ROOF_Z + 3.4, mt['concrete'])
    # entrance canopy + lobby portal
    shell.box(-4.5, BY0 - 3.5, GROUND_H - 0.25, 4.5, BY0, GROUND_H, mt['concrete'])
    metal.box(-4.4, BY0 - 3.4, 0.0, -4.25, BY0 - 3.25, GROUND_H - 0.25, mt['metal'])
    metal.box(4.25, BY0 - 3.4, 0.0, 4.4, BY0 - 3.25, GROUND_H - 0.25, mt['metal'])

    for b in (shell, glass_f, glass_s, metal):
        b.finish(col, recalc=(b is not glass_f and b is not glass_s))
    rail.finish(col, recalc=False)
    purge()
    return 'hero ok'


def stage_showroom():
    """Detailed showroom apartment shell + built-in kitchen (furniture via Poly Haven import_asset)."""
    mt = M()
    col = get_col('Showroom_Apartment')
    zb = floor_base(SHOWROOM_FLOOR)
    zf = zb + 0.15                      # finished floor top
    zc = zb + FLOOR_H - 0.15            # ceiling underside
    sr = MB('Showroom_Interior')
    # oak floor & ceiling plaster
    sr.box(SR_X0 + 0.1, SR_Y0, zf, SR_X1 - 0.1, SR_Y1, zf + 0.02, mt['oak'])
    sr.box(SR_X0 + 0.1, SR_Y0, zc - 0.02, SR_X1 - 0.1, SR_Y1, zc, mt['plaster_in'])
    # enclosing walls (west / east / north corridor wall)
    sr.box(SR_X0 - 0.1, SR_Y0, zf, SR_X0 + 0.1, SR_Y1, zc, mt['plaster_in'])
    sr.box(SR_X1 - 0.1, SR_Y0, zf, SR_X1 + 0.1, SR_Y1, zc, mt['plaster_in'])
    sr.box(SR_X0, SR_Y1, zf, SR_X1, SR_Y1 + 0.2, zc, mt['plaster_in'])
    # partition living | kitchen+bedroom (x = 0.5) with door gap y 10..11
    sr.box(0.4, SR_Y0, zf, 0.6, 10.0, zc, mt['plaster_in'])
    sr.box(0.4, 11.0, zf, 0.6, SR_Y1, zc, mt['plaster_in'])
    sr.box(0.4, 10.0, zf + 2.2, 0.6, 11.0, zc, mt['plaster_in'])
    # partition bedroom (south) | kitchen (north) at y = 9.5, door gap x 1.0..2.0
    sr.box(0.6, 9.4, zf, 1.0, 9.6, zc, mt['plaster_in'])
    sr.box(2.0, 9.4, zf, SR_X1 - 0.1, 9.6, zc, mt['plaster_in'])
    sr.box(1.0, 9.4, zf + 2.2, 2.0, 9.6, zc, mt['plaster_in'])
    # recessed warm cove LED strips
    for (x0, x1, y0, y1) in ((-5.4, -0.2, 7.2, 7.3), (-5.4, -0.2, 12.2, 12.3),
                             (1.0, 5.4, 12.4, 12.5), (1.0, 5.4, 7.0, 7.1)):
        sr.box(x0, y0, zc - 0.05, x1, y1, zc - 0.02, mt['led'])
    # built-in kitchen (north room x 0.6..5.9, y 9.6..13): base run + wall run + island
    sr.box(0.8, 12.35, zf, 5.8, 12.95, zf + 0.86, mt['cabinet'])
    sr.box(0.78, 12.3, zf + 0.86, 5.82, 12.97, zf + 0.9, mt['worktop'])
    sr.box(0.8, 12.6, zf + 1.5, 5.8, 12.95, zf + 2.3, mt['cabinet'])
    for i in range(8):
        hx = 1.05 + i * 0.62
        sr.box(hx, 12.32, zf + 0.7, hx + 0.3, 12.35, zf + 0.72, mt['worktop'])
    sr.box(2.0, 10.6, zf, 4.6, 11.5, zf + 0.88, mt['cabinet'])
    sr.box(1.95, 10.55, zf + 0.88, 4.65, 11.55, zf + 0.92, mt['worktop'])
    ob = sr.finish(col)
    ob['noerling_lightmap'] = 'Showroom_Interior'

    # interior point lights for the bake (warm 3000K)
    for (name, x, y) in (('SR_Light_Living', -2.8, 9.5), ('SR_Light_Kitchen', 3.2, 11.3), ('SR_Light_Bedroom', 3.2, 7.8)):
        ld = bpy.data.lights.new(name, 'AREA')
        ld.energy = 220.0
        ld.size = 1.2
        ld.color = (1.0, 0.82, 0.62)
        lo = bpy.data.objects.new(name, ld)
        lo.location = (x, y, zc - 0.05)
        col.objects.link(lo)
    purge()
    return 'showroom ok'


def stage_courtyard():
    mt = M()
    col = get_col('Courtyard')
    cy = MB('Courtyard_Ground')
    z = 0.0
    # base lawn
    cy.box(SITE_X0, SITE_Y0, z - 0.2, SITE_X1, BY0 - 2.0, z + 0.02, mt['grass'])
    cy.box(SITE_X0, BY1, z - 0.2, SITE_X1, SITE_Y1, z + 0.02, mt['grass'])
    cy.box(SITE_X0, BY0 - 2.0, z - 0.2, BX0 - 2.0, BY1, z + 0.02, mt['grass'])
    cy.box(BX1 + 2.0, BY0 - 2.0, z - 0.2, SITE_X1, BY1, z + 0.02, mt['grass'])
    # perimeter paved apron around building
    cy.box(BX0 - 2.0, BY0 - 4.0, z - 0.2, BX1 + 2.0, BY0, z + 0.05, mt['pavers'])
    cy.box(BX0 - 2.0, BY1, z - 0.2, BX1 + 2.0, BY1 + 2.0, z + 0.05, mt['pavers'])
    # central promenade from street gate to entrance, cross path & plaza
    cy.box(-2.0, SITE_Y0, z, 2.0, BY0 - 4.0, z + 0.05, mt['pavers'])
    cy.box(-2.0 + 6, -12.0, z, 20.0, -9.0, z + 0.05, mt['pavers'])
    cy.box(-7.0, -14.0, z, 7.0, -6.0, z + 0.05, mt['pavers'])
    # open-air parking (west): asphalt + bay lines + curbs
    cy.box(-25.0, -22.0, z, -10.0, -2.0, z + 0.04, mt['asphalt'])
    for i in range(9):
        yy = -21.0 + i * 2.5
        cy.box(-25.0, yy, z + 0.04, -20.0, yy + 0.12, z + 0.05, mt['line'])
        cy.box(-15.0, yy, z + 0.04, -10.0, yy + 0.12, z + 0.05, mt['line'])
    for (x0, x1) in ((-25.2, -25.0), (-10.0, -9.8)):
        cy.box(x0, -22.0, z, x1, -2.0, z + 0.15, mt['concrete'])
    # playground (east)
    cy.box(10.0, -22.0, z, 22.0, -14.0, z + 0.06, mt['rubber'])
    # planting beds (soil) for courtyard trees
    for (tx, ty) in ((-6, -18), (6, -18), (-6, -4), (6, -4), (14, -4), (20, -6), (14, 0), (-22, 2), (22, 2)):
        cy.box(tx - 1.2, ty - 1.2, z, tx + 1.2, ty + 1.2, z + 0.06, mt['soil'])
    # site boundary low tuff wall with gate gap
    for (a, b_, c, d) in ((SITE_X0, SITE_Y0, -2.5, SITE_Y0 + 0.4), (2.5, SITE_Y0, SITE_X1, SITE_Y0 + 0.4),
                          (SITE_X0, SITE_Y0, SITE_X0 + 0.4, SITE_Y1), (SITE_X1 - 0.4, SITE_Y0, SITE_X1, SITE_Y1),
                          (SITE_X0, SITE_Y1 - 0.4, SITE_X1, SITE_Y1)):
        cy.box(a, b_, z, c, d, z + 0.9, mt['tuff'])
    ob = cy.finish(col)
    ob['noerling_lightmap'] = 'Courtyard_Ground'
    purge()
    return 'courtyard ok'


def _neighbor_proto(name, w, d, floors, wall_mat, glass_mat, setback=False):
    b = MB(name)
    fh = 3.1
    h = floors * fh
    b.box(-w / 2, -d / 2, 0, w / 2, d / 2, h, wall_mat)
    if setback:
        b.box(-w / 2 + 2, -d / 2 + 2, h, w / 2 - 2, d / 2 - 2, h + 2 * fh, wall_mat)
    b.box(-w / 2, -d / 2, h, w / 2, d / 2, h + 0.6, wall_mat, skip=('-z',))
    nx = max(1, int(w / 3.0))
    ny = max(1, int(d / 3.0))
    for f in range(1, floors):
        z0 = f * fh + 0.9
        z1 = f * fh + 2.6
        for i in range(nx):
            x0 = -w / 2 + i * (w / nx) + 0.5
            x1 = x0 + w / nx - 1.0
            b.quad_y(x0, x1, -d / 2 - 0.03, z0, z1, glass_mat)
            b.quad_y(x0, x1, d / 2 + 0.03, z0, z1, glass_mat)
        for j in range(ny):
            y0 = -d / 2 + j * (d / ny) + 0.5
            y1 = y0 + d / ny - 1.0
            b.quad_x(-w / 2 - 0.03, y0, y1, z0, z1, glass_mat)
            b.quad_x(w / 2 + 0.03, y0, y1, z0, z1, glass_mat)
    return b


def stage_neighborhood(seed=7):
    """500x500 m context: streets, sidewalks, low-poly neighbor blocks via LINKED DUPLICATES."""
    random.seed(seed)
    mt = M()
    col = get_col('Neighborhood')
    protos_col = get_col('Neighborhood_Prototypes')
    protos_col.hide_render = True
    protos_col.hide_viewport = True

    # ground: streets grid + sidewalks + block lawns (single mesh)
    g = MB('City_Ground')
    lines = [-185.0, -110.0, -36.0, 38.0, 112.0, 186.0]
    g.box(-CITY_HALF, -CITY_HALF, -0.3, CITY_HALF, CITY_HALF, -0.02, mt['grass'])
    for c in lines:
        g.box(c - STREET_W / 2, -CITY_HALF, -0.02, c + STREET_W / 2, CITY_HALF, 0.0, mt['asphalt'])
        g.box(-CITY_HALF, c - STREET_W / 2, -0.02, CITY_HALF, c + STREET_W / 2, 0.0, mt['asphalt'])
        for s in (-1, 1):
            a = c + s * (STREET_W / 2 + SIDEWALK_W / 2)
            g.box(a - SIDEWALK_W / 2, -CITY_HALF, 0.0, a + SIDEWALK_W / 2, CITY_HALF, 0.15, mt['sidewalk'])
            g.box(-CITY_HALF, a - SIDEWALK_W / 2, 0.0, CITY_HALF, a + SIDEWALK_W / 2, 0.15, mt['sidewalk'])
        # dashed centre line
        t = -CITY_HALF
        while t < CITY_HALF:
            g.box(c - 0.08, t, 0.0, c + 0.08, t + 3.0, 0.01, mt['line'])
            g.box(t, c - 0.08, 0.0, t + 3.0, c + 0.08, 0.01, mt['line'])
            t += 7.0
    g.finish(col)

    # 4 neighbor prototypes (shared mesh data)
    walls = [mat('Mat_NB_Wall_A', (0.80, 0.74, 0.66), rough=0.85),
             mat('Mat_NB_Wall_B', (0.70, 0.44, 0.32), rough=0.88),
             mat('Mat_NB_Wall_C', (0.86, 0.85, 0.82), rough=0.8),
             mat('Mat_NB_Wall_D', (0.58, 0.57, 0.55), rough=0.82)]
    nb_glass = mat('Mat_NB_Glass', (0.05, 0.07, 0.09), rough=0.08, metal=0.6)
    specs = [(24, 14, 9, False), (18, 16, 12, True), (30, 12, 5, False), (16, 16, 14, True)]
    protos = []
    for i, (w, d, fl, sb) in enumerate(specs):
        pb = _neighbor_proto(f'NB_Proto_{i}', w, d, fl, walls[i], nb_glass, sb)
        protos.append((pb.finish(protos_col), w, d))

    # place linked duplicates inside each city block (skip hero site block)
    blocks = list(zip(lines[:-1], lines[1:]))
    edges = [(-CITY_HALF, lines[0])] + blocks + [(lines[-1], CITY_HALF)]
    count = 0
    for (xa, xb) in edges:
        for (ya, yb) in edges:
            cx0 = xa + STREET_W / 2 + SIDEWALK_W + 4
            cx1 = xb - STREET_W / 2 - SIDEWALK_W - 4
            cy0 = ya + STREET_W / 2 + SIDEWALK_W + 4
            cy1 = yb - STREET_W / 2 - SIDEWALK_W - 4
            if cx1 - cx0 < 20 or cy1 - cy0 < 20:
                continue
            if cx0 < 0 < cx1 and cy0 < 0 < cy1:
                continue  # hero site block
            # perimeter block: buildings along the 4 edges
            for side in range(4):
                along = (cx0, cx1) if side < 2 else (cy0, cy1)
                pos = along[0] + 2
                while pos < along[1] - 14:
                    ob_src, w, d = random.choice(protos)
                    o = bpy.data.objects.new(f'NB_{count:03d}', ob_src.data)  # LINKED mesh data
                    if side == 0:
                        o.location = (pos + w / 2, cy0 + d / 2, 0)
                    elif side == 1:
                        o.location = (pos + w / 2, cy1 - d / 2, 0)
                    elif side == 2:
                        o.location = (cx0 + d / 2, pos + w / 2, 0)
                        o.rotation_euler[2] = math.pi / 2
                    else:
                        o.location = (cx1 - d / 2, pos + w / 2, 0)
                        o.rotation_euler[2] = math.pi / 2
                    col.objects.link(o)
                    count += 1
                    pos += w + random.uniform(4, 9)
    purge()
    return f'neighborhood ok: {count} linked neighbor buildings'


def place_linked(src_name, positions, col_name, prefix, scale=1.0):
    """Generic linked-duplicate scatter for imported Poly Haven props (trees, lamps, benches)."""
    src = bpy.data.objects[src_name]
    col = get_col(col_name)
    n = 0
    for (x, y, z, rz) in positions:
        o = src.copy()               # shares mesh data (linked duplicate)
        o.name = f'{prefix}_{n:03d}'
        o.location = (x, y, z)
        o.rotation_euler[2] = rz
        o.scale = (scale, scale, scale)
        col.objects.link(o)
        n += 1
    purge()
    return n


def street_points(step=24.0, offset=STREET_W / 2 + SIDEWALK_W - 0.8):
    pts = []
    lines = [-185.0, -110.0, -36.0, 38.0, 112.0, 186.0]
    for c in lines:
        t = -CITY_HALF + 6
        while t < CITY_HALF - 6:
            near = any(abs(t - o) < 12 for o in lines)
            if not near:
                pts.append((c + offset, t, 0.15, 0.0))
                pts.append((c - offset, t, 0.15, math.pi))
                pts.append((t, c + offset, 0.15, math.pi / 2))
                pts.append((t, c - offset, 0.15, -math.pi / 2))
            t += step
    return pts


# ---------------------------------------------------------------- baking
def _lightmap_uv(ob):
    me = ob.data
    if 'Lightmap' not in me.uv_layers:
        me.uv_layers.new(name='Lightmap')
    me.uv_layers['Lightmap'].active = True
    bpy.ops.object.mode_set(mode='OBJECT') if bpy.context.object and bpy.context.object.mode != 'OBJECT' else None
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode='OBJECT')
    me.uv_layers['UVMap'].active = True        # keep tiled UV as TEXCOORD_0
    me.uv_layers['UVMap'].active_render = True


def setup_sun_world():
    scn = bpy.context.scene
    sun = bpy.data.objects.get('Noerling_Sun')
    if sun is None:
        ld = bpy.data.lights.new('Noerling_Sun', 'SUN')
        ld.energy = 4.2
        ld.angle = math.radians(1.2)
        ld.color = (1.0, 0.95, 0.88)
        sun = bpy.data.objects.new('Noerling_Sun', ld)
        scn.collection.objects.link(sun)
    # matches web sun: from south-east, ~40 deg elevation
    sun.rotation_euler = (math.radians(50), 0.0, math.radians(35))
    if scn.world is None:
        scn.world = bpy.data.worlds.new('World')
    scn.world.use_nodes = True
    bg = scn.world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.55, 0.70, 0.95, 1.0)
        bg.inputs['Strength'].default_value = 0.9


def stage_bake(obj_name, res=1024, samples=48):
    """Bake DIFFUSE (direct + indirect, no albedo) = pure lightmap with AO & sun shadows -> WebP."""
    os.makedirs(LIGHTMAP_DIR, exist_ok=True)
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = samples
    scn.render.bake.use_pass_direct = True
    scn.render.bake.use_pass_indirect = True
    scn.render.bake.use_pass_color = False
    scn.render.bake.margin = 6
    setup_sun_world()

    # glass must not block the bake
    for o in bpy.data.objects:
        if o.name.startswith('Glass_'):
            o.hide_render = True

    ob = bpy.data.objects[obj_name]
    _lightmap_uv(ob)
    img_name = f'LM_{obj_name}'
    img = bpy.data.images.get(img_name) or bpy.data.images.new(img_name, res, res, float_buffer=False)
    nodes_added = []
    for slot in ob.material_slots:
        m = slot.material
        if m is None:
            continue
        m.use_nodes = True
        nt = m.node_tree
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = img
        uvn = nt.nodes.new('ShaderNodeUVMap')
        uvn.uv_map = 'Lightmap'
        nt.links.new(uvn.outputs[0], n.inputs[0])
        nt.nodes.active = n
        nodes_added.append((nt, n, uvn))

    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=6, use_clear=True)

    out = os.path.join(LIGHTMAP_DIR, f'{obj_name}.webp')
    img.filepath_raw = out
    img.file_format = 'WEBP'
    img.save()

    for (nt, n, uvn) in nodes_added:
        nt.nodes.remove(n)
        nt.nodes.remove(uvn)
    for o in bpy.data.objects:
        if o.name.startswith('Glass_'):
            o.hide_render = False
    purge()
    return f'baked {obj_name} -> {out}'


# ---------------------------------------------------------------- export
def stage_export():
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    protos = bpy.data.collections.get('Neighborhood_Prototypes')
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.data.objects:
        if o.type == 'MESH' and (protos is None or o.name not in protos.objects):
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_lights=False,
        export_cameras=False,
    )
    purge()
    return f'exported {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1048576:.2f} MB)'
