export const isBase = (list) => /^(base|catalog)-/.test(list.id);
export const rules = { classic: 'Classique', race: 'Premier arrivé', sprint: 'Express • 10 s', double: 'Points doubles' };
export const formats = {
  host: ['Animateur', 'Buzze, puis réponds à voix haute. L’animateur juge.'],
  buzz: ['Buzzer automatique', 'Le premier qui buzze répond, au micro ou au clavier.'],
  free: ['Réponses libres', 'Tout le monde écrit en même temps sur son téléphone.'],
};
export const reportReasons = {
  silent: 'Pas de son',
  strange: 'Extrait étrange',
  timing: 'Mauvais timing',
};
