// Buzzer automatique : règles, chronomètres, équité et confidentialité.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AWAY, BLOCK, COUNTDOWN, RESUME, REVEAL, away, back, createGame, drawRounds, formatOf, join, nextDeadline, ownerAction, playerAction, suspend, tick, view } from '../src/game.js';

const TRACKS = [
  { videoId: 'aaaaaaaaaaa', title: 'Bohemian Rhapsody', artist: 'Queen', start: 10 },
  { videoId: 'bbbbbbbbbbb', title: 'Formidable', artist: 'Stromae', start: 0 },
];
const BOTH = 'Queen Bohemian Rhapsody';

function setup(options = {}) {
  const g = createGame({ code: 'BCDF', ownerToken: 'o', mode: 'auto', answer: 'buzz', tracks: TRACKS, teams: 2, ...options });
  const [a, b, c] = ['Ana', 'Bob', 'Cléo'].map((name) => join(g, { name, token: `token-${name}` }).player);
  const [t1, t2] = Object.keys(g.teams);
  if (t1) { a.teamId = t1; b.teamId = t1; c.teamId = t2; }
  const online = [a.id, b.id, c.id];
  const own = (msg, now) => ownerAction(g, msg, now, online);
  const act = (p, msg, now) => playerAction(g, p, msg, now, online);
  own({ t: 'start' }, 0);
  return { g, a, b, c, t1, t2, online, own, act,
    buzz: (p, now) => act(p, { t: 'buzz', idx: g.idx }, now),
    answer: (p, text, now, id = g.buzz?.id) => act(p, { t: 'answer', idx: g.idx, buzz: id, text }, now),
    see: (p) => view(g, { role: 'player', playerId: p.id }, online) };
}
const T = COUNTDOWN + 5000;

test('buzz simultanés : un seul gagnant, musique et extrait suspendus', () => {
  const { g, a, b, c, buzz, answer, see } = setup();
  assert.equal(buzz(a, COUNTDOWN - 1), false, 'pas pendant le décompte');
  assert.ok(buzz(a, T));
  assert.equal(buzz(c, T), false);
  assert.equal(buzz(a, T), false, 'double clic');
  assert.deepEqual(g.play, { pos: 15, at: null });
  assert.equal(g.endsAt, T + 15000);
  assert.equal(see(c).buzz.name, 'Ana');
  assert.equal(answer(c, BOTH, T + 10), false, 'seul le gagnant répond');
  assert.equal(answer(b, BOTH, T + 10), false, 'pas même un coéquipier');
});

test('titre et artiste ensemble : 3 points, révélation puis morceau suivant', () => {
  const { g, a, t1, buzz, answer } = setup();
  buzz(a, T);
  const { id } = g.buzz;
  assert.ok(answer(a, BOTH, T + 4000));
  assert.deepEqual([g.phase, a.score, g.teams[t1].score, g.last.kind, g.last.points], ['reveal', 3, 3, 'right', 3]);
  assert.equal(answer(a, BOTH, T + 4001, id), false, 'une seule proposition par buzz');
  assert.equal(a.score, 3);
  assert.equal(g.endsAt, T + 4000 + REVEAL);
  tick(g, g.endsAt);
  assert.deepEqual([g.idx, g.phase, g.buzz], [1, 'playing', null]);
});

test('réponse partielle : la musique reprend sans perdre une milliseconde, et rien n’est payé deux fois', () => {
  const { g, a, c, buzz, answer, see } = setup({ duration: 30 });
  buzz(a, T);
  const left = COUNTDOWN + 30000 - T;
  answer(a, 'bohemian rapsody', T + 14000);
  assert.deepEqual([g.phase, a.score, g.last.kind, g.last.parts], ['playing', 1, 'partial', ['title']]);
  assert.deepEqual(g.play, { pos: 15, at: T + 14000 + RESUME });
  assert.equal(g.endsAt - g.play.at, left);
  assert.equal(buzz(c, g.play.at - 1), false, 'pas avant la reprise');
  const again = g.play.at + 1000;
  buzz(c, again);
  answer(c, BOTH, again + 10);
  assert.deepEqual([g.phase, a.score, c.score], ['reveal', 1, 1], 'l’artiste seulement, sans bonus');
  assert.deepEqual(see(a).found, { title: 'Ana', artist: 'Cléo' });
});

test('mauvaise réponse : équipe bloquée, puis libérée par une autre erreur ou après 5 secondes', () => {
  const { g, a, b, c, buzz, answer, see } = setup();
  buzz(a, T);
  answer(a, 'thriller', T + 1000);
  const start = g.play.at;
  assert.equal(g.last.kind, 'wrong');
  assert.equal(g.blockedUntil, start + BLOCK);
  assert.ok(see(b).me.blocked && !see(c).me.blocked);
  assert.equal(buzz(b, start + 100), false, 'toute l’équipe est bloquée');
  buzz(c, start + 200);
  answer(c, 'thriller', start + 300);
  const resumed = g.play.at;
  assert.equal(buzz(c, resumed + 1), false);
  assert.ok(buzz(b, resumed + 1), 'libérée par l’erreur adverse');
  answer(b, 'thriller', resumed + 2);
  const until = g.blockedUntil;
  assert.equal(nextDeadline(g), until);
  assert.equal(buzz(a, until - 1), false);
  assert.ok(tick(g, until));
  assert.deepEqual([g.blocked, g.phase], [null, 'playing']);
  assert.ok(buzz(a, until + 1));
});

test('déblocage accepté à l’heure même si l’alarme a du retard', () => {
  const { g, a, buzz, answer } = setup();
  buzz(a, T); answer(a, 'non', T + 1);
  assert.ok(buzz(a, g.blockedUntil));
});

test('personne n’est bloqué quand il n’y a pas d’autre équipe connectée', () => {
  const { g, a, b, buzz } = setup();
  buzz(a, T);
  playerAction(g, a, { t: 'answer', idx: 0, buzz: g.buzz.id, text: 'non' }, T + 1, [a.id, b.id]);
  assert.equal(g.blocked, null);
  assert.ok(buzz(a, g.play.at));
});

test('délai expiré : réponse tardive refusée, musique relancée avec tout son temps', () => {
  const { g, a, c, buzz, answer } = setup({ answerTime: 5 });
  const left = g.endsAt - T;
  buzz(a, T);
  const { id } = g.buzz;
  assert.equal(g.endsAt, T + 5000);
  assert.equal(answer(a, BOTH, T + 5000), false, 'trop tard, même avant l’alarme');
  assert.ok(tick(g, T + 5000));
  assert.deepEqual([g.last.kind, g.phase, a.score], ['timeout', 'playing', 0]);
  assert.equal(g.endsAt - g.play.at, left);
  buzz(c, g.play.at);
  assert.equal(answer(a, BOTH, g.endsAt - 100, id), false);
  assert.equal(answer(c, BOTH, g.endsAt - 100, id), false, 'ancien numéro de buzz');
  assert.deepEqual([createGame({ answerTime: 2 }).answerTime, createGame({ answerTime: 99 }).answerTime, createGame({}).answerTime], [5, 30, 15]);
});

test('déconnexion pendant son tour : on attend un peu, puis la partie continue', () => {
  const { g, a, c, buzz, answer } = setup();
  buzz(a, T);
  assert.equal(away(g, c.id, T + 1), false);
  assert.ok(away(g, a.id, T + 1000));
  assert.equal(nextDeadline(g), T + 1000 + AWAY);
  assert.ok(back(g, a.id, true));
  assert.equal(g.endsAt, T + 15000, 'il retrouve son temps restant');
  away(g, a.id, T + 2000);
  assert.ok(tick(g, T + 2000 + AWAY));
  assert.deepEqual([g.phase, g.buzz], ['playing', null]);
  assert.ok(buzz(c, g.play.at));
  assert.ok(answer(c, BOTH, g.play.at === null ? g.endsAt - 1 : 0));
});

test('écran commun ou groupe entier coupé pendant une réponse : la musique attend, sans boucle ni blocage', () => {
  const first = setup();
  const left = first.g.endsAt - T;
  first.buzz(first.a, T);
  assert.ok(suspend(first.g, T + 100));
  assert.equal(first.g.phase, 'buzzed', 'le joueur peut encore répondre');
  first.answer(first.a, 'non', T + 200);
  assert.deepEqual([first.g.phase, first.g.left, first.g.endsAt, first.g.blocked], ['playing', left, null, null]);
  first.own({ t: 'play' }, 90000);
  assert.equal(first.g.endsAt, 90000 + left);
  // Tout le monde est parti : l'échéance passe, puis plus aucune alarme.
  const alone = setup();
  alone.buzz(alone.a, T);
  suspend(alone.g, T + 100);
  suspend(alone.g, alone.g.endsAt);
  assert.deepEqual([alone.g.phase, nextDeadline(alone.g), alone.g.left], ['playing', null, left]);
  // L'écran revient avant la réponse : la reprise redevient automatique.
  const quick = setup();
  quick.buzz(quick.a, T);
  suspend(quick.g, T + 100);
  back(quick.g, undefined, true);
  quick.answer(quick.a, 'non', T + 200);
  assert.equal(quick.g.play.at, T + 200 + RESUME);
  // Tout le monde part pendant un blocage.
  suspend(quick.g, T + 300);
  assert.equal(nextDeadline(quick.g), null);
});

test('joueur exclu pendant son tour, et commandes d’animateur sans effet', () => {
  const { g, a, buzz, own } = setup();
  buzz(a, T);
  assert.equal(own({ t: 'judge', ok: true, parts: ['title'], points: 50 }, T + 1), false);
  assert.equal(own({ t: 'cancelBuzz' }, T + 1), false);
  assert.ok(own({ t: 'kick', playerId: a.id }, T + 2));
  assert.deepEqual([g.phase, g.play.at], ['playing', T + 2 + RESUME]);
});

test('barème personnalisé, jeu individuel et morceau sans artiste', () => {
  const solo = setup({ teams: 0, points: { title: 5, artist: 2 } });
  solo.buzz(solo.a, T);
  solo.answer(solo.a, BOTH, T + 1);
  assert.equal(solo.a.score, 8);
  const film = setup({ tracks: [{ videoId: 'aaaaaaaaaaa', title: 'Star Wars' }] });
  film.buzz(film.a, T);
  film.answer(film.a, 'star wars', T + 1);
  assert.deepEqual([film.g.phase, film.a.score], ['reveal', 1]);
});

test('soirée : les modes alternent, avec les mêmes équipes et un classement cumulé', () => {
  const more = [{ videoId: 'ccccccccccc', title: 'Get Lucky', artist: 'Daft Punk' }];
  const { tracks, plan } = drawRounds([[TRACKS[0]], [TRACKS[1]], more], [
    { name: 'A', count: 1, rule: 'classic', answer: 'free' },
    { name: 'B', count: 1, rule: 'double', answer: 'buzz' },
    { name: 'C', count: 1, rule: 'race', answer: 'free' },
  ]);
  const { g, a, c, t1, act, buzz, answer, see } = setup({ answer: 'free', tracks, plan });
  assert.equal(see(a).format, 'free');
  assert.equal(buzz(a, T), false, 'pas de buzzer en réponses libres');
  act(a, { t: 'answer', idx: 0, text: 'Queen' }, T);
  act(c, { t: 'answer', idx: 0, text: 'Queen' }, T);
  assert.deepEqual([a.score, c.score], [1, 1], 'tout le monde marque en réponses libres');
  tick(g, g.endsAt);
  assert.deepEqual([see(a).upcoming.name, see(a).upcoming.answer], ['B', 'buzz']);
  tick(g, g.endsAt);
  assert.deepEqual([formatOf(g), see(a).round.answer, g.phase], ['buzz', 'buzz', 'playing']);
  const now = g.play.at + 1000;
  assert.equal(act(a, { t: 'answer', idx: 1, text: 'Stromae' }, now), false, 'il faut buzzer');
  buzz(a, now);
  answer(a, 'Stromae Formidable', now + 1);
  assert.deepEqual([a.score, g.teams[t1].score], [7, 7], '1 + 3 × 2');
  tick(g, g.endsAt);
  assert.deepEqual([formatOf(g), g.race, g.blocked], ['free', true, null]);
  assert.ok(act(c, { t: 'answer', idx: 2, text: 'Get Lucky' }, g.play.at + 1));
});

test('une partie enregistrée avant cette évolution continue en réponses libres', () => {
  const { g, a, act } = setup({ answer: 'free' });
  for (const k of ['answer', 'answerTime', 'tries', 'paid', 'blockedUntil']) delete g[k];
  assert.equal(formatOf(g), 'free');
  assert.ok(act(a, { t: 'answer', idx: 0, text: 'Queen' }, T));
  assert.equal(nextDeadline(g), g.endsAt);
  assert.equal(view(g, { role: 'player', playerId: a.id }).answerTime, 15);
});

test('la proposition d’un joueur reste secrète pour les autres jusqu’à la révélation', () => {
  const { g, a, b, c, buzz, answer } = setup();
  const others = [{ role: 'player', playerId: b.id }, { role: 'player', playerId: c.id }, { role: 'tv' }, { role: 'tv', owner: true }];
  const check = (secret) => { for (const who of others) assert.doesNotMatch(JSON.stringify(view(g, who)), secret); };
  buzz(a, T);
  check(/Bohemian|Queen/);
  answer(a, 'zanzibar', T + 1);
  check(/zanzibar|Bohemian|Queen/);
  assert.equal(view(g, { role: 'player', playerId: a.id }).me.reply.text, 'zanzibar');
  buzz(c, g.play.at);
  answer(c, 'queen', g.endsAt - 1);
  check(/zanzibar|Bohemian|Queen/);
});

test('contestation : les points vont au premier qui avait juste, une seule fois', () => {
  const { g, a, b, c, t1, t2, buzz, answer, act, own, see } = setup();
  buzz(a, T);
  answer(a, 'BoRap de Couine', T + 1);
  buzz(c, g.play.at);
  answer(c, BOTH, g.endsAt - 1);
  assert.deepEqual([g.teams[t1].score, g.teams[t2].score], [0, 3]);
  assert.ok(act(b, { t: 'claim', idx: 0, n: 0 }, g.endsAt - 1), 'contestée par un autre joueur');
  own({ t: 'review', idx: 0, n: 0, parts: ['title', 'artist'] }, 60000);
  assert.deepEqual([g.teams[t1].score, g.teams[t2].score, a.score, c.score], [3, 0, 3, 0]);
  assert.deepEqual(g.found, { title: 'Ana', artist: 'Ana' });
  assert.deepEqual(see(b).tries.map((t) => t.points), [3, 0]);
  assert.equal(see(b).last.kind, undefined, 'plus de bandeau contradictoire');
  // Refusée à son tour, elle rend les points à Cléo.
  own({ t: 'review', idx: 0, n: 0, parts: [] }, 60100);
  assert.deepEqual([a.score, c.score], [0, 3]);
});

test('contestation d’une moitié, avec points doubles et jugement maintenu', () => {
  const { g, a, c, buzz, answer, act, own } = setup({ plan: [{ name: 'A', start: 0, count: 2, rule: 'double', answer: 'buzz' }] });
  buzz(a, T); answer(a, 'BoRap', T + 1);
  buzz(c, g.play.at); answer(c, BOTH, g.endsAt - 1);
  own({ t: 'review', idx: 0, n: 0, parts: ['title'] }, g.endsAt - 1);
  assert.deepEqual([a.score, c.score], [2, 2], 'la moitié et le bonus sont repris');
  assert.ok(act(a, { t: 'claim', idx: 0, n: 1 }, g.endsAt - 1));
  assert.ok(own({ t: 'review', idx: 0, n: 1, parts: ['title', 'artist'] }, 60001));
  assert.deepEqual([g.claims[1].status, a.score, c.score], ['rejected', 2, 2]);
});

test('un ancien résultat ne réapparaît pas quand on rejoue', () => {
  const { g, a, buzz, answer, own } = setup();
  buzz(a, T); answer(a, BOTH, T + 1);
  const { id } = g.last;
  own({ t: 'finish' }, T + 2); own({ t: 'start' }, T + 3);
  assert.deepEqual([g.idx, a.score, g.last], [0, 0, { id }]);
});
