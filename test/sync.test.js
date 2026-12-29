// Plusieurs appareils plus ou moins lents doivent jouer le même extrait au même moment.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = globalThis;
globalThis.location = { origin: 'http://test' };
globalThis.document = { createElement: () => ({}) };
globalThis.MutationObserver = class { observe() {} disconnect() {} };

/** Faux lecteur YouTube : `load`, `jump` et `start` sont les attentes (en ms) avant que le son sorte. */
class FakePlayer {
  constructor(slot, { events }) {
    Object.assign(this, slot.speed, { events, state: -1, pos: 0, since: 0, muted: false, heard: [], jumps: 0 });
    slot.speed.yt = this;
    setTimeout(() => events.onReady(), 50);
  }
  set(state) {
    this.pos = this.getCurrentTime();
    this.since = Date.now();
    this.state = state;
    setTimeout(() => this.events.onStateChange({ data: state }), 10);
  }
  after(ms, state) {
    clearTimeout(this.wait);
    this.set(3);
    this.then = state;
    this.wait = setTimeout(() => this.set(this.then), ms);
  }
  getCurrentTime() { return this.state === 1 ? this.pos + (Date.now() - this.since) / 1000 : this.pos; }
  getPlayerState() { return this.state; }
  getDuration() { return 200; }
  setVolume() {}
  mute() { this.muted = true; }
  unMute() { this.muted = false; }
  loadVideoById({ startSeconds }) { this.state = -1; this.pos = startSeconds; this.after(this.load, 1); }
  cueVideoById({ startSeconds }) { this.state = 5; this.pos = startSeconds; this.cold = true; }
  playVideo() {
    if (this.state === 1) return;
    if (this.state === 2) { clearTimeout(this.wait); this.wait = setTimeout(() => this.set(1), this.start); }
    else if (this.state === 5) this.after(this.load, 1);
    else if (this.state === 3) this.then = 1;
  }
  pauseVideo() { clearTimeout(this.wait); this.set(2); }
  stopVideo() { clearTimeout(this.wait); this.state = -1; }
  seekTo(pos) {
    if (this.state === 1) this.jumps++;
    const back = this.state === 2 ? 2 : 1;
    const ms = this.state === 5 ? this.load : this.jump;
    this.state = 3;
    this.pos = pos;
    this.after(ms, back);
  }
  destroy() {}
}
globalThis.YT = { Player: FakePlayer };
const { Player } = await import('../public/js/youtube.js');

const T0 = 1_000_000;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
async function setup(t, speeds) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: T0 });
  const devices = speeds.map((speed) => {
    const parent = { append(slot) { slot.speed = speed; }, querySelector: () => null, replaceChildren() {} };
    speed.news = [];
    speed.ready = 0;
    speed.player = new Player(parent, { onSound: (n) => speed.news.push({ ...n }), onPrepared: () => { speed.ready++; } });
    return speed;
  });
  await flush();
  const run = (ms, watch) => { for (let i = 0; i < ms; i += 10) { t.mock.timers.tick(10); watch?.(); } };
  run(100);
  t.after(() => devices.forEach((d) => d.player.destroy()));
  return { devices, run, sync: (want) => devices.forEach((d) => d.player.sync(want)) };
}
const audible = ({ yt }) => yt.state === 1 && !yt.muted;
const late = (d, { pos, at }) => pos + (Date.now() - at) / 1000 - d.yt.getCurrentTime();
const FRIEND = () => ({ load: 300, jump: 80, start: 40 });
const SLOW = () => ({ load: 1300, jump: 400, start: 120 });

test('un appareil lent démarre en même temps que les autres, sans rien laisser entendre avant', async (t) => {
  const { devices, run, sync } = await setup(t, [FRIEND(), SLOW()]);
  const want = { videoId: 'a', pos: 30, at: Date.now() + 4000, together: true };
  sync(want);
  run(3990, () => devices.forEach((d) => assert.ok(!audible(d), 'aucun son avant le départ')));
  run(300);
  for (const d of devices) {
    assert.ok(audible(d), 'le son est là dès le départ');
    assert.ok(Math.abs(late(d, want)) < 0.2, `retard ${late(d, want)}`);
  }
  run(10000);
  for (const d of devices) assert.equal(d.yt.jumps, 0, 'aucune coupure ensuite');
});

test('un appareil qui prend 1 s de retard en route est recalé, sans coupures à répétition', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [SLOW()]);
  const want = { videoId: 'a', pos: 0, at: Date.now() + 4000, together: true };
  sync(want);
  run(6000);
  d.yt.pos -= 1;
  run(6000);
  assert.ok(Math.abs(late(d, want)) < 0.3, `retard ${late(d, want)}`);
  assert.ok(d.yt.jumps >= 1 && d.yt.jumps <= 3, `${d.yt.jumps} sauts`);
});

test('un joueur qui arrive en plein morceau rejoint les autres', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [SLOW()]);
  const want = { videoId: 'a', pos: 10, at: Date.now() - 5000, together: true };
  sync(want);
  run(6000);
  assert.ok(audible(d) && Math.abs(late(d, want)) < 0.3, `retard ${late(d, want)}`);
});

test('après un buzz, tout le monde reprend au même endroit', async (t) => {
  const { devices, run, sync } = await setup(t, [FRIEND(), SLOW()]);
  sync({ videoId: 'a', pos: 0, at: Date.now() + 4000, together: true });
  run(7000);
  sync({ videoId: 'a', pos: 2.9, at: null, together: true });
  run(5000);
  for (const d of devices) assert.ok(!audible(d) && Math.abs(d.yt.getCurrentTime() - 2.9) < 0.11);
  const want = { videoId: 'a', pos: 2.9, at: Date.now() + 2000, together: true };
  sync(want);
  run(2300);
  for (const d of devices) assert.ok(audible(d) && Math.abs(late(d, want)) < 0.2, `retard ${late(d, want)}`);
});

test('un réseau instable ne hache pas la musique', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [SLOW()]);
  sync({ videoId: 'a', pos: 0, at: Date.now() + 4000, together: true });
  let ticks = 0;
  run(34000, () => { if (++ticks % 100 === 0) d.yt.jump = 200 + (ticks * 37) % 1300; if (ticks % 300 === 0) d.yt.pos -= 0.5; });
  assert.ok(d.yt.jumps <= 8, `${d.yt.jumps} sauts`);
});

test('un seul appareil qui joue garde sa musique sans recalage fin', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [SLOW()]);
  sync({ videoId: 'a', pos: 0, at: Date.now(), together: false });
  run(8000);
  assert.ok(audible(d));
  assert.equal(d.yt.jumps, 0);
});

test('chaque appareil annonce que l’extrait est chargé, puis quand son premier son est sorti', async (t) => {
  const { devices, run, sync } = await setup(t, [FRIEND(), SLOW()]);
  const want = { videoId: 'a', pos: 30, at: Date.now() + 4000, together: true };
  sync(want);
  run(3200);
  for (const d of devices) assert.equal(d.ready, 1, 'prêt avant la vérification du serveur');
  run(4000);
  for (const d of devices) {
    assert.equal(d.news.length, 1);
    assert.equal(d.news[0].at, want.at);
    assert.ok(Math.abs(d.news[0].start - d.start) <= 60, `départ mesuré ${d.news[0].start}, réel ${d.start}`);
    assert.ok(Math.abs(d.news[0].drift + d.start) <= 60, `écart mesuré ${d.news[0].drift}`);
  }
});

test('un buzz avant le premier son le dit : rien n’a été entendu', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [{ load: 6000, jump: 80, start: 40 }]);
  const at = Date.now() + 4000;
  sync({ videoId: 'a', pos: 30, at, together: true });
  run(4900);
  assert.equal(d.ready, 0);
  sync({ videoId: 'a', pos: 30.9, at: null, together: true });
  assert.deepEqual(d.news, [{ at, start: null, drift: null }]);
});

test('casque réglé : la musique part plus tôt, d’autant que son retard', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [FRIEND()]);
  const want = { videoId: 'a', pos: 10, at: Date.now() + 4000, together: true, delay: 240 };
  sync(want);
  run(3750);
  assert.ok(!audible(d));
  run(2000);
  assert.ok(audible(d) && Math.abs(late(d, want) + 0.24) < 0.1, `avance ${-late(d, want)}`);
  assert.ok(Math.abs(d.news[0].drift) < 100, 'l’écart annoncé est celui entendu dans le casque');
});

test('des appareils de vitesses différentes apprennent leur temps de démarrage et partent ensemble', async (t) => {
  const { devices, run, sync } = await setup(t, [
    { load: 300, jump: 80, start: 40 }, { load: 900, jump: 200, start: 280 }, { load: 500, jump: 100, start: 140 }]);
  let want;
  for (let i = 0; i < 4; i++) {
    want = { videoId: `v${i}`, pos: 20 + i, at: Date.now() + 4000, together: true };
    sync(want);
    run(3900, () => devices.forEach((d) => assert.ok(!audible(d), 'aucun son en avance')));
    run(5000);
  }
  for (const d of devices) {
    const { start, drift } = d.news.findLast((n) => n.at === want.at);
    assert.ok(Math.abs(start) <= 40 && Math.abs(drift) <= 40, `départ ${start} ms, écart ${drift} ms`);
    assert.ok(d.yt.jumps <= 1, `${d.yt.jumps} sauts en 4 morceaux`);
  }
});

test('un départ raté par le réseau ne dérègle pas les suivants', async (t) => {
  const { devices: [d], run, sync } = await setup(t, [{ load: 300, jump: 80, start: 100 }]);
  for (let i = 0; i < 6; i++) {
    d.start = i === 3 ? 900 : 100;
    const want = { videoId: `v${i}`, pos: 20, at: Date.now() + 4000, together: true };
    sync(want);
    run(9000);
    if (i > 0 && i !== 3) assert.ok(Math.abs(d.news.find((n) => n.at === want.at).start) <= 40, `départ ${i}`);
  }
});
