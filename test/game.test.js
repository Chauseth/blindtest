import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN, REVEAL, drawRounds, suspend, cleanTracks, createGame, draw, join, mayControl, ownerAction, playerAction, settleSkip, tick, view } from '../src/game.js';
import { catalogue } from '../src/catalog.js';
import { difficulties, suits } from '../public/js/catalog.js';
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
  const act = (p, msg, now) => playerAction(g, p, msg, now, online);
  // Deux voix sur trois : la réponse s'affiche.
  const skip = (now) => [a, b].every((p) => act(p, { t: 'skip', idx: g.idx, on: true }, now));
  return { g, a, b, c, t1, t2, online, skip, act, own: (msg, now) => ownerAction(g, msg, now, online) };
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
    const { g, a, own, skip } = setup({ mode });
    own({ t: 'start' }, 0); own({ t: 'play' }, 0);
    for (const who of [{ role: 'player', playerId: a.id }, { role: 'tv' }, { role: 'tv', owner: true }, { role: 'host', owner: true }]) {
      if (mode === 'host' && who.role === 'host') continue;
      assert.doesNotMatch(JSON.stringify(view(g, who)), /Bohemian|Queen|Formidable/, `${mode} ${who.role}`);
    }
    const player = JSON.stringify(view(g, { role: 'player', playerId: a.id }));
    assert.doesNotMatch(player, /aaaaaaaaaaa|token-|bbbbbbbbbbb/);
    if (mode === 'host') own({ t: 'reveal' }, 5000);
    else skip(5000);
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

test('seul le créateur pilote la partie automatique', () => {
  const { g, a, own, skip } = setup({ mode: 'auto' });
  const may = (t) => mayControl(g, { owner: false, player: a }, { t });
  for (const t of ['start', 'pause', 'play','review']) assert.equal(may(t), false);
  assert.ok(mayControl(g, { owner: true }, { t: 'pause' }));
  own({ t: 'start' }, 0);
  for (const t of ['score', 'kick', 'reveal', 'finish', 'next', 'sound']) assert.equal(may(t), false, t);
  skip(6000);
  assert.equal(may('next'), false);
  assert.equal(mayControl(g, { owner: false, player: undefined }, { t: 'pause' }), false);
  const hosted = setup();
  assert.equal(mayControl(hosted.g, { owner: false, player: hosted.a }, { t: 'play' }), false);
});

test('passer un morceau : il faut plus de la moitié des joueurs connectés', () => {
  for (const answer of ['free', 'buzz']) {
    const { g, a, b, c, own, act } = setup({ mode: 'auto', answer });
    const vote = { t: 'skip', idx: 0, on: true };
    const seen = (p) => view(g, { role: 'player', playerId: p.id }, [a.id, b.id, c.id]).skip;
    own({ t: 'start' }, 0);
    assert.equal(own({ t: 'reveal' }, 5000), false, 'le créateur ne décide plus seul');
    assert.ok(act(a, vote, 5000));
    assert.equal(act(a, vote, 5001), false, 'une seule voix par joueur');
    assert.deepEqual([g.phase, g.play.at], ['playing', COUNTDOWN], 'la musique continue');
    assert.deepEqual([seen(a), seen(b)], [{ votes: 1, names: ['Ana'], needed: 2, mine: true }, { votes: 1, names: ['Ana'], needed: 2, mine: false }]);
    assert.ok(act(a, { ...vote, on: false }, 5100), 'vote retiré');
    assert.ok(act(b, vote, 5200));
    assert.equal(g.phase, 'playing');
    assert.equal(act(c, { ...vote, idx: 1 }, 5300), false, 'vote d’un autre morceau');
    own({ t: 'pause' }, 5400);
    assert.equal(act(c, vote, 5500), false, 'pas pendant la pause');
    own({ t: 'play' }, 5600);
    assert.ok(act(c, vote, 6000));
    assert.deepEqual([g.phase, g.last.kind, g.endsAt], ['reveal', 'skip', 6000 + REVEAL]);
    assert.equal(act(a, vote, 6100), false);
    tick(g, g.endsAt);
    assert.deepEqual([g.idx, seen(b)], [1, { votes: 0, names: [], needed: 2, mine: false }], 'les votes repartent de zéro');
  }
});

test('passer un morceau : égalité, départs, retardataire sans équipe et partie déjà ouverte', () => {
  const { g, a, b, c, own, online } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  delete g.skips;
  const vote = (p, now, on) => playerAction(g, p, { t: 'skip', idx: 0, on: true }, now, on);
  const late = join(g, { name: 'Dan', token: 'token-dan' }).player;
  assert.equal(vote(late, 5000, [...online, late.id]), false, 'sans équipe, on ne joue pas encore');
  assert.ok(vote(a, 5000, [a.id, a.id, b.id, late.id]), 'deux onglets ne comptent qu’une fois');
  assert.equal(g.phase, 'playing', 'une voix sur deux ne suffit pas');
  assert.equal(settleSkip(g, 5500, [b.id, c.id]), false, 'la voix d’un absent ne compte pas');
  assert.ok(settleSkip(g, 6000, [a.id]), 'le départ des autres rend la majorité');
  assert.equal(g.phase, 'reveal');
  assert.equal(settleSkip(g, 6001, [a.id]), false);
  const hosted = setup();
  hosted.own({ t: 'start' }, 0); hosted.own({ t: 'play' }, 0);
  assert.equal(hosted.act(hosted.a, { t: 'skip', idx: 0, on: true }, 1000), false, 'l’animateur garde la main');
});

test('retour avec le même téléphone, pseudos uniques', () => {
  const { g, a } = setup();
  assert.equal(join(g, { name: 'autre', token: 'token-Ana' }).player.id, a.id);
  assert.ok(join(g, { name: 'ana', token: 'x' }).error);
});

test('réponses dictées : même son, autre orthographe', () => {
  const same = (guess, answer, kind, aliases) => assert.equal(matchAnswer(guess, answer, kind, 'normal', aliases), 'exact', `${guess} / ${answer}`);
  same('Winks', 'Winx Club', 'title', 'Winx');
  same('winks club', 'Winx Club');
  same('scoubidou', 'Scooby-Doo');
  same('je crois que c’est Vayana', 'Vaiana / Le bleu lumière');
  same('va yana', 'Vaiana');
  assert.notEqual(matchAnswer('Winks', 'Winx', 'title', 'strict'), 'exact');
  for (const [guess, answer] of [['Marcia Baïla', 'Bella'], ['Cotton Eye Joe', 'Hey Joe'], ['What Is Love', 'This Love'], ['pas', 'Bad']]) {
    assert.notEqual(matchAnswer(guess, answer), 'exact', `${guess} / ${answer}`);
  }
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
  const lists = JSON.parse(await readFile(new URL('../src/listes-de-base.json', import.meta.url)));
  const themeIds = new Set(catalogue(lists).map((l) => l.id));
  const seen = new Set();
  for (const list of lists) {
    assert.match(list.id, /^[a-z0-9-]{1,30}$/);
    // Une partie se limite à 300 morceaux, pas une catégorie du catalogue : on nettoie donc un par un.
    assert.equal(list.tracks.flatMap((t) => cleanTracks([t])).length, list.tracks.length);
    for (const t of list.tracks) {
      const { revision, themes, level, ...track } = t;
      assert.ok([1, 2, 3].includes(level), `sans difficulté : ${list.id} ${t.videoId}`);
      if (themes) for (const id of themes) assert.ok(themeIds.has(id), `thème inconnu : ${id}`);
      if (revision !== undefined) assert.ok(Number.isInteger(revision) && revision > 0);
      assert.deepEqual(cleanTracks([track])[0], track);
      assert.ok(!seen.has(t.videoId), `doublon : ${t.title}`);
      seen.add(t.videoId);
      for (const part of t.title.split(' / ')) assert.equal(matchAnswer(part, t.title), 'exact', part);
      if (t.artist) assert.equal(matchAnswer(t.artist.split(/,|\s\/\s/)[0], t.artist, 'artist'), 'exact', t.artist);
    }
  }
});

test('catalogue : chaque thème est bien fourni et sans doublon', async () => {
  const { catalog } = await import('../src/catalog.js');
  assert.equal(catalog.length, 19);
  for (const list of catalog) {
    assert.ok(list.tracks.length >= 200, `${list.name} : ${list.tracks.length}`);
    assert.ok(list.tracks.length <= 700, list.name);
    // De quoi enchaîner plusieurs parties sans répétition, même dans les choix les plus étroits.
    for (const id of Object.keys(difficulties)) assert.ok(list.tracks.filter((t) => suits(t, id)).length >= 45, `${list.name}, ${id}`);
    assert.equal(new Set(list.tracks.map((t) => t.videoId)).size, list.tracks.length, list.name);
  }
});

test('un morceau sans artiste n’en demande pas', () => {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', mode: 'auto', tracks: [{ videoId: 'aaaaaaaaaaa', title: 'Star Wars' }] });
  ownerAction(g, { t: 'start' }, 0);
  assert.deepEqual(view(g, { role: 'player' }).asks, { title: true, artist: false });
});

test('buzz en pause et réponse hors délai refusés avant même le réveil de l’alarme', () => {
  for (const mode of ['host', 'auto']) {
    const { g, a, own, act } = setup({ mode });
    own({ t: 'start' }, 0);
    own({ t: 'play' }, 0);
    const msg = { t: mode === 'auto' ? 'answer' : 'buzz', idx: 0, text: 'Queen' };
    if (g.endsAt) assert.equal(act(a, msg, g.endsAt), false);
    own({ t: 'pause' }, 6000);
    assert.equal(act(a, msg, 6001), false);
    assert.equal(a.score, 0);
  }
});

test('répartition au lancement et choix obligatoire pour un retardataire', () => {
  const { g, a, own, act, t1 } = setup({ mode: 'auto' });
  a.teamId = null;
  own({ t: 'start' }, 0);
  assert.ok(g.teams[a.teamId]);
  const late = join(g, { name: 'Lou', token: 'late' }).player;
  const msg = { t: 'answer', idx: 0, text: 'Queen' };
  assert.equal(act(late, msg, 5000), false);
  act(late, { t: 'team', teamId: t1 }, 5100);
  assert.ok(act(late, msg, 5200));
});

test('déconnexion générale pendant la lecture et la révélation', () => {
  const { g, own } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  const end = g.endsAt;
  suspend(g, 9000);
  assert.equal(g.left, end - 9000);
  assert.equal(tick(g, 90000), false);
  own({ t: 'play' }, 95000);
  assert.equal(g.endsAt, 95000 + end - 9000);
  tick(g, g.endsAt);
  suspend(g, g.endsAt - 1000);
  assert.equal(g.phase, 'reveal');
  assert.equal(g.endsAt, null);
  own({ t: 'next' }, 140000);
  assert.equal(g.idx, 1);
});

test('soirée sans doublons, manches express et points doubles cumulés', () => {
  const { tracks, plan } = drawRounds([TRACKS, [TRACKS[0]]], [
    { name: 'A', count: 1, rule: 'sprint' }, { name: 'B', count: 1, rule: 'double' },
  ]);
  assert.deepEqual(tracks, [TRACKS[1], TRACKS[0]]);
  const { g, a, own, act } = setup({ mode: 'auto', tracks, plan });
  own({ t: 'start' }, 0);
  assert.equal(g.endsAt, COUNTDOWN + 10000);
  act(a, { t: 'answer', idx: 0, text: 'Stromae' }, 5000);
  tick(g, g.endsAt); tick(g, g.endsAt);
  assert.equal(view(g, { role: 'tv' }).round.number, 2);
  act(a, { t: 'answer', idx: 1, text: 'Queen Bohemian Rhapsody' }, g.play.at + 1);
  assert.equal(a.score, 9);
});

test('variantes, tolérance et fin personnalisée', () => {
  assert.equal(matchAnswer('SNK', 'Autre', 'title', 'strict', 'AOT;SNK'), 'exact');
  assert.notEqual(matchAnswer('exemplee', 'exemple', 'title', 'strict'), 'exact');
  assert.equal(matchAnswer('exomplo', 'exemple', 'title', 'loose'), 'exact');
  const tracks = [{ ...TRACKS[0], end: 15, titleAliases: 'Rhapsodie;BR' }];
  const { g, a, own, act } = setup({ mode: 'auto', tracks });
  own({ t: 'start' }, 0);
  assert.equal(g.endsAt, COUNTDOWN + 5000);
  assert.ok(!JSON.stringify(view(g, { role: 'player' })).includes('Rhapsodie'));
  act(a, { t: 'answer', idx: 0, text: 'BR' }, 5000);
  assert.equal(a.score, 1);
  tick(g,g.endsAt);
  assert.equal(g.play.at, null);
});

test('contester la réponse de n’importe qui, sans double attribution', () => {
  const { g, a, b, c, t1, own, act, skip } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  act(a, { t: 'answer', idx: 0, text: 'ma réponse' }, 6000);
  const claim = { t: 'claim', idx: 0, n: 0 };
  assert.equal(act(c, claim, 6100), false, 'pas avant la révélation');
  assert.equal(view(g, { role: 'player', playerId: b.id }).tries, undefined);
  skip(6500);
  assert.equal(act(c, { ...claim, n: 4 }, 7000), false);
  assert.ok(act(c, claim, 7000), 'un adversaire peut contester');
  assert.equal(act(b, claim, 7001), false, 'une seule fois');
  assert.equal(g.endsAt, null);
  const seen = view(g, { role: 'player', playerId: b.id });
  assert.deepEqual([seen.contested, seen.tries[0].text, seen.tries[0].claim.by], [true, 'ma réponse', 'Cléo']);
  const review = { t: 'review', idx: 0, n: 0, parts: ['title'] };
  assert.ok(own(review, 9000));
  assert.equal(own(review, 9001), false);
  assert.deepEqual([a.score, g.teams[t1].score, g.claims[0].status], [1, 1, 'accepted']);
  assert.ok(g.endsAt > 9000);
});

test('réponses libres : refuser une bonne réponse retire ses points et rend les bonus au suivant', () => {
  const { g, a, c, own, act } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  act(a, { t: 'answer', idx: 0, text: 'Queen Bohemian Rhapsody' }, 6000);
  act(c, { t: 'answer', idx: 0, text: 'Queen Bohemian Rhapsody' }, 6001);
  assert.deepEqual([g.phase, a.score, c.score], ['reveal', 4, 3]);
  // Correction directe, sans que personne ait contesté.
  assert.ok(own({ t: 'review', idx: 0, n: 0, parts: [] }, 7000));
  assert.deepEqual([a.score, c.score, g.found.first], [0, 4, 'Cléo']);
  assert.ok(own({ t: 'review', idx: 0, n: 0, parts: ['title', 'artist'] }, 7100));
  assert.deepEqual([a.score, c.score], [4, 3], 'aller et retour sans perte');
  assert.equal(own({ t: 'review', idx: 0, n: 0, parts: ['title', 'artist'] }, 7200), false);
});

test('seul le premier marque : refuser le premier donne le point au deuxième', () => {
  const { g, a, c, own, act, skip } = setup({ mode: 'auto', race: true });
  own({ t: 'start' }, 0);
  for (const p of [a, c]) act(p, { t: 'answer', idx: 0, text: 'Queen' }, 6000);
  skip(6500);
  own({ t: 'review', idx: 0, n: 0, parts: [] }, 7000);
  assert.deepEqual([a.score, c.score, g.found.artist], [0, 1, 'Cléo']);
});

test('beaucoup de mauvaises réponses : seules les dernières sont gardées, jamais aux dépens d’une bonne', () => {
  const { g, a, own, act } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  act(a, { t: 'answer', idx: 0, text: 'Queen' }, 6000);
  for (let i = 0; i < 25; i++) act(a, { t: 'answer', idx: 0, text: 'zzz' + i }, 6001 + i);
  assert.equal(g.tries.length, 11);
  assert.deepEqual([g.tries[0].text, g.tries.at(-1).text], ['Queen', 'zzz24']);
});

test('morceau commencé avant cette évolution : on joue normalement, sans correction possible', () => {
  const { g, a, own, act, skip } = setup({ mode: 'auto' });
  own({ t: 'start' }, 0);
  delete g.paid; delete g.tries;
  assert.ok(act(a, { t: 'answer', idx: 0, text: 'Queen' }, 6000));
  assert.equal(a.score, 1);
  g.claims = { [a.id]: { text: 'x', status: 'pending' } };
  skip(6500);
  assert.equal(act(a, { t: 'claim', idx: 0, n: 0 }, 6600), false);
  assert.equal(own({ t: 'review', idx: 0, n: 0, parts: [] }, 6600), false);
  assert.ok(own({ t: 'next' }, 6700), 'une ancienne demande ne bloque pas la suite');
});

test('pause sur l’écran de la réponse : le morceau suivant attend la reprise', () => {
  for (const answer of ['free', 'buzz']) {
    const { g, a, own, act, skip } = setup({ mode: 'auto', answer });
    const seen = () => view(g, { role: 'player', playerId: a.id }).paused;
    own({ t: 'start' }, 0);
    skip(6000);
    assert.equal(seen(), false);
    assert.ok(own({ t: 'pause' }, 8000));
    assert.equal(own({ t: 'pause' }, 8001), false, 'double clic');
    assert.deepEqual([g.phase, g.endsAt, g.left, g.play.at, seen()], ['reveal', null, 7000, null, true]);
    assert.equal(tick(g, 900000), false);
    assert.ok(own({ t: 'play' }, 60000));
    assert.equal(own({ t: 'play' }, 60001), false);
    assert.deepEqual([g.endsAt, g.left, g.play.at], [67000, null, 60000]);
    own({ t: 'pause' }, 61000);
    assert.ok(own({ t: 'next' }, 62000));
    assert.deepEqual([g.idx, g.phase, g.left], [1, 'playing', null]);
  }
});

test('pause et contestation ne se gênent pas, et un départ général se reprend', () => {
  const { g, a, own, act, skip } = setup({ mode: 'auto', tracks: [{ ...TRACKS[0], end: 40 }, TRACKS[1]] });
  own({ t: 'start' }, 0);
  act(a, { t: 'answer', idx: 0, text: 'ma réponse' }, 6000);
  skip(6500);
  own({ t: 'pause' }, 7000);
  assert.ok(act(a, { t: 'claim', idx: 0, n: 0 }, 7100));
  assert.equal(own({ t: 'play' }, 7200), false, 'la contestation d’abord');
  own({ t: 'review', idx: 0, n: 0, parts: [] }, 8000);
  assert.equal(g.endsAt, null, 'toujours en pause');
  assert.ok(own({ t: 'play' }, 9000));
  assert.equal(g.play.at, null, 'extrait terminé : la musique ne repart pas');
  suspend(g, 10000);
  assert.ok(own({ t: 'play' }, 20000));
  assert.ok(g.endsAt > 20000);
});

test('laisser tourner la vidéo après la réponse, jusqu’à « morceau suivant »', () => {
  for (const answer of ['free', 'buzz']) {
    const { g, a, own, act, skip } = setup({ mode: 'auto', answer, tracks: [{ ...TRACKS[0], end: 40 }, TRACKS[1]] });
    const seen = () => { const v = view(g, { role: 'player', playerId: a.id }); return [v.paused, v.stay]; };
    own({ t: 'start' }, 0);
    if (answer === 'free') act(a, { t: 'answer', idx: 0, text: 'ma réponse' }, 5000);
    assert.equal(own({ t: 'stay', idx: 0 }, 5500), false, 'pas avant la réponse');
    skip(6000);
    const { pos } = g.play;
    assert.equal(own({ t: 'stay', idx: 1 }, 7000), false, 'un autre morceau');
    assert.ok(own({ t: 'stay', idx: 0 }, 7000));
    assert.equal(own({ t: 'stay', idx: 0 }, 7001), false, 'double clic');
    assert.deepEqual([g.endsAt, g.play, seen()], [null, { pos, at: 7000 }, [false, true]], 'l’extrait reprend là où il s’est arrêté');
    assert.equal(tick(g, 900000), false, 'rien ne passe tout seul');
    if (answer === 'free') {
      assert.ok(act(a, { t: 'claim', idx: 0, n: 0 }, 900000));
      assert.equal(own({ t: 'next' }, 900001), false, 'la contestation d’abord');
      own({ t: 'review', idx: 0, n: 0, parts: [] }, 900002);
      assert.deepEqual([g.endsAt, g.play.at], [null, 7000], 'la contestation ne relance pas le chrono');
    }
    assert.ok(own({ t: 'pause' }, 907000));
    assert.deepEqual([g.play, seen()], [{ pos: pos + 900, at: null }, [true, true]]);
    assert.ok(own({ t: 'play' }, 910000));
    assert.deepEqual([g.play.at, g.endsAt], [910000, null]);
    assert.ok(own({ t: 'next' }, 920000));
    skip(926000);
    assert.equal(g.endsAt, 926000 + REVEAL, 'le choix ne vaut que pour ce morceau');
    own({ t: 'pause' }, 927000);
    assert.ok(own({ t: 'stay', idx: 1 }, 930000), 'possible depuis la pause');
    assert.deepEqual([g.left, seen()], [null, [false, true]]);
  }
});

test('le thème de la partie est rappelé à tous, sans désigner celui du morceau en cours', () => {
  const tracks = [{ videoId: 'aaaaaaaaaaa', title: 'Un', sourceId: 'x' }];
  const g = createGame({ code: 'BCDF', ownerToken: 'o', mode: 'host', tracks, themes: ['Années 80', 'Rock'] });
  for (const role of ['player', 'tv', 'host']) assert.deepEqual(view(g, { role }).themes, ['Années 80', 'Rock']);
  ownerAction(g, { t: 'start' }, 0);
  assert.deepEqual(view(g, { role: 'player' }).themes, ['Années 80', 'Rock']);
  // Un morceau ajouté en direct n'appartient à aucun des thèmes annoncés.
  ownerAction(g, { t: 'addTracks', tracks: [{ videoId: 'bbbbbbbbbbb', title: 'Deux' }] }, 0);
  ownerAction(g, { t: 'next' }, 0);
  assert.deepEqual(view(g, { role: 'player' }).themes, []);
  // Une partie ouverte avant cette évolution n'a pas de thèmes enregistrés.
  delete g.themes;
  ownerAction(g, { t: 'goto', idx: 0 }, 0);
  assert.deepEqual(view(g, { role: 'player' }).themes, []);
});
