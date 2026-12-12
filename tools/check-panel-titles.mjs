// One-off: verify batch-2 panel <h2> titles match PANEL_MAP keys in help.js.
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ids = ['panel-align', 'panel-mirror', 'panel-array', 'panel-explode', 'panel-section-cap',
  'panel-heightmap', 'panel-fits', 'panel-auto-orient', 'panel-raft'];
for (const id of ids) {
  const re = new RegExp(`id="${id}"[\\s\\S]{0,300}?<h2>([\\s\\S]*?)</h2>`);
  const m = html.match(re);
  console.log(`${id} => ${m ? JSON.stringify(m[1].trim()) : 'NOT FOUND'}`);
}
// Display + Camera panels (Render section) — count h2 occurrences (PANEL_MAP
// matches by text, so duplicates would attach dots to every match).
for (const title of ['Display', 'Camera', 'Align & distribute', 'Mirror', 'Array',
  'Exploded view', 'Capped section', 'Heightmap terrain', 'Fits calculator',
  'Auto-orient', 'Raft & brim']) {
  // HTML may encode '&' as '&amp;'; textContent resolves it, PANEL_MAP matches
  // the resolved text. Check both spellings.
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const raw = (html.match(new RegExp(`<h2>${esc(title)}</h2>`, 'g')) || []).length;
  const ent = (html.match(new RegExp(`<h2>${esc(title.replace(/&/g, '&amp;'))}</h2>`, 'g')) || []).length;
  console.log(`h2 "${title}" count: raw=${raw} entity=${ent}`);
}