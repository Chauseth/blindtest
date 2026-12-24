// Rapport local de maintenance. Seuls des compteurs anonymes transitent sur le réseau.
import { readFile } from 'node:fs/promises';
import { catalog, clipRef } from '../src/catalog.js';

async function reports() {
  if (process.argv[2]) return JSON.parse(await readFile(process.argv[2], 'utf8'));
  const res = await fetch('https://blindtest.chauseth.workers.dev/api/catalog/reports', { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw Error('Lecture impossible (' + res.status + ')');
  return res.json();
}

const rows = new Map((await reports()).map((row) => [row.ref, row]));
const found = new Map();
for (const theme of catalog) {
  for (const track of theme.tracks) {
    const ref = await clipRef(track);
    const row = rows.get(ref);
    if (!row) continue;
    if (!found.has(ref)) found.set(ref, {
      ...row, total: row.main + row.phones, ...track, themes: [],
    });
    found.get(ref).themes.push(theme.name);
  }
}
const current = [...found.values()].sort((a,b) => b.total - a.total);
console.log(JSON.stringify({ actifs: current, anciennesVersions: rows.size - found.size }, null, 2));
