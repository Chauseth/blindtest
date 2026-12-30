import { TvLost, TvSetup, TvVolume, Report, Round, Stepper, SoundCheck, Gone, Invite, Leave, Offline, Podium, html, ranking, useEffect, useGameSounds, useRoom, useState, useYouTube } from './ui.js';
import { AddLinks } from './lists.js';
import { remember } from './home.js';
import { ChangeThemes } from './themes.js';
import { ownerToken, soundDelay } from './store.js';
import { HeadsetTest, MySound, SoundProof } from './synchro.js';
import { formatTime } from './text.js';
import { keepAwake } from './sound.js';

export function Host({ code }) {
  const room = useRoom(code, { role: 'host', owner: ownerToken(code) });
  const { state, send, now, online, gone, error } = room;
  const [volume, setVolume] = useState(80);
  const [delay, setDelay] = useState(soundDelay());
  const yt = useYouTube(state, now, { volume, delay, send, quiet: state?.sound === 'tv' });
  useGameSounds(state?.sound === 'tv' ? null : state?.last);
  useEffect(keepAwake, []);
  useEffect(() => { remember(code, `/animer/${code}`); }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (!state || e.target.closest('input,textarea,select,button,a,dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ') { e.preventDefault(); send({ t: state.play?.at === null ? 'play' : 'pause' }); }
      if (e.key === 'ArrowRight' && state.phase !== 'buzzed') send({ t: 'next' });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  if (gone) return html`<${Gone} code=${gone} />`;
  if (!state) return html`<main class="page center"><p>Connexion à la partie…</p></main>`;
  const live = !['lobby', 'finished'].includes(state.phase);

  return html`<div class="host">
    <${Offline} online=${online} />
    <header class="bar">
      <${Leave} state=${state} />
      ${state.phase !== 'lobby' && html`<span class="mini-code">Code <b>${code}</b></span>`}
      <span class="grow"></span>
      <${Report} state=${state} send=${send} online=${online} error=${error} />
      <a class="btn" href=${`/ecran/${code}`} target="_blank">Ouvrir l’écran télé</a>
      ${live && html`<button class="btn quiet" onClick=${() => confirm('Terminer la partie et afficher le podium ?') && send({ t: 'finish' })}>Terminer</button>`}
    </header>
    <div class="host-grid">
      <main class="stage">
        <div class="slot">
        <${Round} state=${state} />
        ${state.phase === 'lobby' && html`<${SoundCheck} />${state.sound === 'phones' && html`<${HeadsetTest} delay=${delay} setDelay=${setDelay} />`}`}
        ${state.phase === 'lobby' && html`${state.sound === 'tv' && html`<${TvSetup} state=${state} />`}<${Invite} code=${code} />
          <button class="btn main wide" disabled=${!state.players.some((p) => p.online)} onClick=${() => send({ t: 'start' })}>${state.players.length ? 'Commencer la partie' : 'En attente des joueurs…'}</button>
          <div class="controls"><${ChangeThemes} state=${state} send=${send} /></div>
          <${Settings} state=${state} send=${send} />`}
        ${state.phase === 'finished' && html`<section class="final"><${Podium} state=${state} /></section>
          <div class="controls"><button class="btn" onClick=${() => send({ t: 'lobby' })}>Retour à la salle d’attente</button><${ChangeThemes} state=${state} send=${send} /><button class="btn main" onClick=${() => send({ t: 'start' })}>Rejouer</button></div>
          <${Leave} state=${state} end />`}
        ${state.phase === 'buzzed' && html`<${Judge} key=${state.last?.id} state=${state} send=${send} />`}
        </div>
        <${Deck} state=${state} send=${send} now=${now} yt=${yt} volume=${volume} setVolume=${setVolume} live=${live} />
        ${live && state.sound === 'phones' && html`${state.waiting?.length > 0 && html`<p class="wait" role="status">Le son n’est pas encore chargé chez ${state.waiting.join(', ')}. Attends un instant pour partir tous ensemble.</p>`}
          <${MySound} state=${state} yt=${yt} now=${now} />
          ${['buzzed', 'reveal'].includes(state.phase) && html`<${SoundProof} state=${state} me="host"><${HeadsetTest} delay=${delay} setDelay=${setDelay} /><//>`}`}
        ${live && html`<${Queue} state=${state} send=${send} />`}
      </main>
      <aside><${Teams} state=${state} send=${send} /></aside>
    </div>
  </div>`;
}

function Settings({ state, send }) {
  const { points } = state;
  return html`<section class="panel">
    <h2>Réglages</h2>
    <${Stepper} label="Points pour le titre" value=${points.title} set=${(title) => send({ t: 'points', ...points, title })} />
    <${Stepper} label="Points pour l’artiste" value=${points.artist} set=${(artist) => send({ t: 'points', ...points, artist })} />
    <${SoundSwitch} state=${state} send=${send} />
  </section>`;
}

const SoundSwitch = ({ state, send }) => html`<label class="field"><span>D’où sort la musique ?</span><select value=${state.sound} onChange=${(e) => send({ t: 'sound', sound: e.target.value })}>
  <option value="main">De cet appareil</option><option value="tv">De la télé</option><option value="phones">D’ici et des téléphones des joueurs</option></select></label>`;

function Judge({ state, send }) {
  const { buzz, points, found, track } = state;
  const team = state.teams.find((t) => t.id === buzz.teamId);
  const [custom, setCustom] = useState(points.title + points.artist + 1);
  const yes = (parts, amount, done) => send({ t: 'judge', ok: true, parts, points: amount, done });
  const both = !found.title && !found.artist;
  return html`<section class="judge" style=${`--c:${team?.color || '#ffc83d'}`} role="alertdialog" aria-label="Réponse à juger">
    <h2>${state.round?.rule === 'double' ? '×2 · ' : ''}${buzz.name}${team && html`<small>${team.name}</small>`}</h2>
    ${track && html`<p>Réponse : <b>${track.title || '?'}</b>${track.artist && html` de <b>${track.artist}</b>`}</p>`}
    <div class="verdict">
      ${!found.title && html`<button class="btn good" onClick=${() => yes(['title'], points.title)}>Titre<small>+${points.title}</small></button>`}
      ${!found.artist && html`<button class="btn good" onClick=${() => yes(['artist'], points.artist)}>Artiste<small>+${points.artist}</small></button>`}
      ${both && html`<button class="btn good" onClick=${() => yes(['title', 'artist'], points.title + points.artist, true)}>Les deux<small>+${points.title + points.artist}</small></button>`}
      <button class="btn bad" onClick=${() => send({ t: 'judge', ok: false })}>Faux</button>
    </div>
    <div class="row">
      <${Stepper} label="Autre nombre" value=${custom} set=${setCustom} />
      <button class="btn" onClick=${() => yes(['title', 'artist'], custom, true)}>Donner ${custom} et révéler</button>
      <button class="btn quiet" onClick=${() => send({ t: 'cancelBuzz' })}>Ignorer ce buzz</button>
    </div>
  </section>`;
}

function Deck({ state, send, yt, volume, setVolume, live }) {
  const [, refresh] = useState(0);
  useEffect(() => { const t = setInterval(() => refresh((n) => n + 1), 500); return () => clearInterval(t); }, []);
  const [drag, setDrag] = useState(null);
  const { track, phase, found } = state;
  const running = state.play?.at !== null && state.play;
  const time = drag ?? (yt.player.current?.time() || 0);
  const length = yt.player.current?.length() || 0;
  const blocked = state.blocked && ranking(state).find((r) => r.key === state.blocked);
  return html`<section class=${`panel deck ${live ? '' : 'away'}`}>
    <div class=${`yt direct ${yt.blocked ? 'touch' : ''}`} ref=${yt.box}></div>
    <div class="deck-info">
      ${track ? html`
        <p class="count">Morceau ${state.idx + 1} sur ${state.total}</p>
        <input class="edit title" aria-label="Titre" placeholder="Titre" key=${`t${state.idx}${track.title}`} defaultValue=${track.title} onChange=${(e) => send({ t: 'editTrack', idx: state.idx, title: e.target.value, artist: track.artist })} />
        <input class="edit" aria-label="Artiste" placeholder="Artiste" key=${`a${state.idx}${track.artist}`} defaultValue=${track.artist} onChange=${(e) => send({ t: 'editTrack', idx: state.idx, title: track.title, artist: e.target.value })} />
        <p class="found">${found.title && html`<span class="tag ok">Titre : ${found.title}</span>`}${found.artist && html`<span class="tag ok">Artiste : ${found.artist}</span>`}${blocked && html`<span class="tag">${blocked.name} : bloqué</span>`}</p>`
        : html`<h2>Aucun morceau</h2><p>Colle un lien YouTube ci-dessous pour lancer la musique.</p>`}
      ${live && html`<${TvLost} state=${state} />`}
      ${yt.blocked && html`<p class="alert">Le navigateur bloque le son : clique une fois sur la vidéo.</p>`}
      ${yt.bad && html`<p class="alert">Cette vidéo ne peut pas être lue ici. Passe au morceau suivant.</p>`}
      ${yt.offline && html`<p class="alert">YouTube ne se charge pas. Vérifie le réseau ou le bloqueur de pub, puis recharge la page.</p>`}
    </div>
    ${track && html`<div class="transport">
      <input type="range" aria-label="Position dans le morceau" min="0" max=${Math.max(1, Math.floor(length))} value=${time}
        onInput=${(e) => setDrag(+e.target.value)} onChange=${(e) => { send({ t: 'seek', pos: +e.target.value }); setDrag(null); }} />
      <span class="time">${formatTime(time)} / ${formatTime(length)}</span>
      <div class="row">
        <button class="btn main play" disabled=${phase === 'buzzed' || (phase === 'reveal' && !!track.end)} onClick=${() => send({ t: running ? 'pause' : 'play' })}>${running ? 'Pause' : 'Lecture'}</button>
        <button class="btn" disabled=${phase === 'buzzed'} onClick=${() => send({ t: 'seek', pos: track.start })}>Revenir au début</button>
        ${phase !== 'reveal' && html`<button class="btn" onClick=${() => send({ t: 'reveal' })}>Révéler la réponse</button>`}
        <button class=${`btn ${phase === 'reveal' ? 'main' : ''}`} disabled=${phase === 'buzzed' || state.idx >= state.total - 1} onClick=${() => send({ t: 'next' })}>Morceau suivant</button>
        ${state.sound === 'tv' ? html`<${TvVolume} state=${state} send=${send} />` : html`<label class="volume">Volume <input type="range" min="0" max="100" value=${volume} onInput=${(e) => setVolume(+e.target.value)} /></label>`}
      </div>
    </div>`}
  </section>`;
}

function Queue({ state, send }) {
  return html`<section class="panel">
    <h2>File d’attente</h2>
    <ol class="queue">${state.tracks.map((t, i) => html`<li class=${i === state.idx ? 'now' : i < state.idx ? 'past' : ''}>
      <button disabled=${state.phase === 'buzzed'} onClick=${() => send({ t: 'goto', idx: i })}><b>${t.title || 'Sans titre'}</b> ${t.artist}</button></li>`)}</ol>
    ${!state.round && html`<${AddLinks} onAdd=${(tracks) => send({ t: 'addTracks', tracks })} />`}
    <${SoundSwitch} state=${state} send=${send} />
  </section>`;
}

function Teams({ state, send }) {
  const groups = [...state.teams, { id: null, name: state.teams.length ? 'Sans équipe' : 'Joueurs', color: '#e9dcc0' }];
  const plus = (target, delta, name) => html`<button class="pm" aria-label=${`${delta > 0 ? 'Ajouter' : 'Retirer'} 1 point à ${name}`} onClick=${() => send({ t: 'score', ...target, delta })}>${delta > 0 ? '+' : '−'}</button>`;
  return html`<section class="teams">
    <h2>Scores et équipes</h2>
    ${groups.map((g) => {
      const members = state.players.filter((p) => p.teamId === g.id);
      if (g.id === null && !members.length && state.teams.length) return null;
      return html`<article key=${g.id} style=${`--c:${g.color}`}>
        <header>
          ${g.id ? html`<input aria-label="Nom de l’équipe" defaultValue=${g.name} key=${g.name} maxlength="24" onChange=${(e) => send({ t: 'renameTeam', teamId: g.id, name: e.target.value })} />
            ${plus({ teamId: g.id }, -1, g.name)}<strong>${g.score}</strong>${plus({ teamId: g.id }, 1, g.name)}` : html`<b>${g.name}</b>`}
        </header>
        <ul>${members.map((p) => html`<li key=${p.id} class=${p.online ? '' : 'off'}>
          <span>${p.name}${!p.online && html` <small>déconnecté</small>`}</span>
          ${!g.id && html`${plus({ playerId: p.id }, -1, p.name)}<strong>${p.score}</strong>${plus({ playerId: p.id }, 1, p.name)}`}
          <select aria-label=${`Déplacer ${p.name}`} value="" onChange=${(e) => {
            const v = e.target.value;
            e.target.value = '';
            if (v === 'kick') { if (confirm(`Exclure ${p.name} de la partie ?`)) send({ t: 'kick', playerId: p.id }); } else if (v) send({ t: 'move', playerId: p.id, teamId: v === 'none' ? null : v });
          }}>
            <option value="">Déplacer</option>
            ${state.teams.filter((t) => t.id !== g.id).map((t) => html`<option value=${t.id}>${t.name}</option>`)}
            ${g.id && html`<option value="none">Sans équipe</option>`}
            <option value="kick">Exclure</option>
          </select>
        </li>`)}
        ${!members.length && html`<li class="empty">${g.id ? html`Personne pour l’instant <button class="textlink" onClick=${() => send({ t: 'removeTeam', teamId: g.id })}>Supprimer</button>` : 'Personne pour l’instant'}</li>`}</ul>
      </article>`;
    })}
    <div class="row">
      ${state.teams.length < 8 && html`<button class="btn" onClick=${() => send({ t: 'addTeam' })}>Ajouter une équipe</button>`}
      ${state.teams.length > 1 && html`<button class="btn" onClick=${() => (state.phase === 'lobby' || confirm('Mélanger toutes les équipes ?')) && send({ t: 'draw' })}>Tirer au sort</button>`}
    </div>
  </section>`;
}
