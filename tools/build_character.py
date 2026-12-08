"""
Wildwander 3D – Figur, Ausrüstung und Animationen in Blender erzeugen.

Aufruf:
  blender --background --python tools/build_character.py -- assets/character.glb [preview.png]

Erzeugt eine kantige Low-Poly-Figur mit Skelett, mehreren Frisuren/Hüten/Bart,
allen Werkzeugen (an der rechten Hand) und den Animationen als glTF-Binary.
"""
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix, Euler

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'assets/character.glb')
PREVIEW = os.path.abspath(argv[1]) if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30

# ---------------------------------------------------------------- materials
def lin(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)

MATS = {}
def mat(name, hexcol, rough=0.85, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*lin(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    m.diffuse_color = (*lin(hexcol), 1)
    MATS[name] = m
    return m

for n, c in [('Skin', 0xe8b48a), ('Hair', 0x4a2f1b), ('Shirt', 0xc8642f), ('Pants', 0x3d4f6b), ('Boots', 0x4a3424),
             ('Belt', 0x2e2219), ('Eyes', 0x1c1a1a), ('Lips', 0x9a5a4a), ('Pack', 0x7b5a35), ('Bedroll', 0x4f7d5c),
             ('Straw', 0xd9b860), ('Beanie', 0xa33b3b), ('Band', 0x7a2f2f),
             ('Wood', 0x8a5a32), ('WoodDark', 0x5e3c22), ('Stone', 0x8c8880), ('Fiber', 0xc9b37a),
             ('Cork', 0xb88a5a), ('Guide', 0xc8c8c8), ('ReelAccent', 0xd04a3a)]:
    mat(n, c)
mat('Flint', 0x3e4a5c, rough=0.35)
mat('Copper', 0xc8743a, rough=0.35, metal=0.85)
mat('Reel', 0x2b2f36, rough=0.4, metal=0.6)

# ---------------------------------------------------------------- mesh builder
class Mesh:
    """Sammelt Geometrie in einem bmesh, mit Materialien und Gewichten pro Knochen."""
    def __init__(self, name, groups=()):
        self.name, self.bm = name, bmesh.new()
        self.deform = self.bm.verts.layers.deform.verify()
        self.mats, self.groups = [], list(groups)

    def mi(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def gi(self, g):
        if g not in self.groups:
            self.groups.append(g)
        return self.groups.index(g)

    def weight(self, verts, w):
        if not w:
            return
        if isinstance(w, str):
            w = {w: 1.0}
        for v in verts:
            for g, val in w.items():
                v[self.deform][self.gi(g)] = val

    def finish(self, verts, m, w):
        faces = {f for v in verts for f in v.link_faces}
        idx = self.mi(m)
        for f in faces:
            f.material_index = idx
        self.weight(verts, w)
        return verts

    def loft(self, rings, mats, n=8, cap0=True, cap1=True, rot=None):
        """rings: [(z, rx, ry, cx, cy, weights)], aufsteigend in z. mats: Material je Abschnitt."""
        rot = math.pi / n if rot is None else rot
        bm, rv = self.bm, []
        for (z, rx, ry, cx, cy, w) in rings:
            ring = [bm.verts.new((cx + rx * math.cos(rot + 2 * math.pi * k / n), cy + ry * math.sin(rot + 2 * math.pi * k / n), z)) for k in range(n)]
            self.weight(ring, w)
            rv.append(ring)
        for i in range(len(rv) - 1):
            idx = self.mi(mats[min(i, len(mats) - 1)])
            for k in range(n):
                k1 = (k + 1) % n
                f = bm.faces.new((rv[i][k], rv[i][k1], rv[i + 1][k1], rv[i + 1][k]))
                f.material_index = idx
        if cap0:
            f = bm.faces.new(list(reversed(rv[0]))); f.material_index = self.mi(mats[0])
        if cap1:
            f = bm.faces.new(rv[-1]); f.material_index = self.mi(mats[-1])
        return [v for r in rv for v in r]

    def box(self, c, size, m, w=None, rot=(0, 0, 0)):
        M = Matrix.Translation(c) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((*size, 1))
        r = bmesh.ops.create_cube(self.bm, size=1.0, matrix=M)
        return self.finish(r['verts'], m, w)

    def cone(self, c, r1, r2, depth, m, w=None, seg=6, rot=(0, 0, 0), scale=(1, 1, 1)):
        M = Matrix.Translation(c) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((*scale, 1))
        r = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=depth, matrix=M)
        return self.finish(r['verts'], m, w)

    def sphere(self, c, scale, m, w=None, u=8, v=6, keep=None, rot=(0, 0, 0)):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=u, v_segments=v, radius=1.0)
        M = Matrix.Translation(c) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((*scale, 1))
        bmesh.ops.transform(tmp, matrix=M, verts=tmp.verts)
        if keep:
            bmesh.ops.delete(tmp, geom=[x for x in tmp.verts if not keep(x.co)], context='VERTS')
        me = bpy.data.meshes.new('tmp'); tmp.to_mesh(me); tmp.free()
        before = set(self.bm.verts)
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        verts = [x for x in self.bm.verts if x not in before]
        return self.finish(verts, m, w)

    def build(self, rig=None, bone=None, skinned=False):
        me = bpy.data.meshes.new(self.name)
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        self.bm.to_mesh(me); self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        for p in me.polygons:
            p.use_smooth = False
        ob = bpy.data.objects.new(self.name, me)
        scene.collection.objects.link(ob)
        if skinned:
            for g in self.groups:
                ob.vertex_groups.new(name=g)
            # Gewichte aus dem deform-Layer sind bereits per Index gesetzt
            ob.parent = rig
            mod = ob.modifiers.new('Armature', 'ARMATURE'); mod.object = rig
        elif rig and bone:
            parent_to_bone(ob, rig, bone)
        return ob

def parent_to_bone(ob, rig, bone):
    b = rig.data.bones[bone]
    ob.parent = rig
    ob.parent_type = 'BONE'
    ob.parent_bone = bone
    P = rig.matrix_world @ b.matrix_local @ Matrix.Translation((0, b.length, 0))
    ob.matrix_parent_inverse = P.inverted()

# ---------------------------------------------------------------- skeleton
# Blau: Figur schaut nach -Y (wird im glTF zu +Z). Linke Seite = +X.
BONES = [
    ('hips', None, (0, 0, 0.95), (0, 0, 1.10)),
    ('spine', 'hips', (0, 0, 1.10), (0, 0, 1.30)),
    ('chest', 'spine', (0, 0, 1.30), (0, 0, 1.50)),
    ('neck', 'chest', (0, 0, 1.50), (0, 0, 1.60)),
    ('head', 'neck', (0, 0, 1.60), (0, 0, 1.86)),
]
for s, x in (('L', 1), ('R', -1)):
    BONES += [
        (f'upperarm.{s}', 'chest', (0.235 * x, 0, 1.46), (0.235 * x, 0, 1.19)),
        (f'forearm.{s}', f'upperarm.{s}', (0.235 * x, 0, 1.19), (0.235 * x, 0, 0.94)),
        (f'hand.{s}', f'forearm.{s}', (0.235 * x, 0, 0.94), (0.235 * x, 0, 0.82)),
        (f'thigh.{s}', 'hips', (0.095 * x, 0, 0.93), (0.095 * x, 0, 0.51)),
        (f'shin.{s}', f'thigh.{s}', (0.095 * x, 0, 0.51), (0.095 * x, 0, 0.09)),
        (f'foot.{s}', f'shin.{s}', (0.095 * x, 0, 0.09), (0.095 * x, -0.15, 0.03)),
    ]

arm_data = bpy.data.armatures.new('Rig')
rig = bpy.data.objects.new('Rig', arm_data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for name, parent, h, t in BONES:
    eb = arm_data.edit_bones.new(name)
    eb.head, eb.tail, eb.roll = h, t, 0
    if parent:
        eb.parent = arm_data.edit_bones[parent]
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- body
M = MATS
body = Mesh('Body')
# Rumpf
body.loft([
    (0.88, 0.165, 0.11, 0, 0.005, 'hips'),
    (1.00, 0.175, 0.118, 0, 0, 'hips'),
    (1.12, 0.158, 0.108, 0, 0, {'hips': 0.5, 'spine': 0.5}),
    (1.27, 0.172, 0.112, 0, -0.004, 'spine'),
    (1.40, 0.198, 0.122, 0, -0.006, 'chest'),
    (1.48, 0.185, 0.105, 0, 0, 'chest'),
    (1.535, 0.085, 0.065, 0, 0.005, 'chest'),
], [M['Pants'], M['Shirt']], n=8)
# Kragen
body.loft([(1.50, 0.075, 0.062, 0, 0.0, 'chest'), (1.545, 0.078, 0.066, 0, 0.0, 'chest')], [M['Shirt']], n=8, cap0=False)
# Gürtel + Schnalle
body.loft([(0.965, 0.181, 0.124, 0, 0, 'hips'), (1.03, 0.18, 0.123, 0, 0, 'hips')], [M['Belt']], n=8)
body.box((0, -0.124, 0.997), (0.05, 0.012, 0.045), M['Copper'], 'hips')
# Hals
body.loft([(1.49, 0.05, 0.048, 0, 0.01, {'chest': 0.5, 'neck': 0.5}), (1.63, 0.046, 0.046, 0, 0.012, 'neck')], [M['Skin']], n=6)
# Kopf
HC = Vector((0, -0.008, 1.715))
body.sphere(HC, (0.112, 0.122, 0.132), M['Skin'], 'head', u=10, v=7)
body.box((0, -0.012, 1.632), (0.15, 0.13, 0.05), M['Skin'], 'head')                      # Kiefer
for x in (-1, 1):
    body.box((0.04 * x, -0.123, 1.718), (0.026, 0.012, 0.03), M['Eyes'], 'head')        # Augen
    body.box((0.047 * x, -0.126, 1.725), (0.009, 0.006, 0.009), M['Guide'], 'head')     # Glanzpunkt
    body.box((0.043 * x, -0.121, 1.752), (0.045, 0.014, 0.012), M['Hair'], 'head', rot=(0, 0.12 * x, 0))  # Brauen
    body.box((0.113 * x, 0.005, 1.705), (0.022, 0.04, 0.055), M['Skin'], 'head')        # Ohren
body.cone((0, -0.128, 1.69), 0.024, 0.0, 0.05, M['Skin'], 'head', seg=4, rot=(math.pi / 2, 0, 0), scale=(1, 1, 1))  # Nase
body.box((0, -0.118, 1.652), (0.042, 0.01, 0.009), M['Lips'], 'head')                   # Mund

for s, x in (('L', 1), ('R', -1)):
    X = 0.235 * x
    # Arm: Ärmel bis zum Ellbogen, dann Haut
    body.loft([
        (0.935, 0.034, 0.036, X, 0.0, f'forearm.{s}'),
        (1.06, 0.041, 0.043, X, 0.0, f'forearm.{s}'),
        (1.185, 0.044, 0.046, X, 0.0, {f'forearm.{s}': 0.5, f'upperarm.{s}': 0.5}),
        (1.195, 0.054, 0.056, X, 0.0, f'upperarm.{s}'),
        (1.34, 0.058, 0.061, X, 0.0, f'upperarm.{s}'),
        (1.47, 0.066, 0.068, X - 0.01 * x, 0.0, f'upperarm.{s}'),
    ], [M['Skin'], M['Skin'], M['Shirt']], n=7)
    body.sphere((X - 0.015 * x, 0, 1.455), (0.075, 0.072, 0.06), M['Shirt'], f'upperarm.{s}', u=7, v=5)  # Schulter
    # Hand + Daumen
    body.box((X, -0.006, 0.88), (0.05, 0.08, 0.1), M['Skin'], f'hand.{s}')
    body.box((X - 0.018 * x, -0.045, 0.9), (0.022, 0.03, 0.05), M['Skin'], f'hand.{s}', rot=(0.3, 0, 0))
    # Bein: Stiefel unten, Hose oben
    LX = 0.095 * x
    body.loft([
        (0.075, 0.058, 0.066, LX, 0.0, f'shin.{s}'),
        (0.22, 0.064, 0.07, LX, 0.0, f'shin.{s}'),
        (0.235, 0.058, 0.063, LX, 0.0, f'shin.{s}'),
        (0.37, 0.065, 0.07, LX, -0.004, f'shin.{s}'),
        (0.51, 0.07, 0.075, LX, -0.008, {f'shin.{s}': 0.5, f'thigh.{s}': 0.5}),
        (0.70, 0.088, 0.093, LX, 0.0, f'thigh.{s}'),
        (0.90, 0.1, 0.106, LX * 0.92, 0.0, {f'thigh.{s}': 0.8, 'hips': 0.2}),
    ], [M['Boots'], M['Boots'], M['Pants']], n=7)
    # Fuß
    fv = body.box((LX, -0.05, 0.045), (0.11, 0.24, 0.09), M['Boots'], f'foot.{s}')
    for v in fv:
        if v.co.y < -0.1 and v.co.z > 0.06:
            v.co.z -= 0.035
    body.box((LX, -0.045, 0.006), (0.115, 0.25, 0.012), M['Belt'], f'foot.{s}')  # Sohle

body_ob = body.build(rig, skinned=True)

# ---------------------------------------------------------------- Ausrüstung am Kopf
def on_head(name, fn):
    mm = Mesh(name)
    fn(mm)
    return mm.build(rig, 'head')

def hair_cap(m, extra=0.0):
    c = HC
    def keep(p):
        d = p - c
        if d.y < -0.06:
            return d.z > 0.045
        if d.y < 0.04:
            return d.z > 0.0 - extra
        return d.z > -0.085 - extra
    m.sphere(c + Vector((0, 0.004, 0.006)), (0.124, 0.134, 0.142), M['Hair'], None, u=10, v=7, keep=keep)

on_head('hair_short', lambda m: hair_cap(m))

def long_hair(m):
    hair_cap(m, 0.02)
    m.box((0, 0.085, 1.6), (0.22, 0.07, 0.2), M['Hair'], rot=(-0.12, 0, 0))
    for x in (-1, 1):
        m.box((0.108 * x, 0.0, 1.64), (0.04, 0.12, 0.13), M['Hair'])
on_head('hair_long', long_hair)

def spiky(m):
    hair_cap(m)
    for i, (x, y, z, rx, ry) in enumerate([(0, -0.06, 1.84, -0.5, 0), (0.06, -0.02, 1.85, -0.2, 0.3), (-0.06, -0.02, 1.85, -0.2, -0.3),
                                            (0, 0.04, 1.86, 0.3, 0), (0.07, 0.06, 1.82, 0.6, 0.4), (-0.07, 0.06, 1.82, 0.6, -0.4), (0, 0.1, 1.79, 0.9, 0)]):
        m.cone((x, y, z), 0.045, 0.0, 0.09, M['Hair'], seg=4, rot=(rx, ry, 0))
on_head('hair_spiky', spiky)

def bun(m):
    hair_cap(m)
    m.sphere((0, 0.1, 1.8), (0.06, 0.06, 0.06), M['Hair'], u=7, v=5)
    m.loft([(1.77, 0.03, 0.03, 0, 0.12, None), (1.8, 0.032, 0.032, 0, 0.12, None)], [M['Band']], n=6)
on_head('hair_bun', bun)

def beard(m):
    def keep(p):
        d = p - HC
        return d.z < -0.015 and d.y < 0.03
    m.sphere(HC + Vector((0, -0.006, -0.006)), (0.12, 0.13, 0.14), M['Hair'], None, u=10, v=8, keep=keep)
    m.box((0, -0.122, 1.592), (0.1, 0.05, 0.05), M['Hair'])
    m.box((0, -0.132, 1.668), (0.075, 0.016, 0.018), M['Hair'])  # Schnurrbart
on_head('beard', beard)

def straw(m):
    m.cone((0, 0.0, 1.81), 0.245, 0.245, 0.016, M['Straw'], seg=12)
    m.cone((0, 0.0, 1.855), 0.13, 0.11, 0.08, M['Straw'], seg=10)
    m.cone((0, 0.0, 1.828), 0.133, 0.13, 0.024, M['Band'], seg=10)
on_head('hat_straw', straw)

def beanie(m):
    m.sphere(HC + Vector((0, 0.005, 0.02)), (0.128, 0.138, 0.15), M['Beanie'], None, u=10, v=7, keep=lambda p: p.z > HC.z + 0.035)
    m.cone((0, 0.005, 1.755), 0.13, 0.13, 0.035, M['Beanie'], seg=10, scale=(1, 1.07, 1))
    m.sphere((0, 0.01, 1.875), (0.035, 0.035, 0.035), M['Beanie'], u=6, v=4)
on_head('hat_beanie', beanie)

# Rucksack am Oberkörper
pk = Mesh('pack')
pk.box((0, 0.165, 1.24), (0.29, 0.13, 0.34), M['Pack'])
pk.box((0, 0.235, 1.2), (0.22, 0.04, 0.16), M['Pack'])
pk.box((0, 0.17, 1.41), (0.3, 0.135, 0.03), M['Belt'])
pk.cone((0, 0.16, 1.47), 0.065, 0.065, 0.36, M['Bedroll'], seg=8, rot=(0, math.pi / 2, 0))
for x in (-1, 1):
    pk.box((0.09 * x, 0.105, 1.3), (0.035, 0.02, 0.3), M['Belt'])
pk.build(rig, 'chest')

# ---------------------------------------------------------------- Werkzeuge (rechte Hand)
HX, HY, HZ = -0.235, -0.006, 0.872   # Griffpunkt

def handle(m, length=0.62, r=0.016, mat_=None):
    m.loft([(0, r * 1.15, r * 1.15, 0, 0, None), (0.05, r, r, 0, 0, None), (length, r * 0.9, r * 0.9, 0, 0, None)],
           [mat_ or M['Wood']], n=6)

def tool(name, fn):
    m = Mesh(name)
    fn(m)
    me_ob = m.build()
    # Werkzeuge sind entlang +Z modelliert (Griff am Ursprung) – nach vorn (-Y) kippen und in die Hand setzen
    me_ob.matrix_world = Matrix.Translation((HX, HY, HZ)) @ Euler((math.radians(78), 0, 0)).to_matrix().to_4x4() @ Matrix.Translation((0, 0, -0.06))
    bpy.context.view_layer.update()
    # Transformation in die Vertices übernehmen, damit das Objekt sauber am Knochen hängt
    me_ob.data.transform(me_ob.matrix_world)
    me_ob.matrix_world = Matrix()
    parent_to_bone(me_ob, rig, 'hand.R')
    return me_ob

def axe_head(m, kind):
    if kind == 'stone':
        v = m.box((0, -0.06, 0.56), (0.05, 0.13, 0.11), M['Stone'], rot=(0, 0, 0))
        for p in v:
            if p.co.y < -0.08:
                p.co.z = 0.56 + (p.co.z - 0.56) * 1.5
            if p.co.y < -0.1:
                p.co.x *= 0.25
        m.cone((0, 0.0, 0.56), 0.026, 0.026, 0.09, M['Fiber'], seg=6)
        m.cone((0, 0.0, 0.535), 0.024, 0.024, 0.025, M['Fiber'], seg=6, rot=(0.6, 0, 0))
    elif kind == 'flint':
        v = m.box((0, -0.07, 0.56), (0.04, 0.15, 0.12), M['Flint'])
        for p in v:
            if p.co.y < -0.1:
                p.co.x *= 0.15; p.co.z = 0.56 + (p.co.z - 0.56) * 1.6
        m.cone((0, 0.0, 0.56), 0.025, 0.025, 0.1, M['Fiber'], seg=6)
    else:  # copper – Bartaxt
        v = m.box((0, -0.075, 0.55), (0.03, 0.15, 0.08), M['Copper'])
        for p in v:
            if p.co.y < -0.1:
                p.co.x *= 0.2
                p.co.z = 0.55 + (p.co.z - 0.55) * (2.4 if p.co.z < 0.55 else 1.6)
        m.cone((0, 0.0, 0.565), 0.024, 0.024, 0.07, M['Copper'], seg=6)
        m.box((0, 0.03, 0.565), (0.03, 0.03, 0.04), M['Copper'])

def pick_head(m, kind):
    matk = {'stone': M['Stone'], 'flint': M['Flint'], 'copper': M['Copper']}[kind]
    for sgn in (1, -1):
        # gebogener Zinken: zwei Segmente
        m.cone((0, -0.06 * sgn, 0.585 - 0.008), 0.024, 0.015, 0.12, matk, seg=5, rot=(math.pi / 2 * sgn - 0.12 * sgn, 0, 0))
        m.cone((0, -0.15 * sgn, 0.565), 0.015, 0.002, 0.08, matk, seg=5, rot=(math.pi / 2 * sgn - 0.45 * sgn, 0, 0))
    m.cone((0, 0, 0.58), 0.026, 0.026, 0.05, M['Fiber'] if kind != 'copper' else M['Copper'], seg=6)

for kind, tier in (('stone', 1), ('flint', 2), ('copper', 3)):
    def mk_axe(m, kind=kind):
        handle(m, 0.62)
        axe_head(m, kind)
        m.cone((0, 0, 0.05), 0.019, 0.019, 0.08, M['Fiber'] if kind != 'copper' else M['Belt'], seg=6)
    tool(f'tool_axe{tier}', mk_axe)
    def mk_pick(m, kind=kind):
        handle(m, 0.62)
        pick_head(m, kind)
        m.cone((0, 0, 0.05), 0.019, 0.019, 0.08, M['Fiber'] if kind != 'copper' else M['Belt'], seg=6)
    tool(f'tool_pick{tier}', mk_pick)

def rod(m):
    # Kork-Griff, Rolle, Rute mit Ringen, Spitze
    m.loft([(-0.08, 0.02, 0.02, 0, 0, None), (0.0, 0.021, 0.021, 0, 0, None), (0.14, 0.018, 0.018, 0, 0, None)], [M['Cork']], n=8)
    m.loft([(0.14, 0.013, 0.013, 0, 0, None), (0.2, 0.012, 0.012, 0, 0, None)], [M['Reel']], n=8)
    m.loft([(0.2, 0.011, 0.011, 0, 0, None), (0.8, 0.007, 0.007, 0, 0, None), (1.45, 0.003, 0.003, 0, 0, None)], [M['WoodDark']], n=6)
    # Rolle unter dem Griff
    m.box((0, -0.03, 0.06), (0.012, 0.03, 0.02), M['Reel'])
    m.cone((0, -0.065, 0.06), 0.035, 0.035, 0.03, M['Reel'], seg=10, rot=(0, math.pi / 2, 0))
    m.cone((0.018, -0.065, 0.06), 0.03, 0.03, 0.008, M['ReelAccent'], seg=10, rot=(0, math.pi / 2, 0))
    m.box((0.03, -0.08, 0.06), (0.006, 0.006, 0.05), M['Reel'])
    m.box((0.035, -0.08, 0.035), (0.012, 0.012, 0.012), M['Cork'])
    for z in (0.32, 0.62, 0.92, 1.2, 1.42):
        m.loft([(z - 0.004, 0.014, 0.014, 0, -0.018, None), (z + 0.004, 0.014, 0.014, 0, -0.018, None)], [M['Guide']], n=6)
rod_ob = tool('tool_rod', rod)
# Die Angel steiler nach oben halten
rod_ob.data.transform(Matrix.Translation((HX, HY, HZ)) @ Euler((math.radians(-38), 0, 0)).to_matrix().to_4x4() @ Matrix.Translation((-HX, -HY, -HZ)))
tip = bpy.data.objects.new('rod_tip', None)
scene.collection.objects.link(tip)
tip_local = Vector((0, 0, 1.45 - 0.06))
tip_world = Matrix.Translation((HX, HY, HZ)) @ Euler((math.radians(-38), 0, 0)).to_matrix().to_4x4() @ Euler((math.radians(78), 0, 0)).to_matrix().to_4x4() @ tip_local
tip.location = tip_world
bpy.context.view_layer.update()
tip.parent = rod_ob
tip.matrix_parent_inverse = rod_ob.matrix_world.inverted()

# ---------------------------------------------------------------- Animationen
pb = rig.pose.bones
for b in pb:
    b.rotation_mode = 'QUATERNION'

def apply_pose(pose):
    for b in pb:
        b.rotation_quaternion = (1, 0, 0, 0)
        b.location = (0, 0, 0)
    for name, val in pose.items():
        if name == 'lift':
            b = pb['hips']; Mr = b.bone.matrix_local.to_3x3()
            b.location = Mr.inverted() @ Vector(val)
            continue
        b = pb[name]
        R = Euler(val, 'XYZ').to_matrix()
        Mr = b.bone.matrix_local.to_3x3()
        b.rotation_quaternion = (Mr.inverted() @ R @ Mr).to_quaternion()

def make_action(name, keys, length):
    """keys: [(frame, pose)], Pose: {knochen: (rx, ry, rz) im Armature-Raum, 'lift': (x, y, z)}"""
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data_create()
    rig.animation_data.action = act
    for frame, pose in keys:
        apply_pose(pose)
        for b in pb:
            b.keyframe_insert('rotation_quaternion', frame=frame)
            b.keyframe_insert('location', frame=frame)
    try:
        act.use_frame_range = True
        act.frame_range = (0, length)
    except Exception as e:
        print('frame_range', e)
    return act

def mirror(p):
    """Seiten tauschen (L<->R) mit gespiegelten Y/Z-Rotationen."""
    out = {}
    for k, (x, y, z) in p.items():
        if k == 'lift':
            out[k] = (x, y, z); continue
        k2 = k.replace('.L', '.#').replace('.R', '.L').replace('.#', '.R')
        out[k2] = (x, -y, -z)
    return out

def merge(*ps):
    out = {}
    for p in ps:
        out.update(p)
    return out

# Vorwärts für nach unten zeigende Knochen = negative X-Rotation, für Wirbelsäule = positive X-Rotation.
ARMS_DOWN = {'upperarm.L': (0, -0.08, 0), 'upperarm.R': (0, 0.08, 0), 'forearm.L': (-0.12, 0, 0), 'forearm.R': (-0.12, 0, 0)}

# Idle – Atmen, leichtes Gewicht verlagern
def idle(t):
    s = math.sin(t * 2 * math.pi)
    return merge(ARMS_DOWN, {
        'chest': (0.02 + 0.02 * s, 0, 0), 'head': (-0.02 - 0.015 * s, 0.05 * math.sin(t * 2 * math.pi + 1), 0),
        'upperarm.L': (0.03 * s, -0.08 - 0.02 * s, 0), 'upperarm.R': (0.03 * s, 0.08 + 0.02 * s, 0),
        'lift': (0, 0, -0.005 + 0.004 * s),
    })
make_action('Idle', [(f, idle(f / 60)) for f in range(0, 61, 10)], 60)

def gait(t, run=False):
    a = t * 2 * math.pi
    s, c = math.sin(a), math.cos(a)
    leg = 0.75 if run else 0.5
    p = {
        'thigh.L': (-leg * s - (0.15 if run else 0.05), 0, 0), 'thigh.R': (leg * s - (0.15 if run else 0.05), 0, 0),
        'shin.L': ((1.25 if run else 0.7) * max(0, -c) * (1 if s > -0.3 else 0.6) + 0.1, 0, 0),
        'shin.R': ((1.25 if run else 0.7) * max(0, c) * (1 if s < 0.3 else 0.6) + 0.1, 0, 0),
        'foot.L': (0.25 * max(0, s), 0, 0), 'foot.R': (0.25 * max(0, -s), 0, 0),
        'upperarm.L': ((0.6 if run else 0.4) * s, -0.1, 0), 'upperarm.R': (-(0.6 if run else 0.4) * s, 0.1, 0),
        'forearm.L': (-(1.3 if run else 0.25) - 0.15 * max(0, -s), 0, 0), 'forearm.R': (-(1.3 if run else 0.25) - 0.15 * max(0, s), 0, 0),
        'spine': ((0.22 if run else 0.05), 0, 0.07 * s), 'chest': (0, 0, (0.12 if run else 0.06) * -s),
        'hips': (0, 0, (0.1 if run else 0.06) * s), 'head': (-(0.15 if run else 0.03), 0, 0),
        'lift': (0, 0, (-0.06 if run else -0.025) + (0.05 if run else 0.025) * abs(math.cos(a))),
    }
    return p
make_action('Walk', [(f, gait(f / 32)) for f in range(0, 33, 4)], 32)
make_action('Run', [(f, gait(f / 20, True)) for f in range(0, 21, 2)], 20)

# Schlag (Axt/Hacke) – einmalig, 22 Frames
base = idle(0)
windup = merge(base, {'upperarm.R': (-2.75, 0.15, 0), 'forearm.R': (-0.6, 0, 0), 'upperarm.L': (-2.3, 0.35, 0), 'forearm.L': (-0.8, 0, 0),
                      'chest': (-0.15, 0, 0.35), 'spine': (-0.05, 0, 0.1), 'head': (0.05, 0, -0.2), 'thigh.R': (0.2, 0, 0), 'thigh.L': (-0.25, 0, 0), 'shin.R': (0.2, 0, 0)})
strike = merge(base, {'upperarm.R': (-0.55, 0.1, 0), 'forearm.R': (-0.15, 0, 0), 'upperarm.L': (-0.75, 0.3, 0), 'forearm.L': (-0.35, 0, 0),
                      'chest': (0.3, 0, -0.25), 'spine': (0.2, 0, -0.05), 'head': (0.1, 0, 0.1), 'thigh.R': (0.2, 0, 0), 'thigh.L': (-0.35, 0, 0), 'shin.R': (0.25, 0, 0), 'shin.L': (0.3, 0, 0),
                      'lift': (0, 0, -0.06)})
follow = merge(strike, {'upperarm.R': (-0.35, 0.1, 0), 'chest': (0.35, 0, -0.3)})
make_action('Chop', [(0, base), (8, windup), (12, strike), (15, follow), (22, base)], 22)

# Angel auswerfen – einmalig 24 Frames, endet in Haltepose
hold = merge(base, {'upperarm.R': (-0.55, 0.15, 0), 'forearm.R': (-0.9, 0, 0), 'upperarm.L': (-0.45, -0.25, 0), 'forearm.L': (-1.0, 0, 0.3), 'chest': (0.05, 0, -0.1)})
back = merge(base, {'upperarm.R': (-2.9, 0.1, 0), 'forearm.R': (-0.5, 0, 0), 'chest': (-0.2, 0, 0.25), 'spine': (-0.08, 0, 0), 'thigh.L': (-0.2, 0, 0)})
fwd = merge(hold, {'upperarm.R': (-1.0, 0.1, 0), 'forearm.R': (-0.3, 0, 0), 'chest': (0.25, 0, -0.2), 'spine': (0.12, 0, 0), 'thigh.L': (-0.3, 0, 0), 'shin.L': (0.2, 0, 0)})
make_action('Cast', [(0, base), (9, back), (14, fwd), (24, hold)], 24)
def fish(t):
    s = math.sin(t * 2 * math.pi)
    return merge(hold, {'chest': (0.05 + 0.02 * s, 0, -0.1), 'head': (0.08, 0, 0.03 * s), 'upperarm.R': (-0.55 - 0.03 * s, 0.15, 0)})
make_action('Fish', [(f, fish(f / 60)) for f in range(0, 61, 15)], 60)

# Winken
def wave(t):
    s = math.sin(t * 2 * math.pi * 2)
    return merge(idle(t), {'upperarm.L': (-0.2, -2.55, 0), 'forearm.L': (0, -0.35 + 0.45 * s, 0), 'hand.L': (0, 0.2 * s, 0), 'head': (0, 0, 0.12), 'chest': (0, 0, 0.08)})
make_action('Wave', [(f, wave(f / 40)) for f in range(0, 41, 5)], 40)

# Suchen / Sammeln – in die Hocke, mit den Händen am Boden suchen
def forage(t):
    a = t * 2 * math.pi
    return merge(base, {
        'thigh.L': (-1.45, 0, -0.1), 'thigh.R': (-0.55, 0, 0.1), 'shin.L': (1.75, 0, 0), 'shin.R': (2.15, 0, 0),
        'foot.L': (-0.3, 0, 0), 'foot.R': (0.4, 0, 0),
        'spine': (0.55, 0, 0.05 * math.sin(a)), 'chest': (0.35, 0, 0), 'head': (-0.3, 0.15 * math.sin(a), 0),
        'upperarm.L': (-0.9 - 0.35 * math.sin(a), -0.1, 0), 'forearm.L': (-0.4, 0, 0),
        'upperarm.R': (-0.9 + 0.35 * math.sin(a), 0.1, 0), 'forearm.R': (-0.4, 0, 0),
        'lift': (0, 0.03, -0.38),
    })
make_action('Forage', [(f, forage(f / 40)) for f in range(0, 41, 5)], 40)

# Sprung (Haltepose in der Luft)
jump = merge(base, {'thigh.L': (-0.9, 0, 0), 'shin.L': (1.3, 0, 0), 'thigh.R': (-0.2, 0, 0), 'shin.R': (0.6, 0, 0),
                    'upperarm.L': (-0.5, -0.5, 0), 'upperarm.R': (-0.5, 0.5, 0), 'forearm.L': (-0.5, 0, 0), 'forearm.R': (-0.5, 0, 0), 'spine': (0.1, 0, 0)})
make_action('Jump', [(0, jump), (10, jump)], 10)

# Schwimmen – Wassertreten
def swim(t):
    a = t * 2 * math.pi
    s, c = math.sin(a), math.cos(a)
    return merge(base, {
        'upperarm.L': (-1.2 - 0.3 * c, -0.7 - 0.5 * s, 0), 'upperarm.R': (-1.2 - 0.3 * c, 0.7 + 0.5 * s, 0),
        'forearm.L': (-0.6, 0, 0.4 * s), 'forearm.R': (-0.6, 0, -0.4 * s),
        'thigh.L': (-0.4 - 0.35 * s, 0, 0), 'thigh.R': (-0.4 + 0.35 * s, 0, 0), 'shin.L': (0.7 + 0.3 * c, 0, 0), 'shin.R': (0.7 - 0.3 * c, 0, 0),
        'spine': (0.25, 0, 0), 'head': (-0.3, 0, 0),
    })
make_action('Swim', [(f, swim(f / 40)) for f in range(0, 41, 5)], 40)

# Essen / Trinken – Hand zum Mund
eat_pose = merge(base, {'upperarm.R': (-0.6, -0.35, 0), 'forearm.R': (-2.1, 0, 0.3), 'head': (0.15, 0, 0)})
make_action('Eat', [(0, base), (7, eat_pose), (12, merge(eat_pose, {'head': (0.05, 0, 0)})), (17, eat_pose), (24, base)], 24)

# Sitzen (Stuhl/Hocker/Bank) – Gesäß über dem Ursprung, Sitzfläche auf 0,46 m
def sit(t):
    s = math.sin(t * 2 * math.pi)
    return merge(base, {
        'thigh.L': (-1.57, 0, -0.07), 'thigh.R': (-1.57, 0, 0.07), 'shin.L': (1.48, 0, 0), 'shin.R': (1.52, 0, 0),
        'foot.L': (0.08, 0, 0), 'foot.R': (0.08, 0, 0),
        'spine': (-0.03, 0, 0), 'chest': (0.02 + 0.02 * s, 0, 0), 'head': (0.04 - 0.015 * s, 0.06 * math.sin(t * 2 * math.pi + 1), 0),
        'upperarm.L': (-0.42, -0.14, 0), 'upperarm.R': (-0.42, 0.14, 0), 'forearm.L': (-0.82, 0, 0), 'forearm.R': (-0.82, 0, 0),
        'lift': (0, 0, -0.42),
    })
make_action('Sit', [(f, sit(f / 80)) for f in range(0, 81, 20)], 80)

# Liegen (Bett/Schlafmatte) – auf dem Rücken, Kopf nach hinten (-Z im Spiel), Becken über dem Ursprung
def lie(t):
    s = math.sin(t * 2 * math.pi)
    return merge(ARMS_DOWN, {
        'hips': (-1.5708, 0, 0), 'lift': (0, 0, -0.79),
        'chest': (0.03 * s, 0, 0), 'head': (0.28, 0, 0.1),
        'thigh.L': (-0.05, 0, -0.06), 'thigh.R': (-0.02, 0, 0.05), 'shin.L': (0.08, 0, 0), 'shin.R': (0.04, 0, 0),
        'upperarm.L': (0.05, -0.14, 0), 'upperarm.R': (0.05, 0.14, 0), 'forearm.L': (-0.35, 0, 0), 'forearm.R': (-0.35, 0, 0),
    })
make_action('Lie', [(f, lie(f / 90)) for f in range(0, 91, 30)], 90)

rig.animation_data.action = bpy.data.actions['Idle']
apply_pose({})

# ---------------------------------------------------------------- Export
os.makedirs(os.path.dirname(OUT), exist_ok=True)
for ob in scene.objects:
    ob.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_yup=True, export_apply=False,
    export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
    export_skins=True, export_materials='EXPORT', export_extras=False, export_cameras=False, export_lights=False,
)
print('EXPORTED', OUT, os.path.getsize(OUT))

# ---------------------------------------------------------------- Vorschau (optional)
if PREVIEW:
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'MATERIAL'
    scene.display.shading.show_shadows = False
    scene.render.resolution_x, scene.render.resolution_y = 900, 700
    world = bpy.data.worlds.new('W'); scene.world = world
    world.color = (0.55, 0.7, 0.8)
    cam_data = bpy.data.cameras.new('Cam'); cam = bpy.data.objects.new('Cam', cam_data)
    scene.collection.objects.link(cam); scene.camera = cam
    cam_data.lens = 50
    for nm in ('hair_long', 'hair_spiky', 'hair_bun', 'beard', 'hat_straw', 'hat_beanie',
               'tool_axe1', 'tool_axe2', 'tool_pick1', 'tool_pick2', 'tool_pick3', 'tool_rod'):
        bpy.data.objects[nm].hide_render = True
    shots = [('front', 'Idle', 0, (1.2, -3.6, 1.3)), ('chop', 'Chop', 8, (2.6, -2.6, 1.4)), ('walk', 'Walk', 8, (3.4, -1.2, 1.2)), ('forage', 'Forage', 10, (2.2, -2.8, 1.0)), ('sit', 'Sit', 0, (2.6, -2.0, 1.1)), ('lie', 'Lie', 0, (2.8, -1.0, 1.6))]
    for tag, act, fr, loc in shots:
        rig.animation_data.action = bpy.data.actions[act]
        scene.frame_set(fr)
        cam.location = loc
        d = Vector((0, 0, 0.95)) - Vector(loc)
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = PREVIEW.replace('.png', f'_{tag}.png')
        bpy.ops.render.render(write_still=True)
    # Werkzeuge einzeln
    rig.animation_data.action = bpy.data.actions['Idle']; scene.frame_set(0)
    for nm in ('tool_axe3', 'hair_short', 'pack'):
        bpy.data.objects[nm].hide_render = True
    print('PREVIEW done')
