// Fonctions de texte partagées entre le navigateur et le serveur.

export const VIDEO_ID = /^[\w-]{11}$/;

/** Extrait les vidéos et playlists d'un texte collé (un ou plusieurs liens). */
export function parseLinks(text) {
  const out = [];
  const seen = new Set();
  const add = (item) => {
    const key = item.videoId || item.playlistId;
    if (!seen.has(key)) { seen.add(key); out.push(item); }
  };
  for (const word of String(text).split(/[\s,<>"]+/)) {
    if (!/youtu\.?be/i.test(word)) continue;
    let url;
    try { url = new URL(/^https?:/i.test(word) ? word : `https://${word}`); } catch { continue; }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    if (!['youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) continue;
    const parts = url.pathname.split('/').filter(Boolean);
    let id = url.searchParams.get('v');
    if (!id && host === 'youtu.be') id = parts[0];
    if (!id && ['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
    const list = url.searchParams.get('list');
    if (id && VIDEO_ID.test(id)) {
      add({ videoId: id, start: parseTime(url.searchParams.get('t') || url.searchParams.get('start')) });
    } else if (list && /^[\w-]{10,64}$/.test(list)) {
      add({ playlistId: list });
    }
  }
  return out;
}

/** « 1:23 », « 83 », « 1m23s » → secondes. */
export function parseTime(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (!s) return 0;
  if (s.includes(':')) return s.split(':').reduce((acc, p) => acc * 60 + (parseInt(p, 10) || 0), 0);
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const NOISE = /official|officiel|clip|video|vidéo|audio|lyric|paroles|visuali[sz]er|\bhd\b|\bhq\b|\b4k\b|remaster|\bmv\b|\bm\/v\b|\blive\b|version|explicit|prod\b|歌ってみた|歌いました|\bcover\b/i;

/** Devine artiste et titre à partir du titre de la vidéo et du nom de la chaîne. */
export function guessTrack(videoTitle, channel = '') {
  const owner = String(channel).replace(/\s+-\s+Topic$/i, '').replace(/VEVO$/i, '').replace(/\s+(official|officiel)$/i, '').trim();
  let text = String(videoTitle)
    .replace(/[([{【「『][^)\]}】」』]*[)\]}】」』]/g, (m) => {
      // Un crochet qui ne contient que l'artiste ou une mention technique ne fait pas partie du titre.
      const inside = normalize(m);
      return NOISE.test(m) || (inside && inside === normalize(owner)) ? ' ' : m;
    })
    .replace(/歌ってみた|歌いました/g, ' ')
    .replace(/\s[|•]\s.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const strip = (s) => s
    .replace(/\s+(official|officiel)?\s*(music\s+)?(video|audio|clip|lyrics)(\s+(officiel|official))?$/i, '')
    .replace(/^["“”«»'\s]+|["“”«»'\s]+$/g, '')
    .trim();
  const m = text.match(/^(.+?)\s+[-–—]\s+(.+)$/) || text.match(/^(.+?):\s+(.+)$/);
  if (!m) return { artist: owner, title: strip(text) || text };
  let [, artist, title] = m;
  // « Titre - Artiste » : la chaîne permet de repérer l'ordre inversé.
  if (owner && normalize(strip(title)) === normalize(owner)) [artist, title] = [title, artist];
  return { artist: strip(artist), title: strip(title) || title };
}

export function normalize(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`.]/g, '')
    .replace(/&|\+/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

// Sons du français et de l'anglais écrits de plusieurs façons, dans l'ordre d'application.
const SOUNDS = [
  [/s?ch|sh/g, '$'], [/ph/g, 'f'], [/x/g, 'ks'], [/c(?=[eiy])/g, 's'], [/qu(?=[aeiouy])|ck|c|q/g, 'k'], [/z/g, 's'],
  [/eau|au/g, 'o'], [/ou|oo/g, 'u'], [/[ae][iy]/g, 'e'], [/y/g, 'i'], [/h/g, ''], [/(.)\1+/g, '$1'],
];
/** Écriture simplifiée « à l'oreille » : « Winx » et « Winks » donnent la même. Le texte est déjà normalisé et sans espace. */
const byEar = (text) => SOUNDS.reduce((s, [from, to]) => s.replace(from, to), text);
/** Même son que la réponse. Les mots très courts se ressemblent trop : il faut au moins 5 lettres une fois simplifié. */
function soundsLike(guess, target) {
  const key = byEar(target);
  return key.length >= 5 && distance(byEar(guess), key, 1) <= (key.length >= 9 ? 1 : 0);
}

const SMALL = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'l', 'un', 'une', 'and', 'et']);

function targets(value, kind) {
  const raw = String(value ?? '');
  const base = raw.replace(/[([{][^)\]}]*[)\]}]/g, ' ').replace(/\b(feat|ft|featuring)\b.*$/i, ' ');
  const list = [raw, base];
  // « unravel / アンラベル » : plusieurs réponses acceptées.
  if (kind === 'title') list.push(...base.split(/\s\/\s/));
  if (kind === 'artist') {
    list.push(...raw.replace(/[()[\]]/g, ' ').split(/,|&|\+|\/|;|\s(?:x|et|and|feat\.?|ft\.?|featuring|avec)\s/i));
  }
  const out = new Set();
  for (const item of list) {
    const words = normalize(item).split(' ').filter(Boolean);
    const useful = words.filter((w) => !SMALL.has(w));
    const kept = useful.length ? useful : words;
    if (kept.length) out.add(kept.join(' '));
  }
  return [...out];
}

/** 'exact' si la proposition contient la bonne réponse (fautes tolérées), 'close' si elle s'en approche, sinon null. */
export function matchAnswer(guess, expected, kind = 'title', tolerance = 'normal', aliases = '') {
  const all = normalize(guess).split(' ').filter(Boolean);
  const useful = all.filter((w) => !SMALL.has(w));
  const words = useful.length ? useful : all;
  if (!words.length) return null;
  let best = null;
  const options = [expected, ...aliases.split(/[;\n]/).filter(Boolean)];
  for (const target of options.flatMap((option) => targets(option, kind))) {
    const joined = target.replace(/ /g, '');
    const n = target.split(' ').length;
    const normal = joined.length <= 3 ? 0 : joined.length <= 6 ? 1 : Math.floor(joined.length * 0.2);
    const allowed = tolerance === 'strict' ? 0
      : tolerance === 'loose' && joined.length >= 7 ? Math.floor(joined.length * 0.3) : normal;
    const near = joined.length <= 3 ? 0 : Math.floor(joined.length * 0.4);
    for (let size = Math.max(1, n - 1); size <= n + 1; size++) {
      for (let i = 0; i + size <= words.length; i++) {
        const said = words.slice(i, i + size).join('');
        const d = distance(said, joined, near);
        // La dictée écrit ce qu'elle entend : une autre orthographe du même son compte, sauf en tolérance stricte.
        if (d <= allowed || (tolerance !== 'strict' && soundsLike(said, joined))) return 'exact';
        if (d <= near) best = 'close';
      }
    }
    // Un mot important du titre suffit pour dire « tu y es presque ».
    if (n > 1 && target.split(' ').some((t) => t.length >= 4 && words.some((w) => distance(w, t, 1) <= 1))) best = 'close';
  }
  return best;
}
