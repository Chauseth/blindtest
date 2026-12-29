// Petits souvenirs gardés dans le navigateur.
const read = (key) => { try { return localStorage.getItem(`bt:${key}`); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(`bt:${key}`, value); } catch { /* navigation privée */ } };

export const ownerToken = (code) => read(`owner:${code}`);
export const setOwnerToken = (code, token) => write(`owner:${code}`, token);
export function playerToken(code) {
  let token = read(`me:${code}`);
  if (!token) { token = crypto.randomUUID(); write(`me:${code}`, token); }
  return token;
}
export const nickname = (value) => (value === undefined ? read('name') || '' : write('name', value));
export const lastRoom = (value) => {
  if (value !== undefined) return write('last', JSON.stringify(value));
  try { return JSON.parse(read('last')); } catch { return null; }
};

/** Façon de répondre au buzzer automatique ('voice' ou 'keyboard') et langue de la dictée, propres à chaque appareil. */
export const answerWith = (value) => (value === undefined ? (read('answer') === 'keyboard' ? 'keyboard' : 'voice') : write('answer', value));
export const voiceLang = (value) => (value === undefined ? (read('lang') === 'en-US' ? 'en-US' : 'fr-FR') : write('lang', value));
/** Retard du casque ou de l'enceinte de cet appareil, en ms. */
export const soundDelay = (value) => (value === undefined ? Math.min(600, Math.max(0, Number(read('delay')) || 0)) : write('delay', value));
/** Derniers temps de démarrage du lecteur sur cet appareil, en ms. */
export const warmup = (value) => {
  if (value !== undefined) return write('warmup', JSON.stringify(value));
  try { return JSON.parse(read('warmup')).filter(Number.isFinite).slice(-5); } catch { return []; }
};
export const micChoice = { get: () => read('mic'), set: (id) => write('mic', id) };

const WORDS = [
  ['disco', 'vinyle', 'tempo', 'refrain', 'micro', 'platine', 'guitare', 'synthe', 'tambour', 'karaoke'],
  ['tigre', 'panda', 'renard', 'dauphin', 'hibou', 'koala', 'lama', 'pingouin', 'lynx', 'castor'],
];
export const hasGroup = () => !!read('group');
export function groupCode(value) {
  if (value !== undefined) { write('group', value); return value; }
  let code = read('group');
  if (!code) {
    const n = crypto.getRandomValues(new Uint32Array(3));
    code = `${WORDS[0][n[0] % 10]}-${WORDS[1][n[1] % 10]}-${1000 + (n[2] % 9000)}`;
    write('group', code);
  }
  return code;
}
