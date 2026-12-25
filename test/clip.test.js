// Chronomètre autour du buzzer : mêmes valeurs pour tous, d'après l'état du serveur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN, RESUME, createGame, join, ownerAction, playerAction, tick, view } from '../src/game.js';
import { SEGMENTS, clipAt, litSegments, urgency } from '../public/js/clip.js';

function setup(options) {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', tracks: [
    { videoId: 'aaaaaaaaaaa', title: 'Un', artist: 'Queen', start: 10, end: 60 },
    { videoId: 'bbbbbbbbbbb', title: 'Deux', artist: 'Stromae', start: 0 },
  ], teams: 0, ...options });
  const [a, b] = ['Ana', 'Bob'].map((name) => join(g, { name, token: `token-${name}` }).player);
  const online = [a.id, b.id];
  const own = (msg, now) => ownerAction(g, msg, now, online);
  own({ t: 'start' }, 0);
  return { g, a, own, online, act: (msg, now) => playerAction(g, a, { idx: g.idx, ...msg }, now, online),
    clip: (t) => clipAt(view(g, { role: 'player', playerId: a.id }, online), t) };
}

test('extrait automatique : anneau plein au départ, vide à la fin, proportionnel à la durée', () => {
  for (const duration of [10, 24, 45]) {
    const { clip } = setup({ mode: 'auto', answer: 'buzz', duration });
    const total = duration * 1000;
    assert.deepEqual(clip(0), { total, left: total, running: false }, 'le décompte ne l’entame pas');
    assert.equal(litSegments(clip(COUNTDOWN)), SEGMENTS);
    assert.equal(litSegments(clip(COUNTDOWN + total / 2)), SEGMENTS / 2);
    assert.equal(litSegments(clip(COUNTDOWN + total - 1)), 1);
    assert.deepEqual(clip(COUNTDOWN + total + 500), { total, left: 0, running: false });
  }
});

test('pause, buzz et reprise : le chronomètre se fige puis repart du même point', () => {
  const { g, own, act, clip, online } = setup({ mode: 'auto', answer: 'buzz', duration: 30, answerTime: 15 });
  const t = COUNTDOWN + 12000;
  own({ t: 'pause' }, t);
  assert.deepEqual(clip(t + 60000), { total: 30000, left: 18000, running: false });
  own({ t: 'play' }, t + 60000);
  assert.deepEqual(clip(t + 61000), { total: 30000, left: 17000, running: true });
  act({ t: 'buzz' }, t + 62000);
  assert.deepEqual(clip(t + 70000), { total: 30000, left: 16000, running: false });
  const late = t + 62000 + 15000;
  tick(g, late, online);
  assert.equal(clip(late).left, 16000, 'il attend la reprise de la musique');
  assert.equal(clip(late + RESUME + 1000).left, 15000);
});

test('avec animateur : durée réelle de l’extrait si sa fin est réglée, sinon pas de chronomètre', () => {
  const { own, act, clip } = setup({ mode: 'host' });
  assert.deepEqual(clip(0), { total: 50000, left: 50000, running: false });
  own({ t: 'play' }, 1000);
  assert.deepEqual(clip(11000), { total: 50000, left: 40000, running: true });
  own({ t: 'pause' }, 11000);
  assert.deepEqual(clip(99000), { total: 50000, left: 40000, running: false });
  own({ t: 'play' }, 100000);
  act({ t: 'buzz' }, 105000);
  assert.deepEqual(clip(110000), { total: 50000, left: 35000, running: false });
  own({ t: 'judge', ok: false }, 120000);
  assert.deepEqual(clip(121000), { total: 50000, left: 34000, running: true });
  own({ t: 'seek', pos: 0 }, 121000);
  assert.equal(clip(121000).left, 50000, 'jamais plus que la durée de l’extrait');
  own({ t: 'next' }, 122000);
  assert.equal(clip(122000), null);
});

test('orange sous 5 secondes, rouge sous 3', () => {
  assert.deepEqual([5001, 5000, 3001, 3000, 0].map((left) => urgency({ left })), ['', 'soon', 'soon', 'last', 'last']);
});
