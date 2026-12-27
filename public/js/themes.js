// Choix des catégories, à la création d'une partie comme entre deux parties.
import { Stepper, html, songs, useEffect, useRef, useState } from './ui.js';
import { difficulties, formats, rules, isBase } from './catalog.js';
import { api } from './net.js';
import { groupCode, ownerToken } from './store.js';

/** Les listes du groupe, puis le catalogue. */
export const loadLists = (group) => Promise.all([api(`groups/${group}/lists`), api('catalog')])
  .then(([own, base]) => [...own.filter((l) => !isBase(l)), ...base]);

/** Sans animateur, seuls comptent les morceaux qui ont une réponse. */
export const playable = (lists, auto) => (lists || []).map((l) => ({ ...l, size: auto ? l.ready : l.count })).filter((l) => l.size);

/** Un choix enregistré avant l'arrivée des difficultés passe en « Normal ». */
export const difficultyOf = (choice) => (Object.hasOwn(difficulties, choice?.difficulty ?? '') ? choice.difficulty : 'normal');

/** Taille des listes à cette difficulté. Celles du groupe ne sont pas classées, elles comptent en entier. */
export const atLevel = (items, difficulty) => items.map((l) => (l.levels
  ? { ...l, size: difficulties[difficulty][2].reduce((n, level) => n + l.levels[level - 1], 0) } : l)).filter((l) => l.size);

export function DifficultyChoice({ value, change, own }) {
  return html`<fieldset><legend>Difficulté</legend>
    <div class="formats">${Object.entries(difficulties).map(([id, [name]]) => html`
      <button type="button" class=${`btn ${value === id ? 'main' : ''}`} aria-pressed=${value === id} onClick=${() => change(id)}>${name}</button>`)}</div>
    <p class="hint" role="status">${difficulties[value][1]}${own ? ' Tes listes ne sont pas classées, elles sont jouées en entier.' : ''}</p>
  </fieldset>`;
}

const groups = (items) => [
  ['Mes listes', items.filter((l) => !isBase(l))],
  ['Catalogue Blindtest', items.filter((l) => isBase(l))],
].filter(([, lists]) => lists.length);

export function ListSelect({ items, value, change, label }) {
  return html`<select aria-label=${label} value=${value} onChange=${(e) => change(e.target.value)}>
    ${groups(items).map(([name, lists]) => html`<optgroup label=${name}>${lists.map((l) => html`<option value=${l.id}>${l.name} · ${l.size}</option>`)}</optgroup>`)}
  </select>`;
}

export function PickList({ items, picked, change }) {
  const toggleAll = (lists) => change(lists.every((l) => picked.includes(l.id))
    ? picked.filter((id) => !lists.some((l) => l.id === id)) : [...new Set([...picked, ...lists.map((l) => l.id)])]);
  return groups(items).map(([name, lists]) => html`<fieldset key=${name}><legend>${name}</legend>
    <div class="picklist">${lists.map((l) => html`<label class="check"><input type="checkbox" checked=${picked.includes(l.id)} onChange=${(e) => change(e.target.checked ? [...picked, l.id] : picked.filter((id) => id !== l.id))} />
    <b>${l.name}</b><span>${songs(l.size)}</span></label>`)}</div>
    <button type="button" class="textlink" onClick=${() => toggleAll(lists)}>Tout cocher / décocher</button>
  </fieldset>`);
}

export function RoundList({ items, rounds, auto, change }) {
  const update = (i, patch) => change(rounds.map((r, j) => (i === j ? { ...r, ...patch } : r)));
  const move = (i, j) => {
    const next = [...rounds];
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
  };
  const add = () => change([...rounds, { id: (items.find((l) => !rounds.some((r) => r.id === l.id)) || items[0]).id, count: 5, rule: 'classic', difficulty: difficultyOf(rounds.at(-1)) }]);
  return html`${rounds.map((r, i) => html`<section class="round-card">
      <div class="row"><h2>Manche ${i + 1}</h2><span class="grow"></span>
      <button type="button" class="btn small" aria-label="Monter" disabled=${!i} onClick=${() => move(i, i - 1)}>↑</button>
      <button type="button" class="btn small" aria-label="Descendre" disabled=${i === rounds.length - 1} onClick=${() => move(i, i + 1)}>↓</button>
      <button type="button" class="btn small" disabled=${rounds.length <= 2} onClick=${() => change(rounds.filter((_, j) => j !== i))}>Retirer</button></div>
      <${ListSelect} label=${`Thème de la manche ${i + 1}`} items=${atLevel(items, difficultyOf(r))} value=${r.id} change=${(id) => update(i, { id })} />
      ${!items.some((l) => l.id === r.id) && html`<p class="error">Liste indisponible, choisis un autre thème.</p>`}
      ${auto && html`<div class="formats" role="group" aria-label=${`Façon de jouer la manche ${i + 1}`}>${['free', 'buzz'].map((id) => html`
        <button type="button" class=${`btn ${(r.answer || 'free') === id ? 'main' : ''}`} aria-pressed=${(r.answer || 'free') === id}
          onClick=${() => update(i, { answer: id, rule: id === 'buzz' && r.rule === 'race' ? 'classic' : r.rule })}>${formats[id][0]}</button>`)}</div>`}
      ${items.find((l) => l.id === r.id)?.levels && html`<select aria-label=${`Difficulté de la manche ${i + 1}`} value=${difficultyOf(r)} onChange=${(e) => update(i, { difficulty: e.target.value })}>
      ${Object.entries(difficulties).map(([id, [name]]) => html`<option value=${id}>Difficulté : ${name.toLowerCase()}</option>`)}</select>`}
      <select aria-label="Règle" value=${r.rule} onChange=${(e) => update(i, { rule: e.target.value })}>
      ${Object.entries(rules).filter(([id]) => (auto ? id !== 'race' || r.answer !== 'buzz' : ['classic', 'double'].includes(id))).map(([id, label]) => html`<option value=${id}>${label}</option>`)}</select>
      <${Stepper} label="Morceaux" min=${1} max=${30} value=${r.count} set=${(count) => update(i, { count })} />
    </section>`)}
    <button type="button" class="btn" disabled=${rounds.length >= 10} onClick=${add}>+ Ajouter une manche</button>`;
}

/** Entre deux parties, le créateur choisit d'autres catégories : le code, les joueurs et les équipes ne changent pas. */
export function ChangeThemes({ state, send }) {
  const [open, setOpen] = useState(false);
  if (!state.owner || !['lobby', 'finished'].includes(state.phase)) return null;
  return html`<button type="button" class="btn" aria-haspopup="dialog" onClick=${() => setOpen(true)}>${state.setup?.rounds ? 'Changer les manches' : 'Changer les catégories'}</button>
    ${open && html`<${ThemesDialog} state=${state} send=${send} close=${() => setOpen(false)} />`}`;
}

function ThemesDialog({ state, send, close }) {
  const { code, setup, themes = [] } = state;
  const auto = state.mode === 'auto';
  const again = state.phase === 'finished';
  const dialog = useRef(null);
  const [lists, setLists] = useState(null);
  // Rien n'est coché au départ : on vient ici pour changer. Une soirée, elle, garde ses manches à retoucher.
  const [picked, setPicked] = useState([]);
  const [rounds, setRounds] = useState(() => setup?.rounds?.map(({ count, rule, answer, difficulty }, i) => ({ id: setup.ids[i], count, rule, answer, difficulty: difficultyOf({ difficulty }) })));
  const [count, setCount] = useState(setup?.count || 20);
  const [difficulty, setDifficulty] = useState(() => difficultyOf(setup));
  const [random, setRandom] = useState(setup?.random ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current.showModal();
    loadLists(groupCode()).then(setLists).catch((e) => setError(e.message));
  }, []);
  const items = rounds ? playable(lists, auto) : atLevel(playable(lists, auto), difficulty);
  const chosen = items.filter((l) => picked.includes(l.id));
  const total = chosen.reduce((n, l) => n + l.size, 0);
  const mix = auto || random || chosen.length > 1;
  const valid = rounds ? rounds.every((r) => items.some((l) => l.id === r.id)) : chosen.length > 0;

  async function submit(e) {
    e.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    try {
      await api(`rooms/${code}/themes`, {
        method: 'POST', body: { owner: ownerToken(code), group: groupCode(), listIds: chosen.map((l) => l.id), rounds, random: mix, count, difficulty },
      });
      if (again) send({ t: 'start' });
      close();
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return html`<dialog ref=${dialog} class="themes setup" aria-labelledby="themes-title" onClose=${close}>
    <form class="stack" onSubmit=${submit}>
      <div><h2 id="themes-title">${rounds ? 'Changer les manches' : 'Changer les catégories'}</h2>
        <p class="hint">Le code, les joueurs et les équipes ne changent pas.${!rounds && themes.length > 0 && ` ${again ? 'Tu viens de jouer' : 'Choix actuel'} : ${themes.join(', ')}.`}</p></div>
      ${!lists ? html`<p>${!error && 'Chargement…'}</p>`
        : rounds ? html`<${RoundList} items=${items} rounds=${rounds} auto=${auto} change=${setRounds} />`
        : html`<${DifficultyChoice} value=${difficulty} change=${setDifficulty} own=${chosen.some((l) => !l.levels)} />
          <${PickList} items=${items} picked=${picked} change=${setPicked} />
          ${!auto && chosen.length === 1 && html`<label class="check"><input type="checkbox" checked=${random} onChange=${(e) => setRandom(e.target.checked)} /> Mélanger les morceaux</label>`}`}
      <footer>
        ${!rounds && mix && total > 0 && html`<${Stepper} label="Morceaux par partie" value=${count} set=${setCount} min=${5} max=${100} step=${5} />`}
        <p class="error" role="alert">${error}</p>
        <div class="row"><button type="button" class="btn quiet" onClick=${() => dialog.current.close()}>Annuler</button>
          <button class="btn main grow" disabled=${busy || !valid}>${busy ? 'Un instant…' : again ? 'Rejouer avec ce choix' : 'Valider ce choix'}</button></div>
      </footer>
    </form>
  </dialog>`;
}
