// Kill a disposable queue worker after its first persisted output. Feed the
// restarted worker the same metadata with missing or silently changed files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { prepareBatch } from '../src/lib/batch.js';

const folder = process.argv[2];
if (folder) {
  const state = join(folder, 'queue.json');
  const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: () => (existsSync(state) ? readFileSync(state, 'utf8') : null),
      setItem: (_, value) => writeFileSync(state, value),
    },
  });
  globalThis.window = {
    __TAURI_INTERNALS__: {
      transformCallback() {},
      invoke(cmd, { path, job, model, status, proof }) {
        if (cmd === 'queue_load') return JSON.parse(localStorage.getItem() || '[]');
        if (cmd === 'queue_start') return localStorage.setItem('', JSON.stringify([job]));
        if (cmd === 'queue_record') {
          const [saved] = JSON.parse(localStorage.getItem());
          saved.items[model] = status;
          saved.proofs[model] = proof;
          return localStorage.setItem('', JSON.stringify([saved]));
        }
        assert.equal(cmd, 'file_digest');
        return hash(path);
      },
    },
  };
  const models = ['one', 'two'].map((name) => ({ path: join(folder, name), name, size: 3, modifiedMs: 1 }));
  const job = await prepareBatch(folder, models, ['screenshot'], process.argv[3], ['test']);
  if (process.argv[3] === 'new') {
    await job.record(models[0], 'done', {
      input: hash(models[0].path),
      outputs: [{ path: join(folder, 'image'), hash: hash(join(folder, 'image')) }],
    });
    process.kill(process.pid, 'SIGKILL');
  } else console.log(job.models.map((m) => m.name).join(','));
} else {
  const dir = mkdtempSync(join(tmpdir(), 'studio-restart-'));
  try {
    const run = (mode) =>
      spawnSync(process.execPath, [fileURLToPath(import.meta.url), dir, mode], { encoding: 'utf8' });
    const change = (file, text) => writeFileSync(join(dir, file), text);
    change('one', 'abc');
    change('two', 'xyz');
    change('image', 'png');
    const stopped = run('new');
    assert.notEqual(stopped.status, 0);
    assert.equal(stopped.stderr, '');
    const pending = () => {
      const child = run('resume');
      assert.equal(child.status, 0, child.stderr);
      return child.stdout.trim();
    };
    assert.equal(pending(), 'two');
    change('one', 'def');
    assert.equal(pending(), 'one,two');
    change('one', 'abc');
    run('new');
    change('image', 'bad');
    assert.equal(pending(), 'one,two');
    run('new');
    rmSync(join(dir, 'image'));
    assert.equal(pending(), 'one,two');
    console.log(
      'Restarted after worker termination, verified changed inputs and damaged or missing output recovery',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
