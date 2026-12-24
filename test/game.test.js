import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN, cleanTracks, createGame, draw, join, mayControl, ownerAction, playerAction, tick, view } from '../src/game.js';
import { formatTime, guessTrack, matchAnswer, parseLinks, parseTime } from '../public/js/text.js';

const TRACKS = [
  { videoId: 'aaaaaaaaaaa', title: 'Bohemian Rhapsody', artist: 'Queen', start: 10 },
  { videoId: 'bbbbbbbbbbb', title: 'Formidable', artist: 'Stromae', start: 0 },
];

function setup(options = {}) {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', tracks: TRACKS, teams: 2, ...options });
  const [a, b, c] = ['Ana', 'Bob', 'Cléo'].map((name) => join(g, { name, token: `token-${name}` }).player);
  const [t1, t2] = Object.keys(g.teams);
  if (t1) { a.teamId = t1; b.teamId = t1; c.teamId = t2; }
  const online = [a.id, b.id, c.id];
  return { g, a, b, c, t1, t2, own: (msg, now) => ownerAction(g, msg, now, online), act: (p, msg, now) => playerAction(g, p, msg, now, online) };
}

test('le buzz met en pause au bon endroit et un seul joueur gagne', () => {
  const { g, a, c, own, act } = setup();
  own({ t: 'start' }, 0);
  assert.equal(act(a, { t: 'buzz', idx: 0 }, 500), false, 'pas de buzz avant la musique');
  own({ t: 'play' }, 1000);
  assert.equal(act(a, { t: 'buzz', idx: 0 }, 6000), true);
  assert.equal(act(c, { t: 'buzz', idx: 0 }, 6001), false);
  assert.deepEqual(g.play, { pos: 15, at: null });
});

test('une erreur bloque toute l’équipe jusqu’à ce qu’une autre se trompe', () => {
  const { g, a, b, c, own, act } = setup();
  own({ t: 'start' }, 0); own({ t: 'play' }, 0);
  act(a, { t: 'buzz', idx: 0 }, 1000); own({ t: 'judge', ok: false }, 2000);
  assert.equal(act(b, { t: 'buzz', idx: 0 }, 3000), false, 'coéquipier bloqué');
  assert.equal(act(c, { t: 'buzz', idx: 0 }, 3000), true);
  own({ t: 'judge', ok: false }, 4000);
  assert.equal(act(b, { t: 'buzz', idx: 0 }, 5000), true, 'débloqué par l’erreur adverse');
  own({ t: 'judge', ok: false }, 6000); own({ t: 'next' }, 7000);
  assert.equal(g.blocked, null, 'débloqué au morceau suivant');
});

test('titre puis artiste, points choisis par l’animateur', () => {
  const { g, a, c, t1, t2, own, act } = setup();
  own({ t: 'start' }, 0); own({ t: 'play' }, 0);
  act(a, { t: 'buzz', idx: 0 }, 1000);
  own({ t: 'judge', ok: true, parts: ['title'], points: 3 }, 2000);
  assert.equal(g.phase, 'playing');
  act(c, { t: 'buzz', idx: 0 }, 3000);
  own({ t: 'judge', ok: true, parts: ['artist'], points: 2 }, 4000);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual([g.teams[t1].score, g.teams[t2].score, a.score], [3, 2, 3]);
});

test('les joueurs ne reçoivent ni titre ni vidéo avant la révélation', () => {
  for (const mode of ['host', 'auto']) {
    const { g, a, own } = setup({ mode });
    own({ t: 'start' }, 0); own({ t: 'play' }, 0);
    for (const who of [{ role: 'player', playerId: a.id }, { role: 'tv' }, { role: 'tv', owner: true }, { role: 'host', owner: true }]) {
      if (mode === 'host' && who.role === 'host') continue;
      assert.doesNotMatch(JSON.stringify(view(g, who)), /Bohemian|Queen|Formidable/, `${mode} ${who.role}`);
    }
    const player = JSON.stringify(view(g, { role: 'player', playerId: a.id }));
    assert.doesNotMatch(player, /aaaaaaaaaaa|token-|bbbbbbbbbbb/);
    own({ t: 'reveal' }, 5000);
    assert.equal(view(g, { role: 'player', playerId: a.id }).track.title, 'Bohemian Rhapsody');
  }
  const { g, a, own } = setup({ sound: 'phones' });
  own({ t: 'start' }, 0);
  const v = view(g, { role: 'player', playerId: a.id });
  assert.equal(v.play.videoId, 'aaaaaaaaaaa');
  assert.equal(v.track, null);
});

test('sans animateur : correction, bonus, enchaînement et fin', () => {
  const { g, a, b, c, t1, t2, own, act } = setup({ mode: 'auto', duration: 20 });
  own({ t: 'start' }, 0);
  assert.equal(act(a, { t: 'answer', idx: 0, text: 'queen' }, 100), false, 'pas pendant le décompte');
  const t = COUNTDOWN + 1000;
  act(a, { t: 'answer', idx: 0, text: 'bohemian rapsody' }, t);
  act(b, { t: 'answer', idx: 0, text: 'queen' }, t);
  assert.equal(g.teams[t1].score, 3, 'titre + artiste + premier');
  act(b, { t: 'answer', idx: 0, text: 'bohemian rhapsody' }, t);
  assert.equal(g.teams[t1].score, 3, 'une équipe ne marque pas deux fois');
  act(c, { t: 'answer', idx: 0, text: 'Queen - Bohemian Rhapsody' }, t);
  assert.equal(g.teams[t2].score, 3, 'titre + artiste + les deux d’un coup');
  assert.equal(g.phase, 'reveal', 'tout le monde a trouvé');
  tick(g, g.endsAt);
  assert.equal(g.idx, 1);
  own({ t: 'pause' }, g.play.at + 5000);
  assert.equal(g.endsAt, null);
  own({ t: 'play' }, 90000);
  assert.equal(g.endsAt, 105000);
  tick(g, g.endsAt); tick(g, g.endsAt);
  assert.equal(g.phase, 'finished');
});

test('mélange de plusieurs listes : parts égales, sans doublon, sans redite', () => {
  const list = (p, n) => Array.from({ length: n }, (_, i) => ({ videoId: `${p}${i}`, title: `${p}${i}` }));
  const lists = [list('a', 100), list('b', 10), [...list('c', 10), { videoId: 'a0' }]];
  const first = draw(lists, 15);
  const share = (p, tracks) => tracks.filter((t) => t.videoId.startsWith(p)).length;
  assert.equal(new Set(first.map((t) => t.videoId)).size, 15);
  assert.ok(share('b', first) === 5 && share('a', first) >= 5, 'chaque liste compte autant');
  const played = first.map((t) => t.videoId);
  const second = draw(lists, 15, played);
  assert.ok(second.every((t) => !played.includes(t.videoId)));
  assert.equal(draw([list('a', 4)], 6, ['a0', 'a1']).length, 4, 'les anciens complètent quand il n’y a plus rien');
});

test('tout d’un coup et en premier : 4 points', () => {
  const { g, a, t1, own, act } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  act(a, { t: 'answer', idx: 0, text: 'queen bohemian rhapsody' }, COUNTDOWN + 1000);
  assert.equal(g.teams[t1].score, 4);
  assert.deepEqual([a.reply.points, a.reply.combo, a.reply.first], [4, true, true]);
});

test('seul le premier marque', () => {
  const { g, a, c, t1, t2, own, act } = setup({ mode: 'auto', race: true });
  own({ t: 'start' }, 0);
  const t = COUNTDOWN + 1000;
  act(a, { t: 'answer', idx: 0, text: 'bohemian rhapsody' }, t);
  act(c, { t: 'answer', idx: 0, text: 'bohemian rhapsody' }, t + 1);
  assert.deepEqual([g.teams[t1].score, g.teams[t2].score], [1, 0]);
  assert.deepEqual(c.reply.late, ['title']);
  assert.equal(g.phase, 'playing');
  act(c, { t: 'answer', idx: 0, text: 'queen' }, t + 2);
  assert.deepEqual([g.teams[t1].score, g.teams[t2].score], [1, 1], 'pas de bonus');
  assert.equal(g.phase, 'reveal', 'tout est trouvé, on passe à la suite');
});

test('sans animateur, chaque joueur lance et met en pause, mais ne donne pas de points', () => {
  const { g, a, own } = setup({ mode: 'auto' });
  const may = (t) => mayControl(g, { owner: false, player: a }, { t });
  assert.ok(may('start') && may('pause') && may('play'));
  own({ t: 'start' }, 0);
  for (const t of ['score', 'kick', 'reveal', 'finish', 'next', 'sound']) assert.equal(may(t), false, t);
  own({ t: 'reveal' }, 6000);
  assert.ok(may('next'));
  assert.equal(mayControl(g, { owner: false, player: undefined }, { t: 'pause' }), false);
  const hosted = setup();
  assert.equal(mayControl(hosted.g, { owner: false, player: hosted.a }, { t: 'play' }), false);
});

test('retour avec le même téléphone, pseudos uniques', () => {
  const { g, a } = setup();
  assert.equal(join(g, { name: 'autre', token: 'token-Ana' }).player.id, a.id);
  assert.ok(join(g, { name: 'ana', token: 'x' }).error);
});

test('correction des réponses', () => {
  const ok = (guess, answer, kind) => assert.equal(matchAnswer(guess, answer, kind), 'exact', `${guess} / ${answer}`);
  const no = (guess, answer, kind) => assert.notEqual(matchAnswer(guess, answer, kind), 'exact', `${guess} / ${answer}`);
  ok('je te promet', 'Je te promets');
  ok('beatles', 'The Beatles', 'artist');
  ok('L’Aventurier', 'l aventurier');
  ok('daft punk get lucky', 'Get Lucky (feat. Pharrell Williams)');
  ok('beyonce', 'Beyoncé', 'artist');
  ok('jay z', 'JAY-Z & Alicia Keys', 'artist');
  ok('acdc', 'AC/DC', 'artist');
  ok('99 luftballons', '99 Luftballons');
  ok('one', 'One');
  no('on', 'One');
  no('madonna', 'Queen', 'artist');
  no('the', 'The Beatles', 'artist');
  no('bohemian', 'Bohemian Rhapsody');
  assert.equal(matchAnswer('', 'x'), null);
  assert.equal(matchAnswer('bohemian', 'Bohemian Rhapsody'), 'close');
  assert.equal(matchAnswer('jackson', 'Michael Jackson', 'artist'), 'close');
  assert.equal(matchAnswer('thriller', 'Bohemian Rhapsody'), null);
  ok('unravel', 'unravel / アンラベル');
});

test('liens, temps et titres YouTube', () => {
  assert.deepEqual(parseLinks('https://youtu.be/dQw4w9WgXcQ?t=43 texte youtube.com/watch?v=aaaaaaaaaaa&list=PL1234567890\nhttps://music.youtube.com/playlist?list=PL1234567890 https://evil.com/?youtube&v=aaaaaaaaaab'), [
    { videoId: 'dQw4w9WgXcQ', start: 43 }, { videoId: 'aaaaaaaaaaa', start: 0 }, { playlistId: 'PL1234567890' }]);
  assert.equal(parseTime('1:23'), 83);
  assert.equal(parseTime('1m5s'), 65);
  assert.equal(formatTime(83), '1:23');
  assert.deepEqual(guessTrack('Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official'), { artist: 'Queen', title: 'Bohemian Rhapsody' });
  assert.deepEqual(guessTrack('【Ado】unravel 歌いました', 'Ado'), { artist: 'Ado', title: 'unravel' });
  assert.deepEqual(guessTrack('Formidable', 'Stromae - Topic'), { artist: 'Stromae', title: 'Formidable' });
  assert.deepEqual(guessTrack('Indochine - L\'aventurier (Clip officiel)', 'IndochineVEVO'), { artist: 'Indochine', title: 'L\'aventurier' });
});

test('listes toutes prêtes : chaque morceau est valide, unique, et sa réponse est acceptée', async () => {
  const { readFile } = await import('node:fs/promises');
  const lists = JSON.parse(await readFile(new URL('../public/listes-de-base.json', import.meta.url)));
  const seen = new Set();
  for (const list of lists) {
    assert.match(list.id, /^[a-z0-9-]{1,30}$/);
    assert.equal(cleanTracks(list.tracks).length, list.tracks.length);
    for (const t of list.tracks) {
      assert.deepEqual(cleanTracks([t])[0], t);
      assert.ok(!seen.has(t.videoId), `doublon : ${t.title}`);
      seen.add(t.videoId);
      for (const part of t.title.split(' / ')) assert.equal(matchAnswer(part, t.title), 'exact', part);
      if (t.artist) assert.equal(matchAnswer(t.artist.split(/,|\s\/\s/)[0], t.artist, 'artist'), 'exact', t.artist);
    }
  }
});

test('un morceau sans artiste n’en demande pas', () => {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', mode: 'auto', tracks: [{ videoId: 'aaaaaaaaaaa', title: 'Star Wars' }] });
  ownerAction(g, { t: 'start' }, 0);
  assert.deepEqual(view(g, { role: 'player' }).asks, { title: true, artist: false });
});
