// Check every version source before writing any file. No git tag or publication.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const current = JSON.parse(readFileSync('package.json')).version;
const next = process.argv[2] ?? current;
assert.match(next,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const sources = [
  ['package.json', /^(  "version": ")([^"]+)"/m, 1],
  ['package-lock.json', /^(  |      )"version": "([^"]+)"/gm, 2],
  ['src-tauri/tauri.conf.json', /^(  "version": ")([^"]+)"/m, 1],
  ['src-tauri/Cargo.toml', /^(version = ")([^"]+)"/m, 1],
  ['src-tauri/Cargo.lock', /^(name = "stlwarehouse-build-render"\r?\nversion = ")([^"]+)"/m, 1],
];
const pending = sources.map(([path, pattern, expected]) => {
  let count = 0;
  const data = readFileSync(path, 'utf8');
  if (path === 'package-lock.json') assert.equal(JSON.parse(data).packages[''].version, current);
  const replacement = data.replace(pattern, (match, _, version) => {
    if (count >= expected) return match;
    assert.equal(version, current, path + ' differs from package.json');
    count++;
    return match.replace('"' + version + '"', '"' + next + '"');
  });
  assert.equal(count,expected,path);
  return [path,replacement];
});
if (current !== next) for (const [path, data] of pending) writeFileSync(path,data);
console.log('Studio version',next);
