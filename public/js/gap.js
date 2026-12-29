// Lecture des mesures de son envoyées par chaque appareil : fonctions pures, sans affichage.

/** Écart que personne ne remarque en jouant, en ms. */
export const CLOSE = 150;

export const seconds = (ms) => `${(Math.abs(ms) / 1000).toFixed(Math.abs(ms) < 995 ? 2 : 1).replace('.', ',')} s`;

/** La mesure elle-même n'est sûre qu'à quelques centièmes : on n'annonce jamais mieux. */
export const within = (ms) => (Math.abs(ms) < 50 ? 'à moins de 0,05 s près' : `à ${seconds(ms)} près`);

/** Musique entendue par un joueur au moment du buzz, en ms. Null si on ne le sait pas. */
export const listened = (row, buzz) => (row.missing ? null : row.start === null ? 0 : Math.max(0, buzz.after - Math.max(0, row.start)));

/** « toi », « Ana et Bob », « Ana, Bob et toi ». */
export function people(rows, me) {
  const names = rows.filter((r) => r.id !== me).map((r) => r.name);
  if (rows.some((r) => r.id === me)) names.push('toi');
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : names[0] || '';
}

/** Conclusion d'un départ : { ok, text }, ou ok null si les mesures manquent. */
export function verdict({ rows, buzz }, me) {
  const deaf = buzz ? rows.filter((r) => r.id !== buzz.playerId && listened(r, buzz) === 0) : [];
  const who = buzz && (buzz.playerId === me ? 'tu as' : `${buzz.name} a`);
  if (deaf.length) return { ok: false, text: `Quand ${who} buzzé, le son n’était pas encore parti chez ${people(deaf, me)}.` };
  const known = rows.filter((r) => !r.missing && r.start !== null);
  if (!known.length) return { ok: null, text: 'Pas encore de mesure pour ce départ.' };
  const first = Math.min(...known.map((r) => r.start));
  const late = known.filter((r) => r.start - first > CLOSE);
  if (late.length) {
    const worst = Math.max(...late.map((r) => r.start)) - first;
    return { ok: false, text: `Le son est parti jusqu’à ${seconds(worst)} plus tard chez ${people(late, me)}.` };
  }
  const missing = rows.filter((r) => r.missing || r.start === null);
  if (missing.length) return { ok: null, text: `Son mesuré partout sauf chez ${people(missing, me)}.` };
  if (rows.length === 1) return { ok: true, text: `Son parti à l’heure, ${within(first)}.` };
  return { ok: true, text: `Son parti en même temps partout, ${within(Math.max(...known.map((r) => r.start)) - first)}.` };
}

/** Ce qu'on écrit en face de chaque joueur. */
export function detail(row, buzz) {
  if (row.missing) return 'Pas de mesure reçue';
  if (row.start === null) return 'Le son n’était pas encore parti';
  const parts = [`Départ à ${row.start < 0 ? '−' : '+'}${seconds(row.start)}`];
  if (buzz) parts.push(`${seconds(listened(row, buzz))} de musique au buzz`);
  else if (row.drift !== null) parts.push(row.drift < 0 ? `ensuite ${seconds(row.drift)} de retard` : `ensuite ${seconds(row.drift)} d’avance`);
  return parts.join(' · ');
}
