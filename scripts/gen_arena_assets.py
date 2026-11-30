"""Generate the standalone arena kit with Blender 4.1+.

    blender --background --python scripts/gen_arena_assets.py

Dimensions are metres in Blender (Z up). The exporter converts to glTF Y up.
The two walls use the Phase 1 airlock's 14 m course height and 0.996875 m
wall thickness from src/arenaAssets.ts. A 15.95 m course divides the 31.90 m
and 63.80 m wall spans. The 3.9875 m floor grid divides both floor slabs from
arena_static.glb, and their 0.40 m slab thickness is retained. The cover is a
new chest-height module using the depth of the existing interior obstacles.
"""
import argparse
import sys
from math import cos, pi, sin, tan
from pathlib import Path
from struct import unpack
import json

import bmesh
import bpy
from mathutils import Vector


WALL_W = 15.95
WALL_D = 0.996875
WALL_H = 14.0
TILE_W = WALL_W / 4
TILE_H = 0.40
COLISEUM_APOTHEM = 24.0  # src/phase2Boss.ts, also measured on phase2_coliseum.glb
COLISEUM_DEPTH = 1.60
COLISEUM_HEIGHT = 11.0
COLISEUM_TILE_W = (2 * (COLISEUM_APOTHEM + COLISEUM_DEPTH)) / 13
COVER_D = 2 * WALL_D
COVER_H = 1.35
OUTPUT = Path(__file__).resolve().parents[1] / 'assets' / 'models' / 'arena'

DARK, TRIM, GLOW, HAZARD = range(4)


def material(name, color, roughness, metallic, emission=0):
    result = bpy.data.materials.new(name)
    result.diffuse_color = (*color, 1)
    result.use_nodes = True
    shader = result.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    if emission:
        shader.inputs['Emission Color'].default_value = (1.0, 0.085, 0.014, 1)
        shader.inputs['Emission Strength'].default_value = emission
    return result


class Geometry:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.materials = []

    def face(self, indices, material_id):
        self.faces.append(tuple(indices))
        self.materials.append(material_id)

    def ring(self, points):
        start = len(self.vertices)
        self.vertices.extend(points)
        return range(start, len(self.vertices))

    def loft(self, loops, bands, bottom, top):
        rings = [self.ring(points) for points in loops]
        self.face(reversed(rings[0]), bottom)
        for previous, current, band in zip(rings, rings[1:], bands):
            for i in range(len(previous)):
                j = (i + 1) % len(previous)
                color = band if isinstance(band, int) else band[i]
                self.face((previous[i], previous[j], current[j], current[i]), color)
        self.face(rings[-1], top)

    def object(self, name, palette):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        for mat in palette:
            mesh.materials.append(mat)
        for polygon, material_id in zip(mesh.polygons, self.materials):
            polygon.material_index = material_id
        bm = bmesh.new()
        bm.from_mesh(mesh)
        # Closed shells have outward normals. Single-sided hazard decals
        # have explicit winding and are disconnected from these shells.
        solids = [face for face in bm.faces if all(len(edge.link_faces) == 2 for edge in face.edges)]
        bmesh.ops.recalc_face_normals(bm, faces=solids)
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        return obj


def chamfer(x0, x1, y0, y1, corner):
    return [
        (x0 + corner, y0), (x1 - corner, y0),
        (x1, y0 + corner), (x1, y1 - corner),
        (x1 - corner, y1), (x0 + corner, y1),
        (x0, y1 - corner), (x0, y0 + corner),
    ]


def rect(x0, x1, y0, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def xy(profile, z):
    return [(x, y, z) for x, y in profile]


def xz(profile, y):
    return [(x, y, z) for x, z in profile]


def box(geo, x0, x1, y0, y1, z0, z1, color):
    profile = rect(x0, x1, y0, y1)
    geo.loft([xy(profile, z0), xy(profile, z1)], [color], color, color)


def armor_plate(geo, points, inset, back, front, color=DARK):
    geo.loft(
        [xz(points, back), xz(points, front + 0.095), xz(inset, front)],
        [color, TRIM], color, color,
    )


def wall_shell(geo):
    half = WALL_W / 2
    outer = chamfer(-half, half, 0, WALL_H, 0.13)
    rim = chamfer(-half + 0.11, half - 0.11, 0.20, WALL_H - 0.20, 0.18)
    lip = chamfer(-half + 0.32, half - 0.32, 0.53, WALL_H - 0.53, 0.23)
    well = chamfer(-half + 0.44, half - 0.44, 0.67, WALL_H - 0.67, 0.23)
    geo.loft(
        [xz(outer, WALL_D / 2), xz(outer, -0.29), xz(rim, -WALL_D / 2),
         xz(lip, -WALL_D / 2), xz(well, 0.16)],
        [DARK, TRIM, TRIM, DARK], DARK, DARK,
    )


def wall_main(include_shell=True):
    geo = Geometry()
    if include_shell:
        wall_shell(geo)
    upper = [(-7.42, 7.59), (-5.45, 7.59), (-5.45, 8.25), (-6.82, 9.62),
             (-6.82, 11.56), (-7.42, 12.16), (-7.42, 13.29), (-0.20, 13.29),
             (-0.20, 10.84), (-1.70, 10.84), (-3.13, 9.41), (-3.13, 7.24)]
    upper_inset = [(-7.30, 7.71), (-5.57, 7.71), (-5.57, 8.20), (-6.94, 9.57),
                   (-6.94, 11.51), (-7.30, 12.11), (-7.30, 13.17),
                   (-0.32, 13.17), (-0.32, 10.96), (-1.75, 10.96),
                   (-3.25, 9.46), (-3.25, 7.36)]
    lower = chamfer(-7.34, -0.22, 0.81, 6.69, 0.76)
    lower_inset = chamfer(-7.20, -0.36, 0.95, 6.55, 0.68)
    for side in (-1, 1):
        def mirrored(points):
            return [(side * x, z) for x, z in points]

        armor_plate(geo, mirrored(upper), mirrored(upper_inset), 0.18, -0.10)
        armor_plate(geo, mirrored(lower), mirrored(lower_inset), 0.18, -0.11)
        box(geo, min(side * 6.31, side * 5.01), max(side * 6.31, side * 5.01),
            -0.021, 0.17, 10.81, 11.23, TRIM)
    box(geo, -7.41, 7.41, -0.30, 0.161, 6.79, 7.21, TRIM)
    box(geo, -7.32, 7.32, -0.325, -0.285, 6.95, 7.05, GLOW)
    return geo, (WALL_W, WALL_D, WALL_H)


def pipes(geo):
    for i in range(3):
        x = -6.52 + 1.49 * i
        z = 12.53 - 1.44 * i
        bend = 0.70
        route = [(x, 1.33, pi / 2, 0.236), (x, 1.62, pi / 2, 0.185),
                 (x, z - bend, pi / 2, 0.185)]
        for step in (1, 2, 3):
            angle = pi - step * pi / 6
            route.append((x + bend * (1 + cos(angle)), z - bend + bend * sin(angle),
                          angle - pi / 2, 0.185))
        end = 7.26 - 0.12 * i
        route += [(end - 0.30, z, 0, 0.185), (end - 0.22, z, 0, 0.237),
                  (end, z, 0, 0.237)]
        loops = []
        for px, pz, heading, radius in route:
            ring = []
            for side in range(6):
                angle = 2 * pi * side / 6
                across = radius * cos(angle)
                ring.append((px - sin(heading) * across, -0.253 + radius * sin(angle),
                             pz + cos(heading) * across))
            loops.append(ring)
        geo.loft(loops, [TRIM, DARK, TRIM, TRIM, TRIM, DARK, TRIM, TRIM], TRIM, TRIM)


def wall_pipes(include_shell=True):
    geo = Geometry()
    if include_shell:
        wall_shell(geo)
    pipes(geo)
    vent_outer = chamfer(-0.63, 6.98, 1.54, 7.89, 0.40)
    vent_lip = chamfer(-0.48, 6.83, 1.69, 7.74, 0.39)
    vent_hole = chamfer(-0.20, 6.55, 1.97, 7.46, 0.34)
    geo.loft([xz(vent_outer, 0.17), xz(vent_lip, -0.440),
              xz(vent_hole, -0.440), xz(vent_hole, 0.03)],
             [DARK, TRIM, DARK], DARK, DARK)
    for i in range(8):
        z = 2.34 + i * 0.67
        louver = [(-0.06, z), (6.41, z), (6.41, z + 0.21), (-0.06, z + 0.21)]
        slanted = [(x, -0.228 if j < 2 else -0.13, top) for j, (x, top) in enumerate(louver)]
        geo.loft([xz(louver, 0.04), slanted], [DARK], DARK, TRIM)
    return geo, (WALL_W, WALL_D, WALL_H)


def coliseum_wall(build):
    """One octagon segment. The interior is local -Y and local Z=0 is the floor."""
    geo = Geometry()
    half_depth = COLISEUM_DEPTH / 2
    height = COLISEUM_HEIGHT
    slope = tan(pi / 8)

    def profile(y, inset, z0, z1):
        half_width = (COLISEUM_APOTHEM + half_depth + y) * slope - inset
        return xz(rect(-half_width, half_width, z0, z1), y)

    inner = -half_depth
    # The end faces follow the octagon bisectors at both the inside and outside.
    geo.loft([profile(half_depth, 0, 0, height), profile(inner + .15, 0, 0, height),
              profile(inner, 0, .15, height - .15), profile(inner, .46, .45, height - .45),
              profile(-.13, .58, .55, height - .55)],
             [DARK, TRIM, TRIM, DARK], DARK, DARK)

    detail, _ = build(include_shell=False)
    x_scale = 2 * (COLISEUM_APOTHEM * slope - .17) / WALL_W
    offset = len(geo.vertices)
    geo.vertices.extend((x * x_scale, inner + y + WALL_D / 2, z * height / WALL_H)
                        for x, y, z in detail.vertices)
    for face, color in zip(detail.faces, detail.materials):
        geo.face((i + offset for i in face), color)

    outer_length = 2 * (COLISEUM_APOTHEM + COLISEUM_DEPTH) * slope
    return geo, (outer_length, COLISEUM_DEPTH, height)


COLISEUM_MODELS = {
    'coliseum_wall_main': lambda: coliseum_wall(wall_main),
    'coliseum_wall_pipes': lambda: coliseum_wall(wall_pipes),
    'coliseum_floor_tile': lambda: floor(False, COLISEUM_TILE_W),
}


def clip_stripe(polygon, slope, level, keep_above):
    clipped = []
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        a_dist, b_dist = a[1] - slope * a[0] - level, b[1] - slope * b[0] - level
        a_inside, b_inside = (a_dist >= 0, b_dist >= 0) if keep_above else (a_dist <= 0, b_dist <= 0)
        if a_inside:
            clipped.append(a)
        if a_inside != b_inside:
            weight = a_dist / (a_dist - b_dist)
            clipped.append(tuple(start + weight * (end - start) for start, end in zip(a, b)))
    return clipped


def pillar_corner():
    geo = Geometry()
    size = 2.5 * WALL_D
    h = 14.45
    half = size / 2
    loops = []
    for z, offset, cut in [(0, 0.075, 0.21), (0.13, 0.0, 0.25), (0.51, 0.0, 0.25),
                           (0.77, 0.09, 0.24), (12.65, 0.09, 0.24),
                           (14.23, 0.22, 0.21), (h, 0.30, 0.19)]:
        loops.append(xy(chamfer(-half + offset, half - offset, -half + offset, half - offset, cut), z))
    body = (DARK, TRIM, DARK, TRIM, DARK, TRIM, DARK, TRIM)
    geo.loft(loops, [TRIM, DARK, TRIM, body, TRIM, DARK], DARK, TRIM)
    width = 1.42
    panel_depth = half - 0.09
    for side in range(4):
        angle = side * pi / 2
        for i in range(8):
            boundary = [(0, 1.02), (width, 1.02), (width, 4.03), (0, 4.03)]
            start = 0.54 + i * 0.46
            stripe = clip_stripe(clip_stripe(boundary, 0.58, start, True), 0.58, start + 0.22, False)
            if not stripe:
                continue
            points = []
            for u, z in stripe:
                x, y = u - width / 2, -panel_depth - 0.003
                points.append((x * cos(angle) - y * sin(angle), x * sin(angle) + y * cos(angle), z))
            geo.face(geo.ring(points), HAZARD)
    return geo, (size, size, h)


def cover_block():
    geo = Geometry()
    x, y = TILE_W / 2, COVER_D / 2
    panel = chamfer(-x + 0.23, x - 0.23, -y + 0.08, y - 0.23, 0.14)
    cap = chamfer(-x + 0.31, x - 0.31, -y + 0.16, y - 0.31, 0.13)
    geo.loft([xy(panel, 0), xy(panel, 0.23), xy(panel, 1.11), xy(cap, 1.22)],
             [TRIM, DARK, TRIM], DARK, DARK)
    for side in (-1, 1):
        def support(offset, z):
            x0, x1 = sorted((side * (x - 0.51 + offset), side * (x - offset)))
            return xy(chamfer(x0, x1, -y + offset, y - offset, 0.12), z)

        geo.loft([support(0.04, 0), support(0, 0.10), support(0, 1.07), support(0.11, COVER_H)],
                 [TRIM, DARK, TRIM], DARK, DARK)
        cx = side * 1.17
        box(geo, cx - 0.31, cx + 0.31, -y + 0.018, -y + 0.09, 0.12, 0.28, TRIM)
        box(geo, cx - 0.245, cx + 0.245, -y + 0.01, -y + 0.019, 0.17, 0.228, GLOW)
    return geo, (TILE_W, COVER_D, COVER_H)


def floor(grated, width=TILE_W):
    geo = Geometry()
    half = width / 2
    outer = chamfer(-half, half, -half, half, 0.04)
    chamfer_top = chamfer(-half + 0.055, half - 0.055, -half + 0.055, half - 0.055, 0.035)
    inset = chamfer(-half + 0.135, half - 0.135, -half + 0.135, half - 0.135, 0.035)
    inner_y = -half + (0.93 if grated else 0.19)
    plate = chamfer(-half + 0.19, half - 0.19, inner_y, half - 0.19, 0.035)
    recess = 0.29 if grated else 0.372
    geo.loft([xy(outer, 0), xy(outer, 0.30), xy(chamfer_top, TILE_H),
              xy(inset, TILE_H), xy(inset, recess), xy(plate, recess), xy(plate, 0.393)],
             [DARK, TRIM, TRIM, DARK, DARK, TRIM], DARK, DARK)
    if grated:
        inner_x = half - 0.189
        for i in range(23):
            x = -inner_x + (2 * inner_x) * (i + 0.5) / 23
            box(geo, x - 0.043, x + 0.043, -half + 0.14, inner_y - 0.014, 0.289, 0.369, TRIM)
    return geo, (width, width, TILE_H)


def octagonal(radius, z):
    return [(radius * cos(pi / 8 + i * pi / 4), radius * sin(pi / 8 + i * pi / 4), z)
            for i in range(8)]


def energy_beacon():
    geo = Geometry()
    bases = [(0.94, 0), (1.02, 0.10), (1.02, 0.25), (0.85, 0.48),
             (0.71, 0.60), (0.54, 0.60), (0.43, 0.52), (0.38, 0.57), (0.34, 0.64)]
    ribbed = (DARK, TRIM, DARK, TRIM, DARK, TRIM, DARK, TRIM)
    geo.loft([octagonal(radius, z) for radius, z in bases],
             [TRIM, DARK, ribbed, TRIM, DARK, TRIM, DARK, TRIM], DARK, TRIM)
    geo.loft([octagonal(0.27, z) for z in (0.63, 1.46)], [GLOW], GLOW, GLOW)
    cap = [(0.31, 1.39), (0.38, 1.46), (0.38, 1.57), (0.30, 1.64), (0.21, 1.64)]
    geo.loft([octagonal(radius, z) for radius, z in cap], [TRIM, DARK, TRIM, DARK], DARK, DARK)
    for i in range(4):
        angle = pi / 4 + i * pi / 2
        points = [(radial * cos(angle) - tangent * sin(angle),
                   radial * sin(angle) + tangent * cos(angle))
                  for radial, tangent in rect(0.235, 0.353, -0.042, 0.042)]
        geo.loft([xy(points, 0.58), xy(points, 1.47)], [DARK], DARK, DARK)
    diameter = 2 * 1.02 * cos(pi / 8)
    return geo, (diameter, diameter, 1.64)


def verify_export(path, expected):
    with path.open('rb') as handle:
        magic, version, size, json_size, chunk_type = unpack('<4sIIII', handle.read(20))
        contents = json.loads(handle.read(json_size))
    if (magic, version, size, chunk_type) != (b'glTF', 2, path.stat().st_size, 0x4E4F534A):
        raise ValueError(f'{path.name}: invalid GLB header')

    node, = contents['nodes']
    for attr, identity in [('translation', [0, 0, 0]), ('rotation', [0, 0, 0, 1]), ('scale', [1, 1, 1])]:
        if node.get(attr, identity) != identity:
            raise ValueError(f'{path.name}: unbaked {attr}')
    if 'matrix' in node:
        raise ValueError(f'{path.name}: unexpected node matrix')

    primitives = contents['meshes'][node['mesh']]['primitives']
    accessors = contents['accessors']
    count = sum(accessors[primitive['indices']]['count'] // 3 for primitive in primitives)
    if not 100 <= count <= 600:
        raise ValueError(f'{path.name}: {count} triangles outside the 100–600 budget')

    positions = [accessors[primitive['attributes']['POSITION']] for primitive in primitives]
    width, depth, height = expected
    for key, bounds, reduce in [
        ('min', (-width / 2, 0, -depth / 2), min),
        ('max', (width / 2, height, depth / 2), max),
    ]:
        actual = tuple(reduce(position[key][axis] for position in positions) for axis in range(3))
        if any(abs(a - b) > 1e-5 for a, b in zip(actual, bounds)):
            raise ValueError(f'{path.name}: bounds {key} {actual} differ from {bounds}')
    return count


def main(coliseum_only=False):
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.context.scene.unit_settings.system = 'METRIC'
    palette = [
        material('Mat_DarkMetal', (0.057, 0.064, 0.074), 0.61, 0.40),
        material('Mat_TrimMetal', (0.131, 0.144, 0.163), 0.48, 0.56),
        material('Mat_EmissiveOrange', (0.35, 0.044, 0.012), 0.42, 0.25, emission=0.85),
        material('Mat_Hazard', (0.61, 0.205, 0.037), 0.65, 0.10),
    ]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    models = {
        'wall_main': wall_main, 'pillar_corner': pillar_corner, 'cover_block': cover_block,
        'floor_tile': lambda: floor(False), 'floor_grate': lambda: floor(True),
        'energy_beacon': energy_beacon, 'wall_pipes': wall_pipes,
    }
    models = COLISEUM_MODELS if coliseum_only else {**models, **COLISEUM_MODELS}
    stats = []
    for name, build in models.items():
        geometry, dimensions = build()
        obj = geometry.object(name, palette)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

        path = OUTPUT / f'{name}.glb'
        bpy.ops.export_scene.gltf(
            filepath=str(path), export_format='GLB', use_selection=True, export_yup=True,
            export_texcoords=False, export_animations=False,
        )
        count = verify_export(path, dimensions)
        stats.append((path.name, path.stat().st_size / 1024, count, dimensions))
        mesh = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    print('\nArena assets (X width × Y depth × Z height in Blender)')
    for name, kib, triangles, (w, d, h) in stats:
        print(f'{name:22} {kib:6.2f} KiB  {triangles:3} triangles   {w:g} × {d:g} × {h:g} m')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--coliseum-only', action='store_true')
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    main(parser.parse_args(args).coliseum_only)
