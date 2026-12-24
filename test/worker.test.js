import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { catalog } from '../src/catalog.js';
import { view, ownerAction } from '../src/game.js';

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
  };
  const group = new Group({ storage });
  const room = Object.create(Room.prototype);
  const local = (obj) => ({ idFromName: (k) => k, get: () => obj });
  const env = { GROUPS: local(group), ROOMS: local(room) };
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
