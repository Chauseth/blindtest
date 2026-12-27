import base from './listes-de-base.json' with { type: 'json' };

// Sélections éditoriales issues du catalogue existant, sans dupliquer les fiches.
export function catalogue(base) {
  const groups = new Map(base.map((l) => [l.id, l.tracks]));
  const pick = (id, numbers) => numbers.map((n) => groups.get(id)[n - 1]);
  const films = (...n) => pick('films-series', n);
  const anime = (...n) => pick('disney-dessins-animes', n);
  const dance = (...n) => pick('electro-soiree', n);
  const hits = (year, ...n) => pick('annees-' + year, n);
  // Les ajouts récents indiquent eux-mêmes leurs autres catégories dans « themes » : aucun numéro à tenir à jour.
  const tagged = (id) => base.flatMap((l) => l.tracks.filter((t) => t.themes?.includes(id)));
  const selections = [
    { id: 'generiques', name: 'Génériques de notre enfance', tracks: anime(19,20,21,22,23,24,25,26,27,28,29) },
    { id: 'series', name: 'Séries et petits écrans', tracks: films(8,23,24,25,26,27,28) },
    { id: 'aventure', name: 'Cinéma • Grandes aventures', tracks: films(1,2,3,4,5,6,7,9,10,11,12,13,21,22) },
    { id: 'animation', name: 'Cinéma • Films d’animation', tracks: anime(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,30) },
    { id: 'disco', name: 'Disco et dance des années 90', tracks: [...dance(23,24,25,26,27,28), ...hits(90,3,4,5,6,7,12,13,14,15,16)] },
    { id: 'francais', name: 'Pop française • 4 décennies', tracks: [...hits(80,16,17,18,19,20,22), ...hits(90,22,23,26,27,28,29), ...hits(2000,21,23,24,25,26,28), ...hits(2010,25,26,27,28,29,30)] },
    { id: 'dancefloor', name: 'Tubes de soirée', tracks: [...hits(80,1,2,7,8,9), ...hits(90,1,2,6,12), ...hits(2000,2,3,4,5,11,16,17), ...hits(2010,3,5,6,8,10), ...dance(1,7,15,16)] },
  ];
  return [...base, ...selections].map((l) => ({ ...l, tracks: [...l.tracks, ...tagged(l.id)] }));
}

export const catalog = catalogue(base).map((l) => ({ ...l, id: 'catalog-' + l.id }));
// « levels » compte les morceaux de niveau 1 (incontournable), 2 (connu) et 3 (pointu), sans rien dévoiler d'autre.
export const summary = catalog.map(({ id, name, tracks }) => ({ id, name, count: tracks.length, ready: tracks.length,
  levels: [1, 2, 3].map((n) => tracks.filter((t) => t.level === n).length) }));

// Même référence pour un extrait présent dans plusieurs thèmes. Une correction
// du minutage ou de la vidéo démarre une nouvelle série de compteurs.
export async function clipRef(track) {
  const descriptor = [track.videoId, track.start || 0, track.end || 0, track.revision || 0].join(':');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(descriptor));
  return [...new Uint8Array(hash, 0, 10)].map((n) => n.toString(16).padStart(2, '0')).join('');
}
