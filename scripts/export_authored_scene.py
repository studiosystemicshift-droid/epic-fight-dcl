import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector


def evaluated(name):
    source = bpy.context.scene.objects[name]
    obj = source.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = bpy.data.meshes.new_from_object(obj)
    mesh.transform(obj.matrix_world)
    return mesh


def material(name, color, metallic=.45, roughness=.5, glow=0, emission=None):
    value = bpy.data.materials.new(name)
    value.use_nodes = True
    shader = value.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color[:3], 1)
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Alpha'].default_value = color[3] if len(color) == 4 else 1
    shader.inputs['Emission Color'].default_value = (*(emission if emission is not None else color[:3]), 1)
    shader.inputs['Emission Strength'].default_value = glow
    if len(color) == 4:
        value.blend_method = 'BLEND'
        value.use_backface_culling = True
    return value


def linear_rgb(hex_color):
    srgb = (int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in srgb)


def palette_material(name, base, metallic, roughness, emission=None, strength=0):
    return material('Authored - ' + name, linear_rgb(base), metallic, roughness, strength,
                    linear_rgb(emission) if emission is not None else None)


def bounds(mesh):
    return [Vector((tuple(fn(v.co[i] for v in mesh.vertices) for i in range(3)))) for fn in (min, max)]


def place(mesh, origin, scale, angle=0):
    mesh.transform(Matrix.Scale(scale, 4) @ Matrix.Rotation(angle, 4, 'Z') @ Matrix.Translation(-origin))
    return mesh


def prepare(mesh, color):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    if bm.faces:
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.clear()
    mesh.materials.append(color)
    for face in mesh.polygons:
        face.material_index = 0
    mesh.update()


def export(parts, output):
    objects = []
    bpy.ops.object.select_all(action='DESELECT')
    for name, mesh, color in parts:
        prepare(mesh, color)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.select_set(True)
        objects.append(obj)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(output), export_format='GLB', use_selection=True, export_yup=True,
        export_animations=False, export_image_format='NONE', export_extras=False,
        export_cameras=False, export_lights=False
    )
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)



def slab(name, outline, bottom, top):
    """Extrude a counterclockwise outline into a closed solid."""
    n = len(outline)
    vertices = [(x, y, z) for z in (bottom, top) for x, y in outline]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j + n, i + n))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    return mesh


def roof_parts(arena_parts, metal):
    walls = {name: bounds(mesh) for name, mesh, _ in arena_parts}
    entry_lo, entry_hi = walls['p1_wall_hall_sides.001']
    _, hall_hi = walls['p1_wall_hall_sides']
    rear_lo, rear_hi = walls['p1_wall_hall_rear']
    # Playable parcel edges at SDK Z=0 and Z=96 in arena-local coordinates.
    front = max(entry_lo.y, -32.05)
    rear = min(rear_hi.y, 96 - 32.05)
    join = walls['p1_wall_airlock_partition'][0].y
    left, right = entry_lo.x, entry_hi.x
    west, east = rear_lo.x, rear_hi.x
    ceiling = max(walls[name][1].z for name in walls if name.startswith('p1_pillar_'))
    outline = [(left, front), (right, front), (right, join), (east, join),
               (east, rear), (west, rear), (west, join), (left, join)]
    result = [('p1_roof', slab('p1_roof', outline, ceiling, ceiling + .5), metal)]

    # Bridge the difference between the wall tops and the tall columns.
    def fascia(suffix, x0, y0, x1, y1, wall_top):
        name = 'p1_roof_wall_' + suffix
        outline = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        result.append((name, slab(name, outline, wall_top - .02, ceiling), metal))

    band = .4
    fascia('entry_west', left, front, left + band, join, entry_hi.z)
    fascia('entry_east', right - band, front, right, join, entry_hi.z)
    entry_inner_front = walls['p1_floor'][0].y
    fascia('entry_front', left + band, entry_inner_front - band, right - band, entry_inner_front, entry_hi.z)
    fascia('hall_west', west, join, west + band, rear - band, hall_hi.z)
    fascia('hall_east', east - band, join, east, rear - band, hall_hi.z)
    fascia('hall_rear', west, rear - band, east, rear, rear_hi.z)
    fascia('hall_front_west', west + band, join, left + band, join + band, hall_hi.z)
    fascia('hall_front_east', right - band, join, east - band, join + band, hall_hi.z)
    print('PHASE 1 ROOF', (east - west, rear - front, .5), 'underside SDK Y', ceiling + .45)
    return result


def clear_core_bays(name, mesh):
    """Shift only the connected pier sections that obstruct the reference core bays."""
    if name not in ('p1_pillar_hall', 'p1_pillar_rear'):
        return
    bm = bmesh.new()
    bm.from_mesh(mesh)
    pending = set(bm.verts)
    while pending:
        group = [pending.pop()]
        for vertex in group:
            for edge in vertex.link_edges:
                neighbor = edge.other_vert(vertex)
                if neighbor in pending:
                    pending.remove(neighbor)
                    group.append(neighbor)
        x = sum(v.co.x for v in group) / len(group)
        z = sum(v.co.y for v in group) / len(group) + 32.05
        if name == 'p1_pillar_hall' and z < 55:
            bmesh.ops.translate(bm, verts=group, vec=(0, -2.4, 0))
        elif name == 'p1_pillar_rear' and abs(x) < 3:
            bmesh.ops.translate(bm, verts=group, vec=(5.4, 0, 0))
    bm.to_mesh(mesh)
    bm.free()


def export_core_shields(output, laser_color, mine_color, mortar_color):
    for source, kind, scale, color in (
        ('shield_dome_v2', 'laser', .56, laser_color),
        ('shield_dome_v3', 'mines', .50, mine_color),
        ('shield_dome_v1', 'mortar', .60, mortar_color),
    ):
        mesh = evaluated(source)
        lo, hi = bounds(mesh)
        pivot = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
        export([(source, place(mesh, pivot, scale), color)], output / ('core_shield_' + kind + '_authored.glb'))


def xyz(point, mirrored_scene=False):
    # The SDK importer flips X. The arena entities rotate by 180 degrees.
    x, y, z = point
    return (x, z, y) if mirrored_scene else (-x, z, -y)


def surface(meshes, mirrored_scene=False):
    vertices, indices = [], []
    for mesh in meshes:
        base = len(vertices)
        vertices.extend(xyz(vertex.co, mirrored_scene) for vertex in mesh.vertices)
        mesh.calc_loop_triangles()
        indices.extend(tuple(base + j for j in tri.vertices) for tri in mesh.loop_triangles if tri.area > 1e-10)
    return vertices, indices


def rows(values):
    return '\n'.join('  [' + ', '.join(f'{value:.8g}' for value in row) + '],' for row in values)


def values(name, items, row_type):
    return f'export const {name}: readonly (readonly {row_type})[] = [\n{rows(items)}\n]\n'


def main():
    parser = argparse.ArgumentParser(description='Export authored scene geometry without saving the input Blender file')
    parser.add_argument('output', type=Path)
    parser.add_argument('metadata', type=Path)
    parser.add_argument('--phase1-only', action='store_true')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    args.output.mkdir(parents=True, exist_ok=True)
    args.metadata.mkdir(parents=True, exist_ok=True)
    walls = palette_material('Arena walls and roof', '#1B1D22', .20, .72)
    floor = palette_material('Floor', '#26292E', .10, .75)
    pillars = palette_material('Arena pillars', '#32363E', .35, .58)
    cover = palette_material('Arena cover', '#3D424B', .25, .65)
    braces = palette_material('Arena ribs and braces', '#4B525E', .75, .42)
    gate = palette_material('Gate', '#15171A', .55, .48)
    arena_colors = {
        'p1_floor': floor, 'p1_gate_frame': gate, 'p1_gate_overhead_beam': gate,
        **dict.fromkeys(('p1_pillar_airlock', 'p1_pillar_hall', 'p1_pillar_rear'), pillars),
        **dict.fromkeys(('p1_cover_mirrored', 'p1_cover_rear'), cover),
        **dict.fromkeys(('p1_wall_arc_trim', 'p1_wall_far_braces', 'p1_wall_mid_braces',
                         'p1_wall_rear_braces', 'p1_wall_side_braces', 'p1_wall_rear_cap'), braces),
    }
    coliseum_colors = {
        'coliseum_wall_backing': palette_material('Coliseum backing', '#191B20', .20, .72),
        'coliseum_wall_armored': palette_material('Coliseum armor', '#2F343C', .45, .55),
        'coliseum_rim_upper': palette_material('Coliseum rim', '#4A515C', .70, .42),
    }
    eye = palette_material('Boss eye casing', '#1D2026', .65, .45)
    armor = palette_material('Boss armor', '#2C313A', .80, .38)
    brackets = palette_material('Boss brackets', '#545C68', .85, .35)
    lens_ring = palette_material('Boss lens ring', '#68707D', .90, .28)
    lens = palette_material('Red lens', '#F2140F', .10, .15, emission='#FF1810', strength=2.5)
    boss_colors = {
        'boss_eye': eye, 'boss_lens_ring': lens_ring, 'boss_lens_front': lens,
        **dict.fromkeys(('boss_armor_front_braces', 'boss_armor_center_brace',
                         'boss_armor_lower_brackets', 'boss_armor_upper_brackets'), brackets),
    }
    core_base = palette_material('Core pedestal', '#22252B', .35, .60)
    core_rings = palette_material('Core rings', '#727B88', .85, .30)
    core_cap = palette_material('Core cap', '#353A44', .55, .45)
    weapon_colors = {
        'weapon_laser': palette_material('Laser body', '#2B3440', .80, .35),
        'weapon_mine_launcher': palette_material('Mine launcher body', '#2C3630', .75, .40),
        'weapon_mortar': palette_material('Mortar body', '#38302C', .80, .38),
    }
    mine = palette_material('Mine body', '#1E2126', .75, .40)
    crystal = material('Authored - Crystal', (.025, .72, 1), .15, .34, 1.6)
    cyan = material('Authored - Cyan shield', (.035, .6, .83, .52), .4, .4, .5)
    green = material('Authored - Green shield', (.025, .72, .24, .52), .4, .4, .5)
    amber = material('Authored - Amber shield', (.95, .32, .035, .52), .4, .4, .5)
    dome = material('Authored - Player shield', (.03, .58, .95, .30), .25, .38, .7)

    arena_origin = Vector((16, bpy.context.scene.objects['p1_gate_door_lower'].matrix_world.translation.y, .45))
    arena_parts = []
    arena_scale = .73
    for obj in sorted(bpy.context.scene.objects, key=lambda obj: obj.name):
        name = obj.name
        if obj.type != 'MESH' or not name.startswith('p1_') or not obj.visible_get():
            continue
        if any(c.name.startswith(('97_', '99_')) for c in obj.users_collection):
            continue
        mesh = evaluated(name)
        if name.startswith('p1_gate_door_'):
            pivot = obj.matrix_world.translation
            scale = arena_scale
            offset = (pivot.z - arena_origin.z) * scale
            print('GATE', name, offset + .45)
            if not args.phase1_only:
                export([(name, place(mesh, pivot, scale), gate)],
                       args.output / ('gate_' + name.rsplit('_', 1)[1] + '.glb'))
            continue
        place(mesh, arena_origin, arena_scale)
        clear_core_bays(name, mesh)
        arena_parts.append((name, mesh, arena_colors.get(name, walls)))
    export(arena_parts + roof_parts(arena_parts, walls), args.output / 'arena_authored.glb')
    export_core_shields(args.output, cyan, green, amber)

    armored_boss = (
        'boss_eye', 'boss_lens_ring', 'boss_lens_front',
        'boss_armor_side_shell', 'boss_armor_front_braces', 'boss_armor_center_brace',
        'boss_armor_lower_brackets', 'boss_armor_lower_panels', 'boss_armor_optic_frame',
        'boss_armor_upper_brackets', 'boss_armor_vertical_frame',
    )
    boss_origin = bpy.context.scene.objects['boss_eye'].matrix_world.translation
    armored_parts = [
        (name, place(evaluated(name), boss_origin, .5), boss_colors.get(name, armor))
        for name in phase1_boss
    ]
    export(armored_parts, args.output / 'boss_authored.glb')
    if args.phase1_only:
        return

    mesh = evaluated('coliseum_floor')
    lo, hi = bounds(mesh)
    coliseum_origin = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
    coliseum_parts = [('coliseum_floor', place(mesh, coliseum_origin, 1), floor)]
    wall_meshes = []
    podiums = []
    for name in ('coliseum_wall_armored', 'coliseum_wall_backing', 'coliseum_rim_upper'):
        mesh = place(evaluated(name), coliseum_origin, 1)
        coliseum_parts.append((name, mesh, coliseum_colors[name]))
        wall_meshes.append(mesh)
        if name.endswith('upper'):
            high = bounds(mesh)[1].z
            for face in mesh.polygons:
                points = [mesh.vertices[i].co for i in face.vertices]
                if not all(abs(p.z - high) < 1e-4 for p in points):
                    continue
                center = sum(points, Vector()) / len(points)
                podiums.append(xyz(center, True))
    assert len(podiums) == 6
    podiums.sort(key=lambda p: (math.atan2(p[2], p[0]) - math.pi) % math.tau)
    verts, faces = surface(wall_meshes, True)
    (args.metadata / 'coliseumSurface.ts').write_text(
        '// Generated from coliseum_authored.glb in SDK metres relative to the floor center.\n'
        + values('surfaceVertices', verts, '[number, number, number]')
        + values('wallTriangles', faces, '[number, number, number]')
        + values('podiumSurfaces', podiums, '[number, number, number]'), encoding='utf-8')
    export(coliseum_parts, args.output / 'coliseum_authored.glb')

    boss_names = ('boss_eye_v2', 'boss_armor_side_shell_v2', 'boss_lens_ring_v2', 'boss_lens_front_v2')
    boss_origin = bpy.context.scene.objects[boss_names[0]].matrix_world.translation
    eyes = [(name, evaluated(name), color) for name, color in zip(boss_names, (eye, armor, lens_ring, lens))]
    radius = max((v.co - boss_origin).length for _, mesh, _ in eyes for v in mesh.vertices)
    parts = [(name, place(mesh, boss_origin, 2.65 / radius), color) for name, mesh, color in eyes]
    bm = bmesh.new()
    for _, mesh, _ in parts:
        for vertex in mesh.vertices:
            bm.verts.new(vertex.co)
    hull = bmesh.ops.convex_hull(bm, input=list(bm.verts), use_existing_faces=False)
    vertices = sorted({xyz(vertex.co) for face in hull['geom'] if isinstance(face, bmesh.types.BMFace)
                       for vertex in face.verts})
    bm.free()
    (args.metadata / 'eyeVisualBounds.ts').write_text(
        '// Convex hull of coliseum_eye_authored.glb in SDK axes and metres before runtime scaling.\n'
        + values('eyeVisualHull', vertices, '[number, number, number]'), encoding='utf-8')
    export(parts, args.output / 'coliseum_eye_authored.glb')

    pedestal = evaluated('core_pedestal')
    core_origin = bounds(pedestal)[0]
    core_origin.x, core_origin.y = bpy.context.scene.objects['core_pedestal'].matrix_world.translation.xy
    core_ratio = .67
    for dest, core_parts in (
        ('core_pedestal', (('core_pedestal', core_base),)),
        ('core_frame', (('core_ring_lower', core_rings), ('core_ring_upper', core_rings), ('core_cap', core_cap))),
        ('core_crystal', (('core_crystal', crystal),)),
    ):
        origin = core_origin.copy()
        if dest == 'core_crystal':
            origin.z = bpy.context.scene.objects['core_crystal'].matrix_world.translation.z
            print('CORE CRYSTAL HEIGHT', (origin.z - core_origin.z) * core_ratio)
        export([(name, place(evaluated(name), origin, core_ratio), color) for name, color in core_parts],
               args.output / (dest + '_authored.glb'))

    data = '// Generated from authored shield triangles in SDK metres, relative to the floor pivot.\n'
    for kind, source, color in (('laser', 'c', cyan), ('mines', 'd', green), ('mortar', 'a', amber)):
        name = 'barrier_candidate_shell_' + source
        mesh = evaluated(name)
        lo, hi = bounds(mesh)
        obj_origin = bpy.context.scene.objects[name].matrix_world.translation
        origin = Vector((obj_origin.x, obj_origin.y, lo.z))
        place(mesh, origin, 1)
        export([(name, mesh, color)], args.output / ('barrier_' + kind + '_authored.glb'))
        verts, faces = surface([mesh])
        data += values(kind + 'Vertices', verts, '[number, number, number]') + values(kind + 'Triangles', faces, '[number, number, number]')
    (args.metadata / 'authoredBarrierSurface.ts').write_text(data, encoding='utf-8')

    # Rotate the real muzzle axis to Blender -Y and align its bore with the pivot.
    axes = {
        'weapon_laser': (Matrix.Identity(4), Vector((0, 0, .018)), 1.31967926),
        'weapon_mine_launcher': (Matrix.Rotation(-math.pi / 2, 4, 'X'), Vector((0, -.225, 0)), .32088935),
        'weapon_mortar': (Matrix.Rotation(-math.pi / 2, 4, 'Z'), Vector(), .82075882),
    }
    weapon_rows = []
    for name, (rotation, offset, muzzle) in axes.items():
        mesh = evaluated(name)
        origin = bpy.context.scene.objects[name].matrix_world.translation + offset
        mesh.transform(rotation @ Matrix.Translation(-origin))
        export([(name, mesh, weapon_colors[name])], args.output / (name + '_authored.glb'))
        bm = bmesh.new()
        bm.from_mesh(mesh)
        hull = bmesh.ops.convex_hull(bm, input=list(bm.verts), use_existing_faces=False)
        points = sorted({xyz(v.co) for f in hull['geom'] if isinstance(f, bmesh.types.BMFace) for v in f.verts})
        bm.free()
        weapon_rows.append((name, muzzle, points))
    (args.metadata / 'authoredWeaponSurface.ts').write_text(
        '// Generated from the weapon meshes. All three barrels point down local +Z.\n'
        + '\n'.join(values(name + 'Hull', points, '[number, number, number]') for name, _, points in weapon_rows)
        + '\n' + '\n'.join(f'export const {name}Muzzle = {muzzle:.8g}' for name, muzzle, _ in weapon_rows) + '\n',
        encoding='utf-8')
    for name, filename, scale, color in (
        ('proj_mine', 'proj_mine', 1, mine),
        ('shield_dome_v1', 'shield_dome', .47, dome),
    ):
        mesh = evaluated(name)
        lo, hi = bounds(mesh)
        origin = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
        print('FLOOR ASSET', name, tuple((hi - lo) * scale))
        export([(name, place(mesh, origin, scale), color)], args.output / (filename + '_authored.glb'))


if __name__ == '__main__':
    main()
