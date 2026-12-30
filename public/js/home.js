import { Link, Logo, Stepper, go, html, songs, useEffect, useState } from './ui.js';
import { difficulties, formats, rules } from './catalog.js';
import { DifficultyChoice, ListSelect, PickList, RoundList, atLevel, difficultyOf, loadLists, playable } from './themes.js';
import { api } from './net.js';
import { groupCode, lastRoom, ownerToken, setOwnerToken } from './store.js';

export function Home() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [resume, setResume] = useState(null);

  useEffect(() => {
    const last = lastRoom();
    if (last) api(`rooms/${last.code}`).then((r) => r.phase !== 'finished' && setResume(last)).catch(() => {});
  }, []);

  async function submit(e) {
    e.preventDefault();
    if (code.length !== 4) return setError('Le code contient 4 lettres.');
    try { await api(`rooms/${code}`); go(`/${code}`); } catch (err) { setError(err.message); }
  }

  return html`<main class="home">
    <h1><i aria-hidden="true"></i>Blindtest</h1>
    <form onSubmit=${submit}>
      <label for="code">Code de la partie</label>
      <input id="code" class="code-input" value=${code} placeholder="ABCD" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false"
        onInput=${(e) => { setError(''); setCode(e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4)); }} />
      <p class="error" role="alert">${error}</p>
      <button class="btn main wide">Rejoindre</button>
    </form>
    ${resume && html`<${Link} to=${resume.path} class="btn wide">Reprendre la partie ${resume.code}<//>`}
    <nav>
      <div class="formats"><${Link} to="/creer?format=quick" class="btn">Partie rapide<//><${Link} to="/creer?format=party" class="btn main">Mode Soirée<//></div>
      <${Link} to="/creer" class="btn wide">Partie personnalisée<//>
      <${Link} to="/listes" class="btn wide">Mes listes de musiques<//>
      <${Link} to="/tv" class="btn quiet">Utiliser cet écran comme télé<//>
    </nav>
  </main>`;
}

const Choice = ({ name, value, current, set, title, text }) => html`
  <label class=${`choice ${current === value ? 'on' : ''}`}>
    <input type="radio" name=${name} checked=${current === value} onChange=${() => set(value)} />
    <b>${title}</b><span>${text}</span>
  </label>`;

function loadPrefs(key) {
  try { return JSON.parse(localStorage.getItem('bt:' + key)) || {}; } catch { return {}; }
}

export function Create() {
  const params = new URLSearchParams(location.search);
  const format = params.get('format');
  const party = format === 'party';
  const quick = format === 'quick';
  const group = groupCode();
  const key = 'config:' + group + ':' + (format || 'custom');
  const [favorite, setFavorite] = useState(() => loadPrefs(key + ':fav'));
  const [config, setConfig] = useState(() => ({
    mode: party || quick ? 'auto' : 'host', answer: 'free', answerTime: 15, sound: 'main', teams: quick ? 0 : 2, count: quick ? 10 : 20,
    title: 1, artist: 1, random: true, race: false, duration: 30, tolerance: 'normal',
    picked: [], rounds: [], ...loadPrefs(key),
    ...(params.has('liste') ? { picked: [params.get('liste').replace(/^base-/, 'catalog-')] } : {}),
    ...(params.has('mode') ? { mode: params.get('mode') } : {}),
  }));
  const set = (patch) => setConfig((old) => ({ ...old, ...patch }));
  const difficulty = difficultyOf(config);
  const { mode, answer, answerTime, sound, teams, count, title, artist, random, race, duration, tolerance, picked, rounds } = config;
  const [step, setStep] = useState(0);
  const [lists, setLists] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const auto = mode === 'auto';
  // Une soirée sans animateur choisit sa façon de jouer manche par manche.
  const buzzing = auto && (party ? rounds.some((r) => r.answer === 'buzz') : answer === 'buzz');
  const writing = auto && (party ? rounds.some((r) => r.answer !== 'buzz') : answer !== 'buzz');
  const items = party ? playable(lists, auto) : atLevel(playable(lists, auto), difficulty);
  const chosen = items.filter((l) => picked.includes(l.id));
  const total = chosen.reduce((n, l) => n + l.size, 0);
  const mix = auto || random || chosen.length > 1;
  const find = (id) => items.find((l) => l.id === id);
  const sizeOf = (r) => atLevel(items, difficultyOf(r)).find((l) => l.id === r.id)?.size || 0;
  const selected = chosen[0] || items[0];
  const steps = ['Ambiance', party ? 'Manches' : 'Musiques', 'Règles', 'Résumé'];
  const n = party ? rounds.reduce((sum, r) => sum + Math.min(r.count, sizeOf(r)), 0)
    : quick ? Math.min(count, selected?.size || 0) : mix ? Math.min(count, total) : total;
  const minutes = Math.ceil(n * ((auto ? duration : 30) + 13) / 60);
  useEffect(() => {
    loadLists(group).then((all) => {
      setLists(all);
      if (party && !rounds.length) {
        const defaults = ['annees-80', 'films-series', 'dancefloor'].map((id) => all.find((l) => l.id === 'catalog-' + id));
        set({ rounds: defaults.map((l, i) => ({ id: l?.id, count: 5, rule: i === 2 ? 'double' : 'classic', answer: i === 1 ? 'buzz' : 'free' })) });
      }
    }).catch((e) => setError(e.message));
  }, []);
  function save(suffix = '') {
    try { localStorage.setItem('bt:' + key + suffix, JSON.stringify(config)); return true; }
    catch { setError('Les préférences ne peuvent pas être enregistrées sur cet appareil.'); return false; }
  }
  function jump(i) { setError(''); setStep(i); scrollTo(0, 0); }
  async function submit(e) {
    e.preventDefault();
    if (busy || !lists) return;
    if (party && step >= 1 && rounds.some((r) => !find(r.id))) return setError('Choisis une liste disponible pour chaque manche.');
    if (!party && (quick || step >= 1) && auto && !n) return setError('Choisis au moins une liste.');
    if (!quick && step < 3) return jump(step + 1);
    setBusy(true);
    try {
      const { code, ownerToken: token } = await api('rooms', {
        method: 'POST', body: { mode, answer: party ? 'free' : answer, answerTime, sound, group, listIds: quick ? [selected.id] : chosen.map((l) => l.id),
          rounds: party ? rounds.map((r) => ({ ...r, difficulty: difficultyOf(r) })) : undefined, difficulty, random: mix || quick, count, race, teams, duration, tolerance, points: { title, artist } },
      });
      save();
      setOwnerToken(code, token);
      go(auto ? (sound === 'main' ? `/ecran/${code}` : `/${code}`) : `/animer/${code}`, true);
    } catch (err) { setError(err.message); setBusy(false); }
  }
  const teamChoice = html`<fieldset><legend>Joueurs</legend>
    <div class="formats">${[0,2].map((v) => html`<button type="button" class=${Boolean(teams) === Boolean(v) ? 'btn main' : 'btn'} onClick=${() => set({ teams: v })}>${v ? 'En équipes' : 'Chacun pour soi'}</button>`)}</div>
    ${teams > 0 && html`<${Stepper} label="Équipes" min=${2} max=${8} value=${teams} set=${(teams) => set({ teams })} />`}
  </fieldset>`;
  const audio = html`<fieldset><legend>Où écouter ?</legend><div class="choices">
    <${Choice} name="sound" value="main" current=${sound} set=${(sound) => set({ sound })} title="Sur cet écran" text=${auto ? 'Écran commun, chacun joue sur son téléphone.' : 'Le son sort chez l’animateur.'} />
    <${Choice} name="sound" value="tv" current=${sound} set=${(sound) => set({ sound })} title="Sur une télé" text=${`La télé affiche la partie et joue la musique. Tu ${auto ? 'joues et pilotes' : 'animes'} depuis cet appareil.`} />
    <${Choice} name="sound" value="phones" current=${sound} set=${(sound) => set({ sound })} title="De chaque téléphone" text="Pour jouer à distance." />
  </div></fieldset>`;
  const timeChoice = html`<${Stepper} label="Temps pour répondre après un buzz" value=${answerTime} set=${(answerTime) => set({ answerTime })} min=${5} max=${30} step=${5} unit=" s" />`;
  const difficultyChoice = html`<${DifficultyChoice} value=${difficulty} change=${(difficulty) => set({ difficulty })} own=${(quick ? [selected] : chosen).some((l) => l && !l.levels)} />`;
  const countChoice = html`<${Stepper} label="Morceaux par partie" value=${count} set=${(count) => set({ count })} min=${5} max=${100} step=${5} />`;
  return html`<main class="page narrow setup">
    <${Logo} />
    <h1>${quick ? 'Partie rapide' : party ? 'Mode Soirée' : 'Partie personnalisée'}</h1>
    ${!quick && html`<nav class="steps">${steps.map((label, i) => html`<button type="button" disabled=${i > step} aria-current=${step === i ? 'step' : undefined} onClick=${() => jump(i)}>${label}</button>`)}</nav>`}
    <form class="stack" onSubmit=${submit}>
      ${!lists ? html`<p>${!error && 'Chargement…'}</p>` : quick ? html`
        <p class="hint">Sans animateur, correction automatique et extraits de 30 secondes.</p>
        <fieldset><legend>Comment répondre ?</legend><div class="choices">
          ${['free', 'buzz'].map((id) => html`<${Choice} name="answer" value=${id} current=${answer} set=${(answer) => set({ answer })} title=${formats[id][0]} text=${formats[id][1]} />`)}
        </div></fieldset>
        <label>Thème<${ListSelect} label="Thème" items=${items} value=${selected?.id} change=${(id) => set({ picked: [id] })} /></label>
        ${difficultyChoice}${countChoice}${teamChoice}${audio}
      ` : step === 0 ? html`
        ${party && html`<p class="hint">Un thème par manche, un seul code et un classement cumulé.</p>`}
        ${favorite.mode && html`<button type="button" class="btn" onClick=${() => { setConfig(favorite); jump(1); }}>Charger ma configuration favorite</button>`}
        <fieldset><legend>${party ? 'Qui anime ?' : 'Comment jouer ?'}</legend><div class="choices">
          ${party ? html`<${Choice} name="mode" value="auto" current=${mode} set=${(mode) => set({ mode })} title="Personne" text="Tout le monde joue. Buzzer automatique ou réponses libres, au choix pour chaque manche." />`
            : ['buzz', 'free'].map((id) => html`<${Choice} name="mode" value=${id} current=${auto ? answer : mode} set=${(answer) => set({ mode: 'auto', answer })} title=${formats[id][0]} text=${`${formats[id][1]} Correction automatique.`} />`)}
          <${Choice} name="mode" value="host" current=${mode} set=${(mode) => set({ mode, rounds: rounds.map((r) => ({ ...r, rule: r.rule === 'double' ? 'double' : 'classic' })) })} title=${party ? 'Un animateur' : 'Animateur'} text="Les joueurs buzzent et tu attribues les points." />
        </div></fieldset>${audio}
      ` : step === 1 && party ? html`
        <p class="hint">Chaque vidéo passe une seule fois. Si deux thèmes se recoupent, la manche peut être plus courte.</p>
        <${RoundList} items=${items} rounds=${rounds} auto=${auto} change=${(rounds) => set({ rounds })} />
      ` : step === 1 ? html`
        ${!auto && html`<p class="hint">Tu peux aussi ajouter des liens pendant la partie.</p>`}
        ${difficultyChoice}
        <${PickList} items=${items} picked=${picked} change=${(picked) => set({ picked })} />
        <${Link} to="/listes" class="textlink">Gérer mes listes<//>
        ${!auto && chosen.length === 1 && html`<label class="check"><input type="checkbox" checked=${random} onChange=${(e) => set({ random: e.target.checked })} /> Mélanger les morceaux</label>`}
        ${mix && total > 0 && html`${countChoice}<p class="hint">Il y en a ${total} en tout, avant retrait des doublons. Tirage équilibré entre les listes.</p>`}
      ` : step === 2 ? html`
        ${teamChoice}
        ${auto && html`<fieldset><legend>Réponses</legend>
          <${Stepper} label="Durée de l’extrait" value=${duration} set=${(duration) => set({ duration })} min=${10} max=${120} step=${5} unit=" s" />
          <label>Tolérance aux fautes<select value=${tolerance} onChange=${(e) => set({ tolerance: e.target.value })}><option value="strict">Stricte</option><option value="normal">Normale</option><option value="loose">Souple</option></select></label>
          ${buzzing && timeChoice}
          ${!party && writing && html`<label class="check"><input type="checkbox" checked=${race} onChange=${(e) => set({ race: e.target.checked })} />Seulement le premier marque</label>`}
          <p class="hint">Un point bonus pour les deux réponses ensemble.${writing && ` En ${buzzing ? 'réponses libres classiques' : 'classique'}, un point de plus pour la première réponse complète.`}</p>
          ${buzzing && html`<p class="hint">Au buzzer, une erreur bloque l’équipe 5 secondes, ou jusqu’à ce qu’une autre se trompe. Le temps de réponse n’entame jamais l’extrait.</p>`}
        </fieldset>`}
        <details><summary>Barème des points</summary>
          <${Stepper} label="Points pour le titre" value=${title} set=${(title) => set({ title })} />
          <${Stepper} label="Points pour l’artiste" value=${artist} set=${(artist) => set({ artist })} />
        </details>
      ` : html`<section class="round-card"><h2>Au programme</h2>
        <p>${!auto ? formats.host[0] : party ? 'Sans animateur' : formats[answer][0]}${buzzing ? ` (${answerTime} s pour répondre)` : ''} · ${teams ? teams + ' équipes' : 'Chacun pour soi'} · ${{ main: auto ? 'Écran commun' : 'Son chez l’animateur', tv: 'Son sur la télé' }[sound] || 'Son sur les téléphones'}</p>
        ${party ? rounds.map((r, i) => html`<p>${i+1}. <b>${find(r.id)?.name}</b> · ${auto ? `${formats[r.answer === 'buzz' ? 'buzz' : 'free'][0]} · ` : ''}${rules[r.rule]} · ${find(r.id)?.levels ? `${difficulties[difficultyOf(r)][0]} · ` : ''}${songs(Math.min(r.count, sizeOf(r)))}</p>`) : html`<p>${chosen.map((l) => l.name).join(' • ') || 'Ajout en direct'}</p>${chosen.some((l) => l.levels) && html`<p>Difficulté : ${difficulties[difficulty][0].toLowerCase()}</p>`}`}
        <button type="button" class="btn" onClick=${() => save(':fav') && setFavorite(config)}>${favorite === config ? 'Favori enregistré' : 'Enregistrer comme favori'}</button>
      </section>`}
      ${(quick || step > 0) && n > 0 && html`<p class="hint">Jusqu’à ${songs(n)} · environ ${minutes} min</p>`}
      <p class="error" role="alert">${error}</p>
      <button class="btn main wide" disabled=${busy || !lists}>${busy ? 'Création…' : quick || step === 3 ? 'Créer la partie' : 'Continuer'}</button>
    </form>
  </main>`;
}

export const remember = (code, path) => lastRoom({ code, path });
export { ownerToken };
