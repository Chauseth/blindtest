// Preuve de la synchro : attente des retardataires, mesures de chacun et conclusions affichées.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN, GATE, LEAD, PATIENCE, createGame, join, nextDeadline, ownerAction, playerAction, settleStart, soundNews, tick, view } from '../src/game.js';
import { detail, listened, people, verdict } from '../public/js/gap.js';

const TRACKS = ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map((videoId) => ({ videoId, title: 'Titre', artist: 'Artiste', start: 10 }));
function setup(options = {}) {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', mode: 'auto', answer: 'buzz', sound: 'phones', tracks: TRACKS, teams: 0, ...options });
  const [a, b] = ['Ana', 'Bob'].map((name) => join(g, { name, token: `token-${name}` }).player);
  const online = [a.id, b.id];
  ownerAction(g, { t: 'start' }, 0, online);
  return { g, a, b, online, ready: (p) => soundNews(g, p.id, { t: 'ready', idx: g.idx }), see: (p) => view(g, { role: 'player', playerId: p.id }, online) };
}
const CHECK = COUNTDOWN - GATE;

test('tout le monde a chargé l’extrait : le départ ne bouge pas', () => {
  const { g, a, b, online, ready } = setup();
  assert.ok(ready(a)); assert.ok(ready(b));
  assert.equal(ready(b), false, 'une seule fois');
  assert.equal(nextDeadline(g), CHECK);
  tick(g, CHECK, online);
  assert.equal(g.play.at, COUNTDOWN);
  assert.equal(nextDeadline(g), g.endsAt);
});

test('un appareil en retard fait patienter tout le monde, puis la musique part dès qu’il est prêt', () => {
  const { g, a, b, online, ready, see } = setup();
  const length = g.endsAt - g.play.at;
  ready(a);
  tick(g, CHECK, online);
  assert.equal(g.play.at, COUNTDOWN + PATIENCE);
  assert.deepEqual(see(a).waiting, ['Bob']);
  assert.equal(settleStart(g, CHECK + 500, online), false);
  ready(b);
  assert.ok(settleStart(g, CHECK + 1000, online));
  assert.equal(g.play.at, CHECK + 1000 + GATE + 200);
  assert.equal(g.endsAt - g.play.at, length, 'la durée de l’extrait est la même');
  assert.equal(see(a).waiting, undefined);
});

test('un appareil muet ne bloque la partie qu’une fois', () => {
  const { g, a, b, online, ready } = setup();
  ready(a);
  tick(g, nextDeadline(g), online);
  tick(g, nextDeadline(g), online);
  assert.equal(g.play.at, COUNTDOWN + PATIENCE);
  assert.equal(nextDeadline(g), g.endsAt);
  tick(g, g.endsAt, online);
  tick(g, g.endsAt, online);
  assert.equal(g.idx, 1);
  const { at } = g.play;
  ready(a);
  tick(g, nextDeadline(g), online);
  assert.equal(g.play.at, at);
  assert.ok(ready(b));
  assert.equal(b.slow, undefined, 'il redevient attendu');
});

test('un joueur qui part ne fait plus attendre, et une pause ne laisse pas d’échéance fantôme', () => {
  const { g, a, online, ready } = setup();
  ready(a);
  tick(g, CHECK, online);
  assert.ok(settleStart(g, CHECK + 100, [a.id]));
  ownerAction(g, { t: 'pause' }, g.play.at + 10, online);
  assert.equal(nextDeadline(g), null);
});

test('musique sur l’appareil principal : ni attente ni mesure', () => {
  const { g, a, online, see } = setup({ sound: 'main' });
  tick(g, CHECK, online);
  assert.equal(g.play.at, COUNTDOWN);
  assert.equal(soundNews(g, a.id, { t: 'heard', at: COUNTDOWN, start: 0, drift: 0 }), false);
  g.phase = 'reveal';
  assert.equal(see(a).starts, undefined);
});

test('avec un animateur, le départ laisse au signal le temps d’arriver partout', () => {
  const { g, online } = setup({ mode: 'host' });
  assert.deepEqual(view(g, { role: 'host', owner: true }, online).waiting, ['Ana', 'Bob']);
  ownerAction(g, { t: 'play' }, 1000, online);
  assert.equal(g.play.at, 1000 + LEAD);
});

test('un buzz avant que le son parte chez un autre se voit, sans changer les points', () => {
  const { g, a, b, online, ready, see } = setup();
  ready(a); ready(b); tick(g, CHECK, online);
  const at = g.play.at;
  soundNews(g, a.id, { t: 'heard', at, start: 40, drift: -30 });
  assert.ok(playerAction(g, a, { t: 'buzz', idx: 0 }, at + 700, online));
  // La mesure de Bob arrive juste après le buzz : son lecteur n'avait encore rien joué.
  assert.ok(soundNews(g, b.id, { t: 'heard', at, start: null, drift: null }));
  const [start] = see(b).starts;
  assert.deepEqual(start.buzz, { playerId: a.id, name: 'Ana', after: 700 });
  assert.equal(listened(start.rows[0], start.buzz), 660);
  assert.deepEqual(verdict(start, b.id), { ok: false, text: 'Quand Ana a buzzé, le son n’était pas encore parti chez toi.' });
  assert.deepEqual(verdict(start, a.id), { ok: false, text: 'Quand tu as buzzé, le son n’était pas encore parti chez Bob.' });
  assert.equal(b.score, 0);
  assert.equal(soundNews(g, b.id, { t: 'heard', at: 5, start: 0 }), false, 'départ inconnu');
  assert.ok(soundNews(g, b.id, { t: 'heard', at, start: 'x', drift: Infinity }));
  assert.deepEqual(g.starts[0].by[b.id], { start: null, drift: null });
});

test('une page rechargée en plein extrait garde la preuve du bon départ', () => {
  const { g, a, online, ready } = setup();
  ready(a); tick(g, CHECK, online); tick(g, nextDeadline(g), online);
  const { at } = g.play;
  soundNews(g, a.id, { t: 'heard', at, start: 50, drift: 0 });
  soundNews(g, a.id, { t: 'heard', at, start: 9000, drift: -80 });
  assert.deepEqual(g.starts[0].by[a.id], { start: 50, drift: -80 });
});

test('conclusions : calé, en retard, mesure manquante', () => {
  const row = (id, start, drift = 0) => ({ id, name: id, start, drift });
  assert.deepEqual(verdict({ rows: [row('Ana', 40), row('Bob', 120)] }), { ok: true, text: 'Son parti en même temps partout, à 0,08 s près.' });
  assert.match(verdict({ rows: [row('Ana', 40), row('Bob', 42)] }).text, /à moins de 0,05 s près/);
  assert.deepEqual(verdict({ rows: [row('Ana', 40), row('Bob', 1240)] }, 'Bob'), { ok: false, text: 'Le son est parti jusqu’à 1,2 s plus tard chez toi.' });
  assert.equal(verdict({ rows: [row('Ana', 40), { id: 'Bob', name: 'Bob', missing: true }] }).ok, null);
  assert.equal(verdict({ rows: [{ id: 'Bob', name: 'Bob', missing: true }] }).ok, null);
  assert.equal(detail(row('Ana', 40, -120)), 'Départ à +0,04 s · ensuite 0,12 s de retard');
  assert.equal(people([row('Ana'), row('Bob'), row('Max')], 'Bob'), 'Ana, Max et toi');
});
