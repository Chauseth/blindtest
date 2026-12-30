import { Link, Ballot, Intro, Leave, Upcoming, Report, Round, SoundCheck, go, Answer, AutoControls, Disc, Gone, Invite, Offline, Podium, Scores, Timer, html, ranking, useEffect, useGameSounds, useRoom, useState, useYouTube } from './ui.js';
import { Answering, Result, Targets, useResult } from './buzz.js';
import { remember } from './home.js';
import { api } from './net.js';
import { ownerToken } from './store.js';
import { keepAwake } from './sound.js';

/** À ouvrir sur la télé : le code suffit, les commandes restent sur le téléphone du créateur. */
export function TvJoin() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (code.length !== 4) return setError('Le code contient 4 lettres.');
    try { await api(`rooms/${code}`); go(`/ecran/${code}`, true); } catch (err) { setError(err.message); }
  }
  return html`<main class="home tv-join">
    <h1><i aria-hidden="true"></i>Blindtest</h1>
    <form onSubmit=${submit}>
      <label for="code">Code affiché sur le téléphone</label>
      <input id="code" class="code-input" value=${code} placeholder="ABCD" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus
        onInput=${(e) => { setError(''); setCode(e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4)); }} />
      <p class="error" role="alert">${error}</p>
      <button class="btn main wide">Afficher la partie sur cet écran</button>
      <p class="hint">Crée d’abord la partie sur ton téléphone. Tu la piloteras de là-bas, et la musique sortira d’ici.</p>
      <${Link} to="/" class="btn quiet">Retour à l’accueil<//>
    </form>
  </main>`;
}

export function Tv({ code }) {
  const owner = ownerToken(code);
  const { state, send, now, online, gone, error } = useRoom(code, { role: 'tv', owner });
  const control = !!state && state.owner && state.mode === 'auto';
  const speaker = !!state?.speaker;
  const yt = useYouTube(speaker ? state : null, now, { volume: state?.volume ?? 90, onBroken: () => send({ t: 'broken', idx: state.idx }) });
  // En partie animée, c'est l'appareil de l'animateur qui fait les sons, sauf si la musique sort d'ici.
  useGameSounds(state?.mode === 'auto' || speaker ? state.last : null);
  const result = useResult(state || {}, now, 5000);
  useEffect(keepAwake, []);
  useEffect(() => { if (control) remember(code, `/ecran/${code}`); }, [control]);

  if (gone) return html`<${Gone} code=${gone} />`;
  if (!state) return html`<main class="tv center"><p>Connexion à la partie…</p></main>`;
  const { phase, buzz } = state;
  const buzzer = state.format === 'buzz';
  const team = buzz && state.teams.find((t) => t.id === buzz.teamId);
  const playing = phase === 'playing' && !state.paused;
  return html`<div class="tv">
    <${Offline} online=${online} />
    <${Ballot} state=${state} />
    <header><${Leave} state=${state} /><b>Blindtest</b>${phase !== 'lobby' && html`<span>Code <b>${code}</b></span>`}${state.idx >= 0 && phase !== 'finished' && html`<span>Morceau ${state.idx + 1} sur ${state.total}</span>`}<${Report} state=${state} send=${send} online=${online} error=${error} /></header>
    <main class=${`phase-${phase} ${control ? 'with-remote' : ''}`}>
      ${phase === 'finished' ? html`<section class="final"><${Podium} state=${state} />${control && html`<${AutoControls} state=${state} send=${send} />`}<${Leave} state=${state} end /></section>` : html`
      <section class="show">
        <div class="slot">
        <${Round} state=${state} />
        ${state.phase === 'lobby' && speaker && html`<${SoundCheck} />`}
        ${phase === 'lobby' && html`<${Invite} code=${code} big />`}
        <${Intro} state=${state} now=${now} />
        ${buzzer && ['playing', 'buzzed'].includes(phase) && html`<${Targets} state=${state} />`}
        ${buzzer && buzz && html`<${Answering} state=${state} now=${now} />`}
        ${result && html`<${Result} state=${state} last=${result} />`}
        ${!buzzer && buzz && html`<div class="buzzed" style=${`--c:${team?.color || '#ffc83d'}`}><b>${buzz.name}</b><span>${team ? team.name : 'à toi de répondre'}</span></div>`}
        ${phase === 'reveal' && html`<${Answer} track=${state.track} /><${Upcoming} state=${state} />`}
        ${state.mode === 'auto' && html`<${Timer} state=${state} now=${now} />`}
        </div>
        <div class="slot">
        ${speaker ? html`<${Disc} yt=${yt} spinning=${playing || phase === 'reveal'} show=${phase === 'reveal'} focus />`
          : !buzz && !['lobby', 'reveal'].includes(phase) && html`<div class=${`disc ${playing ? 'spin' : ''}`}></div>`}
        </div>
      </section>
      ${control && html`<section class="show remote">
        ${phase === 'lobby' && html`<p>Cette page est l’écran commun. Chacun joue sur son téléphone, toi aussi.</p>`}
        <${AutoControls} state=${state} send=${send} volume="Volume" />
        ${phase === 'lobby' && html`<${Link} to=${`/${code}`} class="btn">Afficher sur une télé et piloter d’ici<//><button class="btn quiet" onClick=${() => { send({ t: 'sound', sound: 'phones' }); setTimeout(() => go(`/${code}`), 150); }}>Pas d’écran commun ? Jouer sur cet appareil</button>`}
      </section>`}
      <section class="board">
        ${state.players.length ? html`<${Scores} rows=${ranking(state)} state=${state} />` : html`<p>Les joueurs apparaîtront ici.</p>`}
      </section>`}
    </main>
  </div>`;
}
