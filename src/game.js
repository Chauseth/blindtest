// Règles du jeu : fonctions pures sur un état JSON, sans réseau ni stockage.
import { reportReasons } from '../public/js/catalog.js';
import { VIDEO_ID, matchAnswer } from '../public/js/text.js';

export const TEAM_PRESETS = [
  ['Les Rouges', '#ff6f5e'], ['Les Bleus', '#6fb5ff'], ['Les Jaunes', '#ffc83d'], ['Les Verts', '#62d28c'],
  ['Les Violets', '#b9a0ff'], ['Les Roses', '#ff9fd0'], ['Les Oranges', '#ff9d4f'], ['Les Turquoises', '#4fd8cf'],
];
export const COUNTDOWN = 4000;
export const REVEAL = 9000;
// Buzzer automatique : reprise de la musique après une tentative, blocage après une erreur,
// et délai laissé à un joueur déconnecté pour revenir finir sa réponse.
export const RESUME = 2000;
export const BLOCK = 5000;
export const AWAY = 5000;
// Musique sur chaque appareil : avance laissée à un départ pour qu'il soit partout reçu à temps,
// moment où l'on vérifie que tout le monde a chargé l'extrait, et attente maximale des retardataires.
export const LEAD = 500;
export const GATE = 800;
export const PATIENCE = 5000;
const MAX_PLAYERS = 40;
const MAX_TRACKS = 300;

export const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const int = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
export const cleanTrack = (t) => (t && VIDEO_ID.test(t.videoId) ? {
  videoId: t.videoId,
  title: clean(t.title, 120),
  artist: clean(t.artist, 120),
  start: int(t.start, 0, 36000, 0),
  ...(int(t.end, 0, 36000, 0) > int(t.start, 0, 36000, 0) ? { end: int(t.end, 0, 36000, 0) } : {}),
  ...(t.titleAliases ? { titleAliases: clean(t.titleAliases, 120) } : {}),
  ...(t.artistAliases ? { artistAliases: clean(t.artistAliases, 120) } : {}),
} : null);
export const cleanTracks = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_TRACKS).map(cleanTrack).filter(Boolean);

/**
 * D'où sort la musique : 'phones' (chaque appareil), 'main' (l'écran commun, ou l'appareil de l'animateur)
 * ou 'tv' (un écran télé, pendant que l'animateur pilote depuis son téléphone).
 * Sans animateur, l'écran commun est déjà une télé : 'tv' y revient à 'main'.
 */
const soundOf = (mode, sound) => (sound === 'phones' || (sound === 'tv' && mode !== 'auto') ? sound : 'main');

/** La musique sort-elle d'un écran télé, qu'il faut donc avoir connecté ? */
export const onScreen = (state) => state.sound === (state.mode === 'auto' ? 'main' : 'tv');

const uid = () => crypto.randomUUID().slice(0, 8);

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Tire les morceaux d'une partie en piochant à tour de rôle dans chaque liste, pour que
 * chacune compte autant. Les morceaux déjà joués ne reviennent que s'il n'y en a plus d'autres.
 */
export function draw(lists, count, played = []) {
  const taken = new Set();
  const out = [];
  const old = new Set(played);
  for (const fresh of [true, false]) {
    const piles = shuffle(lists.map((list) => shuffle(list.filter((t) => old.has(t.videoId) !== fresh))));
    while (out.length < count && piles.some((p) => p.length)) {
      for (const pile of piles) {
        let track = pile.pop();
        while (track && taken.has(track.videoId)) track = pile.pop();
        if (track && out.length < count) { taken.add(track.videoId); out.push(track); }
      }
    }
  }
  return shuffle(out);
}

// Les manches gardent le même salon et le même classement. Priorité aux
// thèmes les plus contraints quand plusieurs listes partagent des vidéos.
export function drawRounds(lists, rounds, played = []) {
  const used = new Set();
  const picks = [];
  const order = rounds.map((r, i) => i).sort((a, b) =>
    (lists[a].length - rounds[a].count) - (lists[b].length - rounds[b].count));
  for (const i of order) {
    picks[i] = draw([lists[i].filter((t) => !used.has(t.videoId))], rounds[i].count, played);
    for (const t of picks[i]) used.add(t.videoId);
  }
  const tracks = [];
  const plan = [];
  for (const [i, batch] of picks.entries()) {
    if (!batch.length) continue;
    plan.push({ ...rounds[i], start: tracks.length, count: batch.length });
    tracks.push(...batch);
  }
  return { tracks, plan };
}

const currentRound = (state) => state.plan?.findLast((r) => state.idx >= r.start);
const multiplier = (state) => currentRound(state)?.rule === 'double' ? 2 : 1;

/** Façon de jouer le morceau en cours : 'host' (animateur), 'buzz' (buzzer automatique) ou 'free' (réponses libres). */
export const formatOf = (state) => state.mode !== 'auto' ? 'host'
  : (currentRound(state)?.answer || state.answer) === 'buzz' ? 'buzz' : 'free';

export function createGame({ code, ownerToken, mode, answer, answerTime, sound, tracks, teams, points, duration, race, tolerance, plan, themes, setup, secretQueue }) {
  const state = {
    code,
    ownerToken,
    mode: mode === 'auto' ? 'auto' : 'host',
    sound: soundOf(mode, sound),
    volume: 90,
    points: { title: int(points?.title, 0, 100, 1), artist: int(points?.artist, 0, 100, 1) },
    duration: int(duration, 10, 120, 30),
    answer: answer === 'buzz' ? 'buzz' : 'free',
    answerTime: int(answerTime, 5, 30, 15),
    race: !!race && answer !== 'buzz',
    tolerance: ['strict', 'loose'].includes(tolerance) ? tolerance : 'normal',
    plan: plan || [],
    themes: (themes || []).map((name) => clean(name, 60)).filter(Boolean),
    themeIds: setup && !setup.rounds ? setup.ids : [],
    setup: setup || null,
    secretQueue: !!secretQueue,
    phase: 'lobby',
    tracks: cleanTracks(tracks),
    started: false,
    idx: -1,
    play: { pos: 0, at: null },
    endsAt: null,
    left: null,
    players: {},
    teams: {},
    buzz: null,
    blocked: null,
    blockedUntil: null,
    found: {},
    answers: {},
    tries: [],
    paid: [],
    skips: [],
    broken: [],
    last: null,
  };
  for (let i = 0; i < int(teams, 0, 8, 0); i++) addTeam(state);
  return state;
}

function addTeam(state) {
  const used = new Set(Object.values(state.teams).map((t) => t.color));
  const preset = TEAM_PRESETS.find(([, color]) => !used.has(color));
  if (!preset) return;
  const id = uid();
  state.teams[id] = { id, name: preset[0], color: preset[1], score: 0 };
}

/** L'équipe du joueur, ou lui-même s'il joue seul. */
export const unitOf = (state, player) => (player.teamId && state.teams[player.teamId] ? `t:${player.teamId}` : `p:${player.id}`);

function note(state, kind, data = {}) {
  state.last = { id: (state.last?.id || 0) + 1, kind, ...data };
}

const position = (state, now) => state.play.pos + (state.play.at === null ? 0 : Math.max(0, now - state.play.at) / 1000);

/** Heure d'un départ immédiat : un peu plus tard quand le signal doit d'abord atteindre tous les appareils. */
const soon = (state, now) => now + (state.sound === 'phones' ? LEAD : 0);

function pause(state, now) {
  release(state);
  state.play = { pos: position(state, now), at: null };
}

function give(state, player, amount) {
  player.score += amount;
  const team = state.teams[player.teamId];
  if (team) team.score += amount;
}

const unblock = (state) => { state.blocked = null; state.blockedUntil = null; };

/** Relance la musique là où le buzz l'a coupée : le temps de réponse n'est jamais décompté. */
function resume(state, now) {
  const { left, hold } = state.buzz;
  state.buzz = null;
  state.phase = 'playing';
  if (hold) {
    state.left = left;
    state.play.at = null;
    state.endsAt = null;
  } else {
    state.play.at = now + RESUME;
    state.endsAt = state.play.at + left;
  }
}

/** Mauvaise réponse ou temps écoulé. Une seule équipe est bloquée à la fois, et jamais s'il n'y en a pas d'autre. */
function miss(state, kind, now, online) {
  const { playerId, name, teamId, hold } = state.buzz;
  const player = state.players[playerId];
  const unit = player && unitOf(state, player);
  const others = Object.values(state.players).some((p) => online.includes(p.id) && canPlay(state, p) && unitOf(state, p) !== unit);
  resume(state, now);
  unblock(state);
  if (unit && others && !hold) {
    state.blocked = unit;
    state.blockedUntil = state.play.at + BLOCK;
  }
  note(state, kind, { playerId, name, teamId, idx: state.idx, at: now });
}

/** Réponse au buzzer automatique : une seule proposition par buzz, corrigée puis annoncée à tous. */
function answerBuzz(state, player, raw, now, online) {
  const text = clean(raw, 120);
  if (!text) return false;
  const track = state.tracks[state.idx];
  const { ok, near } = check(state, text, unitOf(state, player));
  const { gained, points } = score(state, record(state, player, text, ok));
  player.reply = { id: (player.reply?.id || 0) + 1, text, gained, near, points };
  if (!gained.length) {
    miss(state, 'wrong', now, online);
    return true;
  }
  const { playerId, name, teamId, hold } = state.buzz;
  const complete = ['title', 'artist'].every((k) => !track[k] || state.found[k]);
  resume(state, now);
  unblock(state);
  note(state, complete ? 'right' : 'partial', { playerId, name, teamId, points, parts: gained, idx: state.idx, at: now });
  if (complete) {
    state.left = null;
    state.play.at = now;
    reveal(state, now);
    if (hold) suspend(state, now);
  }
  return true;
}

const KINDS = ['title', 'artist'];

/** Correction automatique : ce qui est juste, et ce qui s'en approche parmi ce qu'il reste à trouver. */
function check(state, text, unit) {
  const track = state.tracks[state.idx];
  const result = (k) => track[k] && matchAnswer(text, track[k], k, state.tolerance, track[k + 'Aliases']);
  return {
    ok: KINDS.filter((k) => result(k) === 'exact'),
    near: KINDS.filter((k) => !state.answers[unit]?.[k] && !(exclusive(state) && state.found[k]) && result(k) === 'close'),
  };
}

/** Une information trouvée l'est-elle pour tout le monde ? Oui au buzzer et quand seul le premier marque. */
const exclusive = (state) => formatOf(state) === 'buzz' || !!state.race;

/** Garde la réponse dans l'ordre d'arrivée : c'est ce qui permet de la contester et de refaire les comptes. */
function record(state, player, text, ok) {
  const entry = { playerId: player.id, name: player.name, teamId: player.teamId, unit: unitOf(state, player), text, ok };
  // Un morceau commencé avant cette évolution n'a pas de journal complet : ses points ne peuvent pas être refaits.
  if (!state.paid) return entry;
  const wrong = state.tries.filter((t) => t.playerId === player.id && !t.ok.length);
  if (wrong.length >= 10) state.tries.splice(state.tries.indexOf(wrong[0]), 1);
  state.tries.push(entry);
  return entry;
}

/** Compte une réponse selon ce qui a déjà été trouvé avant elle. */
function score(state, entry) {
  const track = state.tracks[state.idx];
  const got = (state.answers[entry.unit] ||= {});
  const shared = exclusive(state);
  const gained = [];
  const late = [];
  for (const kind of KINDS) {
    if (!entry.ok.includes(kind) || got[kind]) continue;
    // « Seul le premier marque » : une réponse déjà trouvée ne rapporte plus rien.
    if (shared && state.found[kind]) { late.push(kind); continue; }
    if (shared) state.found[kind] = entry.name;
    got[kind] = entry.name;
    gained.push(kind);
  }
  // Bonus : titre et artiste dans la même réponse, puis rapidité pour le premier qui a tout.
  const combo = gained.length === 2;
  const first = !shared && gained.length > 0 && !state.found.first && KINDS.every((k) => !track[k] || got[k]);
  if (first) state.found.first = entry.name;
  const points = (gained.reduce((n, k) => n + state.points[k], 0) + combo + first) * multiplier(state);
  entry.points = points;
  pay(state, entry, points);
  if (points) state.paid?.push({ playerId: entry.playerId, teamId: entry.teamId, points });
  return { gained, late, combo, first, points };
}

function pay(state, { playerId, teamId }, points) {
  if (state.players[playerId]) state.players[playerId].score += points;
  if (state.teams[teamId]) state.teams[teamId].score += points;
}

/** Après une correction, refait les comptes du morceau comme si le jeu avait jugé ainsi dès le départ. */
function recount(state) {
  for (const p of state.paid) pay(state, p, -p.points);
  state.paid = [];
  state.found = {};
  state.answers = {};
  for (const entry of state.tries) score(state, entry);
}

function goTo(state, idx, now) {
  if (idx < 0) return;
  if (idx >= state.tracks.length) {
    if (state.mode === 'auto') finish(state);
    return;
  }
  state.idx = idx;
  state.passage = crypto.randomUUID();
  state.reports = {};
  state.endsAt = null;
  state.started = true;
  state.buzz = null;
  unblock(state);
  state.found = {};
  state.answers = {};
  state.claims = {};
  state.tries = [];
  state.paid = [];
  state.skips = [];
  // Le résultat du morceau précédent ne doit pas réapparaître, même si une nouvelle partie reprend au même numéro.
  if (state.last?.at) state.last = { id: state.last.id };
  for (const p of Object.values(state.players)) { delete p.reply; }
  const round = currentRound(state);
  if (round) state.race = round.rule === 'race';
  state.broken = [];
  state.ready = [];
  state.starts = [];
  state.left = null;
  state.stay = false;
  release(state);
  const { start: pos, end } = state.tracks[idx];
  state.clipDuration = Math.min(round?.rule === 'sprint' ? 10 : state.duration, end ? end - pos : Infinity);
  if (state.mode === 'auto') {
    state.phase = 'playing';
    state.play = { pos, at: now + COUNTDOWN };
    state.endsAt = now + COUNTDOWN + state.clipDuration * 1000;
    state.gate = state.sound === 'phones';
  } else {
    state.phase = 'ready';
    state.play = { pos, at: null };
  }
}

function release(state) { state.gate = false; state.waiting = false; }

/** Joueurs connectés dont l'appareil n'a pas encore chargé l'extrait. On n'attend plus celui qui a déjà fait patienter tout le monde. */
const unready = (state, online) => Object.values(state.players)
  .filter((p) => online.includes(p.id) && canPlay(state, p) && !p.slow && !state.ready?.includes(p.id));

function moveStart(state, at) {
  state.endsAt += at - state.play.at;
  state.play.at = at;
}

/** Juste avant le départ : si le son manque encore quelque part, tout le monde attend un peu. */
function checkStart(state, now, online) {
  if (!state.gate || state.phase !== 'playing' || now < state.play.at - GATE) return false;
  const late = unready(state, online);
  // Alarme en retard : la musique est déjà partie, il est trop tard pour attendre.
  if (late.length && !state.waiting && now < state.play.at) {
    state.waiting = true;
    moveStart(state, state.play.at + PATIENCE);
    return true;
  }
  for (const p of late) p.slow = true;
  release(state);
  return true;
}

/** Le dernier appareil attendu est prêt, ou parti : la musique démarre partout. */
export function settleStart(state, now, online) {
  if (!state.waiting || unready(state, online).length) return false;
  if (state.play.at > now + GATE + 200) moveStart(state, now + GATE + 200);
  release(state);
  return true;
}

/** Le départ en cours et ce que chaque appareil en dit. Sert de preuve, jamais à compter les points. */
function currentStart(state) {
  const starts = (state.starts ||= []);
  let start = starts.find((x) => x.at === state.play.at);
  if (!start && state.phase === 'playing' && state.play.at !== null) {
    start = { at: state.play.at, by: {} };
    starts.push(start);
    if (starts.length > 6) starts.splice(1, 1);
  }
  return start;
}

const measure = (v, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(-max, v))) : null);

/**
 * Nouvelles d'un appareil : extrait chargé (« ready »), ou son réellement parti (« heard »).
 * `start` est le retard du premier son sur l'heure prévue, `drift` l'écart mesuré ensuite (en ms, négatif : en retard).
 */
export function soundNews(state, key, msg) {
  if (state.sound !== 'phones' || (key !== 'host' && !state.players[key])) return false;
  if (msg.t === 'ready') {
    if (msg.idx !== state.idx || key === 'host' || !state.ready || state.ready.includes(key)) return false;
    state.ready.push(key);
    delete state.players[key].slow;
    return true;
  }
  const start = msg.at === state.play.at ? currentStart(state) : state.starts?.find((x) => x.at === msg.at);
  if (!start) return false;
  const old = start.by[key];
  const first = measure(msg.start, 600000);
  start.by[key] = {
    // Une page rechargée en plein extrait ne doit pas effacer un départ réussi.
    start: old?.start == null ? first : first === null ? old.start : Math.min(old.start, first),
    drift: measure(msg.drift, 60000) ?? old?.drift ?? null,
  };
  return true;
}

/** Ce que tout le monde peut voir : qui a entendu quoi, et quand. */
function showStarts(state, online) {
  const names = Object.values(state.players).filter((p) => canPlay(state, p));
  return (state.starts || []).map(({ at, by, buzz }, i) => ({
    at, again: i > 0, buzz,
    rows: [...(state.mode === 'host' ? [{ id: 'host', name: 'Animateur' }] : []), ...names]
      .filter((p) => by[p.id] || p.id === 'host' || online.includes(p.id))
      .map((p) => ({ id: p.id, name: p.name, ...(by[p.id] || { missing: true }) })),
  }));
}

function reveal(state, now) {
  release(state);
  state.phase = 'reveal';
  state.buzz = null;
  if (state.blockedUntil) unblock(state);
  state.endsAt = state.mode === 'auto' ? now + REVEAL : null;
  if (state.tracks[state.idx]?.end) {
    pause(state, now);
    state.play.pos = Math.min(state.play.pos, state.tracks[state.idx].end);
  }
}

function finish(state) {
  release(state);
  state.phase = 'finished';
  state.left = null;
  state.stay = false;
  unblock(state);
  state.play = { pos: 0, at: null };
  state.endsAt = null;
  state.buzz = null;
}

/** Échéance à venir en mode sans animateur. */
export const nextDeadline = (state) => {
  const times = [state.endsAt, state.blockedUntil, state.gate ? state.play.at - GATE : null].filter((t) => t != null);
  return times.length ? Math.min(...times) : null;
};

// Une coupure conserve la position, les scores et la réponse éventuellement affichée.
export function suspend(state, now) {
  if (state.blockedUntil) unblock(state);
  if (state.endsAt == null) return false;
  if (formatOf(state) === 'buzz' && state.phase === 'buzzed') {
    // Le joueur garde son temps de réponse ; c'est la musique qui attendra le retour des absents.
    state.buzz.hold = true;
    if (now >= state.endsAt) miss(state, 'timeout', now, []);
    return true;
  }
  if (state.mode === 'auto' && state.phase === 'playing') state.left = Math.max(1000, state.endsAt - Math.max(now, state.play.at));
  pause(state, now);
  state.endsAt = null;
  return true;
}

export function tick(state, now, online = Object.keys(state.players)) {
  const freed = state.blockedUntil != null && now >= state.blockedUntil;
  if (freed) unblock(state);
  const checked = checkStart(state, now, online);
  if (state.endsAt === null || now < state.endsAt) return freed || checked;
  if (state.phase === 'buzzed' && formatOf(state) === 'buzz') miss(state, 'timeout', now, online);
  else if (state.phase === 'playing') reveal(state, now);
  else if (state.phase === 'reveal') goTo(state, state.idx + 1, now);
  else state.endsAt = null;
  return true;
}

/** Le joueur qui répond a perdu sa connexion : on l'attend un peu, puis la partie continue sans lui. */
export function away(state, playerId, now) {
  if (state.phase !== 'buzzed' || formatOf(state) !== 'buzz' || state.buzz.playerId !== playerId || state.buzz.away) return false;
  state.buzz.away = true;
  state.endsAt = Math.min(state.endsAt, now + AWAY);
  return true;
}

/** Retour d'un appareil : le joueur retrouve son temps restant, et la musique n'attend plus personne. */
export function back(state, playerId, everyone) {
  const { buzz } = state;
  if (state.phase !== 'buzzed' || formatOf(state) !== 'buzz') return false;
  const returned = !!buzz.away && buzz.playerId === playerId;
  const released = !!buzz.hold && everyone;
  if (returned) { delete buzz.away; state.endsAt = buzz.until; }
  if (released) delete buzz.hold;
  return returned || released;
}

export function join(state, { name, token }) {
  name = clean(name, 20);
  const known = Object.values(state.players).find((p) => p.token === token);
  if (known) return { player: known };
  if (!name) return { error: 'Choisis un pseudo.' };
  if (Object.values(state.players).some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return { error: 'Ce pseudo est déjà pris dans cette partie.' };
  }
  if (Object.keys(state.players).length >= MAX_PLAYERS) return { error: 'La partie est complète.' };
  const player = { id: uid(), name, token, teamId: null, score: 0 };
  state.players[player.id] = player;
  return { player };
}

// Un retour concerne le passage réellement affiché, même si la même vidéo revient.
function reporter(state, who) {
  if (who.owner) return 'owner';
  if (who.role === 'player' && state.players[who.playerId]) return who.playerId;
  return null;
}

function reportable(state) {
  return !!state.tracks[state.idx] && ['playing', 'buzzed', 'reveal'].includes(state.phase);
}

export function reportTrack(state, who, msg) {
  const author = reporter(state, who);
  if (!author || !reportable(state) || msg.idx !== state.idx || msg.passage !== (state.passage || 'legacy')
      || typeof msg.reason !== 'string' || !Object.hasOwn(reportReasons, msg.reason)) return false;
  const reports = (state.reports ||= {});
  if (reports[author]) return false;
  reports[author] = msg.reason;
  return true;
}

const canPlay = (state, player) => !Object.keys(state.teams).length || !!state.teams[player.teamId];

/** Vote pour passer le morceau : seuls comptent les joueurs connectés, et il en faut plus de la moitié. */
function skipVote(state, online) {
  const voters = Object.values(state.players).filter((p) => online.includes(p.id) && canPlay(state, p));
  const names = voters.filter((p) => state.skips?.includes(p.id)).map((p) => p.name);
  return {
    votes: names.length,
    names,
    needed: Math.floor(voters.length / 2) + 1,
  };
}

/** Affiche la réponse si la majorité est d'accord. À revoir après chaque départ, qui abaisse le nombre de voix nécessaires. */
export function settleSkip(state, now, online) {
  if (state.mode !== 'auto' || state.phase !== 'playing' || state.left !== null) return false;
  const { votes, needed } = skipVote(state, online);
  if (votes < needed) return false;
  note(state, 'skip', { idx: state.idx, at: now });
  state.play.at = Math.min(state.play.at, now);
  reveal(state, now);
  return true;
}

/** Applique l'action d'un joueur. Renvoie true si l'état a changé. */
export function playerAction(state, player, msg, now, online = []) {
  const format = formatOf(state);
  if (format === 'buzz' && msg.t === 'answer') {
    // Le numéro du buzz écarte les doubles envois et les réponses arrivées après coup.
    if (state.phase !== 'buzzed' || msg.idx !== state.idx || state.buzz.playerId !== player.id
        || msg.buzz !== state.buzz.id || now >= state.endsAt) return false;
    return answerBuzz(state, player, msg.text, now, online);
  }
  if (['answer', 'buzz'].includes(msg.t)) {
    if (!canPlay(state, player)) return false;
    if (state.play.at === null || now < state.play.at || (state.endsAt !== null && now >= state.endsAt)) return false;
  }
  switch (msg.t) {
    case 'claim': {
      // N'importe quelle réponse du morceau, une seule fois, et une demande à la fois par joueur.
      if (state.mode !== 'auto' || state.phase !== 'reveal' || msg.idx !== state.idx || !state.paid
          || !Number.isInteger(msg.n) || !state.tries[msg.n] || state.claims[msg.n]
          || Object.values(state.claims).some((c) => c.status === 'pending' && c.playerId === player.id)
          || (state.endsAt && now >= state.endsAt)) return false;
      state.claims[msg.n] = { playerId: player.id, by: player.name, status: 'pending' };
      suspend(state, now);
      return true;
    }
    case 'team': {
      if (state.phase !== 'lobby' && player.teamId) return false;
      if (!Object.hasOwn(state.teams, msg.teamId) || player.teamId === msg.teamId) return false;
      player.teamId = msg.teamId;
      return true;
    }
    case 'buzz': {
      if (format === 'free' || state.phase !== 'playing' || msg.idx !== state.idx) return false;
      const unit = unitOf(state, player);
      if (state.blocked === unit && !(state.blockedUntil && now >= state.blockedUntil)) return false;
      const left = state.endsAt - now;
      const start = state.sound === 'phones' && currentStart(state);
      if (start) start.buzz = { playerId: player.id, name: player.name, after: now - start.at };
      pause(state, now);
      state.endsAt = null;
      state.phase = 'buzzed';
      state.buzz = { playerId: player.id, name: player.name, teamId: player.teamId };
      note(state, 'buzz', { name: player.name, playerId: player.id });
      if (format === 'buzz') {
        const until = now + (state.answerTime || 15) * 1000;
        Object.assign(state.buzz, { id: state.last.id, left, until });
        state.endsAt = until;
      }
      return true;
    }
    case 'answer': {
      if (state.mode !== 'auto' || state.phase !== 'playing' || state.left !== null) return false;
      if (msg.idx !== state.idx || now < state.play.at) return false;
      const text = clean(msg.text, 60);
      if (!text) return false;
      const track = state.tracks[state.idx];
      const { ok, near } = check(state, text, unitOf(state, player));
      const { gained, late, combo, first, points } = score(state, record(state, player, text, ok));
      const complete = (u) => KINDS.every((k) => !track[k] || (state.race ? state.found : state.answers[u])?.[k]);
      player.reply = { id: (player.reply?.id || 0) + 1, text, gained, late, near, points, combo, first, bonus: multiplier(state) };
      const units = new Set(Object.values(state.players).filter((p) => online.includes(p.id) && (!Object.keys(state.teams).length || state.teams[p.teamId])).map((p) => unitOf(state, p)));
      if (gained.length && [...units].every(complete)) reveal(state, now);
      return true;
    }
    case 'skip': {
      if (state.mode !== 'auto' || state.phase !== 'playing' || state.left !== null || msg.idx !== state.idx
          || now >= state.endsAt || !canPlay(state, player)) return false;
      const skips = (state.skips ||= []);
      if (skips.includes(player.id) === !!msg.on) return false;
      if (msg.on) skips.push(player.id);
      else skips.splice(skips.indexOf(player.id), 1);
      settleSkip(state, now, online);
      return true;
    }
    case 'broken': {
      if (state.mode !== 'auto' || state.sound !== 'phones' || state.left !== null) return false;
      if (state.phase !== 'playing' || msg.idx !== state.idx || state.broken.includes(player.id)) return false;
      state.broken.push(player.id);
      if (state.broken.length * 2 >= Math.max(1, online.length)) skipBroken(state, now);
      return true;
    }
  }
  return false;
}

function skipBroken(state, now) {
  note(state, 'broken');
  goTo(state, state.idx + 1, now);
}

export function mayControl(state, { owner }) {
  return !!owner;
}

function scheduleClip(state) {
  const end = state.tracks[state.idx]?.end;
  if (state.mode === 'host' && state.phase === 'playing') {
    state.endsAt = end && state.play.at !== null ? state.play.at + Math.max(0, end - state.play.pos) * 1000 : null;
  }
}

const contested = (state) => Object.entries(state.claims || {}).some(([n, c]) => c.status === 'pending' && state.tries?.[n]);

/** Applique une commande de l'animateur (ou du créateur en mode sans animateur). */
export function ownerAction(state, msg, now, online = []) {
  const player = state.players[msg.playerId];
  const team = state.teams[msg.teamId];
  const auto = state.mode === 'auto';
  switch (msg.t) {
    case 'review': {
      // Le créateur tranche : il fixe ce qui compte dans une réponse, contestée ou non.
      const entry = Number.isInteger(msg.n) && state.tries?.[msg.n];
      if (!auto || !entry || !state.paid || state.phase !== 'reveal' || msg.idx !== state.idx || !Array.isArray(msg.parts)) return false;
      const ok = KINDS.filter((k) => state.tracks[state.idx][k] && msg.parts.includes(k));
      const changed = ok.join() !== entry.ok.join();
      const claim = state.claims[msg.n];
      if (!changed && claim?.status !== 'pending') return false;
      if (changed) {
        entry.ok = ok;
        entry.fixed = true;
        recount(state);
        // Le bandeau « Bonne réponse » pourrait contredire la correction.
        if (state.last?.at) state.last = { id: state.last.id };
      }
      if (claim?.status === 'pending') claim.status = changed ? 'accepted' : 'rejected';
      // Une pause demandée par le créateur tient jusqu'à ce qu'il reprenne.
      if (state.left === null && !state.stay && !contested(state)) state.endsAt = now + REVEAL;
      return true;
    }
    case 'start': {
      if (state.phase !== 'lobby' && state.phase !== 'finished') return false;
      if (auto && !state.tracks.length) return false;
      if (state.phase === 'finished') resetScores(state);
      const teams = Object.keys(state.teams);
      if (teams.length) {
        const players = Object.values(state.players);
        const size = (id) => players.filter((p) => p.teamId === id).length;
        for (const p of players) if (!state.teams[p.teamId]) p.teamId = teams.reduce((a, b) => size(a) <= size(b) ? a : b);
      }
      if (!state.tracks.length) state.phase = 'ready';
      else goTo(state, 0, now);
      return true;
    }
    case 'lobby':
      finish(state);
      resetScores(state);
      state.phase = 'lobby';
      state.idx = -1;
      return true;
    case 'finish':
      finish(state);
      return true;
    case 'play':
      if (auto && state.phase === 'reveal' && state.stay) {
        if (state.play.at !== null || contested(state)) return false;
        state.play.at = soon(state, now);
        return true;
      }
      if (auto && state.phase === 'reveal') {
        if (state.endsAt !== null || contested(state)) return false;
        state.endsAt = now + (state.left ?? REVEAL);
        state.left = null;
        if (!state.tracks[state.idx].end) state.play.at = now;
        return true;
      }
      if (auto) {
        if (state.left === null || state.phase !== 'playing') return false;
        state.play.at = soon(state, now);
        state.endsAt = state.play.at + state.left;
        state.left = null;
        return true;
      }
      if (!state.tracks[state.idx] || !['ready', 'playing', 'reveal'].includes(state.phase)) return false;
      if (state.phase === 'ready') state.phase = 'playing';
      if (state.play.at === null && !(state.phase === 'reveal' && state.tracks[state.idx]?.end)) state.play.at = soon(state, now);
      scheduleClip(state);
      return true;
    case 'pause':
      if (auto && state.phase === 'reveal' && state.stay) {
        if (state.play.at === null) return false;
        pause(state, now);
        return true;
      }
      if (auto && state.phase === 'reveal') {
        if (state.endsAt === null || now >= state.endsAt) return false;
        state.left = Math.max(1000, state.endsAt - now);
        state.endsAt = null;
        pause(state, now);
        return true;
      }
      if (state.play.at === null || (state.endsAt !== null && now >= state.endsAt)) return false;
      if (auto) {
        if (state.phase !== 'playing' || now < state.play.at) return false;
        state.left = Math.max(1000, state.endsAt - now);
        state.endsAt = null;
      }
      pause(state, now);
      scheduleClip(state);
      return true;
    case 'stay':
      // Laisser tourner la vidéo après la réponse, même au-delà de la fin de l'extrait : plus d'échéance, on attend « next ».
      if (!auto || state.phase !== 'reveal' || msg.idx !== state.idx || state.stay || contested(state)
        || (state.endsAt !== null && now >= state.endsAt)) return false;
      state.stay = true;
      state.endsAt = null;
      state.left = null;
      if (state.play.at === null) state.play.at = soon(state, now);
      return true;
    case 'seek':
      if (auto || !state.tracks[state.idx]) return false;
      state.play = { pos: Math.max(0, Number(msg.pos) || 0), at: state.play.at === null ? null : soon(state, now) };
      scheduleClip(state);
      return true;
    case 'next':
      if (state.phase === 'reveal' && contested(state)) return false;
      if (state.phase === 'lobby' || state.phase === 'finished') return false;
      goTo(state, state.idx + 1, now);
      return true;
    case 'goto':
      if (auto || state.phase === 'lobby' || state.phase === 'finished' || !state.tracks[msg.idx]) return false;
      goTo(state, msg.idx, now);
      return true;
    case 'reveal':
      // Sans animateur, la réponse avant l'heure se décide par un vote (voir « skip »).
      if (auto || !['ready', 'playing', 'buzzed'].includes(state.phase) || !state.tracks[state.idx]) return false;
      reveal(state, now);
      return true;
    case 'broken':
      if (!auto || state.sound !== 'main' || state.phase !== 'playing' || msg.idx !== state.idx) return false;
      skipBroken(state, now);
      return true;
    case 'judge': {
      const buzzer = !auto && state.phase === 'buzzed' && state.players[state.buzz.playerId];
      if (!buzzer) return false;
      const name = buzzer.name;
      if (msg.ok) {
        const parts = ['title', 'artist'].filter((k) => msg.parts?.includes(k) && !state.found[k]);
        const amount = int(msg.points, 0, 1000, 0) * multiplier(state);
        for (const k of parts) state.found[k] = name;
        give(state, buzzer, amount);
        state.blocked = null;
        note(state, 'right', { name, playerId: buzzer.id, points: amount, parts });
      } else {
        // Une seule équipe bloquée à la fois : la suivante qui se trompe libère la précédente.
        const unit = unitOf(state, buzzer);
        const others = Object.values(state.players).some((p) => online.includes(p.id) && unitOf(state, p) !== unit);
        state.blocked = others ? unit : null;
        note(state, 'wrong', { name, playerId: buzzer.id });
      }
      state.buzz = null;
      state.play.at = soon(state, now);
      state.phase = 'playing';
      scheduleClip(state);
      const track = state.tracks[state.idx];
      if (msg.ok && (msg.done || ['title', 'artist'].every((k) => !track?.[k] || state.found[k]))) reveal(state, now);
      return true;
    }
    case 'cancelBuzz':
      if (auto || state.phase !== 'buzzed') return false;
      state.buzz = null;
      state.phase = 'playing';
      state.play.at = soon(state, now);
      scheduleClip(state);
      return true;
    case 'score': {
      const delta = int(msg.delta, -1000, 1000, 0);
      if (team) team.score += delta;
      else if (player) give(state, player, delta);
      else return false;
      return true;
    }
    case 'move':
      if (!player || (auto && state.phase !== 'lobby')) return false;
      player.teamId = team ? team.id : null;
      return true;
    case 'kick':
      if (!player) return false;
      if (auto && state.buzz?.playerId === player.id) resume(state, now);
      else if (state.buzz?.playerId === player.id) { state.buzz = null; state.phase = 'playing'; state.play.at = soon(state, now); scheduleClip(state); }
      delete state.players[player.id];
      return true;
    case 'addTeam':
      if (Object.keys(state.teams).length >= TEAM_PRESETS.length) return false;
      addTeam(state);
      return true;
    case 'renameTeam': {
      const name = clean(msg.name, 24);
      if (!team || !name) return false;
      team.name = name;
      return true;
    }
    case 'removeTeam':
      if (!team) return false;
      for (const p of Object.values(state.players)) if (p.teamId === team.id) p.teamId = null;
      delete state.teams[team.id];
      return true;
    case 'draw': {
      const teams = Object.values(state.teams);
      if (!teams.length) return false;
      shuffle(Object.values(state.players)).forEach((p, i) => { p.teamId = teams[i % teams.length].id; });
      return true;
    }
    case 'points':
      state.points = { title: int(msg.title, 0, 100, state.points.title), artist: int(msg.artist, 0, 100, state.points.artist) };
      return true;
    case 'sound':
      state.sound = soundOf(state.mode, msg.sound);
      return true;
    case 'volume':
      state.volume = int(msg.volume, 0, 100, 90);
      return true;
    case 'addTracks': {
      if (auto || state.plan?.length) return false;
      const added = cleanTracks(msg.tracks).slice(0, MAX_TRACKS - state.tracks.length);
      if (!added.length) return false;
      state.tracks.push(...added.map((t) => ({ ...t, added: true })));
      if (state.idx < 0 && state.phase === 'ready') goTo(state, 0, now);
      return true;
    }
    case 'editTrack': {
      const track = !auto && state.tracks[msg.idx];
      if (!track) return false;
      track.title = clean(msg.title, 120);
      track.artist = clean(msg.artist, 120);
      return true;
    }
  }
  return false;
}

function resetScores(state) {
  for (const p of Object.values(state.players)) { p.score = 0; delete p.reply; }
  for (const t of Object.values(state.teams)) t.score = 0;
}

/** Après la révélation, tout le monde voit les réponses du morceau, ce qui a compté et les contestations. */
const showTries = (state) => state.tries.map(({ playerId, name, text, ok, points, fixed }, n) => {
  const claim = state.claims[n];
  return { n, playerId, name, text, ok, points, fixed, claim: claim && { playerId: claim.playerId, by: claim.by, status: claim.status } };
});

/**
 * Ce qu'un appareil a le droit de voir. Le titre n'est envoyé qu'à l'animateur
 * ou après la révélation, et l'identifiant YouTube qu'aux appareils qui jouent le son.
 * `speaker` : cet écran télé est celui qui joue la musique. `screen` : il y en a un de connecté.
 */
export function view(state, { role, owner = false, playerId = null, speaker = false, screen = false }, online = []) {
  const host = state.mode === 'host' && role === 'host' && owner;
  const track = state.tracks[state.idx] || null;
  const revealed = state.phase === 'reveal';
  const format = formatOf(state);
  const upcoming = revealed && state.plan?.find((r) => r.start === state.idx + 1);
  const hears = host
    || (role === 'player' && state.players[playerId] && state.sound === 'phones')
    || (role === 'tv' && speaker && onScreen(state));
  const me = state.players[playerId];
  const mine = me && unitOf(state, me);
  const author = reporter(state, { role, owner, playerId });
  return {
    code: state.code,
    reporting: reportable(state) && author ? {
      passage: state.passage || 'legacy',
      reason: state.reports?.[author],
      reasons: owner ? Object.values(state.reports || {}) : undefined,
    } : undefined,
    mode: state.mode,
    format,
    answerTime: state.answerTime || 15,
    sound: state.sound,
    speaker: role === 'tv' && speaker && onScreen(state),
    screen: onScreen(state) ? screen : undefined,
    volume: state.volume ?? 90,
    points: state.points,
    duration: state.clipDuration || state.duration,
    round: currentRound(state) ? { ...currentRound(state), number: state.plan.indexOf(currentRound(state)) + 1, total: state.plan.length } : null,
    plan: state.phase === 'lobby' ? state.plan : undefined,
    // Entre deux parties, le créateur peut choisir d'autres catégories à partir des réglages actuels.
    setup: owner && ['lobby', 'finished'].includes(state.phase) ? state.setup || undefined : undefined,
    // Hors soirée : les catégories choisies à la création, et celle du morceau en cours.
    themes: track?.added ? [] : state.themes || [],
    theme: track && !track.added ? state.themes?.[state.themeIds?.indexOf(state.sources?.[state.idx])] : undefined,
    // Difficulté du morceau en cours, seulement s'il vient du catalogue.
    level: track && !track.added && state.phase !== 'finished' ? state.levels?.[state.idx] || undefined : undefined,
    upcoming: upcoming ? { ...upcoming, number: state.plan.indexOf(upcoming) + 1 } : undefined,
    tries: revealed && state.mode === 'auto' && state.paid ? showTries(state) : undefined,
    contested: revealed && contested(state),
    race: !!state.race,
    phase: state.phase,
    idx: state.idx,
    total: state.tracks.length,
    play: hears && track && state.phase !== 'finished' ? { ...state.play, videoId: track.videoId } : null,
    // Musique sur chaque appareil : qui n'a pas encore chargé l'extrait, et la preuve de ce que chacun a entendu.
    waiting: state.waiting || (host && state.phase === 'ready' && state.sound === 'phones') ? unready(state, online).map((p) => p.name) : undefined,
    starts: state.sound === 'phones' && ['buzzed', 'reveal'].includes(state.phase) ? showStarts(state, online) : undefined,
    startsAt: state.phase === 'playing' ? state.play.at : null,
    endsAt: state.endsAt,
    paused: state.left !== null || (state.phase === 'playing' && state.play.at === null)
      || (state.mode === 'auto' && revealed && state.endsAt === null && !(state.stay && state.play.at !== null)),
    stay: (revealed && state.stay) || undefined,
    left: state.left,
    // Avec un animateur, l'extrait n'a une durée que si sa fin a été réglée.
    clip: state.mode === 'host' && track?.end ? {
      length: (track.end - (track.start || 0)) * 1000,
      left: state.play.at === null ? Math.max(0, track.end - state.play.pos) * 1000 : null,
    } : undefined,
    track: track && (host || revealed) ? track : null,
    tracks: host ? (state.secretQueue
      ? state.tracks.map((t, i) => i === state.idx ? t : { title: 'Morceau ' + (i + 1) })
      : state.tracks) : null,
    players: Object.values(state.players).map(({ id, name, teamId, score }) => ({ id, name, teamId, score, online: online.includes(id) })),
    teams: Object.values(state.teams),
    buzz: state.buzz,
    blocked: state.blocked,
    blockedUntil: state.blockedUntil ?? null,
    found: state.found,
    skip: state.mode === 'auto' && state.phase === 'playing' ? { ...skipVote(state, online), mine: !!me && !!state.skips?.includes(me.id) } : undefined,
    // Ce qu'il y a à trouver : certains morceaux n'ont qu'un titre, comme les musiques de films.
    asks: track ? { title: !!track.title, artist: !!track.artist } : null,
    answered: revealed || state.phase === 'playing' || format === 'buzz' ? Object.fromEntries(Object.entries(state.answers).map(([u, a]) => [u, { title: !!a.title, artist: !!a.artist }])) : {},
    last: state.last,
    owner,
    me: me ? { id: me.id, name: me.name, teamId: me.teamId, unit: mine, blocked: state.blocked === mine, reply: me.reply || null, got: state.answers[mine] || {} } : null,
  };
}
