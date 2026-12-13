// Run all pure-logic Node unit tests sequentially and report pass/fail.
// These need no browser / preview server.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

const tests = [
  'tools/roadmap-test.mjs',
  'tools/queue-restart-test.mjs',
  'tools/studio-test.mjs',
  'tools/batch2-test.mjs',
  'tools/threads-test.mjs',
  'tools/meshkernel-test.mjs',
  'tools/printability-test.mjs',
  'tools/threemf-export-test.mjs',
  'tools/project-test.mjs',
  'tools/supports-pack-test.mjs',
  'tools/parametric-box-pack-test.mjs',
  'tools/densify-pack-test.mjs',
  'tools/nesting-pack-test.mjs',
  'tools/inflate-pack-test.mjs',
  'tools/intelligent-test.mjs',
];

let failed = 0;
for (const t of tests) {
  const abs = path.join(root, t);
  const r = spawnSync(process.execPath, [abs], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const ok = r.status === 0;
  if (!ok) failed++;
  const tail = (r.stdout || '').trim().split('\n').slice(-2).join(' | ');
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${t}${ok ? '' : `  (exit ${r.status})`}`);
  if (!ok) {
    console.log('  stdout tail:', tail);
    console.log('  stderr tail:', (r.stderr || '').trim().split('\n').slice(-5).join('\n           '));
  }
}

console.log(`\n${'='.repeat(50)}`);
console.log(`unit tests: ${tests.length - failed}/${tests.length} passed`);
if (failed > 0) { console.error('UNIT TESTS FAILED'); process.exit(1); }
console.log('UNIT TESTS OK');