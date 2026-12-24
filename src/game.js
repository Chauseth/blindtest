// Règles du jeu : fonctions pures sur un état JSON, sans réseau ni stockage.
import { VIDEO_ID, matchAnswer } from '../public/js/text.js';

export const TEAM_PRESETS = [
  ['Les Rouges', '#ff6f5e'], ['Les Bleus', '#6fb5ff'], ['Les Jaunes', '#ffc83d'], ['Les Verts', '#62d28c'],
  ['Les Violets', '#b9a0ff'], ['Les Roses', '#ff9fd0'], ['Les Oranges', '#ff9d4f'], ['Les Turquoises', '#4fd8cf'],
];
export const COUNTDOWN = 4000;
export const REVEAL = 9000;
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
} : null);
export const cleanTracks = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_TRACKS).map(cleanTrack).filter(Boolean);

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

export function createGame({ code, ownerToken, mode, sound, tracks, teams, points, duration, race }) {
  const state = {
    code,
    ownerToken,
    mode: mode === 'auto' ? 'auto' : 'host',
    sound: sound === 'phones' ? 'phones' : 'main',
    points: { title: int(points?.title, 0, 100, 1), artist: int(points?.artist, 0, 100, 1) },
    duration: int(duration, 10, 120, 30),
    race: !!race,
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
    found: {},
    answers: {},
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

function pause(state, now) {
  state.play = { pos: position(state, now), at: null };
}

function give(state, player, amount) {
  player.score += amount;
  const team = state.teams[player.teamId];
  if (team) team.score += amount;
}

function goTo(state, idx, now) {
  if (idx < 0) return;
  if (idx >= state.tracks.length) {
    if (state.mode === 'auto') finish(state);
    return;
  }
  state.idx = idx;
  state.started = true;
  state.buzz = null;
  state.blocked = null;
  state.found = {};
  state.answers = {};
  state.broken = [];
  state.left = null;
  const pos = state.tracks[idx].start;
  if (state.mode === 'auto') {
    state.phase = 'playing';
    state.play = { pos, at: now + COUNTDOWN };
    state.endsAt = now + COUNTDOWN + state.duration * 1000;
  } else {
    state.phase = 'ready';
    state.play = { pos, at: null };
  }
}

function reveal(state, now) {
  state.phase = 'reveal';
  state.buzz = null;
  if (state.mode === 'auto') state.endsAt = now + REVEAL;
}

function finish(state) {
  state.phase = 'finished';
  state.play = { pos: 0, at: null };
  state.endsAt = null;
  state.buzz = null;
}

/** Échéance à venir en mode sans animateur. */
export const nextDeadline = (state) => state.endsAt;

export function tick(state, now) {
  if (state.endsAt === null || now < state.endsAt) return false;
  if (state.phase === 'playing') reveal(state, now);
  else if (state.phase === 'reveal') goTo(state, state.idx + 1, now);
  else state.endsAt = null;
  return true;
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

/** Applique l'action d'un joueur. Renvoie true si l'état a changé. */
export function playerAction(state, player, msg, now, online = []) {
  switch (msg.t) {
    case 'team': {
      if (state.phase !== 'lobby' && player.teamId) return false;
      if (!state.teams[msg.teamId] || player.teamId === msg.teamId) return false;
      player.teamId = msg.teamId;
      return true;
    }
    case 'buzz': {
      if (state.mode !== 'host' || state.phase !== 'playing' || msg.idx !== state.idx) return false;
      const unit = unitOf(state, player);
      if (state.blocked === unit) return false;
      pause(state, now);
      state.phase = 'buzzed';
      state.buzz = { playerId: player.id, name: player.name, teamId: player.teamId };
      note(state, 'buzz', { name: player.name, playerId: player.id });
      return true;
    }
    case 'answer': {
      if (state.mode !== 'auto' || state.phase !== 'playing' || state.left !== null) return false;
      if (msg.idx !== state.idx || now < state.play.at) return false;
      const text = clean(msg.text, 60);
      if (!text) return false;
      const track = state.tracks[state.idx];
      const mine = unitOf(state, player);
      const got = (state.answers[mine] ||= {});
      const near = [];
      const gained = [];
      const late = [];
      for (const kind of ['title', 'artist']) {
        if (got[kind] || !track[kind]) continue;
        const result = matchAnswer(text, track[kind], kind);
        if (result === 'exact') {
          // « Seul le premier marque » : une réponse déjà trouvée ne rapporte plus rien.
          if (state.race && state.found[kind]) { late.push(kind); continue; }
          if (state.race) state.found[kind] = player.name;
          got[kind] = player.name;
          give(state, player, state.points[kind]);
          gained.push(kind);
        } else if (result === 'close' && !(state.race && state.found[kind])) near.push(kind);
      }
      const complete = (u) => ['title', 'artist'].every((k) => !track[k] || (state.race ? state.found : state.answers[u])?.[k]);
      // Bonus : titre et artiste dans la même réponse, puis rapidité pour le premier qui a tout.
      const combo = gained.length === 2;
      if (combo) give(state, player, 1);
      let first = false;
      if (!state.race && gained.length && complete(mine) && !state.found.first) {
        state.found.first = player.name;
        give(state, player, 1);
        first = true;
      }
      const points = gained.reduce((n, k) => n + state.points[k], 0) + combo + first;
      player.reply = { id: (player.reply?.id || 0) + 1, text, gained, late, near, points, combo, first };
      const units = new Set(Object.values(state.players).filter((p) => online.includes(p.id)).map((p) => unitOf(state, p)));
      if (gained.length && [...units].every(complete)) reveal(state, now);
      return true;
    }
    case 'broken': {
      if (state.mode !== 'auto' || state.sound !== 'phones') return false;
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

/** Sans animateur, chaque joueur peut lancer, mettre en pause, reprendre et passer à la suite après la réponse. */
export function mayControl(state, { owner, player }, msg) {
  if (owner) return true;
  if (!player || state.mode !== 'auto') return false;
  return ['start', 'play', 'pause'].includes(msg.t) || (msg.t === 'next' && state.phase === 'reveal');
}

/** Applique une commande de l'animateur (ou du créateur en mode sans animateur). */
export function ownerAction(state, msg, now, online = []) {
  const player = state.players[msg.playerId];
  const team = state.teams[msg.teamId];
  const auto = state.mode === 'auto';
  switch (msg.t) {
    case 'start':
      if (state.phase !== 'lobby' && state.phase !== 'finished') return false;
      if (auto && !state.tracks.length) return false;
      if (state.phase === 'finished') resetScores(state);
      if (!state.tracks.length) state.phase = 'ready';
      else goTo(state, 0, now);
      return true;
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
      if (auto) {
        if (state.left === null || state.phase !== 'playing') return false;
        state.play.at = now;
        state.endsAt = now + state.left;
        state.left = null;
        return true;
      }
      if (!state.tracks[state.idx] || !['ready', 'playing', 'reveal'].includes(state.phase)) return false;
      if (state.phase === 'ready') state.phase = 'playing';
      if (state.play.at === null) state.play.at = now;
      return true;
    case 'pause':
      if (state.play.at === null) return false;
      if (auto) {
        if (state.phase !== 'playing' || now < state.play.at) return false;
        state.left = Math.max(1000, state.endsAt - now);
        state.endsAt = null;
      }
      pause(state, now);
      return true;
    case 'seek':
      if (auto || !state.tracks[state.idx]) return false;
      state.play = { pos: Math.max(0, Number(msg.pos) || 0), at: state.play.at === null ? null : now };
      return true;
    case 'next':
      if (state.phase === 'lobby' || state.phase === 'finished') return false;
      goTo(state, state.idx + 1, now);
      return true;
    case 'goto':
      if (auto || state.phase === 'lobby' || state.phase === 'finished' || !state.tracks[msg.idx]) return false;
      goTo(state, msg.idx, now);
      return true;
    case 'reveal':
      if (!['ready', 'playing', 'buzzed'].includes(state.phase) || !state.tracks[state.idx]) return false;
      if (auto && state.left !== null) { state.left = null; state.play.at = now; }
      reveal(state, now);
      return true;
    case 'broken':
      if (!auto || state.sound !== 'main' || state.phase !== 'playing' || msg.idx !== state.idx) return false;
      skipBroken(state, now);
      return true;
    case 'judge': {
      const buzzer = state.phase === 'buzzed' && state.players[state.buzz.playerId];
      if (!buzzer) return false;
      const name = buzzer.name;
      if (msg.ok) {
        const parts = ['title', 'artist'].filter((k) => msg.parts?.includes(k) && !state.found[k]);
        const amount = int(msg.points, 0, 1000, 0);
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
      state.play.at = now;
      state.phase = 'playing';
      const track = state.tracks[state.idx];
      if (msg.ok && (msg.done || ['title', 'artist'].every((k) => !track?.[k] || state.found[k]))) reveal(state, now);
      return true;
    }
    case 'cancelBuzz':
      if (state.phase !== 'buzzed') return false;
      state.buzz = null;
      state.phase = 'playing';
      state.play.at = now;
      return true;
    case 'score': {
      const delta = int(msg.delta, -1000, 1000, 0);
      if (team) team.score += delta;
      else if (player) give(state, player, delta);
      else return false;
      return true;
    }
    case 'move':
      if (!player) return false;
      player.teamId = team ? team.id : null;
      return true;
    case 'kick':
      if (!player) return false;
      if (state.buzz?.playerId === player.id) { state.buzz = null; state.phase = 'playing'; state.play.at = now; }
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
      state.sound = msg.sound === 'phones' ? 'phones' : 'main';
      return true;
    case 'addTracks': {
      if (auto) return false;
      const added = cleanTracks(msg.tracks).slice(0, MAX_TRACKS - state.tracks.length);
      if (!added.length) return false;
      state.tracks.push(...added);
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

/**
 * Ce qu'un appareil a le droit de voir. Le titre n'est envoyé qu'à l'animateur
 * ou après la révélation, et l'identifiant YouTube qu'aux appareils qui jouent le son.
 */
export function view(state, { role, owner = false, playerId = null }, online = []) {
  const host = state.mode === 'host' && role === 'host';
  const track = state.tracks[state.idx] || null;
  const revealed = state.phase === 'reveal';
  const hears = host
    || (role === 'player' && state.sound === 'phones')
    || (role === 'tv' && owner && state.mode === 'auto' && state.sound === 'main');
  const me = state.players[playerId];
  const mine = me && unitOf(state, me);
  return {
    code: state.code,
    mode: state.mode,
    sound: state.sound,
    points: state.points,
    duration: state.duration,
    race: !!state.race,
    phase: state.phase,
    idx: state.idx,
    total: state.tracks.length,
    play: hears && track && state.phase !== 'finished' ? { ...state.play, videoId: track.videoId } : null,
    startsAt: state.mode === 'auto' && state.phase === 'playing' ? state.play.at : null,
    endsAt: state.endsAt,
    paused: state.left !== null || (state.phase === 'playing' && state.play.at === null),
    left: state.left,
    track: track && (host || revealed) ? track : null,
    tracks: host ? state.tracks : null,
    players: Object.values(state.players).map(({ id, name, teamId, score }) => ({ id, name, teamId, score, online: online.includes(id) })),
    teams: Object.values(state.teams),
    buzz: state.buzz,
    blocked: state.blocked,
    found: state.found,
    // Ce qu'il y a à trouver : certains morceaux n'ont qu'un titre, comme les musiques de films.
    asks: track ? { title: !!track.title, artist: !!track.artist } : null,
    answered: revealed || state.phase === 'playing' ? Object.fromEntries(Object.entries(state.answers).map(([u, a]) => [u, { title: !!a.title, artist: !!a.artist }])) : {},
    last: state.last,
    owner,
    me: me ? { id: me.id, name: me.name, teamId: me.teamId, unit: mine, blocked: state.blocked === mine, reply: me.reply || null, got: state.answers[mine] || {} } : null,
  };
}
