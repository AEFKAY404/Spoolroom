// OrcaWasm (OrcaSlicer 2.4.2, one-slicer-api 0.7.0) PoC — slices one STL with an SV06-like config in Node.
import { readFileSync, writeFileSync } from 'node:fs'
const { loadModule, initSession, projectSetObjectsOnce, projectSliceOnce, projectGetAssetOnce } = await import(`${process.env.ORCA_REPO ?? '../OrcaWasm'}/scripts/lib/engine-harness.mjs`)
const [, , model, out, tx = '100', ty = '100'] = process.argv
const CONFIG = {
  bed_size_x: 220, bed_size_y: 220, printable_height: 250,
  nozzle_diameter: 0.4, layer_height: 0.2, initial_layer_print_height: 0.2,
  wall_loops: 2, top_shell_layers: 4, bottom_shell_layers: 4,
  sparse_infill_density: 20, sparse_infill_pattern: 'grid',
  filament_type: 'PLA', nozzle_temperature: 210, nozzle_temperature_initial_layer: 210,
  curr_bed_type: 'Textured PEI Plate', textured_plate_temp: 60, textured_plate_temp_initial_layer: 60, filament_density: 1.24, filament_diameter: 1.75,
}
const t0 = performance.now()
const mod = await loadModule('dist', 'slicer-mt')
const tLoad = performance.now()
const session = mod._oneslicer_session_create()
try {
  initSession(mod, session, JSON.stringify(CONFIG))
  const bytes = new Uint8Array(readFileSync(model))
  projectSetObjectsOnce(mod, session, bytes, {
    schemaVersion: '0.7.0', plates: [{ id: 'plate-0', index: 0 }],
    meshes: [{ id: 'mesh', format: 'stl', dataRange: { offset: 0, length: bytes.length } }],
    objects: [{ id: 'obj', meshId: 'mesh' }],
    instances: [{ id: 'inst', objectId: 'obj', plateId: 'plate-0', transform: { matrix: [1,0,0,+tx, 0,1,0,+ty, 0,0,1,0, 0,0,0,1] } }],
    modifierVolumes: [],
  })
  const t1 = performance.now()
  const r = projectSliceOnce(mod, session, { schemaVersion: '0.7.0', plateSelection: 'all', includeGcode: true, includeStatistics: true })
  const t2 = performance.now()
  const asset = r.plateResults[0].assets.find((a) => a.kind === 'gcode')
  const gcode = projectGetAssetOnce(mod, session, asset.id)
  writeFileSync(out, gcode)
  console.log(JSON.stringify({ ms: { load: Math.round(tLoad - t0), slice: Math.round(t2 - t1), total: Math.round(performance.now() - t0) }, bytes: gcode.length, statistics: r.plateResults[0].statistics ?? null }))
} finally { mod._oneslicer_session_destroy(session) }
process.exit(0)
