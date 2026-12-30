import { DurableObject } from 'cloudflare:workers';
import { away, back, clean, cleanTracks, createGame, draw, drawRounds, suspend, int, join, mayControl, nextDeadline, onScreen, ownerAction, playerAction, reportTrack, settleSkip, settleStart, soundNews, tick, view } from './game.js';

import { catalog, summary, clipRef } from './catalog.js';
import { difficulties, isBase, levelReasons, suits } from '../public/js/catalog.js';

/** Avant la première partie ou entre deux parties. */
const between = (game) => ['lobby', 'finished'].includes(game.phase);
// Le caractère « : » n'est jamais produit par groupKey.
const maintenance = (env) => env.GROUPS.get(env.GROUPS.idFromName('internal:catalog'));
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const ROOM_TTL = 24 * 3600 * 1000;
const MAX_BODY = 200_000;

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error, status = 400) => json({ error }, status);

async function body(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/** Le code de groupe donne accès aux listes : on accepte les variantes d'écriture. */
export const groupKey = (raw) => {
  const key = String(raw ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return key.length >= 6 && key.length <= 60 ? key : null;
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const { method } = request;
    // Seules les pages du site peuvent agir sur l'API.
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) return fail('Origine refusée.', 403);

    if (path[0] === 'catalog' && path[1] === 'reports') {
      if (method !== 'GET') return fail('Lecture seule.', 405);
      return json(await maintenance(env).catalogReports());
    }
    if (path[0] === 'catalog' && method === 'GET') {
      return json(summary);
    }
    if (path[0] === 'rooms' && path.length === 1 && method === 'POST') return createRoom(await body(request), env);

    if (path[0] === 'rooms' && path[1]) {
      const code = path[1].toUpperCase();
      if (!/^[A-Z]{4}$/.test(code)) return fail('Code invalide.', 404);
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      if (path[2] === 'ws') return room.fetch(request);
      const info = await room.info();
      if (info && path[2] === 'themes' && method === 'POST') return changeThemes(await body(request), env, room, info.mode);
      return info ? json(info) : fail('Aucune partie avec ce code.', 404);
    }

    if (path[0] === 'groups' && path[1]) {
      const key = groupKey(path[1]);
      if (!key) return fail('Le code de groupe doit faire au moins 6 caractères.');
      const group = env.GROUPS.get(env.GROUPS.idFromName(key));
      const id = path[3];
      if (path[2] === 'reports') {
        if (method === 'GET' && !id) return json(await group.reports());
        if (method === 'DELETE' && id) {
          return await group.resolveReport(id, Number(url.searchParams.get('version')))
            ? json({ ok: true }) : fail('Ce signalement a changé. Actualise les retours du groupe.', 409);
        }
        return fail('Action indisponible.', 405);
      }
      if (method === 'GET' && !id) return json((await group.lists()).filter((l) => !isBase(l)));
      if (id && isBase({ id })) return fail('Les morceaux du catalogue restent secrets.', 403);
      if (method === 'POST' && id && path[4] === 'move') {
        const data = await body(request);
        return (await group.move(id, data)) ? json({ ok: true }) : fail('Déplacement impossible. Vérifie les doublons, la place ou la version de ta liste.', 409);
      }
      if (id && !/^[\w-]{1,40}$/.test(id)) return fail('Liste invalide.');
      if (method === 'GET') {
        const list = await group.get(id);
        return list ? json(list) : fail('Liste introuvable.', 404);
      }
      if (method === 'PUT' && id) {
        const data = await body(request);
        if (!data) return fail('Liste illisible.');
        if (!Array.isArray(data.tracks) || data.tracks.length > 300) return fail('Maximum de 300 morceaux par liste.');
        const result = await group.save(id, data);
        return result.conflict ? fail('La liste a changé sur un autre appareil.', 409)
          : result.updated ? json(result) : fail('Nombre maximum de listes atteint.');
      }
      if (method === 'DELETE' && id) {
        return await group.remove(id, Number(url.searchParams.get('version'))) ? json({ ok: true }) : fail('La liste a changé. Recharge-la avant de la supprimer.', 409);
      }
    }

    return fail('Introuvable.', 404);
  },
};

/** Rassemble les morceaux des catégories demandées, à la création d'une partie comme avant une revanche. */
async function gather(data, env) {
  if (!data) return { refused: fail('Demande illisible.') };
  const refuse = (error, status) => ({ refused: fail(error, status) });
  const rounds = Array.isArray(data.rounds) ? data.rounds : null;
  if (rounds && (rounds.length < 2 || rounds.length > 10)) return refuse('Choisis de 2 à 10 manches.');
  const asked = rounds ? rounds.map((r) => r?.id) : Array.isArray(data.listIds) ? data.listIds : [data.listId].filter(Boolean);
  const ids = [...new Set(asked.map(String))];
  if (asked.some((id) => typeof id !== 'string') || ids.length > 120 || ids.some((id) => !/^[\w-]{1,40}$/.test(id))) return refuse('Sélection invalide.');
  const key = groupKey(data.group);
  const privateIds = ids.filter((id) => !id.startsWith('catalog-'));
  const found = key && privateIds.length ? await env.GROUPS.get(env.GROUPS.idFromName(key)).many(privateIds) : [];
  if (privateIds.length < ids.length) found.push(...catalog);
  const sources = new Map(found.map((l) => [l.id, l]));
  if (ids.some((id) => !sources.has(id))) return refuse('Une liste a disparu. Recharge la page.', 404);
  const secretQueue = ids.some((id) => isBase({ id }));
  // Une page ouverte avant l'arrivée des difficultés n'en envoie pas : elle garde tout le catalogue.
  const level = (choice) => (Object.hasOwn(difficulties, choice?.difficulty ?? '') ? choice.difficulty : 'all');
  const lists = (rounds ? asked : ids).map((id, i) => sources.get(id).tracks
    .filter((t) => (data.mode !== 'auto' || t.title || t.artist) && suits(t, level(rounds ? rounds[i] : data)))
    .map((t) => ({ ...t, sourceId: id })));
  if (data.mode === 'auto' && !lists.some((l) => l.length)) return refuse('Choisis une liste avec des réponses.');
  const count = int(data.count, 1, 300, 300);
  const config = rounds?.map((r) => {
    const buzz = data.mode === 'auto' && r.answer === 'buzz';
    // Au buzzer, « premier arrivé » n'a pas de sens : seul celui qui a buzzé répond.
    const allowed = data.mode !== 'auto' ? ['double'] : buzz ? ['sprint', 'double'] : ['sprint', 'race', 'double'];
    return {
      name: sources.get(r.id).name, count: int(r.count, 1, 30, 5),
      rule: allowed.includes(r.rule) ? r.rule : 'classic',
      difficulty: level(r),
      ...(data.mode === 'auto' ? { answer: buzz ? 'buzz' : 'free' } : {}),
    };
  });
  return {
    group: key,
    secretQueue,
    themes: rounds ? [] : ids.map((id) => sources.get(id).name),
    setup: { ids: rounds ? asked : ids, count, random: !!data.random || !!rounds, rounds: config || null, ...(rounds ? {} : { difficulty: level(data) }) },
    lists,
  };
}

const EMPTY_ROUND = 'Une manche est vide après retrait des doublons. Change de catégorie ou réduis le nombre de morceaux.';

/** Tire les morceaux selon les réglages, ou renvoie null si une manche reste vide. */
function pick(lists, { count, random, rounds }, played = []) {
  if (!rounds) return { tracks: random ? draw(lists, count, played) : lists.flat(), plan: [] };
  const drawn = drawRounds(lists, rounds, played);
  return drawn.plan.length === rounds.length ? drawn : null;
}

async function createRoom(data, env) {
  const { refused, lists, ...chosen } = await gather(data, env);
  if (refused) return refused;
  const drawn = pick(lists, chosen.setup);
  if (!drawn) return fail(EMPTY_ROUND);
  for (let i = 0; i < 20; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => LETTERS[n % LETTERS.length]).join('');
    const ownerToken = crypto.randomUUID();
    const room = env.ROOMS.get(env.ROOMS.idFromName(code));
    if (await room.create({ ...data, ...chosen, ...drawn, code, ownerToken }, lists)) return json({ code, ownerToken });
  }
  return fail('Impossible de créer la partie, réessaie.', 503);
}

/** Même code, mêmes joueurs, mêmes équipes : seules les catégories changent. */
async function changeThemes(data, env, room, mode) {
  const { refused, ...chosen } = await gather(data && { ...data, mode }, env);
  if (refused) return refused;
  const { error, status } = await room.changeThemes(String(data.owner ?? ''), chosen);
  return error ? fail(error, status) : json({ ok: true });
}

/** Les listes de musiques d'un groupe d'amis. */
export class Group extends DurableObject {
  // Statistiques anonymes du catalogue, indépendantes de la durée de vie de la salle.
  async catalogReports() {
    const rows = await this.ctx.storage.list({ prefix: 'clip:' });
    return [...rows.values()];
  }

  async countIssue(ref, reason, sound) {
    const key = 'clip:' + ref;
    await this.ctx.storage.transaction(async (tx) => {
      const row = await tx.get(key) || { ref, reasons: {}, main: 0, phones: 0 };
      row.reasons[reason] = (row.reasons[reason] || 0) + 1;
      if (sound) row[sound]++;
      await tx.put(key, row);
    });
  }

  async reports() {
    const all = await this.ctx.storage.list({ prefix: 'report:' });
    return [...all.values()].sort((a, b) => b.updated - a.updated);
  }

  // Accessible depuis la salle uniquement. Aucun nom de joueur, code de partie ou texte libre.
  async recordReport(item, reason) {
    return this.ctx.storage.transaction(async (tx) => {
      const entries = await tx.list({ prefix: 'report:' });
      const same = [...entries.values()].find((r) => r.listId === item.listId && r.ref === item.ref
        && r.start === item.start && r.end === item.end);
      if (!same && entries.size >= 150) {
        const oldest = [...entries.values()].sort((a, b) => a.updated - b.updated)[0];
        await tx.delete('report:' + oldest.id);
      }
      const reasons = same?.reasons || {};
      reasons[reason] = (reasons[reason] || 0) + 1;
      const id = same?.id || crypto.randomUUID();
      const updated = Math.max(Date.now(), (same?.updated || 0) + 1);
      await tx.put('report:' + id, { ...item, id, reasons, updated });
    });
  }

  async resolveReport(id, version) {
    return this.ctx.storage.transaction(async (tx) => {
      const key = 'report:' + id;
      if ((await tx.get(key))?.updated !== version) return false;
      return tx.delete(key);
    });
  }

  async lists() {
    const all = await this.ctx.storage.list({ prefix: 'list:' });
    return [...all.values()]
      .map(({ id, name, tracks, updated }) => ({ id, name, updated, count: tracks.length, ready: tracks.filter((t) => t.title || t.artist).length }))
      .sort((a, b) => b.updated - a.updated);
  }

  async get(id) { return (await this.ctx.storage.get(`list:${id}`)) || null; }

  async many(ids) { return (await Promise.all(ids.map((id) => this.get(id)))).filter(Boolean); }

  async save(id, data) {
    return this.ctx.storage.transaction(async (tx) => {
      const key = 'list:' + id;
      const prev = await tx.get(key);
      if ((prev?.updated ?? null) !== (data.version ?? null)) return { conflict: true };
      if (!prev && (await tx.list({ prefix: 'list:' })).size >= 100) return {};
      const updated = Math.max(Date.now(), (prev?.updated || 0) + 1);
      await tx.put(key, { id, name: clean(data.name, 60) || 'Sans nom', tracks: cleanTracks(data.tracks), updated });
      return { ok: true, updated };
    });
  }

  async move(id, data) {
    if (typeof data?.to !== 'string' || isBase({ id: data.to }) || data.to === id || !Array.isArray(data.ids)) return false;
    return this.ctx.storage.transaction(async (tx) => {
      const from = await tx.get('list:' + id);
      const to = await tx.get('list:' + data.to);
      if (!from || !to || from.updated !== data.version) return false;
      const moved = from.tracks.filter((t) => data.ids.includes(t.videoId));
      if (!moved.length || moved.length + to.tracks.length > 300 || to.tracks.some((t) => data.ids.includes(t.videoId))) return false;
      to.tracks.push(...moved);
      from.tracks = from.tracks.filter((t) => !data.ids.includes(t.videoId));
      for (const list of [from, to]) {
        list.updated = Math.max(Date.now(), list.updated + 1);
        await tx.put('list:' + list.id, list);
      }
      return true;
    });
  }

  async remove(id, version) {
    return this.ctx.storage.transaction(async (tx) => {
      if ((await tx.get('list:' + id))?.updated !== version) return false;
      return tx.delete('list:' + id);
    });
  }
}

/** Une partie : l'état est enregistré à chaque action, donc il survit aux coupures. */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => { this.game = (await ctx.storage.get('game')) || null; });
  }

  async create(options, lists) {
    if (this.game) return false;
    this.game = createGame(options);
    // Garder les références des listes hors des pistes diffusées aux navigateurs.
    this.game.reportGroup = options.group;
    this.setTracks(options.tracks);
    await this.savePool(lists, options.setup);
    await this.save();
    return true;
  }

  /** Entre deux parties, le créateur choisit d'autres catégories. Les morceaux déjà joués restent écartés tant qu'il y en a d'autres. */
  async changeThemes(ownerToken, { group, secretQueue, themes, setup, lists }) {
    if (!this.game || ownerToken !== this.game.ownerToken) return { error: 'Seul le créateur peut changer les catégories.', status: 403 };
    const busy = { error: 'Termine d’abord la partie en cours.', status: 409 };
    if (!between(this.game)) return busy;
    const before = this.game.started ? this.game.tracks.map((t) => t.videoId) : [];
    const played = [...new Set([...(await this.ctx.storage.get('pool'))?.played || [], ...before])];
    const drawn = pick(lists, setup, played);
    if (!drawn) return { error: EMPTY_ROUND, status: 400 };
    if (!drawn.tracks.length) return { error: 'Choisis au moins une catégorie.', status: 400 };
    // La partie a pu être lancée pendant la lecture du stockage.
    if (!between(this.game)) return busy;
    Object.assign(this.game, { themes, setup, secretQueue, reportGroup: group, plan: drawn.plan, themeIds: setup.rounds ? [] : setup.ids, started: false });
    this.setTracks(drawn.tracks);
    this.broadcast();
    await this.savePool(lists, setup, played);
    await this.save();
    return {};
  }

  setTracks(tracks) {
    this.game.tracks = cleanTracks(tracks);
    this.game.sources = tracks.slice(0, this.game.tracks.length).map((t) => t.sourceId);
    this.game.levels = tracks.slice(0, this.game.tracks.length).map((t) => t.level || null);
  }

  /** Les listes complètes servent aux parties suivantes. Une clé par liste, à cause de la taille maximale d'une valeur. */
  async savePool(lists, { count, random, rounds }, played = []) {
    for (const key of (await this.ctx.storage.list({ prefix: 'pool:' })).keys()) await this.ctx.storage.delete(key);
    await this.ctx.storage.put('pool', { size: lists.length, count, random, rounds, played });
    // Une liste jouée dans l'ordre n'est jamais retirée au sort : inutile de la garder en double.
    if (!random) return;
    for (let i = 0; i < lists.length; i++) await this.ctx.storage.put(`pool:${i}`, lists[i]);
  }

  /** Avant de rejouer : on tire d'autres morceaux que ceux des parties précédentes. */
  async redraw() {
    const pool = await this.ctx.storage.get('pool');
    // Les parties créées avant cette évolution n'ont pas de champ « random », mais n'ont une réserve que si elles sont mélangées.
    if (!pool || pool.random === false) return;
    const lists = [...(await this.ctx.storage.list({ prefix: 'pool:' })).values()];
    const played = [...new Set([...pool.played, ...this.game.tracks.map((t) => t.videoId)])];
    const known = new Set(lists.flat().map((t) => t.videoId));
    // Tout a été joué : on repart de zéro, sans oublier ce qui vient d'autres catégories.
    const left = [...known].filter((id) => !played.includes(id)).length;
    if (pool.rounds) {
      const { tracks, plan } = drawRounds(lists, pool.rounds, played);
      if (plan.length === pool.rounds.length) Object.assign(this.game, { tracks, plan });
    } else this.game.tracks = draw(lists, pool.count, played);
    if (this.game.tracks.some((t) => t.sourceId)) {
      this.game.sources = this.game.tracks.map((t) => t.sourceId);
      this.game.levels = this.game.tracks.map((t) => t.level || null);
      this.game.tracks = cleanTracks(this.game.tracks);
    }
    await this.ctx.storage.put('pool', { ...pool, played: left ? played : played.filter((id) => !known.has(id)) });
  }

  async info() { return this.game && { code: this.game.code, mode: this.game.mode, phase: this.game.phase }; }

  async save() {
    this.game.expires = Date.now() + ROOM_TTL;
    await this.ctx.storage.put('game', this.game);
    await this.ctx.storage.setAlarm(nextDeadline(this.game) ?? this.game.expires);
  }

  async alarm() {
    if (!this.game) return;
    const deadline = nextDeadline(this.game);
    // Une ancienne alarme déjà en file peut arriver juste après une pause.
    if (Date.now() < (deadline ?? this.game.expires ?? 0)) {
      await this.ctx.storage.setAlarm(deadline ?? this.game.expires);
      return;
    }
    if (deadline === null) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'expired');
      this.game = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    // Plus personne de connecté : on fige la partie au lieu de dérouler la liste dans le vide.
    if (!this.online().length) {
      suspend(this.game, Date.now());
      await this.save();
      this.broadcast();
      return;
    }
    tick(this.game, Math.max(Date.now(), deadline), this.online());
    settleSkip(this.game, Date.now(), this.online());
    await this.save();
    this.broadcast();
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return fail('WebSocket attendu.', 426);
    const { 0: client, 1: server } = new WebSocketPair();
    if (!this.game) {
      server.accept();
      server.close(4004, 'missing');
      return new Response(null, { status: 101, webSocket: client });
    }
    const params = new URL(request.url).searchParams;
    const owner = params.get('owner') === this.game.ownerToken;
    const role = ['host', 'player', 'tv'].includes(params.get('role')) ? params.get('role') : 'player';
    if (role === 'host' && !owner) {
      server.accept();
      server.close(4003, 'forbidden');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server);
    const token = params.get('token');
    const known = role === 'player' && token && Object.values(this.game.players).find((p) => p.token === token);
    server.serializeAttachment({ role, owner, playerId: known ? known.id : null, since: Date.now() });
    const returned = (known || owner) && back(this.game, known?.id, this.online().length > 0 && this.hasOwner());
    // Le créateur voit tout de suite sur son téléphone que la télé est connectée.
    if (known || returned || role === 'tv') this.broadcast();
    else this.send(server);
    if (returned) await this.save();
    return new Response(null, { status: 101, webSocket: client });
  }

  async report(ws, who, msg) {
    const game = this.game;
    const author = who.owner ? 'owner' : who.playerId;
    const error = (message) => ws.send(JSON.stringify({ t: 'error', error: message }));
    const reports = { ...game.reports };
    if (!reportTrack({ ...game, reports }, who, msg)) {
      this.send(ws);
      return;
    }
    // Une deuxième pression pendant l’écriture ne doit pas compter deux fois.
    const request = msg.passage + ':' + author;
    this.pendingReports ||= new Set();
    if (this.pendingReports.has(request)) return;
    this.pendingReports.add(request);
    const track = game.tracks[game.idx];
    const listId = game.sources?.[game.idx] || null;
    const sound = game.sound === 'phones' ? 'phones' : 'main';
    try {
      // Une salle ouverte avant cette évolution ne contient pas encore ses sources.
      if ((listId && isBase({ id: listId })) || (!listId && !game.reportGroup && game.secretQueue)) {
        const theme = listId
          ? catalog.find((l) => l.id === listId.replace(/^base-/, 'catalog-'))
          : catalog.find((l) => l.tracks.some((t) => t.videoId === track.videoId));
        const original = theme?.tracks.find((t) => t.videoId === track.videoId);
        if (original) {
          const ref = await clipRef({ ...track, revision: original.revision });
          // Un avis sur la difficulté ne vaut que pour le niveau affiché : il s'éteint de lui-même après un reclassement.
          const level = game.levels?.[game.idx] || original.level;
          if (levelReasons.includes(msg.reason)) await maintenance(this.env).countIssue(ref, `${msg.reason}-${level}`);
          else await maintenance(this.env).countIssue(ref, msg.reason, sound);
        } else {
          error('Cet extrait a changé. Il ne fait plus partie du catalogue.');
          return;
        }
      } else if (game.reportGroup) {
        const groups = this.env.GROUPS;
        await groups.get(groups.idFromName(game.reportGroup)).recordReport({
          listId, ref: track.videoId, title: track.title, artist: track.artist,
          start: track.start, end: track.end ?? null,
        }, msg.reason);
      }
    } catch {
      error('Signalement non enregistré. Réessaie.');
      return;
    } finally {
      this.pendingReports.delete(request);
    }
    // La manche peut avoir changé pendant l'écriture distante.
    if (game !== this.game || (game.passage || 'legacy') !== msg.passage) return;
    (game.reports ||= {})[author] = msg.reason;
    await this.ctx.storage.put('game', game);
    for (const client of this.ctx.getWebSockets()) {
      const viewer = client.deserializeAttachment();
      if (viewer?.owner || (who.playerId && viewer?.playerId === who.playerId)) this.send(client);
    }
  }

  async webSocketMessage(ws, raw) {
    if (!this.game || typeof raw !== 'string' || raw.length > MAX_BODY) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const now = Date.now();
    if (msg.t === 'time') { ws.send(JSON.stringify({ t: 'time', c: msg.c, s: now })); return; }

    const who = ws.deserializeAttachment();
    if (msg.t === 'report') return this.report(ws, who, msg);
    if (msg.t === 'ready' || msg.t === 'heard') return this.soundNews(who, msg, now);
    let changed = false;
    if (msg.t === 'join' && who.role === 'player') {
      const token = clean(msg.token, 60);
      if (token.length < 16) return;
      const { player, error } = join(this.game, { name: msg.name, token });
      if (error) { ws.send(JSON.stringify({ t: 'error', error })); return; }
      ws.serializeAttachment({ ...who, playerId: player.id });
      changed = true;
    } else {
      const player = this.game.players[who.playerId];
      if (player) changed = playerAction(this.game, player, msg, now, this.online());
      // La télé qui joue la musique n'a pas les commandes, mais elle seule sait qu'une vidéo est illisible.
      const control = mayControl(this.game, { owner: who.owner, player }, msg) || (msg.t === 'broken' && ws === this.speaker());
      if (control && msg.t === 'start' && this.game.started && between(this.game)) {
        this.game.started = false;
        await this.redraw();
      }
      if (!changed && control) changed = ownerAction(this.game, msg, now, this.online());
    }
    if (!changed) return;
    settleSkip(this.game, now, this.online());
    // On diffuse avant d'écrire pour que le buzzer paraisse instantané.
    this.broadcast();
    await this.save();
  }

  /** Nouvelles du son : fréquentes et sans urgence, elles sont regroupées avant d'être montrées à tous. */
  async soundNews(who, msg, now) {
    const game = this.game;
    const key = who.playerId || (who.role === 'host' ? 'host' : null);
    if (!key || !soundNews(game, key, msg)) return;
    if (settleStart(game, now, this.online())) {
      this.broadcast();
      await this.save();
      return;
    }
    if (msg.t === 'ready' ? game.waiting || game.phase === 'ready' : game.phase !== 'playing') {
      this.news ||= setTimeout(() => { this.news = null; if (this.game) this.broadcast(); }, 300);
    }
    await this.ctx.storage.put('game', game);
  }

  async webSocketClose(ws) { await this.left(ws); }
  async webSocketError(ws) { await this.left(ws); }

  async left(ws) {
    const who = ws.deserializeAttachment();
    if (!this.game || (!who?.playerId && !who?.owner && who?.role !== 'tv')) return;
    const now = Date.now();
    const online = this.online(ws);
    const missing = who.playerId && !online.includes(who.playerId) && away(this.game, who.playerId, now);
    // Plus de télé, plus de musique : on fige la partie, le créateur la reprendra depuis son téléphone.
    const mute = who.role === 'tv' && onScreen(this.game) && !this.speaker(ws);
    const stopped = (mute && this.game.mode === 'host' && ownerAction(this.game, { t: 'pause' }, now))
      || (((who.playerId || who.owner) && !online.length) || (who.owner && !this.hasOwner(ws)) || mute) && suspend(this.game, now);
    const skipped = settleSkip(this.game, now, online);
    const started = settleStart(this.game, now, online);
    if (missing || stopped || skipped || started) await this.save();
    this.broadcast(ws);
  }

  hasOwner(except) {
    return this.ctx.getWebSockets().some((s) => s !== except && s.readyState === 1 && s.deserializeAttachment()?.owner);
  }

  /** L'écran télé qui joue la musique : celui du créateur s'il y en a un, sinon le premier connecté. Un seul, pour éviter l'écho. */
  speaker(except) {
    if (!onScreen(this.game)) return null;
    let best = null;
    for (const ws of this.ctx.getWebSockets()) {
      const who = ws.deserializeAttachment();
      if (ws === except || ws.readyState !== 1 || who?.role !== 'tv') continue;
      if (!best || (who.owner !== best.who.owner ? who.owner : (who.since || 0) < (best.who.since || 0))) best = { ws, who };
    }
    return best?.ws || null;
  }

  online(except) {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === 1).map((ws) => ws.deserializeAttachment()?.playerId).filter(Boolean);
  }

  send(ws, online = this.online(), speaker = this.speaker()) {
    try {
      ws.send(JSON.stringify({ t: 'state', now: Date.now(), state: view(this.game, { ...ws.deserializeAttachment(), speaker: ws === speaker, screen: !!speaker }, online) }));
    } catch { /* connexion déjà fermée */ }
  }

  broadcast(except) {
    const online = [...new Set(this.online(except))];
    const speaker = this.speaker(except);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, online, speaker);
  }
}
