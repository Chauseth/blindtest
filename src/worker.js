import { DurableObject } from 'cloudflare:workers';
import { clean, cleanTracks, createGame, draw, drawRounds, suspend, int, join, mayControl, nextDeadline, ownerAction, playerAction, tick, view } from './game.js';

import { catalog, summary } from './catalog.js';
import { isBase } from '../public/js/catalog.js';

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
      return info ? json(info) : fail('Aucune partie avec ce code.', 404);
    }

    if (path[0] === 'groups' && path[1]) {
      const key = groupKey(path[1]);
      if (!key) return fail('Le code de groupe doit faire au moins 6 caractères.');
      const group = env.GROUPS.get(env.GROUPS.idFromName(key));
      const id = path[3];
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

async function createRoom(data, env) {
  if (!data) return fail('Demande illisible.');
  const rounds = Array.isArray(data.rounds) ? data.rounds : null;
  if (rounds && (rounds.length < 2 || rounds.length > 10)) return fail('Choisis de 2 à 10 manches.');
  const asked = rounds ? rounds.map((r) => r?.id) : Array.isArray(data.listIds) ? data.listIds : [data.listId].filter(Boolean);
  const ids = [...new Set(asked.map(String))];
  if (asked.some((id) => typeof id !== 'string') || ids.length > 120 || ids.some((id) => !/^[\w-]{1,40}$/.test(id))) return fail('Sélection invalide.');
  const key = groupKey(data.group);
  const privateIds = ids.filter((id) => !id.startsWith('catalog-'));
  const found = key && privateIds.length ? await env.GROUPS.get(env.GROUPS.idFromName(key)).many(privateIds) : [];
  if (privateIds.length < ids.length) found.push(...catalog);
  const sources = new Map(found.map((l) => [l.id, l]));
  if (ids.some((id) => !sources.has(id))) return fail('Une liste a disparu. Recharge la page.', 404);
  const secretQueue = ids.some((id) => isBase({ id }));
  const lists = (rounds ? asked : ids).map((id) => sources.get(id).tracks.filter((t) => data.mode !== 'auto' || t.title || t.artist));
  if (data.mode === 'auto' && !lists.some((l) => l.length)) return fail('Choisis une liste avec des réponses.');
  const count = int(data.count, 1, 300, 300);
  const config = rounds?.map((r) => ({
    name: sources.get(r.id).name, count: int(r.count, 1, 30, 5),
    rule: (data.mode === 'auto' ? ['sprint', 'race', 'double'] : ['double']).includes(r.rule) ? r.rule : 'classic',
  }));
  const evening = config && drawRounds(lists, config);
  if (evening && evening.plan.length !== config.length) return fail('Une manche est vide après retrait des doublons. Change de thème ou réduis le nombre de morceaux.');
  const tracks = evening ? evening.tracks : data.random ? draw(lists, count) : lists.flat();
  const pool = data.random || rounds ? { lists, count, rounds: config || null } : null;
  for (let i = 0; i < 20; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => LETTERS[n % LETTERS.length]).join('');
    const ownerToken = crypto.randomUUID();
    const room = env.ROOMS.get(env.ROOMS.idFromName(code));
    if (await room.create({ ...data, secretQueue, plan: evening?.plan, tracks, code, ownerToken }, pool)) return json({ code, ownerToken });
  }
  return fail('Impossible de créer la partie, réessaie.', 503);
}

/** Les listes de musiques d'un groupe d'amis. */
export class Group extends DurableObject {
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

  async create(options, pool) {
    if (this.game) return false;
    this.game = createGame(options);
    if (pool) await this.savePool(pool);
    await this.save();
    return true;
  }

  /** Les listes complètes servent aux parties suivantes. Une clé par liste, à cause de la taille maximale d'une valeur. */
  async savePool({ lists, count, rounds }) {
    await this.ctx.storage.put('pool', { size: lists.length, count, rounds, played: [] });
    for (let i = 0; i < lists.length; i++) await this.ctx.storage.put(`pool:${i}`, lists[i]);
  }

  /** Avant de rejouer : on tire d'autres morceaux que ceux des parties précédentes. */
  async redraw() {
    const pool = await this.ctx.storage.get('pool');
    if (!pool) return;
    const lists = [...(await this.ctx.storage.list({ prefix: 'pool:' })).values()];
    const played = [...new Set([...pool.played, ...this.game.tracks.map((t) => t.videoId)])];
    const known = new Set(lists.flat().map((t) => t.videoId));
    // Tout a été joué : on repart de zéro.
    const left = [...known].filter((id) => !played.includes(id)).length;
    if (pool.rounds) {
      const { tracks, plan } = drawRounds(lists, pool.rounds, played);
      if (plan.length === pool.rounds.length) Object.assign(this.game, { tracks, plan });
    } else this.game.tracks = draw(lists, pool.count, played);
    await this.ctx.storage.put('pool', { ...pool, played: left ? played : [] });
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
    tick(this.game, Math.max(Date.now(), deadline));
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
    server.serializeAttachment({ role, owner, playerId: known ? known.id : null });
    if (known) this.broadcast();
    else this.send(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (!this.game || typeof raw !== 'string' || raw.length > MAX_BODY) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const now = Date.now();
    if (msg.t === 'time') { ws.send(JSON.stringify({ t: 'time', c: msg.c, s: now })); return; }

    const who = ws.deserializeAttachment();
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
      const control = mayControl(this.game, { owner: who.owner, player }, msg);
      if (control && msg.t === 'start' && this.game.started && ['lobby', 'finished'].includes(this.game.phase)) {
        this.game.started = false;
        await this.redraw();
      }
      if (!changed && control) changed = ownerAction(this.game, msg, now, this.online());
    }
    if (!changed) return;
    // On diffuse avant d'écrire pour que le buzzer paraisse instantané.
    this.broadcast();
    await this.save();
  }

  async webSocketClose(ws) { await this.left(ws); }
  async webSocketError(ws) { await this.left(ws); }

  async left(ws) {
    const who = ws.deserializeAttachment();
    if (!this.game || (!who?.playerId && !who?.owner)) return;
    if ((!this.online(ws).length || (who.owner && !this.ctx.getWebSockets().some((s) => s !== ws && s.readyState === 1 && s.deserializeAttachment()?.owner)))
        && suspend(this.game, Date.now())) await this.save();
    this.broadcast(ws);
  }

  online(except) {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === 1).map((ws) => ws.deserializeAttachment()?.playerId).filter(Boolean);
  }

  send(ws, online = this.online()) {
    try {
      ws.send(JSON.stringify({ t: 'state', now: Date.now(), state: view(this.game, ws.deserializeAttachment(), online) }));
    } catch { /* connexion déjà fermée */ }
  }

  broadcast(except) {
    const online = [...new Set(this.online(except))];
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, online);
  }
}
