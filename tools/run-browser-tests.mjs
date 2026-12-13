// Run all puppeteer browser tests sequentially against the vite preview server
// (http://localhost:4174). Each test launches its own headless Chrome.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

const tests = [
  'tools/roadmap-browser-test.mjs',
  'tools/studio-browser-test.mjs',
  'tools/smoke-test.mjs',
  'tools/sidebar-features-test.mjs',
  'tools/features20-test.mjs',
  'tools/cut-test.mjs',
  'tools/densify-test.mjs',
  'tools/hollow-test.mjs',
  'tools/inflate-test.mjs',
  'tools/nesting-test.mjs',
  'tools/parametric-box-test.mjs',
  'tools/supports-test.mjs',
  'tools/speed-test.mjs',
  'tools/intelligent-browser-test.mjs',
];

const PER_TEST_MS = 240000; // 4 min per browser test
let failed = 0;
for (const t of tests) {
  const abs = path.join(root, t);
  const r = spawnSync(process.execPath, [abs], { cwd: root, encoding: 'utf8', timeout: PER_TEST_MS });
  const ok = r.status === 0;
  if (!ok) failed++;
  const tail = (r.stdout || '').trim().split('\n').slice(-2).join(' | ');
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${t}${ok ? '' : `  (exit ${r.status})`}`);
  if (!ok) {
    console.log('  stdout tail:', tail);
    console.log('  stderr tail:', (r.stderr || '').trim().split('\n').slice(-6).join('\n           '));
  }
}

console.log(`\n${'='.repeat(50)}`);
console.log(`browser tests: ${tests.length - failed}/${tests.length} passed`);
if (failed > 0) { console.error('BROWSER TESTS FAILED'); process.exit(1); }
console.log('BROWSER TESTS OK');