import { DurableObject } from 'cloudflare:workers';
import { clean, cleanTracks, createGame, draw, int, join, mayControl, nextDeadline, ownerAction, playerAction, tick, view } from './game.js';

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
      if (method === 'GET' && !id) return json(await group.lists());
      if (id && !/^[\w-]{1,40}$/.test(id)) return fail('Liste invalide.');
      if (method === 'GET') {
        const list = await group.get(id);
        return list ? json(list) : fail('Liste introuvable.', 404);
      }
      if (method === 'PUT' && id) {
        const data = await body(request);
        if (!data) return fail('Liste illisible.');
        return (await group.save(id, data)) ? json({ ok: true }) : fail('Nombre maximum de listes atteint.');
      }
      if (method === 'DELETE' && id) { await group.remove(id); return json({ ok: true }); }
    }

    return fail('Introuvable.', 404);
  },
};

async function createRoom(data, env) {
  if (!data) return fail('Demande illisible.');
  let lists = [];
  // « listId » : pages restées ouvertes depuis la version à une seule liste.
  const asked = Array.isArray(data.listIds) ? data.listIds : [data.listId].filter(Boolean);
  const ids = [...new Set(asked.map(String))].slice(0, 100);
  if (ids.length) {
    const key = groupKey(data.group);
    const found = key ? await env.GROUPS.get(env.GROUPS.idFromName(key)).many(ids) : [];
    if (found.length !== ids.length) return fail('Une des listes n’existe plus. Recharge la page.', 404);
    lists = found.map((l) => l.tracks);
  }
  if (data.mode === 'auto') {
    lists = lists.map((tracks) => tracks.filter((t) => t.title || t.artist));
    if (!lists.flat().length) return fail('Sans animateur, il faut une liste avec au moins un titre ou un artiste rempli.');
  }
  const count = int(data.count, 1, 300, 300);
  const tracks = data.random ? draw(lists, count) : lists.flat();
  const pool = data.random ? { lists, count } : null;
  for (let i = 0; i < 20; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => LETTERS[n % LETTERS.length]).join('');
    const ownerToken = crypto.randomUUID();
    const room = env.ROOMS.get(env.ROOMS.idFromName(code));
    if (await room.create({ ...data, tracks, code, ownerToken }, pool)) return json({ code, ownerToken });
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
    const exists = await this.ctx.storage.get(`list:${id}`);
    if (!exists && (await this.ctx.storage.list({ prefix: 'list:' })).size >= 100) return false;
    await this.ctx.storage.put(`list:${id}`, {
      id, name: clean(data.name, 60) || 'Sans nom', tracks: cleanTracks(data.tracks), updated: Date.now(),
    });
    return true;
  }

  async remove(id) { await this.ctx.storage.delete(`list:${id}`); }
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
  async savePool({ lists, count }) {
    await this.ctx.storage.put('pool', { size: lists.length, count, played: [] });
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
    this.game.tracks = draw(lists, pool.count, played);
    await this.ctx.storage.put('pool', { ...pool, played: left ? played : [] });
  }

  async info() { return this.game && { code: this.game.code, mode: this.game.mode, phase: this.game.phase }; }

  async save() {
    await this.ctx.storage.put('game', this.game);
    await this.ctx.storage.setAlarm(nextDeadline(this.game) ?? Date.now() + ROOM_TTL);
  }

  async alarm() {
    if (!this.game) return;
    const deadline = nextDeadline(this.game);
    if (deadline === null) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'expired');
      this.game = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    // Plus personne de connecté : on fige la partie au lieu de dérouler la liste dans le vide.
    if (!this.ctx.getWebSockets().length) {
      ownerAction(this.game, { t: 'finish' }, Date.now());
      await this.save();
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

  async webSocketClose(ws) { this.left(ws); }
  async webSocketError(ws) { this.left(ws); }

  left(ws) {
    if (this.game && ws.deserializeAttachment()?.playerId) this.broadcast(ws);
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
