import { readFileSync } from 'node:fs';
const files = [
  'src/style.css', 'src/lib/help.js', 'HELP.md',
  'src/lib/build/supports.js', 'src/lib/build/inflate.js', 'src/lib/build/densify.js',
  'src/lib/build/recommended-cut.js', 'src/lib/build/cutters.js', 'src/lib/build/connectors.js',
  'src/lib/build/modify.js', 'src/lib/build/split.js', 'src/lib/build/boolean.js',
  'src/lib/build/primitives.js', 'src/lib/materials.js', 'src/lib/tauri.js', 'src/lib/threemf.js',
  'src/lib/texture/decimation.js', 'src/lib/texture/subdivision.js', 'src/lib/texture/exporter.js',
  'src/main.js', 'index.html', 'src/lib/viewer.js', 'src/lib/scene.js',
];
for (const f of files) {
  try {
    const c = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    console.log(f.padEnd(45), c.split('\n').length);
  } catch (e) {
    console.log(f.padEnd(45), 'MISSING');
  }
}