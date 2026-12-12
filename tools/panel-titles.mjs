// Print panel titles with line numbers for a quick structural overview.
import { readFileSync } from 'node:fs';
const lines = readFileSync('index.html', 'utf8').split('\n');
lines.forEach((l, i) => {
  const m = l.match(/<h2>([^<]*)<\/h2>/);
  if (m) console.log(`${i + 1}: ${m[1]}`);
});