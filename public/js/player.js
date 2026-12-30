import { Ballot, Intro, Leave, Upcoming, Report, Round, SoundCheck, Answer, AutoControls, Disc, Gone, Link, Offline, Podium, Scores, Timer, TvSetup, html, joinUrl, Copy, ranking, useEffect, useLast, useNow, useRef, useRoom, useState, useYouTube } from './ui.js';
import { HeadsetTest, MySound, SoundProof } from './synchro.js';
import { closeMic, BuzzButton, BuzzGame, Targets, MicReady, Result, VoiceSetup, usePress, useResult } from './buzz.js';
import { remember } from './home.js';
import { nickname, ownerToken, playerToken, soundDelay } from './store.js';
import { keepAwake, play } from './sound.js';

export function PlayerPage({ code }) {
  const token = useRef(playerToken(code)).current;
  const { state, send, now, online, error, gone } = useRoom(code, { role: 'player', token, owner: ownerToken(code) });
  const me = state?.me;
  const [volume, setVolume] = useState(80);
  const [delay, setDelay] = useState(soundDelay());
  const phones = !!me && state.sound === 'phones';
  const yt = useYouTube(phones ? state : null, now, { volume, delay, send, onBroken: () => state && send({ t: 'broken', idx: state.idx }) });
  useEffect(keepAwake, []);
  useEffect(() => closeMic, []);
  useEffect(() => { if (me) remember(code, `/${code}`); }, [me?.id]);
  // La partie se lance en bas du salon : on remonte pour que le jeu soit visible d'emblée.
  const waiting = !state || state.phase === 'lobby';
  useEffect(() => { if (!waiting) scrollTo(0, 0); }, [waiting]);
  useLast(state?.last, (l) => { if (l.playerId === me?.id) { play[l.kind]?.(); navigator.vibrate?.(['wrong', 'timeout'].includes(l.kind) ? [60, 60, 60] : 80); } });

  if (gone) return html`<${Gone} code=${gone} />`;
  if (!state) return html`<main class="page center"><p>Connexion à la partie…</p></main>`;
  if (!me) return html`<${Join} code=${code} error=${error} join=${(name) => send({ t: 'join', name, token })} />`;

  const team = state.teams.find((t) => t.id === me.teamId);
  const mine = ranking(state).find((r) => r.key === me.unit);
  const playing = state.phase === 'playing' && !state.paused;
  const ready = !state.teams.length || me.teamId;
  const answering = state.format === 'buzz' && state.buzz?.playerId === me.id;
  const live = !['lobby', 'finished'].includes(state.phase);
  // Sur ordinateur, « duo » range le jeu à gauche, la musique et les commandes à droite (voir style.css).
  const duo = live || phones || (state.owner && state.mode === 'auto');
  const standing = state.phase === 'reveal' && html`<div class="standing"><${Scores} rows=${ranking(state)} state=${state} me=${me.unit} /></div>`;
  return html`<div class="player" style=${`--c:${team?.color || '#ffe9b0'}`}>
    <${Offline} online=${online} />
    ${online && html`<${Ballot} state=${state} send=${send} />`}
    <header><${Leave} state=${state} /><div><b>${me.name}</b><small>${team?.name || (state.teams.length ? 'Sans équipe' : 'En solo')}</small></div><strong>${mine?.score ?? 0}<small> pt${Math.abs(mine?.score) > 1 ? 's' : ''}</small></strong></header>
    <main class=${`${duo ? 'duo' : ''} ${phones ? 'with-disc' : ''}`}>
      <div class="slot">
        <${Round} state=${state} />
        ${state.phase === 'lobby' && phones && html`<${SoundCheck} /><${HeadsetTest} delay=${delay} setDelay=${setDelay} />`}
        ${state.phase === 'lobby' && html`<${Lobby} state=${state} send=${send} code=${code} />`}
        ${!['lobby', 'finished'].includes(state.phase) && state.teams.length > 0 && !me.teamId && html`<${PickTeam} state=${state} send=${send} />`}
        ${state.phase === 'finished' && html`<${Podium} state=${state} />`}
        ${state.phase === 'reveal' && state.format === 'buzz' && html`<${Outcome} state=${state} now=${now} />`}
        ${state.phase === 'reveal' && html`<h2 class="lead">C’était…</h2><${Answer} track=${state.track} /><${Upcoming} state=${state} />`}
        ${ready && state.format === 'host' && ['ready', 'playing', 'buzzed'].includes(state.phase) && html`<${Buzzer} state=${state} send=${send} now=${now} online=${online} />`}
        <${Intro} state=${state} now=${now} />
        ${ready && state.format === 'buzz' && ['playing', 'buzzed'].includes(state.phase) && html`<${BuzzGame} state=${state} send=${send} now=${now} online=${online} />`}
        ${ready && state.format === 'free' && state.phase === 'playing' && html`<${Timer} state=${state} now=${now} /><${Write} key=${state.idx} state=${state} send=${send} now=${now} />`}
        ${phones && standing}
      </div>
      <div class="slot">
        ${phones && html`<${Disc} yt=${yt} spinning=${playing || state.phase === 'reveal'} show=${state.phase === 'reveal'} />`}
      </div>
      <div class="slot">
        ${ready && state.format === 'buzz' && state.phase === 'playing' && html`<${MicReady} />`}
        ${!answering && html`<${Report} state=${state} send=${send} online=${online} error=${error} />`}
        ${phones && html`<label class="volume">Volume <input type="range" min="0" max="100" value=${volume} onInput=${(e) => setVolume(+e.target.value)} /></label>
          <${MySound} state=${state} yt=${yt} now=${now} />`}
        ${phones && ['buzzed', 'reveal'].includes(state.phase) && !answering && html`<${SoundProof} state=${state} me=${me.id}>
          <${HeadsetTest} delay=${delay} setDelay=${setDelay} /><//>`}
        ${state.mode === 'auto' && !phones && ['lobby', 'playing'].includes(state.phase) && !(state.format === 'buzz' && state.idx > 0) && html`<p class="wait">La musique sort de l’écran de la partie, pas de ton téléphone.</p>`}
        ${!phones && standing}
        ${live && !standing && html`<div class="live-scores"><${Scores} rows=${ranking(state)} state=${state} me=${me.unit} /></div>`}
        ${state.mode === 'auto' && !answering && html`<${AutoControls} state=${state} send=${send} />`}
        ${state.phase === 'finished' && html`<${Leave} state=${state} end />`}
      </div>
    </main>
  </div>`;
}

function Join({ code, error, join }) {
  const [name, setName] = useState(nickname());
  return html`<main class="home">
    <h1><i aria-hidden="true"></i>Blindtest</h1>
    <form onSubmit=${(e) => { e.preventDefault(); if (name.trim()) { nickname(name.trim()); join(name); } }}>
      <label for="name">Ton pseudo</label>
      <input id="name" value=${name} maxlength="20" autocomplete="nickname" autofocus onInput=${(e) => setName(e.target.value)} />
      <p class="error" role="alert">${error}</p>
      <button class="btn main wide" disabled=${!name.trim()}>Entrer dans la partie ${code}</button>
      <${Link} to="/" class="btn quiet">Retour à l’accueil<//>
    </form>
  </main>`;
}

const PickTeam = ({ state, send }) => html`<h2 class="lead">Choisis ton équipe</h2>
  <div class="pick">${state.teams.map((t) => html`<button key=${t.id} aria-pressed=${t.id === state.me.teamId} style=${`--c:${t.color}`} onClick=${() => send({ t: 'team', teamId: t.id })}>
    <b>${t.name}</b><small>${state.players.filter((p) => p.teamId === t.id).map((p) => p.name + (p.online ? '' : ' (hors ligne)')).join(', ') || 'Personne pour l’instant'}</small></button>`)}</div>`;

function Lobby({ state, send, code }) {
  const { me } = state;
  return html`
    ${state.teams.length > 0 ? html`<${PickTeam} state=${state} send=${send} />`
      : html`<h2 class="lead">Tu es dans la partie !</h2><p class="with">${state.players.map((p) => p.name + (p.online ? '' : ' (hors ligne)')).join(', ')}</p>`}
    ${(state.plan?.length ? state.plan.some((r) => r.answer === 'buzz') : state.format === 'buzz') && html`<${VoiceSetup} />`}
    ${state.owner && state.mode === 'auto' ? html`<div class="controls"><${Copy} text=${joinUrl(code)}>Inviter avec le code ${code}<//></div>
      <${TvSetup} state=${state}><${Link} to=${`/ecran/${code}`} class="textlink">Utiliser plutôt cet appareil comme écran<//><//>`
      : html`<p class="wait">${state.mode === 'auto' ? 'Le créateur lancera la partie. Les joueurs sans équipe seront répartis automatiquement.' : 'La partie va bientôt commencer. Garde cette page ouverte.'}</p>`}`;
}

function Outcome({ state, now }) {
  const last = useResult(state, now);
  return last && html`<${Result} state=${state} last=${last} me=${state.me} />`;
}

function Buzzer({ state, send, now, online }) {
  const { me, buzz, phase } = state;
  const time = useNow(now, phase === 'playing' && !state.paused);
  // La musique part un court instant après l'ordre de l'animateur : le buzzer s'ouvre avec elle.
  const soon = phase === 'playing' && !state.paused && time < state.startsAt;
  const open = online && phase === 'playing' && !state.paused && !soon && !me.blocked;
  const isMe = buzz?.playerId === me.id;
  const [press, down] = usePress(state, open, send);
  let label = 'Prêt ?';
  if (!online) label = 'On se reconnecte…';
  else if (buzz) label = isMe ? 'À toi, réponds !' : `${buzz.name} répond`;
  else if (me.blocked) label = 'Raté ! Attends une autre erreur';
  else if (phase === 'playing') label = state.paused ? 'Pause' : soon ? 'Prépare-toi' : 'Buzze dès que tu sais';
  const { found, last, asks } = state;
  const missing = found.title && !found.artist && asks?.artist !== false ? 'Titre trouvé, il reste l’artiste' : found.artist && !found.title && asks?.title !== false ? 'Artiste trouvé, il reste le titre' : '';
  const note = missing || (last?.kind === 'wrong' && !buzz && !me.blocked && phase === 'playing' && `Mauvaise réponse de ${last.name}`);
  return html`<${Targets} state=${state} /><p class="buzz-label short" role="status">${label}</p>
    <${BuzzButton} state=${state} now=${now} open=${open} press=${press} down=${down} mine=${isMe} />
    <p class="wait">${[note, `Morceau ${state.idx + 1} sur ${state.total}`].filter(Boolean).join(' · ')}</p>`;
}

const Gain = ({ reply }) => {
  const extra = [reply.combo && `${reply.bonus || 1} pour les deux d’un coup`, reply.first && `${reply.bonus || 1} pour la rapidité`].filter(Boolean);
  return html`<p class="reply">Bien joué ! +${reply.points}${extra.length > 0 && `, dont ${extra.join(' et ')}`}</p>`;
};

function Write({ state, send, now }) {
  const [text, setText] = useState('');
  const { reply } = state.me;
  // Quand seul le premier marque, les réponses trouvées le sont pour tout le monde.
  const got = state.race ? state.found : state.me.got;
  const first = useRef(reply?.id);
  const time = useNow(now, true);
  const waiting = state.paused || time < state.startsAt || time >= state.endsAt;
  // Un morceau peut n'avoir qu'un titre ou qu'un artiste à trouver.
  const { title = true, artist = true } = state.asks || {};
  const done = (got.title || !title) && (got.artist || !artist);
  const fresh = reply && reply.id !== first.current && reply;
  return html`<div class="chips">${title && html`<span class=${got.title ? 'ok' : ''}>Titre${got.title && html` <small>${got.title}</small>`}</span>`}${artist && html`<span class=${got.artist ? 'ok' : ''}>Artiste${got.artist && html` <small>${got.artist}</small>`}</span>`}</div>
    ${done ? html`<h2 class="lead">Tout trouvé !</h2>${fresh?.gained.length > 0 && html`<${Gain} reply=${fresh} />`}` : html`
    <form class="write" onSubmit=${(e) => { e.preventDefault(); if (text.trim() && !waiting && send({ t: 'answer', idx: state.idx, text })) setText(''); }}>
      <input aria-label="Ta réponse" placeholder=${title && artist ? 'Titre, artiste ou les deux' : title ? 'Titre, film ou série' : 'Artiste'} value=${text} maxlength="60" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send" autofocus onInput=${(e) => setText(e.target.value)} />
      <button class="btn main" disabled=${waiting || state.paused || !text.trim()}>Envoyer</button>
    </form>
    <div class="reply" role="status" key=${reply?.id}>${fresh && (fresh.gained.length ? html`<${Gain} reply=${fresh} />` : fresh.late?.length ? 'Juste, mais quelqu’un a été plus rapide' : fresh.near?.length ? null : html`« ${fresh.text} » : non`)}
      ${fresh?.near?.length > 0 && html`<p class="near">« ${fresh.text} » : presque pour ${fresh.near.map((k) => (k === 'title' ? 'le titre' : 'l’artiste')).join(' et ')} !</p>`}</div>`}`;
}
