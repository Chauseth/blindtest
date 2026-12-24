export const isBase = (list) => /^(base|catalog)-/.test(list.id);
export const rules = { classic: 'Classique', race: 'Premier arrivé', sprint: 'Express • 10 s', double: 'Points doubles' };
export const reportReasons = {
  silent: 'Pas de son',
  strange: 'Extrait étrange',
  timing: 'Mauvais timing',
};
