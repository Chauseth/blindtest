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
  assert.equal(themes.length, 19);
  for (const [i, theme] of themes.entries()) {
    assert.deepEqual(Object.keys(theme), ['id','name','count','ready','levels']);
    assert.equal(theme.levels.reduce((a, b) => a + b), theme.count);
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

test('une partie retient le nom des thèmes choisis, sauf en soirée où chaque manche a le sien', async () => {
  const { call, room } = fixture();
  room.create = async (options) => { room.options = options; return true; };
  await call('rooms','POST',{ mode:'auto', listIds:['catalog-rock','catalog-disco'], random:true, themes:['Intrus'] });
  assert.deepEqual(room.options.themes, ['catalog-rock','catalog-disco'].map((id) => catalog.find((l) => l.id === id).name));
  await call('rooms','POST',{ mode:'auto', rounds:[{ id:'catalog-rock', count:2 },{ id:'catalog-disco', count:2 }], themes:['Intrus'] });
  assert.deepEqual(room.options.themes, []);
});

test('la catégorie du morceau en cours est annoncée à tous, aussi après un nouveau tirage', async () => {
  const { call, room } = fixture();
  await call('rooms','POST',{ mode:'auto', listIds:['catalog-rock','catalog-annees-80'], random:true, count:6 });
  const g = room.game;
  const theme = (role) => view(g,{ role }).theme;
  assert.equal(theme('player'), undefined);
  const names = new Map(catalog.map((l) => [l.name, l]));
  for (let game = 0; game < 2; game++) {
    ownerAction(g,{ t:'start' },0);
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      assert.ok(names.get(theme('player')).tracks.some((t) => t.videoId === g.tracks[i].videoId));
      assert.equal(theme('tv'), theme('player'));
      seen.add(theme('player'));
      ownerAction(g,{ t:'next' },0);
    }
    assert.deepEqual([...seen].sort(), ['Années 80','Rock']);
    await room.redraw();
  }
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

test('trop dur ou trop facile : un avis compté avec le niveau du morceau, à part des problèmes de son', async () => {
  const { g, sockets:[a,b], owner, send, call } = await reportingRoom();
  const { level } = catalog.find((l) => l.id === 'catalog-rock').tracks.find((t) => t.videoId === g.tracks[0].videoId);
  assert.equal(g.levels.length, g.tracks.length);
  for (const who of [a,b,owner]) assert.equal(view(g,who.deserializeAttachment()).level,level);
  await send(a, { reason:'hard' });
  await send(b, { reason:'easy' });
  await send(owner, { reason:'timing' });
  assert.equal(view(g,a.deserializeAttachment()).reporting.reason,'hard');
  assert.deepEqual(await (await call('catalog/reports')).json(),[
    { ref: await clipRef(g.tracks[0]), reasons:{ ['hard-' + level]:1, ['easy-' + level]:1, timing:1 }, main:1, phones:0 },
  ]);
  ownerAction(g,{ t:'finish' },Date.now());
  assert.equal(view(g,a.deserializeAttachment()).level,undefined);
});

test('un morceau des listes du groupe n’a pas de difficulté, mais accepte les mêmes avis', async () => {
  const { g, sockets:[a,b], send, call } = await reportingRoom(false);
  assert.equal(view(g,a.deserializeAttachment()).level,undefined);
  await send(a, { reason:'hard' });
  await send(b, { reason:'hard' });
  assert.deepEqual((await (await call('groups/mes-amis/reports')).json())[0].reasons,{ hard:2 });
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

test('soirée au buzzer : modes par manche, règles compatibles et réglages bornés', async () => {
  const { call, room } = fixture();
  const res = await call('rooms','POST',{ mode:'auto', answerTime:99, rounds:[
    { id:'catalog-annees-80', count:2, answer:'free', rule:'race' },
    { id:'catalog-films-series', count:2, answer:'buzz', rule:'race' },
    { id:'catalog-rock', count:2, answer:'buzz', rule:'double' },
    { id:'catalog-disco', count:2, answer:'pirate' },
  ] });
  assert.equal(res.status,200);
  assert.deepEqual(room.game.plan.map((r) => [r.answer,r.rule]),
    [['free','race'],['buzz','classic'],['buzz','double'],['free','classic']]);
  assert.equal(room.game.answerTime,30);
  await room.redraw();
  assert.deepEqual(room.game.plan.map((r) => r.answer),['free','buzz','buzz','free'],'conservé quand on rejoue');
  const hosted = fixture();
  await hosted.call('rooms','POST',{ mode:'host', rounds:[{ id:'catalog-rock', count:1, answer:'buzz' },{ id:'catalog-disco', count:1 }] });
  assert.equal(view(hosted.room.game,{ role:'tv' }).format,'host');
});

test('buzzer : déconnexions et alarmes, sans jamais laisser la partie en attente', async () => {
  const { room, storage, call } = fixture();
  let alarm;
  storage.setAlarm = (t) => { alarm = t; };
  await call('rooms','POST',{ mode:'auto', answer:'buzz', listIds:['catalog-rock'], random:true, count:3 });
  const g = room.game;
  const socket = (who) => ({ readyState:1, deserializeAttachment: () => who, send() {} });
  const [a, b] = ['Zoé','Léa'].map((name) => socket({ role:'player', playerId:join(g,{ name, token:crypto.randomUUID() }).player.id }));
  const tv = socket({ role:'tv', owner:true });
  let open = [a,b,tv];
  room.ctx.getWebSockets = () => open;
  const say = (ws,msg) => room.webSocketMessage(ws,JSON.stringify(msg));
  const leave = async (ws) => { open = open.filter((s) => s !== ws); await room.webSocketClose(ws); };
  ownerAction(g,{ t:'start' },Date.now() - 6000);
  await Promise.all([say(a,{ t:'buzz', idx:0 }),say(b,{ t:'buzz', idx:0 })]);
  assert.equal(g.buzz.playerId,a.deserializeAttachment().playerId);
  assert.equal(alarm,g.buzz.until);
  await leave(a);
  assert.ok(g.buzz.away && alarm <= Date.now() + 5000,'délai raccourci');
  // Le temps passe : l'alarme rend la main aux autres.
  g.endsAt = Date.now() - 1;
  await room.alarm();
  assert.deepEqual([g.phase,g.last.kind],['playing','timeout']);
  assert.equal(alarm,Math.min(g.endsAt,g.blockedUntil ?? Infinity));
  g.play.at = Date.now() - 10;
  await say(b,{ t:'buzz', idx:0 });
  const { left } = g.buzz;
  await leave(tv);
  assert.equal(g.phase,'buzzed','l’écran est parti, la réponse reste possible');
  await leave(b);
  g.endsAt = Date.now() - 1;
  await room.alarm();
  assert.deepEqual([g.phase,g.left,g.endsAt],['playing',left,null]);
  assert.equal(alarm,g.expires,'plus aucune alarme de jeu');
});

test('vote pour passer : le départ d’un joueur peut suffire à la majorité', async () => {
  const { g, sockets:[a,b], owner, room } = await reportingRoom();
  await room.webSocketMessage(a, JSON.stringify({ t:'skip', idx:0, on:true }));
  assert.equal(g.phase,'playing');
  room.ctx.getWebSockets = () => [a,owner];
  await room.webSocketClose(b);
  assert.deepEqual([g.phase,g.last.kind],['reveal','skip']);
});

test('entre deux parties, le créateur change de catégories sans perdre les joueurs', async () => {
  const { call, room, storage } = fixture();
  const { code, ownerToken: owner } = await (await call('rooms','POST',{ mode:'auto', teams:2, listIds:['catalog-rock','catalog-disco'], random:true, count:6 })).json();
  const g = room.game;
  const { player } = join(g,{ name:'Zoé', token:crypto.randomUUID() });
  const change = (data) => call(`rooms/${code}/themes`,'POST',{ owner, random:true, count:4, ...data });
  assert.equal((await change({ owner:'intrus', listIds:['catalog-k-pop'] })).status,403);
  assert.equal((await change({ owner:undefined, listIds:['catalog-k-pop'] })).status,403);
  assert.equal((await change({ listIds:[] })).status,400);
  assert.equal((await change({ listIds:['catalog-inconnue'] })).status,404);
  ownerAction(g,{ t:'start' },0);
  assert.equal((await change({ listIds:['catalog-k-pop'] })).status,409,'jamais en pleine partie');
  const first = g.tracks.map((t) => t.videoId);
  const team = player.teamId;
  player.score = 5;
  ownerAction(g,{ t:'finish' },0);
  assert.deepEqual(view(g,{ role:'tv', owner:true }).setup.ids,['catalog-rock','catalog-disco']);
  assert.equal(view(g,{ role:'player', playerId:player.id }).setup,undefined);

  assert.equal((await change({ listIds:['catalog-k-pop'], mode:'host' })).status,200);
  assert.deepEqual([g.code,g.mode,g.themes,g.tracks.length],[code,'auto',['K-pop'],4]);
  assert.deepEqual([g.players[player.id].name,player.teamId],['Zoé',team]);
  const socket = { readyState:1, deserializeAttachment: () => ({ role:'tv', owner:true }), send() {} };
  const drawn = g.tracks.map((t) => t.videoId);
  await room.webSocketMessage(socket,JSON.stringify({ t:'start' }));
  assert.equal(g.phase,'playing');
  assert.equal(player.score,0);
  assert.deepEqual(g.tracks.map((t) => t.videoId),drawn);
  assert.equal(view(g,{ role:'player', playerId:player.id }).theme,'K-pop');
  assert.deepEqual([...storage.list({ prefix:'pool:' }).keys()],['pool:0'],'plus aucune trace des anciennes catégories');

  // « Rejouer » reste ensuite dans la nouvelle catégorie, et revenir à la première ne répète pas ses morceaux.
  ownerAction(g,{ t:'finish' },0);
  await room.webSocketMessage(socket,JSON.stringify({ t:'start' }));
  assert.ok(g.sources.every((id) => id === 'catalog-k-pop') && !g.tracks.some((t) => drawn.includes(t.videoId)));
  ownerAction(g,{ t:'finish' },0);
  await change({ listIds:['catalog-rock','catalog-disco'], count:10 });
  assert.equal(g.tracks.length,10);
  assert.ok(!g.tracks.some((t) => first.includes(t.videoId)));
});

test('la difficulté trie le catalogue, pas les listes du groupe, à la création comme avant de rejouer', async () => {
  const { call, room } = fixture();
  const level = new Map(catalog.flatMap((l) => l.tracks.map((t) => [t.videoId, t.level])));
  const levels = () => [...new Set(room.game.tracks.map((t) => level.get(t.videoId)))].sort();
  const own = ['a','b','c'].map((c) => ({ videoId:c.repeat(11), title:c }));
  await call(root + '/perso','PUT',{ name:'Perso', tracks:own });
  const { code, ownerToken: owner } = await (await call('rooms','POST',{ mode:'auto', group:'mes-amis', listIds:['catalog-rock','perso'], random:true, count:60, difficulty:'easy' })).json();
  const g = room.game;
  assert.equal(g.tracks.filter((t) => level.get(t.videoId) === 1).length, 57);
  assert.equal(g.tracks.filter((t) => !level.has(t.videoId)).length, 3);
  const aligned = () => assert.deepEqual(g.levels, g.tracks.map((t) => level.get(t.videoId) || null));
  aligned();
  assert.ok(g.tracks.every((t) => !('level' in t)));
  assert.equal(view(g,{ role:'tv', owner:true }).setup.difficulty,'easy');

  const change = (data) => call(`rooms/${code}/themes`,'POST',{ owner, random:true, count:100, listIds:['catalog-films-series'], ...data });
  await change({ difficulty:'hard' });
  assert.deepEqual(levels(),[2,3]);
  await change({ difficulty:'normal' });
  assert.deepEqual(levels(),[1,2]);
  // « Rejouer » garde la difficulté choisie.
  const socket = { readyState:1, deserializeAttachment: () => ({ role:'tv', owner:true }), send() {} };
  ownerAction(g,{ t:'start' },0);
  ownerAction(g,{ t:'finish' },0);
  await room.webSocketMessage(socket,JSON.stringify({ t:'start' }));
  assert.deepEqual(levels(),[1,2]);
  aligned();
  ownerAction(g,{ t:'finish' },0);
  // Une ancienne page n'envoie rien, une valeur inconnue ne casse rien : tout le catalogue.
  for (const difficulty of [undefined,'constructor']) {
    await change({ difficulty });
    assert.deepEqual(levels(),[1,2,3]);
  }
});

test('en soirée, chaque manche a sa difficulté', async () => {
  const { call, room } = fixture();
  await call('rooms','POST',{ mode:'auto', rounds:[
    { id:'catalog-rock', count:30, difficulty:'easy' },{ id:'catalog-k-pop', count:30, difficulty:'hard' },{ id:'catalog-rock', count:30 },
  ] });
  const level = new Map(catalog.flatMap((l) => l.tracks.map((t) => [t.videoId, t.level])));
  const levels = room.game.tracks.map((t) => level.get(t.videoId));
  assert.ok(levels.slice(0,30).every((n) => n === 1));
  assert.ok(levels.slice(30,60).every((n) => n > 1));
  assert.deepEqual(room.game.plan.map((r) => r.difficulty),['easy','hard','all']);
});

test('une soirée change ses manches, et une liste jouée dans l’ordre le reste', async () => {
  const { call, room } = fixture();
  const { code, ownerToken: owner } = await (await call('rooms','POST',{ mode:'auto', rounds:[{ id:'catalog-rock', count:2 },{ id:'catalog-disco', count:2 }] })).json();
  const g = room.game;
  assert.deepEqual(view(g,{ role:'tv', owner:true }).setup.ids,['catalog-rock','catalog-disco']);
  const rounds = [{ id:'catalog-k-pop', count:3, answer:'buzz' },{ id:'catalog-rock', count:1, rule:'double' },{ id:'catalog-k-pop', count:2 }];
  assert.equal((await call(`rooms/${code}/themes`,'POST',{ owner, rounds })).status,200);
  assert.deepEqual(g.plan.map((r) => [r.name,r.start,r.count,r.answer]),[['K-pop',0,3,'buzz'],['Rock',3,1,'free'],['K-pop',4,2,'free']]);

  const hosted = fixture();
  const videos = ['a','b','c'].map((c) => ({ videoId:c.repeat(11), title:c }));
  await hosted.call(root + '/perso','PUT',{ name:'Perso', tracks:videos });
  const made = await (await hosted.call('rooms','POST',{ mode:'host', listIds:['catalog-rock'], random:true, count:5 })).json();
  assert.equal((await hosted.call(`rooms/${made.code}/themes`,'POST',{ owner:made.ownerToken, group:'mes-amis', listIds:['perso'], random:false })).status,200);
  ownerAction(hosted.room.game,{ t:'start' },0);
  ownerAction(hosted.room.game,{ t:'finish' },0);
  await hosted.room.redraw();
  assert.deepEqual(hosted.room.game.tracks.map((t) => t.title),['a','b','c']);
  assert.equal(hosted.room.game.secretQueue,false);
});

/** Une télé, un créateur sur son téléphone et une salle prête à jouer. */
async function tvRoom(options) {
  const { call, room } = fixture();
  await call('rooms','POST',{ listIds:['catalog-rock'], random:true, count:4, ...options });
  const g = room.game;
  const { player } = join(g,{ name:'Ana', token:'token-ana-1234567' });
  const socket = (who) => ({ readyState:1, who, sent:[], deserializeAttachment() { return this.who; }, serializeAttachment(w) { this.who = w; },
    send(raw) { this.sent.push(JSON.parse(raw)); }, get state() { return this.sent.findLast((m) => m.t === 'state').state; } });
  const phone = socket({ role: options.mode === 'host' ? 'host' : 'player', owner:true, playerId: options.mode === 'host' ? null : player.id, since:1 });
  const guest = socket({ role:'player', owner:false, playerId:player.id, since:1 });
  const tv = socket({ role:'tv', owner:false, playerId:null, since:2 });
  const tv2 = socket({ role:'tv', owner:false, playerId:null, since:3 });
  const open = [phone,guest];
  room.ctx.getWebSockets = () => open;
  const leave = async (ws) => { ws.readyState = 3; open.splice(open.indexOf(ws),1); await room.left(ws); };
  const say = (ws,msg) => room.webSocketMessage(ws,JSON.stringify(msg));
  return { room, g, phone, guest, tv, tv2, open, leave, say };
}

test('télé sans animateur : elle joue la musique, le téléphone du créateur garde les commandes', async () => {
  const { room, g, phone, guest, tv, tv2, open, leave, say } = await tvRoom({ mode:'auto', sound:'tv' });
  assert.equal(g.sound,'main');
  room.broadcast();
  assert.equal(phone.state.screen,false);
  open.push(tv2,tv);
  await say(phone,{ t:'start' });
  assert.equal(phone.state.screen,true);
  assert.equal(tv.state.play.videoId,g.tracks[0].videoId);
  assert.deepEqual([tv.state.speaker,tv2.state.speaker,tv2.state.play,phone.state.play,guest.state.play],[true,false,null,null,null],'une seule source de son');
  assert.equal(tv.state.track,null);
  for (const t of ['pause','next','finish','volume']) await say(tv,{ t, volume:5 });
  assert.deepEqual([g.idx,g.phase,g.left,g.volume],[0,'playing',null,90],'la télé ne pilote rien');
  await say(phone,{ t:'volume', volume:40 });
  assert.equal(tv.state.volume,40);
  await say(tv2,{ t:'broken', idx:0 });
  assert.equal(g.idx,0,'seule la télé qui joue signale une vidéo illisible');
  await say(tv,{ t:'broken', idx:0 });
  assert.equal(g.idx,1);
  // Une deuxième télé prend le relais ; sans aucune télé, la partie attend.
  await leave(tv);
  assert.deepEqual([g.left,tv2.state.speaker],[null,true]);
  await leave(tv2);
  assert.ok(g.left > 0);
  assert.deepEqual([phone.state.screen,phone.state.paused],[false,true]);
  tv.readyState = 1; open.push(tv);
  await say(phone,{ t:'play' });
  assert.equal(g.left,null);
  assert.ok(tv.state.play.at);
  // Musique sur les téléphones : la télé n'est plus qu'un affichage, son départ ne change rien.
  await say(phone,{ t:'sound', sound:'phones' });
  assert.deepEqual([tv.state.play,phone.state.screen,!!guest.state.play],[null,undefined,true]);
  await leave(tv);
  assert.equal(g.left,null);
});

test('l’écran du créateur reste prioritaire sur une autre télé', async () => {
  const { room, tv, tv2, open } = await tvRoom({ mode:'auto', sound:'main' });
  tv2.who.owner = true;
  open.push(tv,tv2);
  room.broadcast();
  assert.deepEqual([tv.state.speaker,tv2.state.speaker],[false,true]);
});

test('télé avec animateur : le son change d’appareil, le titre reste chez l’animateur', async () => {
  const { g, phone, tv, open, leave, say } = await tvRoom({ mode:'host', sound:'tv' });
  assert.equal(g.sound,'tv');
  open.push(tv);
  await say(phone,{ t:'start' });
  await say(phone,{ t:'play' });
  assert.ok(tv.state.play.at && phone.state.play.at && phone.state.track.title);
  assert.equal(tv.state.track,null);
  await leave(tv);
  assert.deepEqual([g.play.at,phone.state.screen],[null,false],'la musique attend le retour de la télé');
  tv.readyState = 1; open.push(tv);
  await say(phone,{ t:'sound', sound:'main' });
  assert.deepEqual([tv.state.play,phone.state.screen],[null,undefined]);
});
