import argparse
import os
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
ARENA = ROOT / 'assets/models/arena'
COMBAT = ROOT / 'assets/models/combat'
SKIP = {'wall_main', 'wall_pipes', 'floor_tile', 'barrier_laser', 'barrier_mine',
        'barrier_mortar', 'barrier_mortar_lid'}


def edit_mesh(obj):
    name = obj.name
    if name == 'weapon_mortar':
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-5)
        overloaded = [e for e in bm.edges if len(e.link_faces) > 2]
        if overloaded:
            # The hand-edited back cap closes a ring already shared by the
            # inner and outer barrel. Remove just the redundant planar cap.
            cap_faces = {f for e in overloaded for f in e.link_faces
                         if all(abs(v.co.y + .52) < 1e-5 for v in f.verts)}
            bmesh.ops.delete(bm, geom=list(cap_faces), context='FACES_ONLY')
        bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if all(e.is_manifold for e in f.edges)])
        assert not any(len(e.link_faces) > 2 for e in bm.edges)
        bm.to_mesh(obj.data)
        bm.free()

    vertices = obj.data.vertices
    bottom = min(v.co.z for v in vertices)
    top = max(v.co.z for v in vertices)
    if name == 'proj_mine':
        for v in vertices:
            v.co.z = (v.co.z - bottom) * .449 / (top - bottom)
    elif name == 'shield_dome':
        for v in vertices:
            v.co.z = (v.co.z - bottom) * 2.1 / (top - bottom)
    elif name in ('boss_eye', 'cover_block'):
        baseline = -2.65 if name == 'boss_eye' else 0
        for v in vertices:
            v.co.z += baseline - bottom
    elif name == 'coliseum_wall_pipes':
        # Keep the edited panel and push the protruding pipe ends back inside
        # the existing 1.60 m wall envelope without changing the miter planes.
        for v in vertices:
            v.co.y = max(-.8, v.co.y)
    obj.data.update()



def export(objects, path):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    temporary = path.with_name('.' + path.name)
    try:
        bpy.ops.export_scene.gltf(filepath=str(temporary), export_format='GLB',
                                  use_selection=True, export_yup=True, export_animations=False)
        for obj in objects:
            obj.data.calc_loop_triangles()
            if any(t.area < 1e-10 for t in obj.data.loop_triangles):
                raise ValueError(f'{obj.name}: degenerate face')
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    print(f'EXPORTED {path.name}: {path.stat().st_size} bytes')


def export_coliseum_backing():
    existing = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / 'assets/scene/models/phase2_coliseum.glb'))
    imported = set(bpy.data.objects) - existing
    backing = []
    for obj in imported:
        if obj.type != 'MESH' or '_collider' in obj.name.lower():
            continue
        if obj.name.startswith('Coliseum_Podium_'):
            backing.append(obj)
        elif obj.name == 'Coliseum_Floor':
            obj.location.z -= .035
            backing.append(obj)
    if len(backing) != 9:
        raise ValueError('Expected the original floor and eight visual podiums')
    export(sorted(backing, key=lambda obj: obj.name), ARENA / 'coliseum_backing.glb')


def main():
    parser = argparse.ArgumentParser(description='Export edited meshes without saving the Blender preview.')
    parser.add_argument('--only', nargs='+')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    meshes = {o.name:o for o in bpy.context.scene.objects if o.type=='MESH'}
    paths = {p.stem:p for folder in (ARENA, COMBAT) for p in folder.glob('*.glb')}
    for name in sorted(meshes.keys() & paths.keys() - SKIP):
        if args.only and name not in args.only:
            continue
        obj = meshes[name]
        obj.data = obj.data.copy()
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        obj.location = Vector((0,0,0))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        edit_mesh(obj)
        export([obj], paths[name])
    if not args.only or 'coliseum_backing' in args.only:
        export_coliseum_backing()


if __name__ == '__main__':
    main()
