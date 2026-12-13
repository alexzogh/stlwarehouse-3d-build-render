import { unzipSync, strFromU8 } from 'fflate';

const packages = new WeakMap();

export function notePackage(object, bytes) {
  const extras = [];
  let budget = 16 * 1024 * 1024,
    partial = false;
  const docs = unzipSync(bytes, {
    filter: (e) => {
      if (!e.name.toLowerCase().endsWith('.model')) {
        if (!e.name.endsWith('/') && !/\.rels$|\[Content_Types\]\.xml$/i.test(e.name)) extras.push(e.name);
        return false;
      }
      budget -= e.originalSize;
      if (budget < 0) partial = true;
      return budget >= 0;
    },
  });
  let meshes = 0,
    painted = 0,
    components = 0,
    paint = 0,
    filament = 0;
  object.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      if (o.geometry.attributes.color) painted++;
    }
  });
  for (const bytes of Object.values(docs)) {
    const xml = strFromU8(bytes);
    for (const _ of xml.matchAll(/<component\b/gi)) components++;
    for (const _ of xml.matchAll(/\bpaint_color\s*=/gi)) paint++;
    for (const _ of xml.matchAll(/filament|extruder/gi)) filament++;
  }
  const report =
    meshes +
    ' meshes · ' +
    painted +
    ' colored · ' +
    components +
    ' components · ' +
    paint +
    ' vendor paint entries · ' +
    filament +
    ' filament references' +
    (partial ? ' (partial XML scan)' : '') +
    '\nAdditional package files: ' +
    (extras.slice(0, 10).join(', ') || 'none') +
    '\nStandard export flattens components and omits vendor settings, proprietary paint and filament mappings. Save the original package to preserve them without edits.';
  object.userData.packageReport = report;
  packages.set(object, bytes);
  return object;
}
export function installCompatibility({ saveBytes }, { section, action, selected }) {
  const panel = section(['print', 'build'], '3MF compatibility');
  action(
    panel,
    'Inspect imported package',
    () => selected().userData.packageReport || 'No imported 3MF metadata on this selection',
  );
  action(panel, 'Save original 3MF without edits', async () => {
    const bytes = packages.get(selected());
    if (!bytes) throw Error('Reopen the original 3MF to copy the vendor package');
    if (await saveBytes(bytes, 'original.3mf')) return 'Original package copied without scene edits';
  });
}
