export const isBase = (list) => /^(base|catalog)-/.test(list.id);
export const rules = { classic: 'Classique', race: 'Premier arrivé', sprint: 'Express • 10 s', double: 'Points doubles' };
// Chaque morceau du catalogue a un niveau : 1 incontournable, 2 connu, 3 pointu.
export const difficulties = {
  easy: ['Facile', 'Que des incontournables.', [1]],
  normal: ['Normal', 'Des incontournables et des morceaux connus, sans les plus pointus.', [1, 2]],
  hard: ['Difficile', 'Sans les incontournables, avec des morceaux pointus.', [2, 3]],
  all: ['Tout', 'Tout le catalogue, des incontournables aux plus pointus.', [1, 2, 3]],
};
/** Nom du niveau d'un morceau, affiché pendant qu'il passe. */
export const levelNames = [, 'Facile', 'Normal', 'Difficile'];
/** Les listes du groupe ne sont pas classées : leurs morceaux passent à toutes les difficultés. */
export const suits = (track, difficulty) => !track.level || !difficulties[difficulty] || difficulties[difficulty][2].includes(track.level);
export const formats = {
  host: ['Animateur', 'Buzze, puis réponds à voix haute. L’animateur juge.'],
  buzz: ['Buzzer automatique', 'Le premier qui buzze répond, au micro ou au clavier.'],
  free: ['Réponses libres', 'Tout le monde écrit en même temps sur son téléphone.'],
};
export const reportReasons = {
  silent: 'Pas de son',
  strange: 'Extrait étrange',
  timing: 'Mauvais timing',
  hard: 'Trop dur',
  easy: 'Trop facile',
};
/** Ces motifs jugent le classement du morceau, pas la qualité de l'extrait. */
export const levelReasons = ['hard', 'easy'];
