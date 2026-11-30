"""Build the combat GLBs and optionally add them to the arena preview.

blender --background --factory-startup --python-exit-code 1 \
  --python scripts/gen_combat_assets.py -- [--preview PATH]

Blender is Z-up; the aperture orientations use DCL = (-x, z, -y).
All boss shells use the eye center as their origin, with the floor at -2.65 m.
"""
import argparse
import json
import os
import sys
from math import cos, pi, sin, tan
from pathlib import Path
from struct import unpack_from

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from gen_arena_assets import (
    COLISEUM_MODELS, OUTPUT as ARENA_OUTPUT, DARK, TRIM, GLOW, HAZARD,
    Geometry, box, chamfer, clip_stripe, material, xy,
)

OUTPUT = Path(__file__).resolve().parents[1] / 'assets' / 'models' / 'combat'
EYE_RADIUS = 2.65                     # src/phase2Boss.ts
WALL_APOTHEM = 3.25                  # src/phase2Barriers.ts
WALL_DEPTH = 0.24                    # src/coreShields.ts
FLOOR = -EYE_RADIUS
LASER_LOW = 1.375 - 0.315
LASER_HIGH = 1.375 + 0.315
LASER_WIDTH = 1.8                    # src/config.ts
MINE_HEIGHT = 0.35                   # src/coreShields.ts
MINE_WIDTH = 1.728 * 4 / 3
PODIUM_TOP = (3.0, 1.90)
MOUNT_HEIGHT = 3.6 - 2.8              # muzzle axis over the glTF podium anchor
SHIELD_RADIUS = 1.09663248            # existing player_shield_fx.glb half-width
DOME = 4
CORE_GLASS, CORE_EDGE = 5, 6
CORE_FACE = 2.44  # src/coreShields.ts
CORE_ROOF = 3.0 - .45  # default world roof minus ARENA_PLACEMENT.floorY
MORTAR_TOP = 5.86
MORTAR_OUTER = 2.5188491344451904 * WALL_APOTHEM / CORE_FACE  # live panel bounds at scale
MORTAR_LID_W = 6.8
MORTAR_LID_D = .18


def palette():
    materials = [
        material('Mat_DarkMetal', (0.057, 0.064, 0.074), .61, .40),
        material('Mat_TrimMetal', (0.131, 0.144, 0.163), .48, .56),
        material('Mat_EmissiveOrange', (0.35, 0.044, 0.012), .42, .25, emission=.85),
        material('Mat_Hazard', (.61, .205, .037), .65, .10),
        material('Mat_ShieldDome', (.55, .073, .025), .29, .12, emission=.18),
        material('Mat_CoreShield', (.025, .28, .37), .35, .16, emission=.23),
        material('Mat_CoreShieldEdge', (.035, .37, .43), .42, .24, emission=.70),
    ]
    dome = materials[DOME]
    dome.node_tree.nodes.get('Principled BSDF').inputs['Alpha'].default_value = .28
    dome.diffuse_color = (.55, .073, .025, .28)
    # Blender 4.1 uses blend_method; glTF exports the shader's alpha.
    if hasattr(dome, 'blend_method'):
        dome.blend_method = 'BLEND'
    for index, alpha, color in ((CORE_GLASS, .27, (.035, .4, .65)),
                                (CORE_EDGE, .72, (.03, .58, .84))):
        mat = materials[index]
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Alpha'].default_value = alpha
        shader.inputs['Emission Color'].default_value = (*color, 1)
        mat.diffuse_color[3] = alpha
        if hasattr(mat, 'blend_method'):
            mat.blend_method = 'BLEND'
    return materials


def regular(radius, sides, phase=0):
    return [(radius * cos(phase + i * 2*pi/sides), radius * sin(phase + i * 2*pi/sides))
            for i in range(sides)]


def revolve(g, profile, bands, sides=8, axis='z', center=(0, 0, 0), phase=None):
    """Profile is (distance along axis, radius); set it closed for hollow trim."""
    if phase is None:
        phase = pi/sides
    rings = []
    for along, radius in profile:
        if axis == 'z':
            loop = [(x, y, along) for x, y in regular(radius, sides, phase)]
        elif axis == 'y':
            loop = [(x, along, -y) for x, y in regular(radius, sides, phase)]
        else:
            loop = [(along, x, y) for x, y in regular(radius, sides, phase)]
        rings.append([tuple(a+b for a, b in zip(point, center)) for point in loop])
    if profile[0] == profile[-1]:
        indices = [g.ring(ring) for ring in rings[:-1]]
        bridge(g, indices, bands, closed=True)
    else:
        g.loft(rings, bands, bands[0], bands[-1])


def bridge(g, rings, bands, closed=False):
    ends = rings[1:] + (rings[:1] if closed else [])
    for a, b, color in zip(rings, ends, bands, strict=closed):
        for i in range(len(a)):
            j = (i+1) % len(a)
            g.face((a[i], a[j], b[j], b[i]), color)


def faceted_box(g, center, size, cut, color=DARK):
    x, y, z = center
    a, b, c = (length / 2 for length in size)
    profile = chamfer(x-a, x+a, y-b, y+b, cut)
    caps = chamfer(x-a+cut, x+a-cut, y-b+cut, y+b-cut, cut/2)
    g.loft([xy(caps, z-c), xy(profile, z-c+cut), xy(profile, z+c-cut), xy(caps, z+c)],
           [TRIM, color, TRIM], color, color)


def boss_eye():
    g = Geometry()
    z_profile = [
        (-2.44, .84), (-2.18, 1.46), (-1.80, 1.94), (-1.30, 2.27),
        (-.84, 2.49), (-.72, 2.54), (-.60, 2.57), (-.15, 2.645),
        (.22, 2.625), (.65, 2.555), (.77, 2.55), (.92, 2.47),
        (1.45, 2.22), (1.91, 1.84), (2.30, 1.25), (2.45, .75),
    ]
    revolve(g, z_profile, [DARK, DARK, DARK, DARK, TRIM, TRIM, DARK, DARK,
                           DARK, TRIM, TRIM, DARK, DARK, DARK, DARK], sides=10, phase=0)
    # The front faces scene -Z. The lens stays close to the spherical hit envelope.
    revolve(g, [(2.02, 1.17), (2.17, 1.31), (2.42, 1.22),
                (2.59, 1.02), (2.54, .83), (2.50, .74)],
            [DARK, TRIM, TRIM, DARK, TRIM], sides=12, axis='y')
    revolve(g, [(2.52, .73), (2.60, .59), (2.65, .43)],
            [DARK, GLOW], sides=12, axis='y')
    faceted_box(g, (0, .08, 2.45), (.94, .62, .34), .075)
    revolve(g, [(-.68, .23), (-.57, .33), (.48, .33), (.61, .25)],
            [TRIM, DARK, TRIM], axis='x', center=(0, .08, 2.67))
    revolve(g, [( .60, .18), (.69, .18)], [GLOW], axis='x', sides=6, center=(0, .08, 2.67))
    revolve(g, [(-2.65, .71), (-2.53, .97), (-2.34, 1.03), (-2.21, .75)],
            [TRIM, DARK, TRIM])
    for x in (-.38, 0, .38):
        box(g, x-.09, x+.09, .88, .94, -2.51, -2.35, GLOW)
    return g


def barrier_cell(g, angle, u0, u1, z0, z1, near, far, color):
    normal = (-sin(angle), -cos(angle))
    tangent = (cos(angle), -sin(angle))
    section = [(u0, near), (u1, near), (u1, far), (u0, far)]
    panel = [(u*tangent[0]+r*normal[0], u*tangent[1]+r*normal[1]) for u, r in section]
    g.loft([xy(panel, FLOOR+z0), xy(panel, FLOOR+z1)], [color], color, color)


def windowed_barrier(laser):
    g = Geometry()
    apothem = WALL_APOTHEM
    half_face = apothem*tan(pi/6)+.075
    near, far = apothem-WALL_DEPTH/2, apothem+WALL_DEPTH/2
    width = LASER_WIDTH if laser else MINE_WIDTH
    bottom, top = (LASER_LOW, LASER_HIGH) if laser else (0, MINE_HEIGHT)
    half = width/2
    shell_top = 5.9
    for i in range(6):
        angle = pi/6+i*pi/3

        def cell(u0, u1, z0, z1, first=near, last=far, color=DARK):
            barrier_cell(g, angle, u0, u1, z0, z1, first, last, color)

        if i % 2:
            cell(-half_face, half_face, 0, shell_top)
            cell(-.110, .110, .74, 4.89, far-.005, far+.042, TRIM)
            cell(-.032, .032, 3.90, 4.25, far+.040, far+.055, GLOW)
        else:
            if bottom:
                cell(-half_face, half_face, 0, bottom)
            cell(-half_face, half_face, top, shell_top)
            cell(-half_face, -half, bottom, top)
            cell(half, half_face, bottom, top)
            margin = .085
            # Frames sit outside the coded aperture on all four sides.
            cell(-half-margin, half+margin, top, top+margin, far-.01, far+.036, TRIM)
            if bottom:
                cell(-half-margin, half+margin, bottom-margin, bottom, far-.01, far+.036, TRIM)
            for side in (-1, 1):
                x0, x1 = sorted((side*half, side*(half+margin)))
                cell(x0, x1, bottom, top, far-.01, far+.036, TRIM)
                xa, xb = sorted((side*(half+.019), side*(half+.039)))
                cell(xa, xb, bottom, top, far+.036, far+.039, GLOW)
            strips = [(top+.020, top+.042)]
            if bottom:
                strips.append((bottom-.042, bottom-.020))
            for lo, hi in strips:
                cell(-half, half, lo, hi, far+.036, far+.039, GLOW)

        # Panel seams keep the shell readable at boss scale.
        for lo, hi in ((.38, .54), (5.20, 5.39)):
            cell(-half_face+.16, half_face-.16, lo, hi, far-.008, far+.045, TRIM)

    # Match the gameplay canopy height and footprint. Its crown is solid.
    roof_apothem = apothem / cos(pi/6)
    crown = roof_apothem/cos(pi/8)
    shoulder = .945 if laser else .85
    revolve(g, [(FLOOR+5.79, crown*.986), (FLOOR+5.86, crown),
                (FLOOR+5.95, crown), (FLOOR+6.15, crown*shoulder),
                (FLOOR+6.15, crown*.62)], [TRIM, DARK, TRIM, DARK])
    return g


def barrier_mortar():
    g = Geometry()
    # The clear diameter follows the trace prism. The outer diameter follows
    # the existing visual panels (core_shield_panel.glb at scale 3.25/2.44).
    r = WALL_APOTHEM / cos(pi/16)
    outer = MORTAR_OUTER / cos(pi/16)
    mid = (outer + r) / 2
    top = FLOOR + MORTAR_TOP
    profile = [(FLOOR, r), (FLOOR, mid), (FLOOR+.09, outer),
               (FLOOR+.31, outer), (FLOOR+.47, mid),
               (FLOOR+.57, mid), (top-.58, mid),
               (top-.43, outer), (top-.19, outer), (top-.10, outer),
               (top, mid), (top, r), (top-.055, r), (top-.103, r), (FLOOR, r)]
    bands = [DARK, TRIM, DARK, TRIM, GLOW, DARK, TRIM, DARK, GLOW, TRIM, TRIM, DARK, GLOW, DARK]
    revolve(g, profile, bands, sides=16)
    return g


def barrier_mortar_lid():
    g = Geometry()
    r = MORTAR_LID_W / 2
    half_height = MORTAR_LID_D / 2

    def ring(inset, cut, height):
        return xy(chamfer(-r+inset,r-inset,-r+inset,r-inset,cut),height)

    g.loft([ring(.055,.17,-half_height), ring(0,.21,-.043), ring(0,.21,-.004),
            ring(.054,.17,.039), ring(.39,.22,.039), ring(.46,.19,.061)],
           [TRIM,DARK,TRIM,DARK,TRIM], DARK,DARK)
    for side in (-1,1):
        y = side * 1.48
        box(g,-2.48,2.48,y-.12,y+.12,.060,.086,TRIM)
        box(g,-2.33,2.33,y-.045,y+.045,.085,half_height,GLOW)
    return g


def core_shield():
    g = Geometry()
    # Generic closed SW/SE-style visual. Preserve the default wall face and
    # 0.24 m box depth, and cap at the existing 3.00 m world roof datum.
    nominal = CORE_FACE / cos(pi/16)
    wide = (CORE_FACE + WALL_DEPTH / 2) / cos(pi/16)
    profile = [(0,nominal),(.085,wide),(.145,wide),(.169,wide),(.257,nominal),
               (2.16,nominal),(2.23,wide),(2.295,wide),(2.321,wide),
               (2.43,nominal),(CORE_ROOF,nominal*.84)]
    bands = [CORE_EDGE, CORE_GLASS, CORE_EDGE, CORE_GLASS, CORE_GLASS, CORE_GLASS,
             CORE_GLASS, CORE_EDGE, CORE_GLASS, CORE_GLASS]
    revolve(g, profile, bands, sides=16)
    return g


def turret_base():
    g = Geometry()
    outer = min(PODIUM_TOP)/2 - .18
    revolve(g, [(0,.70), (.08,outer), (.22,outer), (.32,.68), (.49,.64),
                (.57,.57), (.70,.46), (MOUNT_HEIGHT,.41)],
            [TRIM, DARK, TRIM, DARK, TRIM, DARK, TRIM])
    for side in (-1, 1):
        x = side*.31
        box(g, x-.11, x+.11, .593, .654, .19, .26, GLOW)
    return g


def hazard_on_side(g, x, y0, y1, z0, z1, direction=1):
    border = [(y0,z0), (y1,z0), (y1,z1), (y0,z1)]
    width = y1-y0
    start = z0 - .92*y1 + width*.013
    for i in range(6):
        level = start+i*width*.23
        p = clip_stripe(clip_stripe(border, .92, level, True), .92, level+width*.12, False)
        if len(p) >= 3:
            oriented = p if direction > 0 else reversed(p)
            g.face(g.ring([(x,y,z) for y,z in oriented]), HAZARD)


def turret_head(mortar):
    g = Geometry()
    revolve(g, [(-.22,.29), (-.17,.39), (-.02,.39), (.035,.31)],
            [TRIM,DARK,TRIM])
    faceted_box(g, (0,-.13,.015), ((1.02,.93,.48) if mortar else (.84,1.04,.44)), .077)
    if mortar:
        profile = [(.19,.30), (.32,.40), (.68,.40), (.81,.44), (.92,.44),
                   (.92,.31), (.85,.31), (.57,.30), (.19,.30)]
        revolve(g, profile, [DARK,TRIM,DARK,TRIM,TRIM,GLOW,DARK,DARK], axis='y')
        faceted_box(g, (.51,-.10,.065), (.33,.56,.36), .057)
        hazard_on_side(g, .676, -.31,.11,-.042,.175)
    else:
        revolve(g, [(.18,.18), (.31,.24), (.50,.24), (.57,.165), (1.18,.165),
                    (1.32,.225), (1.50,.225), (1.54,.155)],
               [DARK, TRIM, DARK,DARK,TRIM,DARK,TRIM], axis='y')
        revolve(g, [(1.53,.128),(1.565,.128)], [GLOW], axis='y')
        for side in (-1,1):
            x = side*.239
            faceted_box(g, (x,.46,.025), (.096,.65,.14), .016)
    return g


def weapon(kind):
    g = Geometry()
    # Palm attachment origin at the neck of the grip. Muzzle points +Y in Blender.
    if kind == 'laser':
        faceted_box(g, (0,.13,.115), (.275,.69,.25), .038)
        faceted_box(g, (0,-.43,.095), (.24,.39,.212), .033)
        faceted_box(g, (0,0,-.10), (.143,.158,.235), .026)
        revolve(g, [(.38,.071),(.48,.082),(.83,.069),(.95,.091),(1.025,.086)],
                [TRIM, DARK,DARK,TRIM], axis='y')
        revolve(g, [(-.60,.073),(-.57,.083),(-.34,.083),(-.31,.073)],
                [TRIM,GLOW,TRIM], axis='y', center=(.12,0,.10))
        box(g,-.055,.055,.033,.36,.239,.273,TRIM)
    elif kind == 'mine':
        faceted_box(g, (0,.12,.13), (.39,.67,.265), .047)
        faceted_box(g, (0,-.025,-.1), (.159,.176,.251), .027)
        revolve(g, [(.31,.135),(.44,.194),(.61,.194),(.67,.153),
                    (.67,.114),(.55,.114),(.31,.135)], [TRIM,DARK,TRIM,TRIM,DARK,DARK], axis='y')
        revolve(g, [(-.235,.172),(-.187,.224),(.178,.224),(.224,.171)],
                [TRIM,DARK,TRIM], axis='x', center=(0,.092,-.103))
        faceted_box(g, (.226,.092,-.103), (.074,.303,.262), .021)
        hazard_on_side(g,.264,-.028,.211,-.191,-.014)
    else:
        faceted_box(g, (0,.05,.16), (.42,.67,.30), .049)
        faceted_box(g, (0,-.035,-.082), (.167,.16,.224), .028)
        revolve(g, [(-.52,.191),(-.41,.251),(.36,.251),(.47,.302),(.80,.302),
                    (.89,.24),(.89,.177),(.73,.177),(-.52,.191)],
               [TRIM,DARK,TRIM,DARK,TRIM,TRIM,DARK,DARK], axis='y', center=(0,0,.25))
        revolve(g, [(-.225,.22),(-.167,.28),(.169,.28),(.224,.225)],
                [TRIM,DARK,TRIM], axis='x', center=(0,.20,-.132))
        faceted_box(g, (0,-.17,.517), (.239,.29,.122), .025)
        box(g,-.086,.086,-.247,-.087,.578,.599,GLOW)
    return g


def shield_dome():
    g = Geometry()
    r = SHIELD_RADIUS
    shell = [(0,r),(.27*r,.96286*r),(.50*r,.866025*r),(.7071*r,.7071*r),
             (.866025*r,.50*r),(.965926*r,.258819*r)]
    rings = [g.ring(xy(regular(radius, 20), z)) for z,radius in shell]
    bridge(g, rings, [DOME]*5)
    tip, = g.ring([(0,0,r)])
    for i in range(20):
        g.face((rings[-1][i],rings[-1][(i+1)%20],tip), DOME)
    for x,y in ((r-.035,0),(0,r-.035),(-r+.035,0),(0,-r+.035)):
        faceted_box(g,(x,y,.063),(.23,.23,.126),.022)
        box(g,x-.067,x+.067,y-.063,y+.063,.124,.149,GLOW)
    return g


def proj_mine():
    g = Geometry()
    revolve(g,[(-.285,.091),(-.25,.169),(-.165,.262),(-.053,.297),
               (-.039,.303),(.039,.303),(.053,.297),(.165,.262),(.25,.169),(.285,.091)],
            [DARK,DARK,TRIM,DARK,GLOW,DARK,TRIM,DARK,DARK],sides=14)
    for i in range(7):
        angle = i*2*pi/7
        c,s = cos(angle),sin(angle)
        first = len(g.vertices)
        revolve(g,[(.265,.064),(.311,.061),(.398,.039)],[TRIM,DARK],
                axis='x',sides=6,center=(0,0,.033 if i%2 else -.033))
        for j in range(first,len(g.vertices)):
            x,y,z = g.vertices[j]
            g.vertices[j] = (x*c-y*s,x*s+y*c,z)
    return g


def proj_mortar_shell():
    g = Geometry()
    revolve(g,[(-.45,.127),(-.40,.153),(-.22,.153),(-.18,.195),(-.12,.195),
               (-.084,.197),(.237,.197),(.374,.127),(.45,.055)],
            [TRIM,DARK,TRIM,GLOW,TRIM,DARK,TRIM,DARK],axis='y')
    for i in range(4):
        angle=i*pi/2
        c,s=cos(angle),sin(angle)
        profile=[(.104,-.435),(.256,-.405),(.256,-.342),(.132,-.18)]
        loops=[[(radius*c-t*s,along,radius*s+t*c) for radius,along in profile] for t in (-.028,.028)]
        g.loft(loops,[TRIM],DARK,DARK)
    return g


MODELS = {
    'boss_eye': boss_eye,
    'barrier_laser': lambda: windowed_barrier(True),
    'barrier_mine': lambda: windowed_barrier(False),
    'barrier_mortar': barrier_mortar,
    'barrier_mortar_lid': barrier_mortar_lid,
    'core_shield': core_shield,
    'turret_base': turret_base,
    'turret_laser_head': lambda: turret_head(False),
    'turret_mortar_head': lambda: turret_head(True),
    'weapon_laser': lambda: weapon('laser'),
    'weapon_mine_launcher': lambda: weapon('mine'),
    'weapon_mortar': lambda: weapon('mortar'),
    'shield_dome': shield_dome,
    'proj_mine': proj_mine,
    'proj_mortar_shell': proj_mortar_shell,
}


def verify_glb(path, limit, expected, alpha):
    raw = path.read_bytes()
    magic, version, size, json_size, type_id = unpack_from('<4sIIII', raw)
    if (magic, version, size, type_id) != (b'glTF', 2, len(raw), 0x4E4F534A):
        raise ValueError(f'{path.name}: invalid header')
    data = json.loads(raw[20:20+json_size])
    node, = data['nodes']
    identity = {'translation': [0,0,0], 'rotation': [0,0,0,1], 'scale': [1,1,1]}
    if 'matrix' in node or any(node.get(key, value) != value for key, value in identity.items()):
        raise ValueError(f'{path.name}: unapplied transform')
    if 'images' in data or 'textures' in data:
        raise ValueError(f'{path.name}: external textures are not part of this kit')
    if alpha and not any(m.get('alphaMode') == 'BLEND' for m in data['materials']):
        raise ValueError(f'{path.name}: alpha blend missing')
    accessors = data['accessors']
    triangles = 0

    def accessor(i):
        a = accessors[i]
        view = data['bufferViews'][a['bufferView']]
        base = 28+json_size+view.get('byteOffset',0)+a.get('byteOffset',0)
        return a, base, view.get('byteStride')

    for primitive in data['meshes'][node['mesh']]['primitives']:
        indices, base, stride = accessor(primitive['indices'])
        fmt, width = {5121: ('B',1),5123: ('H',2),5125: ('I',4)}[indices['componentType']]
        _, pos, step = accessor(primitive['attributes']['POSITION'])
        for i in range(0,indices['count'],3):
            tri = [Vector(unpack_from('<fff', raw, pos + (step or 12) *
                       unpack_from('<'+fmt,raw,base+(stride or width)*(i+j))[0])) for j in range(3)]
            if (tri[1]-tri[0]).cross(tri[2]-tri[0]).length_squared < 1e-16:
                raise ValueError(f'{path.name}: degenerate triangle {tri}')
        triangles += indices['count']//3
    if not 100 <= triangles <= limit or triangles != expected:
        raise ValueError(f'{path.name}: {triangles} triangles, expected {expected} with budget {limit}')
    return triangles


def world_bounds(objects):
    points = [obj.matrix_world @ Vector(corner) for obj in objects
              if obj.type == 'MESH' for corner in obj.bound_box]
    return tuple(Vector(tuple(fn(point[i] for point in points) for i in range(3))) for fn in (min,max))


def check_openings(obj):
    if obj.name not in ('barrier_laser', 'barrier_mine', 'barrier_mortar'):
        return
    tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    if obj.name == 'barrier_mortar':
        for x,y in regular(WALL_APOTHEM-.01,16):
            if tree.ray_cast(Vector((x,y,4)),Vector((0,0,-1)),6)[0] is not None:
                raise ValueError('Mortar hatch is obstructed inside its clear diameter')
        for x,y in regular(WALL_APOTHEM+.04,16):
            if tree.ray_cast(Vector((x,y,4)),Vector((0,0,-1)),6)[0] is None:
                raise ValueError('Mortar hatch rim is open outside the clear diameter')
        return

    laser = obj.name == 'barrier_laser'
    half = (LASER_WIDTH if laser else MINE_WIDTH)/2
    low,high = (LASER_LOW,LASER_HIGH) if laser else (0,MINE_HEIGHT)
    middle = (low+high)/2
    for i in range(6):
        angle = pi/6+i*pi/3
        n = Vector((-sin(angle),-cos(angle),0))
        t = Vector((cos(angle),-sin(angle),0))

        def blocked(u,z):
            origin = n*(WALL_APOTHEM+.70)+t*u+Vector((0,0,FLOOR+z))
            return tree.ray_cast(origin,-n,1.1)[0] is not None

        if i%2:
            if not blocked(0,middle):
                raise ValueError(f'{obj.name}: unexpected opening on face {i}')
        else:
            clear = [(-half+.002,middle), (half-.002,middle), (0,low+.002), (0,high-.002)]
            solid = [(-half-.002,middle), (half+.002,middle), (0,high+.002)]
            if laser:
                solid.append((0,low-.002))
            if any(blocked(u,z) for u,z in clear) or not all(blocked(u,z) for u,z in solid):
                raise ValueError(f'{obj.name}: face {i} does not match the hitbox aperture')


def check_dimensions(name, low, high):
    diameter = 2 * MORTAR_OUTER
    core_diameter = 2 * (CORE_FACE + WALL_DEPTH / 2)
    references = {
        'barrier_mortar': ((diameter, diameter, MORTAR_TOP), FLOOR),
        'barrier_mortar_lid': ((MORTAR_LID_W, MORTAR_LID_W, MORTAR_LID_D), -MORTAR_LID_D / 2),
        'core_shield': ((core_diameter, core_diameter, CORE_ROOF), 0),
    }
    if name not in references:
        return
    dimensions, low_z = references[name]
    if (Vector(dimensions) - (high - low)).length > 1e-5 or abs(low.z - low_z) > 1e-5:
        raise ValueError(f'{name}: unexpected dimensions or origin')
    if abs(low.x + high.x) > 1e-5 or abs(low.y + high.y) > 1e-5:
        raise ValueError(f'{name}: pivot is not centered on the horizontal plane')


def export_all(names):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'
    materials = palette()
    OUTPUT.mkdir(parents=True,exist_ok=True)
    report = []
    for name in names:
        obj = MODELS[name]().object(name, materials)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        bpy.context.view_layer.update()
        low, high = world_bounds([obj])
        check_openings(obj)
        check_dimensions(name, low, high)
        obj.data.calc_loop_triangles()
        expected = len(obj.data.loop_triangles)
        path = OUTPUT/f'{name}.glb'
        temp = OUTPUT/f'.{name}.glb'
        try:
            bpy.ops.export_scene.gltf(filepath=str(temp), export_format='GLB',
                use_selection=True, export_yup=True, export_texcoords=False, export_animations=False)
            limit = 800 if name.startswith(('boss_', 'barrier_')) else 600
            tris = verify_glb(temp,limit,expected,name in ('shield_dome', 'core_shield'))
            os.replace(temp,path)
        finally:
            temp.unlink(missing_ok=True)
        report.append((name, tuple(high-low), path.stat().st_size/1024, tris))
        mesh = obj.data
        bpy.data.objects.remove(obj,do_unlink=True)
        bpy.data.meshes.remove(mesh)
    for name,(w,d,h),kib,tris in report:
        print(f'{name}.glb | {w:.4f} × {d:.4f} × {h:.4f} m | {kib:.2f} KiB | {tris}')


def import_preview_mesh(path, materials):
    previous = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    imported = list(set(bpy.data.objects) - previous)
    if len(imported) != 1 or imported[0].type != 'MESH':
        raise ValueError(f'{path.name}: expected a single mesh for the preview')
    obj = imported[0]
    for slot in obj.material_slots:
        mat = slot.material
        stem = mat.name.split('.')[0]
        if stem in materials:
            slot.material = materials[stem]
        else:
            materials[stem] = mat
    return obj


def add_row(row, entries, materials, previous_high_y, gap, interrow):
    parts = []
    cursor = 0.0
    for i, (name, path) in enumerate(entries.items(), 1):
        obj = import_preview_mesh(path, materials)
        child = bpy.data.collections.new(f'{i:02d}  {name}')
        row.children.link(child)
        for owner in tuple(obj.users_collection):
            owner.objects.unlink(obj)
        child.objects.link(obj)
        bpy.context.view_layer.update()
        low, high = world_bounds([obj])
        cursor += high.x - low.x
        parts.append((obj, low, high, cursor - (high.x-low.x)))
        cursor += gap

    width = cursor - gap
    deepest_half = max((high.y-low.y)/2 for _,low,high,_ in parts)
    row_y = previous_high_y + interrow + deepest_half
    for obj,low,high,left in parts:
        obj.location += Vector((left-low.x-width/2, row_y-(low.y+high.y)/2, -low.z))
    bpy.context.view_layer.update()
    return row_y


def mesh_signature(collection, except_object=None):
    return {obj.name: (tuple(v for row in obj.matrix_world for v in row),
                       tuple(tuple(v.co) for v in obj.data.vertices),
                       tuple(tuple(face.vertices) for face in obj.data.polygons))
            for obj in collection.all_objects if obj.type == 'MESH' and obj != except_object}


def add_preview(path):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene = bpy.context.scene
    materials = {mat.name: mat for mat in bpy.data.materials}
    arena = bpy.data.collections['Arena Modules']
    arena_before = mesh_signature(arena)
    if len(arena_before) != 7:
        raise ValueError('Expected seven original arena modules')
    extra_entries = {name: ARENA_OUTPUT/f'{name}.glb' for name in COLISEUM_MODELS}
    extra_entries.update({name: OUTPUT/f'{name}.glb' for name in ('core_shield', 'barrier_mortar_lid')})
    combat = scene.collection.children.get('Combat Modules')
    if combat is None:
        combat = bpy.data.collections.new('Combat Modules')
        scene.collection.children.link(combat)
        previous_high = world_bounds(arena.all_objects)[1].y
        base_entries = {name: OUTPUT/f'{name}.glb' for name in MODELS if name not in extra_entries}
        add_row(combat, base_entries, materials, previous_high, 2.25, 10.0)
    wall = next((obj for obj in combat.all_objects if obj.name == 'barrier_mortar'), None)
    if wall is None:
        raise ValueError('Missing barrier_mortar in the original combat row')
    combat_before = mesh_signature(combat, wall)
    barrier_matrix = wall.matrix_world.copy()
    replacement = import_preview_mesh(OUTPUT/'barrier_mortar.glb', materials)
    wall.data = replacement.data
    bpy.data.objects.remove(replacement, do_unlink=True)

    row_name = 'Coliseum and Core Additions'
    old = scene.collection.children.get(row_name)
    if old is not None:
        if old.get('generated_by') != Path(__file__).name:
            raise ValueError(f'{row_name} already exists and is not owned by this script')
        for obj in list(old.all_objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        for child in list(old.children):
            bpy.data.collections.remove(child)
        bpy.data.collections.remove(old)

    additions = bpy.data.collections.new(row_name)
    additions['generated_by'] = Path(__file__).name
    scene.collection.children.link(additions)
    previous_high = world_bounds([*arena.all_objects,*combat.all_objects])[1].y
    gap = 2.25
    row_y = add_row(additions, extra_entries, materials, previous_high, gap, 11.0)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = None

    low, high = world_bounds([*arena.all_objects,*combat.all_objects,*additions.all_objects])
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                view = area.spaces.active
                view.region_3d.view_rotation = Vector((.15,-1,-1.54)).to_track_quat('-Z','Y')
                view.region_3d.view_perspective = 'ORTHO'
                view.region_3d.view_location = (low + high) / 2
                view.region_3d.view_distance = max(80.0, (high.x - low.x) * 1.12)
                view.shading.type = 'SOLID'
                view.shading.color_type = 'MATERIAL'
                view.shading.show_cavity = True

    staging = path.with_name('.arena_modules_combat_staging.blend')
    if staging.exists():
        raise FileExistsError(staging)
    try:
        bpy.ops.wm.save_as_mainfile(filepath=str(staging), compress=True)
        bpy.ops.wm.open_mainfile(filepath=str(staging))
        arena = bpy.data.collections['Arena Modules']
        combat = bpy.data.collections['Combat Modules']
        wall = combat.all_objects['barrier_mortar']
        additions = bpy.data.collections[row_name]
        if mesh_signature(arena) != arena_before or mesh_signature(combat, wall) != combat_before:
            raise ValueError('The original modules changed')
        if barrier_matrix != wall.matrix_world or len(additions.children) != len(extra_entries):
            raise ValueError('The existing barrier was moved or the additions are incomplete')
        previous_right = None
        for child in additions.children:
            mesh, = child.all_objects
            low, high = world_bounds([mesh])
            if abs(low.z) > 1e-5 or abs((low.y+high.y)/2-row_y) > 1e-5 or low.y <= previous_high:
                raise ValueError(f'{child.name}: overlapping or misaligned preview row')
            if previous_right is not None and abs(low.x-previous_right-gap) > 1e-4:
                raise ValueError(f'{child.name}: invalid gap')
            previous_right = high.x
        os.replace(staging, path)
    finally:
        staging.unlink(missing_ok=True)
    print(f'Updated {path}: {len(arena_before)} arena, {len(combat_before)+1} combat, {len(extra_entries)} additions')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preview', type=Path, help='Existing arena preview; export the Coliseum arena modules first')
    parser.add_argument('--only', nargs='+', choices=MODELS)
    arguments = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    export_all(arguments.only or MODELS)
    if arguments.preview:
        add_preview(arguments.preview.resolve(strict=True))
