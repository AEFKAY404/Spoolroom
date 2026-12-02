/* eslint-disable @typescript-eslint/no-require-imports -- standalone CommonJS PoC script, run with plain node */
const { CuraWASM } = require('cura-wasm');
const { resolveDefinition } = require('cura-wasm-definitions');
const fs = require('fs');
(async () => {
  const [, , model, out] = process.argv;
  const slicer = new CuraWASM({
    definition: resolveDefinition('creality_ender3'), // 220x220 bed, closest built-in to an SV06
    overrides: [
      { key: 'machine_width', value: 220 }, { key: 'machine_depth', value: 220 }, { key: 'machine_height', value: 250 },
      { key: 'machine_nozzle_size', value: 0.4 },
      { key: 'layer_height', value: 0.2 }, { key: 'layer_height_0', value: 0.2 },
      { key: 'infill_sparse_density', value: 20 }, { key: 'infill_pattern', value: 'grid' }, { key: 'infill_line_distance', value: 4.0 },
      { key: 'material_print_temperature_layer_0', value: 210 }, { key: 'material_initial_print_temperature', value: 210 }, { key: 'material_final_print_temperature', value: 210 }, { key: 'material_bed_temperature_layer_0', value: 60 },
      { key: 'material_print_temperature', value: 210 }, { key: 'material_bed_temperature', value: 60 },
      { key: 'adhesion_type', value: 'skirt' }, { key: 'support_enable', value: false },
    ],
    transfer: true, verbose: false,
  });
  const stl = new Uint8Array(fs.readFileSync(model)).buffer;
  let last = 0; slicer.on('progress', p => { last = p; });
  const t0 = Date.now();
  try {
    const { gcode, metadata } = await slicer.slice(stl, 'stl');
    const ms = Date.now() - t0;
    fs.writeFileSync(out, Buffer.from(gcode));
    console.log(JSON.stringify({ ms, bytes: gcode.byteLength, metadata }));
  } catch (e) { console.log(JSON.stringify({ error: String(e), stack: e && e.stack, lastProgress: last, ms: Date.now() - t0 })); }
  process.exit(0);
})();
