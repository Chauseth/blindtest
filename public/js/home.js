import { Link, Logo, go, html, songs, useEffect, useState } from './ui.js';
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
      <${Link} to="/creer" class="btn wide">Créer une partie<//>
      <${Link} to="/listes" class="btn wide">Mes listes de musiques<//>
    </nav>
  </main>`;
}

const Choice = ({ name, value, current, set, title, text }) => html`
  <label class=${`choice ${current === value ? 'on' : ''}`}>
    <input type="radio" name=${name} checked=${current === value} onChange=${() => set(value)} />
    <b>${title}</b><span>${text}</span>
  </label>`;

export const Stepper = ({ label, value, set, min = 0, max = 100, step = 1, unit = '' }) => html`
  <div class="stepper" role="group" aria-label=${label}>
    <span>${label}</span>
    <button type="button" aria-label=${`Moins, ${label}`} disabled=${value <= min} onClick=${() => set(Math.max(min, value - step))}>−</button>
    <output>${value}${unit}</output>
    <button type="button" aria-label=${`Plus, ${label}`} disabled=${value >= max} onClick=${() => set(Math.min(max, value + step))}>+</button>
  </div>`;

export function Create() {
  const params = new URLSearchParams(location.search);
  const [mode, setMode] = useState(params.get('mode') === 'auto' ? 'auto' : 'host');
  const [sound, setSound] = useState('main');
  const [lists, setLists] = useState(null);
  const [picked, setPicked] = useState(params.get('liste') ? [params.get('liste')] : []);
  const [count, setCount] = useState(20);
  const [random, setRandom] = useState(true);
  const [teams, setTeams] = useState(2);
  const [title, setTitle] = useState(1);
  const [artist, setArtist] = useState(1);
  const [race, setRace] = useState(false);
  const [duration, setDuration] = useState(30);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const group = groupCode();
  const auto = mode === 'auto';
  const usable = (l) => (auto ? l.ready : l.count);
  const chosen = (lists || []).filter((l) => picked.includes(l.id) && usable(l));
  const total = chosen.reduce((n, l) => n + usable(l), 0);
  const mix = auto || random || chosen.length > 1;

  useEffect(() => { api(`groups/${group}/lists`).then(setLists).catch((e) => { setLists([]); setError(e.message); }); }, []);

  async function submit(e) {
    e.preventDefault();
    if (auto && !chosen.length) return setError('Choisis au moins une liste de musiques : sans animateur, c’est elle qui fait le jeu.');
    setBusy(true);
    try {
      const { code, ownerToken: token } = await api('rooms', {
        method: 'POST',
        body: { mode, sound, group, listIds: chosen.map((l) => l.id), random: mix, count, race, teams, duration, points: { title, artist } },
      });
      setOwnerToken(code, token);
      go(auto ? (sound === 'phones' ? `/${code}` : `/ecran/${code}`) : `/animer/${code}`, true);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return html`<main class="page narrow">
    <${Logo} />
    <h1>Créer une partie</h1>
    <form class="stack" onSubmit=${submit}>
      <fieldset><legend>Qui anime ?</legend>
        <div class="choices">
          <${Choice} name="mode" value="host" current=${mode} set=${setMode} title="Un animateur" text="Les joueurs buzzent, répondent à voix haute, et tu donnes les points." />
          <${Choice} name="mode" value="auto" current=${mode} set=${setMode} title="Personne" text="Chacun écrit sa réponse, l’appli corrige et enchaîne. Tu peux jouer aussi." />
        </div>
      </fieldset>
      <fieldset><legend>D’où vient la musique ?</legend>
        <div class="choices">
          <${Choice} name="sound" value="main" current=${sound} set=${setSound} title="De cet appareil" text=${auto ? 'Vous êtes dans la même pièce : cet écran passe la musique, et chacun joue sur son téléphone, toi aussi.' : 'Vous êtes dans la même pièce, ou tu partages ton son en appel.'} />
          <${Choice} name="sound" value="phones" current=${sound} set=${setSound} title="De chaque téléphone" text="Vous jouez à distance : chacun entend la musique chez soi." />
        </div>
      </fieldset>
      <fieldset><legend>Musiques</legend>
        ${lists === null ? html`<p>Chargement des listes…</p>` : html`
          ${lists.length > 0 && html`<p class="hint">Coche plusieurs listes pour les mélanger : chacune compte autant, même si elle est plus courte.${auto ? '' : ' Tu peux aussi n’en cocher aucune et ajouter des liens pendant la partie.'}</p>`}
          <div class="picklist">${lists.map((l) => html`<label key=${l.id} class="check">
            <input type="checkbox" checked=${picked.includes(l.id) && !!usable(l)} disabled=${!usable(l)}
              onChange=${(e) => { setError(''); setPicked(e.target.checked ? [...picked, l.id] : picked.filter((id) => id !== l.id)); }} />
            <b>${l.name}</b><span>${songs(usable(l))}</span></label>`)}</div>
          ${lists.filter(usable).length > 1 && html`<button type="button" class="textlink start-self" onClick=${() => setPicked(chosen.length === lists.filter(usable).length ? [] : lists.map((l) => l.id))}>${chosen.length === lists.filter(usable).length ? 'Tout décocher' : 'Tout cocher'}</button>`}
          <${Link} to="/listes" class="textlink">Créer ou modifier une liste<//>`}
        ${!auto && chosen.length === 1 && html`<label class="check"><input type="checkbox" checked=${random} onChange=${(e) => setRandom(e.target.checked)} /> Mélanger les morceaux</label>`}
        ${mix && total > 0 && html`<${Stepper} label="Morceaux par partie" value=${count} set=${setCount} min=${5} max=${100} step=${5} />
          <p class="hint">${total <= count ? `Il y en a ${total} en tout, ils seront tous joués.` : `Tirés au hasard parmi ${total}. « Rejouer » en tirera d’autres.`}</p>`}
      </fieldset>
      <fieldset><legend>Règles</legend>
        <${Stepper} label="Équipes" value=${teams} set=${setTeams} max=${8} />
        ${teams === 0 && html`<p class="hint">Sans équipe, chacun joue pour soi.</p>`}
        <${Stepper} label="Points pour le titre" value=${title} set=${setTitle} />
        <${Stepper} label="Points pour l’artiste" value=${artist} set=${setArtist} />
        ${auto && html`<${Stepper} label="Durée de l’extrait" value=${duration} set=${setDuration} min=${10} max=${120} step=${5} unit=" s" />
        `}
      </fieldset>
      ${auto && html`<fieldset><legend>Qui marque les points ?</legend>
        <div class="choices">
          <${Choice} name="race" value=${false} current=${race} set=${setRace} title="Tous ceux qui trouvent" text="Chacun a sa chance jusqu’à la fin de l’extrait. Bonus de rapidité : 1 point pour le premier qui a tout trouvé." />
          <${Choice} name="race" value=${true} current=${race} set=${setRace} title="Seulement le premier" text="Le titre et l’artiste ne rapportent qu’au plus rapide. Dès que les deux sont trouvés, on passe à la suite." />
        </div>
        <p class="hint">Titre et artiste dans la même réponse : 1 point de plus.</p>
      </fieldset>`}
      <p class="error" role="alert">${error}</p>
      <button class="btn main wide" disabled=${busy || lists === null}>${busy ? 'Création…' : 'Créer la partie'}</button>
    </form>
  </main>`;
}

export const remember = (code, path) => lastRoom({ code, path });
export { ownerToken };
