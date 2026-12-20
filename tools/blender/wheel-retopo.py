# Steering wheel at the shipped triangle budget: drop the faces the driver can never see (any
# seat preset, any wheel angle), decimate what is left to a per-part budget, and copy the
# high-poly part's normals and baked shade onto it so the low mesh shades like the original.
import bpy, bmesh, math, sys, json
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--')+1:]
src, out, budget = argv[0], argv[1], json.loads(argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
g2b = lambda v: Vector((v[0], -v[2], v[1]))
axis = g2b(Vector((0,0.28,0.96)).normalized())
eyes = [g2b(Vector(e)) for e in [(0,0.26,0.522),(0,0.29,0.672),(0,0.23,0.372),(0.12,0.26,0.522),(-0.12,0.26,0.522)]]
samples = [Matrix.Rotation(-k*math.tau/36, 3, axis) @ e for e in eyes for k in range(36)]
lows = []
total = 0
for ob in sorted([o for o in bpy.data.objects if o.type=='MESH'], key=lambda o:o.name):
    bpy.context.view_layer.objects.active = ob
    # apply transform so data is in world (pivot-relative) space
    for o in bpy.context.selected_objects: o.select_set(False)
    ob.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    hi = ob.copy(); hi.data = ob.data.copy(); hi.name = ob.name + '_hi'
    bpy.context.collection.objects.link(hi)
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.00005)
    dead = [f for f in bm.faces if not any(f.normal.dot(s - f.calc_center_median()) > -0.002 for s in samples)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.to_mesh(ob.data); bm.free()
    ob.data.shade_smooth()
    n = len(ob.data.polygons); target = budget[ob.name.split('_',1)[0]]
    if n > target:
        mod = ob.modifiers.new('dec', 'DECIMATE'); mod.decimate_type = 'COLLAPSE'; mod.use_collapse_triangulate = True
        lo, hi_r = 0.0, 1.0
        for _ in range(18):
            mid = (lo+hi_r)/2; mod.ratio = mid
            dg = bpy.context.evaluated_depsgraph_get(); cnt = len(ob.evaluated_get(dg).data.loop_triangles) if False else None
            me = ob.evaluated_get(dg).to_mesh(); me.calc_loop_triangles(); cnt = len(me.loop_triangles); ob.evaluated_get(dg).to_mesh_clear()
            if cnt > target: hi_r = mid
            else: lo = mid
        mod.ratio = lo
        bpy.ops.object.modifier_apply(modifier='dec')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris(); bpy.ops.object.mode_set(mode='OBJECT')
    # normals + shade from the untouched high-poly part
    dt = ob.modifiers.new('dt', 'DATA_TRANSFER'); dt.object = hi
    dt.use_loop_data = True; dt.data_types_loops = {'CUSTOM_NORMAL'}; dt.loop_mapping = 'POLYINTERP_NEAREST'
    if ob.data.color_attributes:
        ca = ob.data.color_attributes[0]
        if ca.domain == 'CORNER': dt.data_types_loops = {'CUSTOM_NORMAL', 'COLOR_CORNER'}
        else: dt.use_vert_data = True; dt.data_types_verts = {'COLOR_VERTEX'}; dt.vert_mapping = 'POLYINTERP_NEAREST'
    bpy.ops.object.modifier_apply(modifier='dt')
    tris = len(ob.data.polygons); total += tris
    print(f"PART {ob.name:16s} hi {len(hi.data.polygons):6d} -> {tris:5d} (target {target})")
    lows.append(ob)
print('TOTAL', total)
for o in bpy.data.objects: o.select_set(o in lows)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True, export_normals=True,
    export_vertex_color='ACTIVE', export_texcoords=True, export_yup=True, export_materials='EXPORT')
print('EXPORTED', out)
