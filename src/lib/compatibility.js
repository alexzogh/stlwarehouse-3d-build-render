import { Box3, Vector3 } from 'three';
import { desktopEngine, runEngine } from './engine.js';
import { unzipSync, strFromU8 } from 'fflate';

const packages = new WeakMap();
const fields = ['Title', 'Designer', 'Description', 'Copyright', 'LicenseTerms'];
const core = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';

export function printableMetadata(data) {
  return Object.fromEntries(fields.flatMap(key => {
    const value = data?.[key];
    return typeof value === 'string' && value.trim() && value.length <= 4096 &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value) ? [[key,value]] : [];
  }));
}

// Parse only a bounded preamble. Never splice imported XML into an export.
function readHeader(xml) {
  if (typeof DOMParser === 'undefined') return {};
  const header = xml.slice(0, 65536);
  const end = header.search(/<resources\b/);
  if (end < 0 || /<!DOCTYPE/i.test(header)) return {};
  const root = new DOMParser().parseFromString(header.slice(0,end) + '</model>', 'application/xml').documentElement;
  if (root.localName !== 'model' || root.namespaceURI !== core) return {};
  const values = {};
  for (const node of root.children) {
    const name = node.getAttribute('name');
    if (node.namespaceURI !== core || node.localName !== 'metadata' || !fields.includes(name) ||
        node.children.length || node.getAttribute('preserve') === '0' || node.getAttribute('preserve') === 'false') continue;
    values[name] = name in values ? null : node.textContent;
  }
  return printableMetadata(values);
}

export function exportReview(objects, include) {
  const imported = objects.filter(o => o.userData.packageReport);
  const metadata = include && imported.length === 1 && objects.length === 1 ? printableMetadata(objects[0].userData.document3mf) : {};
  const names = Object.keys(metadata);
  const lines = imported.slice(0, 10).map(o =>
    (o.userData.sceneName || o.name || '3MF').slice(0, 100) + ' — ' + String(o.userData.packageReport).split('\n')[0]);
  if (imported.length > 10) lines.push('Plus ' + (imported.length - 10) + ' more imported packages.');
  const message = [
    objects.length + ' visible objects · ' + imported.length + ' imported packages',
    ...lines,
    names.length ? 'Copying document fields: ' + names.join(', ') : 'No source document fields will be copied.',
    'Standard export flattens components. Vendor settings, proprietary paint, filament mappings and extra files are omitted.',
    'Use Save original 3MF without edits for an unchanged package. Continue standard export?'
  ].join('\n');
  return {metadata, message: imported.length ? message : ''};
}

function parts(object, mm) {
  const rows = [];
  object.updateWorldMatrix(true, true);
  object.traverse(o => {
    if (!o.isMesh || o.userData.isEdgeOverlay) return;
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const size = new Box3().copy(g.boundingBox).applyMatrix4(o.matrixWorld).getSize(new Vector3());
    rows.push((o.name || 'Part '+(rows.length+1)).slice(0,80)+' · '+(g.index || g.attributes.position).count/3+
      ' faces · '+size.multiplyScalar(mm).toArray().map(x=>+x.toFixed(3)).join(' × ')+' mm bounds · '+
      (g.attributes.color?'vertex colors':'material')+(g.attributes.uv?' · UV omitted':''));
  });
  return rows;
}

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
  for (const [path, bytes] of Object.entries(docs)) {
    const xml = strFromU8(bytes);
    if (path.toLowerCase() === '3d/3dmodel.model') object.userData.document3mf = readHeader(xml);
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
    '\nDocument fields: ' + (Object.keys(object.userData.document3mf || {}).join(', ') || 'none detected') +
    '\nAdditional package files: ' +
    (extras.slice(0, 10).join(', ') || 'none') +
    '\nStandard export flattens components and omits vendor settings, proprietary paint and filament mappings. Save the original package to preserve them without edits.';
  object.userData.packageReport = report;
  object.userData.importParts = parts(object, 1);
  packages.set(object, bytes);
  return object;
}
export function installCompatibility({ saveBytes, bedMmPerUnit }, { section, action, selected }) {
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
  if (!panel) return;
  const detail = document.createElement('pre');
  detail.style.cssText='white-space:pre-wrap;overflow:auto;max-height:16rem';
  panel.append(detail);
  action(panel, 'Compare standard export parts', () => {
    const o = selected(), before = o.userData.importParts || [], after = parts(o,bedMmPerUnit());
    detail.textContent = Array.from({length: Math.max(before.length,after.length)}, (_,i) =>
      '#'+(i+1)+' Source  '+(before[i] || 'unavailable')+'\n   Scene  '+(after[i] || 'removed')).join('\n\n');
    return 'By traversal order. Rotated bounds are approximate. Standard export flattens parts and drops vendor data.';
  });
  if (desktopEngine()) {
    panel.insertAdjacentHTML('beforeend',
      '<label>Original package field<select><option>Title</option><option>Description</option><option>Designer</option></select></label>' +
      '<input aria-label="Replacement document text" maxlength="4096" placeholder="Replacement text">' +
      '<small>Changes one field in the imported file. Geometry and slicer files stay as imported. Scene edits are excluded.</small>');
    action(panel, 'Save source copy with field change', async () => {
      const input = packages.get(selected());
      if (!input) throw Error('Reopen the original 3MF to edit its document fields');
      const field = panel.querySelector('select').value;
      const value = panel.querySelector('input').value.trim();
      if (!value) throw Error('Enter the replacement text');
      const {bytes} = await runEngine('annotate-3mf',{files:{input},params:{field,value}});
      if (await saveBytes(bytes, 'annotated.3mf')) return 'Source copy saved with updated ' + field;
    });
    panel.insertAdjacentHTML('beforeend','<label>Original build scale (%)<input type="number" min="0.1" max="100000" step="any" id="source-scale" value="125"></label><label><input type="checkbox" id="bake-source" checked> Scale vertices for slicer compatibility</label>');
    action(panel, 'Save resized vendor 3MF', async () => {
      const input = packages.get(selected());
      if (!input) throw Error('Reopen the original 3MF first');
      const factor = panel.querySelector('#source-scale').valueAsNumber / 100;
      if (!confirm('Scale original parts and placements about the package origin? Scene edits are excluded. Vendor settings and previews stay unchanged. Check plate placement and re-slice before printing.')) return;
      const {bytes} = await runEngine('scale-source-3mf',{files:{input},params:{factor,bake:panel.querySelector('#bake-source').checked}});
      if (await saveBytes(bytes, 'resized.3mf')) return 'Verified scaled geometry and imported colors';
    });
  }
}
