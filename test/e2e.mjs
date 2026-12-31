// Parties complètes dans de vrais navigateurs, avec un faux lecteur YouTube.
// Lancer d'abord « npm run dev », puis « npm run test:e2e » (Playwright doit être installé).
import { catalogue } from '../src/catalog.js';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE || 'http://localhost:8787';
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const FAKE_YT = `window.YT = { Player: class {
  constructor(el, o) {
    this.o = o; this.state = -1; this.pos = 0; this.t = 0; this.blocked = !!window.BLOCK; window.yt = this;
    this.f = document.createElement('iframe'); this.f.title = 'YouTube'; this.f.srcdoc = '<body style="background:#345">';
    // Comme le vrai lecteur : si l'iframe est déplacée dans la page, elle se recharge et oublie tout.
    this.loads = 0; this.f.onload = () => { if (++this.loads > 1) { this.dead = true; this.state = -1; window.RELOADED = true; } };
    el.replaceWith(this.f);
    setTimeout(() => o.events.onReady?.({}), 50);
  }
  set(s) { this.pos = this.getCurrentTime(); this.t = Date.now(); this.state = s; setTimeout(() => this.o.events.onStateChange?.({ data: s }), 10); }
  getCurrentTime() { return this.state === 1 ? this.pos + (Date.now() - this.t) / 1000 : this.pos; }
  getDuration() { return 200; } getPlayerState() { return this.state; } setVolume(v) { this.vol = v; } mute() { this.muted = true; } unMute() { this.muted = false; }
  load(o) { if (this.dead) return; this.state = 5; this.id = o.videoId; this.pos = o.startSeconds || 0; this.f.title = 'TITRE SECRET ' + o.videoId; }
  loadVideoById(o) { this.load(o); this.playVideo(); } cueVideoById(o) { this.load(o); }
  playVideo() { if (this.dead) return; if (this.blocked) return this.o.events.onAutoplayBlocked?.({}); if (this.state !== 1) this.set(1); }
  pauseVideo() { if (this.state === 1) this.set(2); } stopVideo() { this.state = -1; }
  seekTo(s) { this.pos = s; this.t = Date.now(); }
  getPlaylist() { return ['ccccccccccc', 'ddddddddddd']; } destroy() { this.f.remove(); }
} }; setTimeout(() => window.onYouTubeIframeAPIReady?.(), 20);`;
const VIDEOS = {
  aaaaaaaaaaa: { artist: 'Queen', title: 'Bohemian Rhapsody' },
  bbbbbbbbbbb: { artist: 'Stromae', title: 'Formidable' },
  ccccccccccc: { artist: 'Daft Punk', title: 'Get Lucky' },
  eeeeeeeeeee: { artist: 'Angèle', title: 'Balance ton quoi' },
  ddddddddddd: {},
};

const browser = await chromium.launch();
const errors = [];
const pages = [];
async function device(name, options = {}, init) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: SHOTS ? 2 : 1, ...options });
  await context.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }));
  await context.route('https://i.ytimg.com/**', (r) => r.abort());
  // Un réseau lent, comme sur un vrai téléphone.
  await context.route('**/api/groups/*/lists', async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue(); });
  await context.route('https://www.youtube.com/oembed?*', (r) => {
    const video = VIDEOS[r.request().url().slice(-11)];
    const headers = { 'Access-Control-Allow-Origin': '*' };
    return r.fulfill(video.title ? { headers, json: { title: `${video.artist} - ${video.title} (Official Video)`, author_name: video.artist } } : { headers, status: 401 });
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  pages.push([name, page]);
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  page.shot = async (file) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${file}.png`, fullPage: true }); };
  page.button = (label) => page.getByRole('button', { name: label });
  return page;
}
const phone = (name, init) => device(name, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }, init);
const waitText = (page, text) => page.getByText(text).first().waitFor();
const yt = (page) => page.evaluate(() => window.yt && { state: yt.state, id: yt.id, pos: yt.getCurrentTime() });

const listPages = [];
async function makeList(page, shot) {
  listPages.push(page);
  await page.goto(`${BASE}/listes`);
  await page.button('Nouvelle liste').click();
  await page.getByLabel('Nom de la liste').fill('Soirée de Noël');
  await page.getByLabel('Ajouter des musiques').fill('https://youtu.be/aaaaaaaaaaa?t=30 https://www.youtube.com/watch?v=bbbbbbbbbbb https://www.youtube.com/playlist?list=PLabcdefghijkl');
  await page.button('Ajouter').click();
  await waitText(page, '1 morceau non ajouté');
  assert.equal(await page.locator('.tracks > li').count(), 3);
  assert.equal(await page.getByLabel('Artiste à trouver').first().inputValue(), 'Queen');
  await page.button('Écouter').nth(1).click();
  await page.button('L’extrait commence ici').waitFor();
  await waitText(page, 'Enregistré');
  if (shot) await page.shot(shot);
}

async function enter(page, code, name, team) {
  await page.goto(`${BASE}/`);
  await page.getByLabel('Code de la partie').fill(code.toLowerCase());
  await page.button('Rejoindre').click();
  await page.getByLabel('Ton pseudo').fill(name);
  await page.button(/Entrer/).click();
  if (team) await page.button(team).click();
}

async function hosted() {
  const host = await device('animateur');
  await host.goto(BASE);
  await host.shot('accueil');
  await makeList(host, 'liste');
  await host.goto(`${BASE}/creer`);
  await host.getByText('De chaque téléphone').click();
  await host.button('Continuer').click();
  await host.getByLabel(/Soirée de Noël/).check();
  await host.getByText('Mélanger les morceaux').click();
  await host.shot('creer');
  await host.button('Continuer').click();
  await host.button('Continuer').click();
  await host.button('Créer la partie').click();
  await host.waitForURL('**/animer/*');
  const code = host.url().split('/').pop();
  const [ana, bob, cleo, tv] = await Promise.all([phone('ana'), phone('bob'), phone('cleo'), device('tele', { viewport: { width: 1600, height: 900 } })]);
  await tv.goto(`${BASE}/ecran/${code}`);
  await enter(ana, code, 'Ana', 'Les Rouges');
  await Promise.all([enter(bob, code, 'Bob', 'Les Rouges'), enter(cleo, code, 'Cléo', 'Les Bleus')]);
  await waitText(host, 'Cléo');
  await Promise.all([host.shot('animateur-salle'), ana.shot('joueur-equipe'), tv.shot('tele-salle')]);

  await host.button('Commencer la partie').click();
  await ana.button('Buzz').waitFor();
  assert.ok(await ana.button('Buzz').isDisabled(), 'buzzer fermé avant la musique');
  await host.button('Lecture').click();
  await host.waitForTimeout(2500);
  const [h, a, c] = await Promise.all([host, ana, cleo].map(yt));
  assert.equal(a.state, 1); assert.equal(a.id, 'aaaaaaaaaaa');
  assert.ok(a.pos > 31.5 && Math.abs(a.pos - c.pos) < 0.6 && Math.abs(a.pos - h.pos) < 0.6, `sons calés ${a.pos} ${c.pos} ${h.pos}`);
  await ana.button('Signaler l’extrait').click();
  await ana.button('Mauvais timing').click();
  await waitText(ana, '✓ Signalé');
  await host.locator('.reports-live').filter({ hasText: 'Mauvais timing' }).waitFor();
  assert.ok(await ana.button('Buzz').isEnabled());
  assert.ok(!(await tv.button('Signaler l’extrait').count()));
  // Pause puis reprise : le son doit revenir partout.
  await host.button('Pause').click();
  await Promise.all([ana, cleo].map((p) => p.waitForFunction(() => window.yt.state === 2)));
  await host.button('Lecture').click();
  await Promise.all([ana, cleo].map((p) => p.waitForFunction(() => window.yt.state === 1 && !window.yt.muted)));
  const html = await ana.content();
  assert.doesNotMatch(html, /TITRE SECRET|Bohemian|Queen/, 'aucun titre chez le joueur');
  // Le buzzer est un vrai cercle, bordé de 24 segments ; sans fin d'extrait réglée, il n'y a pas de temps affiché.
  const round = await ana.locator('.buzzer span').boundingBox();
  assert.ok(Math.abs(round.width - round.height) < 0.5, `buzzer rond ${round.width} × ${round.height}`);
  await ana.locator('.buzzer:enabled').waitFor();
  assert.equal(await ana.locator('.buzzer path.on').count(), 24);
  assert.equal(await ana.locator('.time-left').count(), 0);
  await Promise.all([ana.shot('joueur-buzzer'), host.shot('animateur-jeu'), tv.shot('tele-jeu')]);

  await Promise.all([ana, cleo].map((p) => p.button('Buzz').dispatchEvent('pointerdown')));
  await host.button('Faux').waitFor();
  await Promise.all([host, ana, cleo].map((p) => p.waitForFunction(() => window.yt.state === 2))); // musique coupée au buzz
  const winner = (await host.locator('.judge h2').textContent()).startsWith('Ana') ? ana : cleo;
  // La preuve du son : chacun voit quand la musique est partie, et ce qu'il avait entendu au buzz.
  await bob.locator('.proof summary').filter({ hasText: 'Son parti en même temps partout' }).waitFor();
  await bob.locator('.proof summary').click();
  assert.equal(await bob.locator('.proof li').filter({ hasText: 'de musique au buzz' }).count(), 4);
  await bob.shot('preuve-son');
  await Promise.all([winner.shot('joueur-a-toi'), host.shot('animateur-juge'), tv.shot('tele-buzz')]);
  await host.button('Faux').click();
  await waitText(winner, 'Raté !');
  if (winner === ana) assert.ok(await bob.button('Buzz').isDisabled(), 'coéquipier bloqué');
  await winner.shot('joueur-bloque');
  const other = winner === ana ? cleo : bob;
  await other.button('Buzz').tap();
  await host.button(/^Titre/).click();
  await waitText(other, 'Titre trouvé, il reste l’artiste');
  // Téléphone rechargé en pleine partie : même joueur, musique au bon endroit.
  await other.reload();
  await other.button('Buzz').tap();
  await host.button(/^Artiste/).click();
  await waitText(other, 'Bohemian Rhapsody');
  await waitText(tv, 'Bohemian Rhapsody');
  await Promise.all([other.shot('joueur-reponse'), tv.shot('tele-reponse')]);
  await host.button('Ajouter 1 point à Les Rouges').click();
  await host.button('Morceau suivant').click();
  await host.button('Lecture').click();
  await ana.waitForFunction(() => window.yt?.id === 'bbbbbbbbbbb');
  await ana.button('Signaler l’extrait').waitFor();
  await host.button('Terminer').click();
  await ana.getByText(/gagnent/).waitFor();
  await Promise.all([ana.shot('joueur-fin'), tv.shot('tele-fin'), host.shot('animateur-fin')]);
  await host.setViewportSize({ width: 390, height: 780 });
  await host.button('Rejouer').click();
  await host.button('Lecture').waitFor();
  await host.shot('animateur-telephone');
  const wide = await host.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `débordement animateur ${wide}`);
}

async function auto() {
  const screen = await device('ecran');
  await makeList(screen);
  // Un ami ajoute sa liste avec le lien du groupe, et la partie mélange les deux.
  const group = await screen.evaluate(() => localStorage.getItem('bt:group'));
  const friend = await phone('ami');
  await friend.goto(`${BASE}/listes?groupe=${group}`);
  await waitText(friend, 'Soirée de Noël');
  await friend.shot('listes-telephone');
  await friend.button('Nouvelle liste').click();
  await friend.getByLabel('Nom de la liste').fill('Liste de Léa');
  await friend.getByLabel('Ajouter des musiques').fill('https://youtu.be/eeeeeeeeeee');
  await friend.button('Ajouter').click();
  await friend.getByLabel('Artiste à trouver').first().waitFor();
  await waitText(friend, 'Enregistré');
  await screen.button('Jouer cette liste').click();
  await screen.getByText('Réponses libres', { exact: true }).click();
  await screen.button('Continuer').click();
  await screen.getByLabel(/Liste de Léa/).check();
  await waitText(screen, 'Il y en a 4 en tout');
  await screen.shot('creer-melange');
  await screen.button('Continuer').click();
  await screen.button('Chacun pour soi').click();
  for (let i = 0; i < 4; i++) await screen.button('Moins, Durée de l’extrait').click();
  await screen.button('Continuer').click();
  await screen.button('Créer la partie').click();
  await screen.waitForURL('**/ecran/*');
  const code = screen.url().split('/').pop();
  const [ana, bob] = await Promise.all([phone('ana2'), phone('bob2')]);
  await Promise.all([enter(ana, code, 'Ana'), enter(bob, code, 'Bob')]);
  await waitText(screen, 'Bob');
  await screen.shot('auto-salle');
  await ana.shot('auto-joueur-salle');
  await screen.button('Lancer la partie').click();
  await ana.locator('.countdown').first().waitFor();
  await ana.locator('.timer').waitFor();
  await screen.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);
  assert.equal(await ana.evaluate(() => !!window.yt), false, 'pas de lecteur sur les téléphones');
  assert.doesNotMatch(await screen.content(), /TITRE SECRET|Bohemian|Formidable|Lucky|Balance/);
  const { title, artist } = VIDEOS[(await yt(screen)).id];
  const answer = async (page, text) => { await page.getByLabel('Ta réponse').fill(text); await page.button('Envoyer').click(); };
  await answer(bob, 'zzzzzz');
  await waitText(bob, ': non');
  await answer(bob, artist.slice(0, -2));
  await bob.locator('.reply').filter({ hasText: /presque pour l’artiste|Bien joué/ }).waitFor();
  await bob.shot('auto-presque');
  await answer(ana, title.toLowerCase());
  await waitText(ana, 'Bien joué');
  await Promise.all([ana.shot('auto-joueur'), screen.shot('auto-tele')]);
  await answer(ana, artist);
  await waitText(ana, 'dont 1 pour la rapidité');
  await waitText(screen, title);
  await screen.shot('auto-reponse');
  await screen.button('Laisser tourner la vidéo').click();
  await waitText(ana, 'La vidéo continue');
  await screen.waitForTimeout(10000);
  await waitText(screen, 'Morceau 1 sur 4');
  assert.equal(await screen.evaluate(() => window.yt.state), 1, 'la vidéo tourne encore');
  await screen.shot('auto-video-continue');
  await ana.shot('auto-video-continue-joueur');
  await screen.button('Morceau suivant').click();
  await waitText(screen, 'Morceau 2 sur 4');
  await screen.locator('.timer').waitFor();
  await screen.button('Pause').click();
  assert.equal(await ana.button('Reprendre').count(), 0);
  await screen.button('Reprendre').click();
  await screen.waitForFunction(() => window.yt.state === 1 && !window.yt.muted);
  await screen.button('Pause').click();
  await screen.waitForFunction(() => window.yt.state === 2);
  await screen.button('Reprendre').click();
  // Le son passe sur les téléphones en cours de partie.
  await screen.getByLabel('Jouer la musique sur les téléphones').check();
  await bob.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);
  assert.equal(await screen.locator('iframe').count(), 0, 'l’écran se tait');
  await screen.getByLabel('Jouer la musique sur les téléphones').uncheck();
  await screen.button('Terminer').click();
  await waitText(ana, 'Ana gagne');
  await screen.button('Rejouer').click();
  await screen.waitForFunction(() => window.yt?.state === 1, null, { timeout: 9000 });
}

async function blocked() {
  const owner = await phone('createur', () => { window.BLOCK = true; });
  await makeList(owner);
  const wide = await owner.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `débordement liste ${wide}`);
  await owner.shot('liste-telephone');
  await owner.button('Jouer cette liste').click();
  await owner.getByText('Réponses libres', { exact: true }).click();
  await owner.getByText('De chaque téléphone').click();
  await owner.button('Continuer').click();
  await owner.button('Continuer').click();
  await owner.getByText('Seulement le premier').click();
  await owner.shot('creer-premier');
  await owner.button('Continuer').click();
  await owner.button('Créer la partie').click();
  await owner.getByLabel('Ton pseudo').fill('Dan');
  await owner.button(/Entrer/).click();
  await owner.button('Lancer la partie').click();
  await waitText(owner, 'Touche ici pour activer le son');
  await owner.shot('son-bloque');
  await owner.button('Touche ici').tap();
  await waitText(owner, 'Touche encore une fois');
  const hit = await owner.evaluate(() => { const r = document.querySelector('.veil').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).tagName; });
  assert.equal(hit, 'IFRAME', 'le toucher atteint le lecteur');
  await owner.evaluate(() => { yt.blocked = false; yt.playVideo(); });
  await owner.getByText('Touche encore une fois').waitFor({ state: 'detached' });
  // Seul le premier marque : le second joueur arrive trop tard sur le titre.
  const eve = await phone('eve');
  await enter(eve, owner.url().split('/').pop(), 'Eve', 'Les Bleus');
  const { title } = VIDEOS[(await yt(owner)).id];
  for (const page of [owner, eve]) {
    await page.getByLabel('Ta réponse').fill(title);
    await page.button('Envoyer').click();
    await waitText(page, page === owner ? 'Bien joué' : 'plus rapide');
  }
  await eve.shot('premier-trop-tard');
  await owner.shot('premier-gagnant');
  // Son bloqué une deuxième fois, mais cette fois un seul toucher suffit.
  await owner.waitForTimeout(6500);
  await owner.evaluate(() => { yt.set(2); yt.blocked = true; });
  await owner.button('Touche ici').waitFor();
  await owner.evaluate(() => { yt.blocked = false; });
  await owner.button('Touche ici').tap();
  await owner.waitForFunction(() => window.yt.state === 1 && !window.yt.muted);
  await owner.locator('.blocked').waitFor({ state: 'detached' });
}

/** Les listes toutes prêtes s'ajoutent sans montrer les morceaux, et une musique de film n'a qu'un titre à trouver. */
async function ready() {
  const base = JSON.parse(readFileSync(new URL('../src/listes-de-base.json', import.meta.url)));
  const owner = await phone('listes');
  listPages.push(owner);
  await owner.goto(`${BASE}/listes`);
  await owner.getByRole('link',{ name: 'Jouer Films et séries' }).waitFor();
  await owner.shot('listes-pretes');
  assert.equal(await owner.locator('.ready li').count(), catalogue(base).length);
  assert.equal(await owner.locator('.lists li').count(), 0);
  const page = await owner.content();
  for (const t of base[0].tracks) assert.ok(!page.includes(t.artist), 'aucun morceau affiché');
  const wide = await owner.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `débordement listes ${wide}`);
  await owner.getByRole('link',{ name: 'Jouer Films et séries' }).click();
  await owner.getByText('De chaque téléphone').click();
  await owner.button('Créer la partie').click();
  await owner.getByLabel('Ton pseudo').fill('Zoé');
  await owner.button(/Entrer/).click();
  await owner.button('Lancer la partie').click();
  await owner.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);
  const { id } = await yt(owner);
  const track = base.find((l) => l.id === 'films-series').tracks.find((t) => t.videoId === id);
  assert.equal(await owner.locator('.chips').textContent(), 'Titre');
  await owner.getByLabel('Ta réponse').fill(track.title.split(' / ')[0]);
  await owner.button('Envoyer').click();
  await waitText(owner, track.title);
}

/** Buzzer automatique : l'anneau suit l'extrait, se fige en pause et compte la pénalité. */
async function buzzer() {
  const owner = await phone('buzzeur');
  await owner.goto(BASE);
  const { code, ownerToken } = await owner.evaluate(async () => (await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({
    mode: 'auto', answer: 'buzz', sound: 'phones', listIds: ['catalog-annees-80'], random: true, count: 2, teams: 0, duration: 12, points: { title: 1, artist: 1 } }) })).json());
  await owner.evaluate(([c, t]) => { localStorage.setItem(`bt:owner:${c}`, t); localStorage.setItem('bt:answer', 'keyboard'); }, [code, ownerToken]);
  await enter(owner, code, 'Max');
  const rival = await phone('rival');
  await enter(rival, code, 'Lou');
  await owner.button('Lancer la partie à 2').click();
  const lit = (page) => page.locator('.buzzer path.on').count();
  await owner.button('Buzzer verrouillé').waitFor();
  assert.equal(await lit(owner), 24, 'anneau plein avant la musique');
  await owner.button('Buzz').and(owner.locator(':enabled')).waitFor();
  assert.equal(await owner.locator('.timer').count(), 0, 'plus de barre au-dessus du buzzer');
  await owner.waitForFunction(() => document.querySelectorAll('.buzzer path.on').length < 22);
  await owner.button('Pause').click();
  await owner.locator('.buzz-label').filter({ hasText: 'Pause' }).waitFor();
  const [frozen, left] = [await lit(owner), await owner.locator('.time-left').textContent()];
  await owner.waitForTimeout(1200);
  assert.deepEqual([await lit(owner), await owner.locator('.time-left').textContent()], [frozen, left], 'chronomètre figé');
  assert.ok(await owner.locator('.buzzer').isDisabled());
  await owner.button('Reprendre').click();
  await owner.locator('.buzzer:enabled').tap();
  await owner.getByLabel('Ta réponse').fill('nimporte quoi');
  await owner.button('Valider').click();
  await owner.locator('.buzzer.blocked').filter({ hasText: /^[1-5]$/ }).waitFor();
  await owner.shot('buzzer-bloque');
  await rival.locator('.buzzer.soon').waitFor();
  await rival.locator('.buzzer.last').waitFor();
  await rival.shot('buzzer-fin');
}

/** Le thème reste affiché, et l'accueil est accessible depuis tous les écrans, en cours de partie comme à la fin. */
async function leaving() {
  const owner = await phone('partant');
  await owner.goto(BASE);
  const { code, ownerToken } = await owner.evaluate(async () => (await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({
    mode: 'auto', answer: 'buzz', sound: 'phones', listIds: ['catalog-annees-80', 'catalog-annees-90', 'catalog-rock', 'catalog-disco'], random: true, count: 2, teams: 0, duration: 60, points: { title: 1, artist: 1 } }) })).json());
  await owner.evaluate(([c, t]) => { localStorage.setItem(`bt:owner:${c}`, t); localStorage.setItem('bt:answer', 'keyboard'); }, [code, ownerToken]);
  await enter(owner, code, 'Max');
  const rival = await device('rival-pc', { viewport: { width: 1360, height: 768 } });
  await enter(rival, code, 'Lou');
  const tv = await device('tele-thème', { viewport: { width: 1600, height: 900 } });
  await tv.goto(`${BASE}/ecran/${code}`);
  await owner.locator('.programme').filter({ hasText: 'Disco' }).waitFor();
  await owner.shot('theme-salle');
  await owner.button('Lancer la partie à 2').click();
  await owner.locator('.buzzer:enabled').waitFor();
  const shown = await Promise.all([owner, rival, tv].map((page) => page.locator('.programme').textContent()));
  assert.match(shown[0], /^Catégorie\s*(Années 80|Années 90|Rock|Disco et dance des années 90) Difficulté : (Facile|Normal|Difficile)$/);
  await rival.button('Signaler l’extrait').click();
  await rival.shot('signaler-ordinateur');
  await rival.button('Annuler').click();
  await owner.button('Signaler l’extrait').click();
  await owner.shot('signaler-telephone');
  await owner.button('Trop dur').click();
  await owner.getByText('Signalé · Trop dur').waitFor();
  assert.ok(shown.every((text) => text === shown[0]), 'même catégorie sur tous les écrans');
  await Promise.all([owner.shot('theme-telephone'), rival.shot('theme-ordinateur'), tv.shot('theme-tele')]);
  await owner.button('Revenir à l’accueil').click();
  await owner.waitForURL(`${BASE}/`);
  await rival.locator('.buzz-label').filter({ hasText: 'Pause' }).waitFor();
  await owner.getByRole('link', { name: `Reprendre la partie ${code}` }).click();
  await owner.button('Reprendre').click();
  await rival.locator('.buzzer:enabled').waitFor();
  await owner.button('Terminer').click();
  for (const page of [owner, rival, tv]) await page.button('Retour à l’accueil').waitFor();
  await Promise.all([owner.shot('fin-telephone'), rival.shot('fin-ordinateur'), tv.shot('fin-tele')]);
  for (const page of [owner, rival, tv]) { await page.button('Retour à l’accueil').click(); await page.getByLabel('Code de la partie').waitFor(); }
}

/** Passer un morceau : chacun vote avec une confirmation, et la musique continue jusqu'à la majorité. */
async function voting() {
  const owner = await phone('voteur');
  await owner.goto(BASE);
  const { code, ownerToken } = await owner.evaluate(async () => (await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({
    mode: 'auto', answer: 'free', sound: 'phones', listIds: ['catalog-annees-80'], random: true, count: 2, teams: 0, duration: 60, points: { title: 1, artist: 1 } }) })).json());
  await owner.evaluate(([c, t]) => localStorage.setItem(`bt:owner:${c}`, t), [code, ownerToken]);
  await enter(owner, code, 'Max');
  const rival = await phone('votant');
  await enter(rival, code, 'Lou');
  const third = await device('votant-pc', { viewport: { width: 1360, height: 768 } });
  await enter(third, code, 'Zoé');
  const tv = await device('votant-tele', { viewport: { width: 1600, height: 900 } });
  await tv.goto(`${BASE}/ecran/${code}`);
  await owner.button('Lancer la partie à 3').click();
  await owner.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);
  assert.equal(await owner.button('Voir la réponse').count(), 0);
  // Un clic par erreur ne vote pas.
  await rival.button('Passer').tap();
  await waitText(rival, 'Passer ce morceau ?');
  await rival.shot('passer-confirmation');
  await rival.button('Continuer à chercher').tap();
  await rival.getByText('Passer ce morceau ?').waitFor({ state: 'hidden' });
  assert.equal(await owner.getByText('sur 2 pour passer').count(), 0);
  await rival.button('Passer').tap();
  await rival.button('Voter pour passer').tap();
  for (const page of [owner, rival, third]) await waitText(page, '1 vote sur 2 pour passer');
  for (const page of [owner, third, tv]) await page.locator('.ballot').filter({ hasText: 'Lou veut passer ce morceau' }).waitFor();
  assert.equal(await rival.locator('.ballot').count(), 0, 'pas de bandeau pour celui qui a voté');
  assert.equal(await tv.locator('.ballot button').count(), 0);
  await owner.waitForTimeout(400);
  await tv.shot('passer-tele');
  await Promise.all([owner.shot('passer-createur'), rival.shot('passer-vote'), third.shot('passer-ordinateur')]);
  await rival.button('Annuler mon vote').tap();
  await owner.getByText('sur 2 pour passer').waitFor({ state: 'detached' });
  await owner.locator('.ballot').waitFor({ state: 'detached' });
  await rival.button('Passer').tap();
  await rival.button('Voter pour passer').tap();
  assert.equal((await yt(owner)).state, 1, 'la musique continue');
  // Un refus ferme le bandeau, sans empêcher les autres de passer.
  await owner.locator('.ballot').getByRole('button', { name: 'Non' }).tap();
  await owner.locator('.ballot').waitFor({ state: 'detached' });
  await third.button('Passer aussi').click();
  for (const page of [owner, rival, third]) await waitText(page, 'Morceau passé par vote.');
  await owner.shot('passer-reponse');
}

/** Rejouer avec d'autres catégories : même code, mêmes joueurs, rien à refaire sur les téléphones. */
async function rematch() {
  const owner = await phone('revanche');
  await owner.goto(`${BASE}/creer?format=quick`);
  await owner.getByLabel('Thème').selectOption('catalog-rock');
  const size = () => owner.getByLabel('Thème').evaluate((el) => Number(el.selectedOptions[0].textContent.split(' · ')[1]));
  const normal = await size();
  assert.equal(await owner.button('Normal').getAttribute('aria-pressed'), 'true');
  await owner.button('Facile').tap();
  assert.ok(await size() < normal, 'moins de morceaux en facile');
  await owner.shot('difficulte-rapide');
  await owner.getByText('De chaque téléphone').click();
  await owner.button('Créer la partie').click();
  await owner.getByLabel('Ton pseudo').fill('Max');
  await owner.button(/Entrer/).click();
  const code = owner.url().split('/').pop();
  const friend = await phone('revanche-ami');
  await enter(friend, code, 'Lou');
  const tv = await device('revanche-tele', { viewport: { width: 1600, height: 900 } });
  await tv.goto(`${BASE}/ecran/${code}`);
  await owner.button('Lancer la partie à 2').click();
  await friend.locator('.programme').filter({ hasText: 'Rock' }).waitFor();
  await owner.button('Terminer').click();
  await friend.button('Retour à l’accueil').waitFor();
  assert.equal(await friend.button('Changer les catégories').count(), 0, 'réservé au créateur');
  await owner.shot('revanche-fin');
  await owner.button('Changer les catégories').tap();
  await waitText(owner, 'Tu viens de jouer : Rock.');
  const again = owner.button('Rejouer avec ce choix');
  await owner.getByLabel(/^K-pop/).waitFor();
  assert.ok(await again.isDisabled());
  assert.equal(await owner.button('Facile').getAttribute('aria-pressed'), 'true', 'la difficulté est gardée');
  await owner.button('Difficile').tap();
  await owner.getByLabel(/^K-pop/).check();
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/revanche-choix.png` });
  const wide = await owner.evaluate(() => document.querySelector('dialog').scrollWidth - document.querySelector('dialog').clientWidth);
  assert.ok(wide <= 0, `débordement ${wide}`);
  await again.tap();
  for (const page of [owner, friend, tv]) await page.locator('.programme').filter({ hasText: 'K-pop' }).waitFor();
  await owner.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);
  await waitText(friend, 'Lou');
  await owner.button('Terminer').click();
  // Dans la salle d'attente, le choix ne lance pas la partie. Annuler ne change rien.
  await owner.button('Changer les équipes').click();
  await owner.button('Changer les catégories').tap();
  await owner.button('Annuler').tap();
  await friend.locator('.programme').filter({ hasText: 'K-pop' }).waitFor();
  await owner.button('Changer les catégories').tap();
  await owner.getByLabel(/^Rock/).check();
  await owner.getByLabel(/^Années 80/).check();
  await owner.button('Valider ce choix').tap();
  await friend.locator('.programme').filter({ hasText: '2 catégories mélangées' }).waitFor();
  await owner.button('Lancer la partie à 2').waitFor();
  await owner.shot('revanche-salle');
}

/** Une soirée garde ses réglages et ne change que les manches retouchées. */
async function evening() {
  const host = await device('soiree');
  await host.goto(BASE);
  const { code, ownerToken } = await host.evaluate(async () => (await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({
    mode: 'host', sound: 'main', teams: 0, points: { title: 1, artist: 1 }, rounds: [{ id: 'catalog-rock', count: 2 }, { id: 'catalog-disco', count: 3, rule: 'double' }] }) })).json());
  await host.evaluate(([c, t]) => localStorage.setItem(`bt:owner:${c}`, t), [code, ownerToken]);
  const friend = await phone('soiree-ami');
  await enter(friend, code, 'Lou');
  await host.goto(`${BASE}/animer/${code}`);
  await host.button('Commencer la partie').click();
  await host.button('Terminer').click();
  await host.button('Changer les manches').click();
  await host.getByLabel('Thème de la manche 1').selectOption('catalog-k-pop');
  assert.equal(await host.getByLabel('Thème de la manche 2').inputValue(), 'catalog-disco');
  await host.getByLabel('Difficulté de la manche 1').selectOption('easy');
  if (SHOTS) await host.screenshot({ path: `${SHOTS}/revanche-soiree.png` });
  await host.button('Rejouer avec ce choix').click();
  await friend.locator('.programme').filter({ hasText: 'K-pop · 1/2' }).waitFor();
  await host.button('Lecture').click();
  await host.waitForFunction(() => window.yt?.state === 1);
}

/** Créée et pilotée au téléphone, affichée et sonorisée par la télé : sans animateur, puis avec. */
async function television() {
  const owner = await phone('pilote');
  const tv = await device('tele-pilotee', { viewport: { width: 1280, height: 720 } });
  const connect = async (code) => {
    await tv.goto(BASE);
    await tv.getByRole('link', { name: 'Utiliser cet écran comme télé' }).click();
    await tv.getByLabel('Code affiché sur le téléphone').fill(code.toLowerCase());
    if (!connect.done) await tv.shot('tele-code');
    connect.done = true;
    await tv.button('Afficher la partie sur cet écran').click();
    await waitText(owner, 'Télé connectée');
  };
  const quiet = (page) => page.evaluate(() => !window.yt || window.yt.muted);
  const sounding = (page) => page.waitForFunction(() => window.yt?.state === 1 && !window.yt.muted);

  await owner.goto(`${BASE}/creer?format=quick`);
  await owner.getByText('Réponses libres', { exact: true }).click();
  await owner.getByText('Sur une télé').click();
  await owner.shot('tele-creation');
  await owner.button('Créer la partie').click();
  await owner.getByLabel('Ton pseudo').fill('Alex');
  await owner.button(/Entrer/).click();
  await waitText(owner, 'Connecte la télé');
  assert.ok(await owner.button('En attente de la télé…').isDisabled());
  await owner.shot('tele-attente');
  const wide = await owner.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `débordement salon ${wide}`);
  const code = owner.url().split('/').pop();
  await connect(code);
  const friend = await phone('invite');
  await enter(friend, code, 'Lou');
  assert.equal(await friend.locator('.tv-setup').count(), 0, 'le guide ne concerne que le créateur');
  await Promise.all([owner.shot('tele-connectee'), tv.shot('tele-salon')]);
  await owner.button('Lancer la partie à 2').tap();
  await sounding(tv);
  assert.equal(await owner.evaluate(() => !!window.yt), false);
  assert.equal(await tv.button('Pause').count(), 0, 'pas de commandes sur la télé');
  await Promise.all([owner.shot('tele-partie-telephone'), tv.shot('tele-partie')]);
  await owner.button('Pause').tap();
  await tv.waitForFunction(() => window.yt.state === 2);
  await owner.button('Reprendre').tap();
  await sounding(tv);
  await owner.getByLabel('Volume de la télé').fill('35');
  await tv.waitForFunction(() => window.yt.vol === 35);
  // La télé se recharge : la partie attend, puis reprend depuis le téléphone.
  await tv.goto('about:blank');
  await waitText(owner, 'Aucune télé connectée');
  await owner.button('Reprendre').waitFor();
  await owner.shot('tele-perdue');
  await tv.goto(`${BASE}/ecran/${code}`);
  await owner.locator('.alert').waitFor({ state: 'detached' });
  await owner.button('Reprendre').tap();
  await sounding(tv);
  await owner.button('Passer').tap();
  await owner.button('Voter pour passer').tap();
  await friend.button('Passer aussi').tap();
  await owner.button('Morceau suivant').tap();
  await waitText(tv, 'Morceau 2 sur');
  await owner.button('Terminer').tap();
  await owner.button('Rejouer').waitFor();

  await owner.goto(`${BASE}/creer`);
  await owner.getByText('Animateur', { exact: true }).click();
  await owner.getByText('Sur une télé').click();
  await owner.button('Continuer').click();
  await owner.getByLabel(/^Rock/).check();
  await owner.button('Continuer').click();
  await owner.button('Continuer').click();
  await owner.button('Créer la partie').click();
  await owner.waitForURL('**/animer/*');
  const second = owner.url().split('/').pop();
  await connect(second);
  await enter(friend, second, 'Lou', 'Les Rouges');
  await owner.button('Commencer la partie').click();
  await owner.button('Lecture').click();
  await sounding(tv);
  assert.ok(await quiet(owner), 'l’animateur suit sans le son');
  await owner.shot('tele-animateur');
  await friend.button('Buzz').tap();
  await tv.waitForFunction(() => window.yt.state === 2);
  await owner.button('Faux').click();
  await sounding(tv);
  await owner.getByLabel('D’où sort la musique ?').selectOption('main');
  await sounding(owner);
  assert.equal(await tv.locator('iframe').count(), 0, 'la télé se tait');
}

const only = process.env.ONLY?.split(',');
const games = Object.entries({ hosted, auto, blocked, ready, buzzer, leaving, voting, rematch, evening, television }).filter(([name]) => !only || only.includes(name));
const results = await Promise.allSettled(games.map(([, play]) => play()));
for (const [name, page] of pages) if (await page.evaluate(() => window.RELOADED)) errors.push(`${name}: lecteur rechargé en cours de partie`);
// On ne laisse pas de listes d'essai derrière soi, surtout sur un vrai site.
await Promise.all(listPages.map((page) => page.evaluate(async () => {
  const base = `/api/groups/${localStorage.getItem('bt:group')}/lists`;
  for (const list of await (await fetch(base)).json()) await fetch(`${base}/${list.id}?version=${list.updated}`, { method: 'DELETE' });
}).catch(() => {})));
await browser.close();
const names = { hosted: 'animée', auto: 'sans animateur', blocked: 'son bloqué', ready: 'listes toutes prêtes', buzzer: 'au buzzer automatique', leaving: 'quittée puis reprise', voting: 'avec vote pour passer', rematch: 'rejouée sur d’autres catégories', evening: 'de soirée aux manches changées', television: 'sur la télé, pilotée au téléphone' };
games.forEach(([name], i) => console.log(results[i].status === 'fulfilled' ? `ok  partie ${names[name]}` : `KO  partie ${names[name]}\n${results[i].reason.stack}`));
if (errors.length) console.log('Erreurs de page :', errors);
process.exit(errors.length || results.some((r) => r.status === 'rejected') ? 1 : 0);
