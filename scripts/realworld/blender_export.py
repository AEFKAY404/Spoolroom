# Run: blender -b --factory-startup --python blender_export.py -- <out-dir>
# Real Blender STL exports (Blender's own exporter): Suzanne, which has open edges (her eyes)
# and so needs repair, at two subdivision levels; binary and ASCII.
import sys, bpy
out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_monkey_add(size=2.0)
ob = bpy.context.active_object
def export(name, ascii, level):
    for m in list(ob.modifiers): ob.modifiers.remove(m)
    if level:
        mod = ob.modifiers.new("sub", "SUBSURF"); mod.levels = level; mod.render_levels = level
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    # 1 Blender unit -> 20 mm: Suzanne is ~55 mm wide.
    bpy.ops.export_mesh.stl(filepath=f"{out}/{name}", use_selection=True, ascii=ascii, use_mesh_modifiers=True, global_scale=20.0)
export("blender-suzanne-ascii.stl", True, 0)
export("blender-suzanne-subsurf2-binary.stl", False, 2)
