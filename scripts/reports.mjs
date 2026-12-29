// Rapport local de maintenance. Seuls des compteurs anonymes transitent sur le réseau.
import { readFile } from 'node:fs/promises';
import { catalog, clipRef } from '../src/catalog.js';
import { levelReasons } from '../public/js/catalog.js';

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
      ...row, ...track, themes: [],
    });
    found.get(ref).themes.push(theme.name);
  }
}
// Les avis sur la difficulté sont comptés à part (« hard-2 » : trop dur, alors que le morceau était au niveau 2).
// Seuls ceux donnés au niveau actuel comptent encore.
const isLevel = (reason) => levelReasons.includes(reason.split('-')[0]);
const sum = (reasons) => Object.values(reasons).reduce((a, b) => a + b, 0);
const rowsFound = [...found.values()].map((row) => ({ ...row, reasons: Object.fromEntries(Object.entries(row.reasons).filter(([r]) => !isLevel(r))) }));
const actifs = rowsFound.map((row) => ({ ...row, total: sum(row.reasons) })).filter((row) => row.total).sort((a, b) => b.total - a.total);
const aReclasser = [...found.values()].map(({ reasons, videoId, title, artist, level, themes }) => {
  const [hard, easy] = levelReasons.map((r) => reasons[`${r}-${level}`] || 0);
  const propose = Math.min(3, Math.max(1, level + Math.sign(hard - easy)));
  return { videoId, title, artist, themes, level, hard, easy, propose };
}).filter((row) => row.hard || row.easy).sort((a, b) => Math.abs(b.hard - b.easy) - Math.abs(a.hard - a.easy));
console.log(JSON.stringify({ actifs, aReclasser, anciennesVersions: rows.size - found.size }, null, 2));
