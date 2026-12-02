// Classic worker: runs the OrcaWasm engine off the main thread (pthreads need cross-origin isolation).
importScripts('/poc/dist/slicer-mt.js');
const enc = (s) => new TextEncoder().encode(s);
self.onmessage = async ({ data: { stl, config, tx, ty } }) => {
  try {
    const t0 = performance.now();
    const m = await OrcaModule({ locateFile: (f) => '/poc/dist/' + f, mainScriptUrlOrBlob: '/poc/dist/slicer-mt.js' });
    const tLoad = performance.now();
    const put = (b) => { const p = m._malloc(b.length); m.HEAPU8.set(b, p); return p; };
    const err = (s) => { const p = m._oneslicer_last_error(s); return p ? m.UTF8ToString(p) : '?'; };
    const out = (s, fn, ...args) => {
      const pp = m._malloc(4), lp = m._malloc(4);
      const rc = m[fn](s, ...args, pp, lp); if (rc) throw new Error(fn + ' ' + rc + ' ' + err(s));
      const ptr = m.getValue(pp, 'i32'), len = m.getValue(lp, 'i32');
      const r = m.HEAPU8.slice(ptr, ptr + len); m._oneslicer_free(ptr); m._free(pp); m._free(lp); return r;
    };
    const s = m._oneslicer_session_create();
    const c = enc(JSON.stringify(config)); let p = put(c);
    if (m._oneslicer_init(s, p, c.length)) throw new Error('init ' + err(s)); m._free(p);
    const manifest = enc(JSON.stringify({ schemaVersion: '0.7.0', plates: [{ id: 'plate-0', index: 0 }],
      meshes: [{ id: 'mesh', format: 'stl', dataRange: { offset: 0, length: stl.length } }], objects: [{ id: 'obj', meshId: 'mesh' }],
      instances: [{ id: 'inst', objectId: 'obj', plateId: 'plate-0', transform: { matrix: [1,0,0,tx, 0,1,0,ty, 0,0,1,0, 0,0,0,1] } }], modifierVolumes: [] }));
    const bp = put(stl), mp = put(manifest);
    if (m._oneslicer_project_set_objects(s, bp, stl.length, mp, manifest.length)) throw new Error('set_objects ' + err(s));
    m._free(bp); m._free(mp);
    const t1 = performance.now();
    const req = enc(JSON.stringify({ schemaVersion: '0.7.0', plateSelection: 'all', includeGcode: true, includeStatistics: true })); p = put(req);
    const res = JSON.parse(new TextDecoder().decode(out(s, '_oneslicer_project_slice', p, req.length))); m._free(p);
    const t2 = performance.now();
    const id = enc(res.plateResults[0].assets.find((a) => a.kind === 'gcode').id); p = put(id);
    const gcode = out(s, '_oneslicer_project_get_asset', p, id.length); m._free(p);
    m._oneslicer_session_destroy(s);
    self.postMessage({ ok: true, bytes: gcode.length, gcode: new TextDecoder().decode(gcode), ms: { load: tLoad - t0, slice: t2 - t1, total: performance.now() - t0 }, heapMB: m.HEAPU8.length / 1048576 });
  } catch (e) { self.postMessage({ ok: false, error: String(e && e.stack || e) }); }
};
