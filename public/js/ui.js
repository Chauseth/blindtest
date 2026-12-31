import { html, useEffect, useRef, useState } from '/vendor/preact-htm.js';
import qrcode from '/vendor/qrcode.js';
import { connect } from './net.js';
import { play } from './sound.js';
import { formats, rules, reportReasons, levelNames, levelReasons } from './catalog.js';
import { Player } from './youtube.js';
import { warmup } from './store.js';
import { ChangeThemes } from './themes.js';

export { html, useEffect, useRef, useState };

export function go(path, replace) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  dispatchEvent(new Event('popstate'));
  scrollTo(0, 0);
}

export const Link = ({ to, children, ...rest }) => html`
  <a href=${to} ...${rest} onClick=${(e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    go(to);
  }}>${children}</a>`;

export const plural = (n, word) => `${n} ${word}${Math.abs(n) > 1 ? 's' : ''}`;

export const songs = (n) => `${n} ${n > 1 ? 'morceaux' : 'morceau'}`;

export const Logo = () => html`<${Link} to="/" class="logo"><i aria-hidden="true"></i>Blindtest<//>`;

/** Retour à l'accueil depuis une partie, avec confirmation seulement si elle est en cours. */
export function Leave({ state, end }) {
  const leave = () => {
    const live = !['lobby', 'finished'].includes(state.phase);
    const after = state.owner && state.mode === 'auto' ? ' La partie se met en pause, tu pourras la reprendre depuis l’accueil.'
      : state.owner || state.me ? ' Tu pourras reprendre la partie depuis l’accueil.' : '';
    if (!live || confirm(`Revenir à l’accueil ?${after}`)) go('/');
  };
  if (end) return html`<div class="controls"><button type="button" class="btn" onClick=${leave}>Retour à l’accueil</button></div>`;
  return html`<button type="button" class="leave" aria-label="Revenir à l’accueil" onClick=${leave}>
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-5.5h4V20"/></svg>
    <span>Accueil</span></button>`;
}

export const Stepper = ({ label, value, set, min = 0, max = 100, step = 1, unit = '' }) => html`
  <div class="stepper" role="group" aria-label=${label}>
    <span>${label}</span>
    <button type="button" aria-label=${`Moins, ${label}`} disabled=${value <= min} onClick=${() => set(Math.max(min, value - step))}>−</button>
    <output>${value}${unit}</output>
    <button type="button" aria-label=${`Plus, ${label}`} disabled=${value >= max} onClick=${() => set(Math.min(max, value + step))}>+</button>
  </div>`;

/** Connexion à une partie : renvoie l'état reçu du serveur. */
export function useRoom(code, params) {
  const [state, setState] = useState(null);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState('');
  const [gone, setGone] = useState(0);
  const room = useRef(null);
  if (!room.current) {
    room.current = connect(code, params, { onState: (s) => { setState(s); setError(''); }, onStatus: setOnline, onError: setError, onGone: setGone });
  }
  useEffect(() => () => room.current.close(), []);
  return { state, online, error, gone, send: room.current.send, now: room.current.now };
}

/** Réagit une seule fois à chaque évènement de jeu (buzz, bonne ou mauvaise réponse). */
export function useLast(last, react) {
  const seen = useRef(undefined);
  useEffect(() => {
    if (seen.current !== undefined && last && last.id !== seen.current) react(last);
    seen.current = last ? last.id : 0;
  }, [last?.id]);
}

export const useGameSounds = (last) => useLast(last, ({ kind }) => play[kind]?.());

export const Offline = ({ online }) => !online && html`<div class="offline" role="status">Connexion perdue, on se reconnecte…</div>`;

export const Gone = ({ code }) => html`
  <main class="page narrow center">
    <h1>${code === 4003 ? 'Cette partie est animée ailleurs' : 'Partie introuvable'}</h1>
    <p>${code === 4003 ? 'Ouvre cette page sur l’appareil qui a créé la partie.' : 'Le code est peut-être faux, ou la partie est terminée depuis plus d’un jour.'}</p>
    <${Link} to="/" class="btn main">Retour à l’accueil<//>
  </main>`;

export function useYouTube(state, now, { volume = 80, delay = 0, quiet = false, onBroken, send } = {}) {
  const player = useRef(null);
  const latest = useRef({});
  latest.current = {
    play: state?.play ? { ...state.play, together: state.sound === 'phones', delay: state.sound === 'phones' ? delay : 0, quiet } : null,
    volume, onBroken, send, idx: state?.idx,
  };
  const [blocked, setBlocked] = useState(false);
  const [offline, setOffline] = useState(false);
  const [bad, setBad] = useState(null);
  const [sound, setSound] = useState(null);
  const [tried, setTried] = useState(false);
  // Le lecteur vit exactement aussi longtemps que son emplacement dans la page.
  const box = useRef((el) => {
    player.current?.destroy();
    player.current = el && new Player(el, {
      now,
      volume: latest.current.volume,
      warmup: warmup(),
      onWarmup: warmup,
      onBlocked: setBlocked,
      onOffline: () => setOffline(true),
      onPrepared: () => latest.current.send?.({ t: 'ready', idx: latest.current.idx }),
      onSound: (news) => { setSound(news); latest.current.send?.({ t: 'heard', ...news }); },
      onBroken: (id) => { setBad(id); latest.current.onBroken?.(id); },
    });
    player.current?.sync(latest.current.play);
  }).current;
  useEffect(() => { player.current?.sync(latest.current.play); }, [state?.play?.videoId, state?.play?.pos, state?.play?.at, state?.idx, state?.sound, delay, quiet]);
  useEffect(() => { player.current?.setVolume(volume); }, [volume]);
  // Premier toucher : on relance nous-mêmes. S'il ne suffit pas, le suivant ira droit au lecteur.
  const retry = () => { setTried(true); player.current?.retry(); };
  useEffect(() => {
    if (blocked || !tried) return undefined;
    const t = setTimeout(() => setTried(false), 6000);
    return () => clearTimeout(t);
  }, [blocked, tried]);
  return { box, player, blocked, tried, retry, offline, sound, bad: bad && bad === state?.play?.videoId };
}

/** Sur une télé, le bouton du son est déjà sélectionné : un appui sur OK suffit. */
const grab = (el) => el?.focus();

/**
 * Lecteur caché derrière un disque. Une iframe déplacée dans la page se recharge et perd sa vidéo :
 * il faut donc le placer dans un « slot » à lui, dont les voisins ne changent jamais.
 * Si le navigateur bloque le son, un toucher relance la lecture ; en dernier recours il traverse le disque jusqu'au lecteur.
 */
export const Disc = ({ yt, spinning, show, focus }) => html`
  <div class=${`disc-box ${show ? 'show' : ''} ${yt.blocked ? 'blocked' : ''} ${yt.tried ? 'through' : ''}`}>
    <div class="yt" ref=${yt.box}></div>
    <div class="veil" aria-hidden=${!yt.blocked}>
      <div class=${`disc ${spinning ? 'spin' : ''}`}></div>
      ${yt.blocked && (yt.tried ? html`<strong>Touche encore une fois</strong>` : html`<button ref=${focus ? grab : undefined} onClick=${yt.retry}>Touche ici pour activer le son</button>`)}
    </div>
  </div>
  ${yt.offline && html`<p class="alert">YouTube ne se charge pas sur cet appareil. Vérifie le réseau ou le bloqueur de pub.</p>`}`;

export function Qr({ text }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return html`<svg class="qr" viewBox=${`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="QR code pour rejoindre"><rect x="-2" y="-2" width=${n + 4} height=${n + 4} fill="#fff"/><path d=${d} fill="#1c1917"/></svg>`;
}

export const joinUrl = (code) => `${location.origin}/${code}`;

export function Copy({ text, children, class: cls = 'btn' }) {
  const [done, setDone] = useState(false);
  return html`<button class=${cls} onClick=${async () => {
    try { await navigator.clipboard.writeText(text); } catch { prompt('Copie ce texte :', text); return; }
    setDone(true);
    setTimeout(() => setDone(false), 1800);
  }}>${done ? 'Copié !' : children}</button>`;
}

export const Invite = ({ code, big }) => html`
  <section class=${`invite ${big ? 'big' : ''}`}>
    <${Qr} text=${joinUrl(code)} />
    <div>
      <p>Scanne, ou va sur <b>${location.host}</b> avec le code</p>
      <div class="code">${code}</div>
      ${!big && html`<${Copy} text=${joinUrl(code)}>Copier le lien d’invitation<//>`}
    </div>
  </section>`;

/** Comment ouvrir la partie sur une télé, puis la confirmation qu'elle est bien là. */
export function TvSetup({ state, children }) {
  if (state.screen) return html`<section class="tv-setup on" role="status"><h2><i aria-hidden="true">✓</i> Télé connectée</h2>
    <p>La musique sortira de la télé. Garde ce téléphone pour piloter la partie.</p></section>`;
  const steps = html`<ol><li>Sur la télé, ouvre le navigateur et va sur <b>${location.host}/tv</b></li><li>Entre le code <b class="mini">${state.code}</b></li></ol>${children}`;
  // La musique sort des téléphones : la télé n'est qu'un plus.
  if (state.screen === undefined) return html`<details class="tv-setup"><summary>Afficher aussi sur une télé</summary>${steps}</details>`;
  return html`<section class="tv-setup"><h2>Connecte la télé</h2>${steps}</section>`;
}

export const TvLost = ({ state }) => state.screen === false && html`<p class="alert" role="alert">Aucune télé connectée, donc pas de musique. Ouvre <b>${location.host}/tv</b> sur la télé, avec le code <b>${state.code}</b>, puis reprends la partie.</p>`;

/** Volume de l'écran qui joue la musique, réglable à distance. */
export function TvVolume({ state, send, label = 'Volume de la télé' }) {
  const [drag, setDrag] = useState(null);
  if (!state.screen) return null;
  return html`<label class="tv-volume">${label} <input type="range" min="0" max="100" step="5" value=${drag ?? state.volume}
    onInput=${(e) => setDrag(+e.target.value)} onChange=${(e) => { send({ t: 'volume', volume: +e.target.value }); setDrag(null); }} /></label>`;
}

/** Classement : les équipes, puis les joueurs sans équipe. */
export function ranking(state) {
  const rows = state.teams.map((t) => {
    const members = state.players.filter((p) => p.teamId === t.id);
    return { key: `t:${t.id}`, teamId: t.id, name: t.name, color: t.color, score: t.score, members };
  }).filter((t) => t.members.length || t.score);
  for (const p of state.players) {
    if (!p.teamId && !state.teams.length) rows.push({ key: `p:${p.id}`, playerId: p.id, name: p.name, color: null, score: p.score, members: [p] });
  }
  rows.sort((a, b) => b.score - a.score);
  rows.forEach((r, i) => { r.rank = i && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
  return rows;
}

export function Podium({ state }) {
  const rows = ranking(state);
  const winners = rows.filter((r) => r.rank === 1 && r.score > 0);
  return html`
    <h1 class="winner">${winners.length ? html`${winners.map((w) => w.name).join(' et ')} ${winners.length > 1 || winners[0].teamId ? 'gagnent' : 'gagne'} !` : 'Partie terminée !'}</h1>
    <${Scores} rows=${rows} state=${state} />`;
}

export function Scores({ rows, state, me }) {
  const max = Math.max(1, ...rows.map((r) => r.score));
  return html`<ol class="scores">
    ${rows.map((r) => html`<li key=${r.key} class=${r.key === me ? 'me' : ''} style=${`--c:${r.color || '#e9dcc0'};--w:${Math.max(0, r.score) / max}`}>
      <span class="rank">${r.rank}</span>
      <span class="who"><b>${r.name}${!r.teamId && !r.members[0]?.online ? ' · hors ligne' : ''}</b>${r.teamId && html`<small>${r.members.map((p) => p.name + (p.online ? '' : ' (hors ligne)')).join(', ')}</small>`}</span>
      ${state?.blocked === r.key && html`<span class="tag">bloqué</span>`}
      ${state?.answered?.[r.key]?.title && html`<span class="tag ok">titre</span>`}
      ${state?.answered?.[r.key]?.artist && html`<span class="tag ok">artiste</span>`}
      <strong>${r.score}</strong>
    </li>`)}
  </ol>`;
}

/** Compte à rebours fluide jusqu'à une heure serveur. */
export function useNow(now, active) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => set((n) => n + 1), 200);
    return () => clearInterval(t);
  }, [active]);
  return now();
}

/** Le départ est retardé parce que l'extrait n'est pas encore chargé partout. */
export const waitingFor = ({ waiting }) => `On attend le son de ${waiting.length > 2 ? `${waiting.length} joueurs` : waiting.join(' et ')}…`;

export function Timer({ state, now }) {
  const t = useNow(now, state.phase === 'playing' && !state.paused);
  if (state.phase !== 'playing') return null;
  if (state.paused) return html`<div class="timer"><b>Pause</b></div>`;
  if (state.waiting?.length && t < state.startsAt) return html`<p class="buzz-label" role="status">${waitingFor(state)}</p>`;
  const wait = Math.ceil((state.startsAt - t) / 1000);
  if (wait > 0 && state.endsAt - state.startsAt === state.duration * 1000) return html`<div class="countdown" key=${wait}>${wait}</div>`;
  const left = Math.max(0, state.endsAt - Math.max(t, state.startsAt));
  return html`<div class="timer" style=${`--p:${Math.min(1, left / (state.duration * 1000))}`}><b>${Math.ceil(left / 1000)}</b></div>`;
}

export const Answer = ({ track }) => track && html`
  <div class="answer">
    <img src=${`https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`} alt="" onError=${(e) => e.target.remove()} />
    <div><h2>${track.title || 'Titre non renseigné'}</h2><p>${track.artist}</p></div>
  </div>`;

export function reasonSummary(counts) {
  return Object.entries(reportReasons).filter(([key]) => counts[key])
    .map(([key, label]) => counts[key] === 1 ? label : `${label} ×${counts[key]}`).join(' · ');
}

export function Report({ state, send, online, error }) {
  const report = state.reporting;
  if (!report) return null;
  return html`<${ReportMenu} key=${report.passage} report=${report} idx=${state.idx} send=${send} online=${online} error=${error} />`;
}

function ReportMenu({ report, idx, send, online, error }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const counts = {};
  for (const reason of report.reasons || []) counts[reason] = (counts[reason] || 0) + 1;
  useEffect(() => {
    if (!pending || report.reason) return;
    if (error || !online) {
      setPending(false);
      setNotice(error || 'Connexion perdue. Réessaie.');
      return;
    }
    const timer = setTimeout(() => { setPending(false); setNotice('Envoi non confirmé. Réessaie.'); }, 6000);
    return () => clearTimeout(timer);
  }, [pending, report.reason, online, error]);
  function submit(reason) {
    dialog.current.close();
    if (pending || report.reason) return;
    if (!send({ t: 'report', idx, passage: report.passage, reason })) {
      setNotice('Connexion perdue. Réessaie.');
      return;
    }
    setNotice('');
    setPending(true);
  }
  const choices = (reasons) => reasons.map((reason) => html`<button class="btn" type="button" disabled=${!online} onClick=${() => submit(reason)}>${reportReasons[reason]}</button>`);
  return html`<div class="report">
    ${report.reason ? html`<small class="sent" role="status">✓ Signalé · ${reportReasons[report.reason]}</small>` : html`
      <button type="button" class="flag" disabled=${!online || pending} aria-haspopup="dialog" onClick=${() => dialog.current.showModal()}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M5 21V4C10 0 14 8 20 4v10c-6 4-10-4-15 0"/></svg>
        ${pending ? 'Envoi…' : 'Signaler l’extrait'}
      </button>
      ${notice && html`<small role="alert" class="error">${notice}</small>`}
      <dialog ref=${dialog} aria-labelledby="report-title">
        <h2 id="report-title">Quel est le problème ?</h2>
        <p class="hint">Morceau ${idx + 1} · La partie continue.</p>
        ${choices(Object.keys(reportReasons).filter((reason) => !levelReasons.includes(reason)))}
        <div class="formats">${choices(levelReasons)}</div>
        <button class="btn quiet" type="button" onClick=${() => dialog.current.close()}>Annuler</button>
      </dialog>`}
    ${report.reasons?.length > (report.reason ? 1 : 0) && html`<small class="reports-live" role="status">${reasonSummary(counts)}</small>`}
  </div>`;
}

export function SoundCheck() {
  const [checked, setChecked] = useState(false);
  return html`<button class="btn small" type="button" onClick=${() => { play.buzz(); setChecked(true); }}>${checked ? 'Réécouter le test sonore' : 'Tester le son'}</button>`;
}

/** « Buzzer automatique · Points doubles » : la façon de jouer, puis la règle si elle sort de l'ordinaire. */
export const roundMode = (state, round) => [
  formats[state.mode === 'host' ? 'host' : round.answer === 'buzz' ? 'buzz' : 'free'][0],
  round.rule !== 'classic' && rules[round.rule],
].filter(Boolean).join(' · ');

/** Pendant le décompte d'ouverture d'une manche, tout le monde voit comment elle se joue. */
export function Intro({ state, now }) {
  const start = state.round ? state.round.start : state.format === 'buzz' ? 0 : -1;
  const first = state.mode === 'auto' && state.phase === 'playing' && !state.paused && state.idx === start && state.last?.idx !== state.idx;
  const time = useNow(now, first);
  if (!first || time >= state.startsAt) return null;
  const [name, how] = formats[state.format];
  return html`<section class=${`intro ${state.format}`}><h2>${name}</h2><p>${how}</p>${state.waiting?.length > 0 && html`<b role="status">${waitingFor(state)}</b>`}${state.round?.rule === 'double' && html`<b class="tag">Points doubles</b>`}</section>`;
}

export const Upcoming = ({ state }) => state.upcoming && html`<p class="programme"><small>Ensuite, manche ${state.upcoming.number} · ${roundMode(state, state.upcoming)}</small><b>${state.upcoming.name}</b></p>`;

/** Difficulté du morceau en cours. Les morceaux des listes du groupe n'en ont pas. */
const Level = ({ level }) => level && html` <span class="level"><span class="sr">Difficulté : </span>${levelNames[level]}<i aria-hidden="true">${[1, 2, 3].map((n) => html`<i class=${n <= level ? 'on' : ''}></i>`)}</i></span>`;

/** Les catégories de la partie dans la salle d'attente, puis celle du morceau en cours. Une partie plus ancienne ne la connaît pas : la liste reste, abrégée. */
function Themes({ state }) {
  const { themes = [], theme, phase } = state;
  if (!themes.length || phase === 'finished') return null;
  if (theme) return html`<div class="programme now" role="status"><small>Catégorie</small><b>${theme}<${Level} level=${state.level} /></b></div>`;
  const short = phase !== 'lobby' && themes.length > 3;
  return html`<div class="programme"><small>${themes.length > 1 ? `${themes.length} catégories mélangées` : 'Catégorie'}</small>
    <b>${short ? `${themes.slice(0, 2).join(', ')} et ${themes.length - 2} autres` : themes.join(', ')}</b></div>`;
}

export function Round({ state }) {
  const r = state.round;
  if (!state.plan?.length && !r) return html`<${Themes} state=${state} />`;
  if (state.phase === 'lobby' && state.plan?.length) return html`<ol class="programme plan">${state.plan.map((x) => html`<li><b>${x.name}</b><small>${roundMode(state, x)}</small></li>`)}</ol>`;
  if (!r || state.phase === 'finished') return null;
  return html`<div class="programme now" role="status"><small>Manche ${r.number}/${r.total} · ${roundMode(state, r)}</small>
    <b>${r.name} · ${state.idx - r.start + 1}/${r.count}<${Level} level=${state.level} /></b></div>`;
}

const PARTS = { title: 'Titre', artist: 'Artiste' };

/** Toutes les réponses du morceau : chacun peut en contester une, le créateur tranche dans les deux sens. */
function Review({ state, send }) {
  const { me, idx, owner, tries = [] } = state;
  if (!tries.length) return null;
  const kinds = Object.keys(PARTS).filter((k) => state.asks[k]);
  const waiting = tries.filter((t) => t.claim?.status === 'pending');
  const mine = me && waiting.some((t) => t.claim.playerId === me.id);
  const row = (t, open) => {
    const status = { pending: `${t.claim?.by} conteste`, accepted: 'Corrigée', rejected: 'Contestée, jugement maintenu' }[t.claim?.status] || (t.fixed && 'Corrigée');
    const toggle = (k) => send({ t: 'review', idx, n: t.n, parts: t.ok.includes(k) ? t.ok.filter((x) => x !== k) : [...t.ok, k] });
    return html`<li key=${t.n} class=${open ? 'open' : ''}>
      <p><b>${t.name}</b> « ${t.text} » <strong>${t.points ? `+${t.points}` : '0'}</strong></p>
      <div class="row">${kinds.map((k) => (owner
        ? html`<button type="button" class=${`part ${t.ok.includes(k) ? 'ok' : ''}`} aria-pressed=${t.ok.includes(k)} aria-label=${`${PARTS[k]} de ${t.name} : ${t.ok.includes(k) ? 'compté, refuser' : 'refusé, compter'}`} onClick=${() => toggle(k)}>${t.ok.includes(k) ? '✓' : '✕'} ${PARTS[k]}</button>`
        : html`<span class=${`part ${t.ok.includes(k) ? 'ok' : ''}`}>${t.ok.includes(k) ? '✓' : '✕'} ${PARTS[k]}</span>`))}
        ${open && owner && html`<button type="button" class="btn small" onClick=${() => send({ t: 'review', idx, n: t.n, parts: t.ok })}>Ne rien changer</button>`}
        ${me && !owner && !t.claim && !mine && html`<button type="button" class="btn small" onClick=${() => send({ t: 'claim', idx, n: t.n })}>Contester</button>`}
        ${status && html`<small role="status">${status}</small>`}</div></li>`;
  };
  const rest = tries.filter((t) => !waiting.includes(t));
  return html`<section class="review">
    ${waiting.length > 0 && html`<h2>${owner ? 'À toi de trancher' : 'Le créateur tranche'}</h2><ul class="tries">${waiting.map((t) => row(t, true))}</ul>`}
    ${waiting.length > 0 && owner && html`<p class="hint">Touche Titre ou Artiste pour changer le jugement. Les points de tout le monde sont recalculés.</p>`}
    ${rest.length > 0 && html`<details><summary>Réponses du morceau (${tries.length}) · ${owner ? 'Corriger' : 'Contester'}</summary>
      ${owner && !waiting.length && html`<p class="hint">Touche Titre ou Artiste pour compter ou refuser une réponse. Mets en pause pour prendre ton temps.</p>`}
      <ul class="tries">${rest.map((t) => row(t))}</ul></details>`}
  </section>`;
}

/** Bandeau en haut de l'écran dès que quelqu'un veut passer. Il flotte : rien ne bouge sous le doigt de celui qui allait buzzer. */
export function Ballot({ state, send }) {
  const { idx, me, skip, paused } = state;
  const passage = state.reporting?.passage || idx;
  const [refused, setRefused] = useState(null);
  const names = (!paused && skip?.names) || [];
  const player = !!send;
  const show = names.length > 0 && (!player || (!skip.mine && refused !== passage && (!state.teams.length || !!me?.teamId)));
  useEffect(() => { if (show && player) navigator.vibrate?.(60); }, [show, names.length]);
  if (!show) return null;
  const who = names.length > 2 ? `${names.slice(0, 2).join(', ')} et ${plural(names.length - 2, 'autre')}` : names.join(' et ');
  return html`<aside class="ballot" role="status" key=${passage}>
    <p><b>${who} ${names.length > 1 ? 'veulent' : 'veut'} passer ce morceau</b><small>${skip.votes} vote${skip.votes > 1 ? 's' : ''} sur ${skip.needed}</small></p>
    ${player && html`<div><button type="button" class="btn" onClick=${() => send({ t: 'skip', idx, on: true })}>Passer aussi</button>
      <button type="button" class="btn quiet" onClick=${() => setRefused(passage)}>Non</button></div>`}
  </aside>`;
}

/** Vote pour passer le morceau. La fenêtre de confirmation ne bloque ni la musique ni le chronomètre. */
function Skip({ state, send }) {
  const dialog = useRef(null);
  const { idx, me, skip } = state;
  const { votes, needed, mine } = skip;
  const vote = (on) => () => { dialog.current?.close(); send({ t: 'skip', idx, on }); };
  const count = `${votes} vote${votes > 1 ? 's' : ''} sur ${needed} pour passer`;
  if (!me || state.teams.length > 0 && !me.teamId) return null;
  return html`<div class="skip">
    ${mine ? html`<button type="button" class="btn" onClick=${vote(false)}>Annuler mon vote</button>`
      : html`<button type="button" class="btn" aria-haspopup="dialog" onClick=${() => dialog.current.showModal()}>Passer</button>`}
    ${votes > 0 && html`<small role="status">${count}</small>`}
    <dialog ref=${dialog} aria-labelledby="skip-title">
      <h2 id="skip-title">Passer ce morceau ?</h2>
      <p class="hint">${needed > 1 ? `La réponse s’affiche dès que ${needed} joueurs sont d’accord. La musique continue en attendant.` : 'La réponse s’affiche tout de suite.'}</p>
      <button class="btn main" type="button" onClick=${vote(true)}>${needed > 1 ? 'Voter pour passer' : 'Passer'}</button>
      <button class="btn quiet" type="button" onClick=${() => dialog.current.close()}>Continuer à chercher</button>
    </dialog>
  </div>`;
}

export function AutoControls({ state, send, volume }) {
  const { phase, owner } = state;
  const review = phase === 'reveal' && html`${state.last?.kind === 'skip' && html`<p class="wait" role="status">Morceau passé par vote.</p>`}<${Review} state=${state} send=${send} />`;
  const skip = phase === 'playing' && !state.paused && state.skip && html`<${Skip} key=${state.idx} state=${state} send=${send} />`;
  if (!owner) return html`${review}${skip && html`<div class="controls">${skip}</div>`}${phase === 'reveal' && state.paused && !state.contested && html`<p class="wait" role="status">En pause, le créateur relancera la partie.</p>`}${state.stay && !state.paused && html`<p class="wait" role="status">La vidéo continue, le créateur passera au morceau suivant.</p>`}`;
  const act = (t) => () => send({ t });
  const sound = owner && html`<label class="check"><input type="checkbox" checked=${state.sound === 'phones'} onChange=${(e) => send({ t: 'sound', sound: e.target.checked ? 'phones' : 'main' })} /> Jouer la musique sur les téléphones</label><${TvVolume} state=${state} send=${send} label=${volume} />`;
  if (phase === 'lobby') {
    const n = state.players.filter((p) => p.online).length;
    return html`<div class="controls">
      ${owner && state.teams.length > 0 && n > 0 && html`<button class="btn" onClick=${act('draw')}>Tirer les équipes au sort</button>`}
      <${ChangeThemes} state=${state} send=${send} />
      <button class="btn main" disabled=${!n || state.screen === false} onClick=${act('start')}>${!n ? 'En attente de joueurs…' : state.screen === false ? 'En attente de la télé…' : `Lancer la partie à ${n}`}</button>
    </div>${sound}`;
  }
  if (phase === 'finished') {
    return html`<${TvLost} state=${state} /><div class="controls">${owner && html`<button class="btn" onClick=${act('lobby')}>Changer les équipes</button>`}<${ChangeThemes} state=${state} send=${send} /><button class="btn main" onClick=${act('start')}>Rejouer</button></div>`;
  }
  const pending = state.contested;
  return html`${review}<${TvLost} state=${state} /><div class="controls">
    ${(phase === 'playing' || (phase === 'reveal' && !pending)) && (state.paused
      ? html`<button class="btn main" onClick=${act('play')}>Reprendre</button>`
      : html`<button class="btn" onClick=${act('pause')}>Pause</button>`)}
    ${phase === 'reveal' && !pending && !state.stay && html`<button class="btn" onClick=${() => send({ t: 'stay', idx: state.idx })}>Laisser tourner la vidéo</button>`}
    ${phase === 'reveal' && !pending && html`<button class=${`btn ${state.stay && !state.paused ? 'main' : ''}`} onClick=${act('next')}>Morceau suivant</button>`}
    ${skip}
    ${owner && html`<button class="btn quiet" onClick=${() => confirm('Terminer la partie maintenant ?') && send({ t: 'finish' })}>Terminer</button>`}
  </div>${sound}`;
}
