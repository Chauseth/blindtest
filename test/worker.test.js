import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { catalog, clipRef } from '../src/catalog.js';
import { view, ownerAction, join, reportTrack } from '../src/game.js';

// Exerce les routes et leurs réponses avec un stockage isolé en mémoire.
const hooks = registerHooks({
  resolve(specifier, ctx, next) {
    if (specifier === 'cloudflare:workers') return {
      shortCircuit: true,
      url: 'data:text/javascript,export class DurableObject {constructor(ctx){this.ctx=ctx}}',
    };
    return next(specifier, ctx);
  },
});
const { default: worker, Group, Room } = await import('../src/worker.js');
hooks.deregister();

function fixture() {
  const values = new Map();
  const storage = {
    get: (k) => structuredClone(values.get(k)),
    put: (k,v) => values.set(k,structuredClone(v)),
    list: ({ prefix }) => new Map([...values].filter(([k]) => k.startsWith(prefix))),
    delete: (k) => values.delete(k),
    transaction: (run) => run(storage),
    setAlarm: () => {},
  };
  const group = new Group({ storage });
  const room = Object.create(Room.prototype);
  const local = (obj) => ({ idFromName: (k) => k, get: () => obj });
  const env = { GROUPS: local(group), ROOMS: local(room) };
  room.env = env;
  room.ctx = { storage, getWebSockets: () => [] };
  const call = (path, method = 'GET', data) => worker.fetch(new Request('https://test.local/api/' + path,
    { method, body: JSON.stringify(data) }), env);
  return { call, room, storage };
}

const root = 'groups/mes-amis/lists';
test('catalogue sans fichier public, sans réponse, y compris les anciennes copies', async () => {
  const { call, storage } = fixture();
  assert.ok(!existsSync(new URL('../public/listes-de-base.json', import.meta.url)));
  const themes = await (await call('catalog')).json();
  assert.equal(themes.length, 18);
  for (const [i, theme] of themes.entries()) {
    assert.deepEqual(Object.keys(theme), ['id','name','count','ready']);
    assert.equal(theme.count, new Set(catalog[i].tracks.map((t) => t.videoId)).size);
  }
  storage.put('list:base-rock', { ...catalog[6], id: 'base-rock', updated: 1 });
  assert.deepEqual(await (await call(root)).json(), []);
  for (const id of ['base-rock','catalog-rock']) {
    for (const method of ['GET','PUT','DELETE']) assert.equal((await call(root + '/' + id, method)).status,403);
    assert.equal((await call(root + '/' + id + '/move','POST',{to:'perso',ids:[]})).status,403);
  }
});

test('la création accepte les thèmes et protège les prochains titres de la file', async () => {
  const { call, room } = fixture();
  room.create = async (options) => { room.options = options; return true; };
  const res = await call('rooms','POST',{ mode:'host', rounds:[
    { id:'catalog-rock', count:3 }, { id:'catalog-disco', count:4, rule:'double' },
  ] });
  assert.deepEqual(Object.keys(await res.json()), ['code','ownerToken']);
  const { createGame } = await import('../src/game.js');
  const g = createGame(room.options);
  assert.equal(g.tracks.length, 7);
  const host = { role:'host', owner:true };
  assert.ok(view(g,host).tracks.every((t) => !t.videoId));
  ownerAction(g,{ t:'start' },10);
  assert.equal(view(g,host).tracks.filter((t) => t.videoId).length,1);
  assert.equal(view(g,{role:'player'}).track,null);
  assert.equal(view(g,{role:'tv'}).tracks,null);
});

test('conflit de versions et déplacement entre deux listes personnelles', async () => {
  const { call } = fixture();
  const track = { videoId:'xxxxxxxxxxx', title:'Exemple', artist:'Artiste', titleAliases:'Test', start:4, end:14 };
  const a = root + '/a';
  const b = root + '/b';
  const data = { tracks:[track], name:'A' };
  const { updated } = await (await call(a,'PUT',data)).json();
  assert.ok(updated);
  await call(b,'PUT',{name:'B',tracks:[]});
  const result = await (await call(a,'PUT',{...data,version:updated})).json();
  assert.ok(result.updated > updated);
  assert.equal((await call(a,'PUT',{...data,version:updated})).status,409);
  assert.equal((await call(a+'?version='+updated,'DELETE')).status,409);
  const move = { ids:[track.videoId], version:result.updated, to:'b' };
  assert.equal((await call(a+'/move','POST',move)).status,200);
  assert.deepEqual((await (await call(a)).json()).tracks,[]);
  assert.deepEqual((await (await call(b)).json()).tracks,[track]);
  assert.equal((await call(a+'/move','POST',move)).status,409);
});

async function reportingRoom(catalogue = true) {
  const fix = fixture();
  const { call, room } = fix;
  const listId = catalogue ? 'catalog-rock' : 'mes-titres';
  if (!catalogue) {
    await call(root + '/' + listId,'PUT',{name:'Ma liste',tracks:[
      { videoId:'xxxxxxxxxxx', title:'Essai privé', start:4, end:14 },
    ]});
  }
  const created = await call('rooms','POST',{ group:'mes-amis', listIds:[listId], random:true, count:2, mode:'auto' });
  assert.equal(created.status, 200);
  const g = room.game;
  const sockets = ['Zoé','Léa'].map((name) => {
    const { player } = join(g, { name, token:crypto.randomUUID() });
    return { readyState:1, deserializeAttachment: () => ({ playerId:player.id, role:'player' }), send() {} };
  });
  const owner = { readyState:1, deserializeAttachment: () => ({ owner:true, role:'tv' }), send() {} };
  room.ctx.getWebSockets = () => [...sockets,owner];
  ownerAction(g, {t:'start'}, Date.now() - 5000);
  const msg = { t:'report', idx:0, reason:'silent', passage:g.passage };
  const send = (socket, props = {}) => room.webSocketMessage(socket, JSON.stringify({ ...msg, ...props }));
  return { ...fix, g, sockets, owner, msg, send };
}

test('signalements du catalogue centralisés sans titre, identité ni code de groupe', async () => {
  const { g, sockets:[a,b], owner, send, call, room, storage } = await reportingRoom();
  const before = [g.idx, g.phase, g.endsAt, g.play.at, g.last];
  await Promise.all([send(a),send(a)]);
  await send(a, { reason:'timing' });
  await send(b, { reason:'strange' });
  const mine = view(g,a.deserializeAttachment());
  assert.equal(mine.reporting.reason,'silent');
  assert.equal(mine.reporting.reasons,undefined);
  assert.equal(mine.track,null);
  assert.equal(mine.play,null);
  assert.doesNotMatch(JSON.stringify(mine), /catalog-rock|mes-amis/);
  assert.deepEqual(view(g,owner.deserializeAttachment()).reporting.reasons.sort(),['silent','strange']);
  assert.deepEqual([g.idx, g.phase, g.endsAt, g.play.at, g.last],before);
  assert.equal(storage.get('game').reports[a.deserializeAttachment().playerId],'silent');
  assert.equal((await call('catalog/reports','POST',{})).status,405);
  const ref = await clipRef(g.tracks[0]);
  assert.notEqual(ref,await clipRef({...g.tracks[0],start:42}));
  assert.notEqual(ref,await clipRef({...g.tracks[0],revision:1}));
  assert.deepEqual(await (await call('catalog/reports')).json(),[
    { ref, reasons:{ silent:1, strange:1 }, main:2, phones:0 },
  ]);
  assert.deepEqual(await (await call('groups/mes-amis/reports')).json(),[]);
  ownerAction(g,{ t:'next' },Date.now());
  await send(a);
  assert.equal(view(g,a.deserializeAttachment()).reporting.reason,undefined);
  await room.redraw();
  assert.ok(g.sources.every((x) => x === 'catalog-rock'));
});

test('la salle contrôle l’identité, le motif et le passage y compris en mode buzzer', async () => {
  const { g, sockets:[a], owner, msg } = await reportingRoom();
  assert.equal(reportTrack(g, { role:'tv' },msg),false);
  assert.equal(reportTrack(g, { role:'player' },msg),false);
  assert.equal(reportTrack(g, a.deserializeAttachment(),{ ...msg,reason:'inconnu' }),false);
  assert.equal(reportTrack(g, a.deserializeAttachment(),{ ...msg,reason:'constructor' }),false);
  assert.equal(reportTrack(g, a.deserializeAttachment(),{ ...msg,idx:1 }),false);
  g.mode = 'host';
  g.phase = 'buzzed';
  assert.equal(reportTrack(g, owner.deserializeAttachment(),msg),true);
  g.phase = 'reveal';
  assert.equal(reportTrack(g, a.deserializeAttachment(),msg),true);
  ownerAction(g,{ t:'finish' },Date.now());
  assert.equal(view(g,owner.deserializeAttachment()).reporting,undefined);
  ownerAction(g,{ t:'start' },Date.now());
  ownerAction(g,{ t:'play' },Date.now());
  assert.equal(reportTrack(g, a.deserializeAttachment(),msg),false);
});

test('retours privés regroupés et clôture protégée des mises à jour concurrentes', async () => {
  const { sockets:[a,b], owner, send, call } = await reportingRoom(false);
  const path = 'groups/mes-amis/reports';
  await send(owner, { reason:'timing' });
  await send(a, { reason:'timing' });
  const [row] = await (await call(path)).json();
  assert.deepEqual(row.reasons, { timing:2 });
  assert.equal(row.title,'Essai privé');
  assert.equal(row.start,4);
  assert.equal(row.end,14);
  assert.equal(row.listId,'mes-titres');
  assert.deepEqual(await (await call('catalog/reports')).json(),[]);
  await send(b);
  const close = (r) => call(path + '/' + r.id + '?version=' + r.updated, 'DELETE');
  assert.equal((await close(row)).status,409);
  const [updated] = await (await call(path)).json();
  assert.equal((await close(updated)).status,200);
  assert.deepEqual(await (await call(path)).json(),[]);
});

test('un échec de stockage permet de réessayer et une écriture tardive ne contamine pas la suite', async () => {
  const { g, sockets:[a], room, send } = await reportingRoom();
  const group = room.env.GROUPS.get();
  const saved = group.countIssue;
  group.countIssue = async () => { throw Error('indisponible'); };
  let message;
  a.send = (raw) => { message = JSON.parse(raw); };
  await send(a);
  assert.equal(message.t,'error');
  assert.equal(view(g,a.deserializeAttachment()).reporting.reason,undefined);
  group.countIssue = async (...args) => {
    ownerAction(g,{ t:'next' },Date.now());
    return saved.call(group,...args);
  };
  await send(a);
  assert.equal(g.idx,1);
  assert.equal(view(g,a.deserializeAttachment()).reporting.reason,undefined);
  assert.equal((await group.catalogReports()).length,1);
});
