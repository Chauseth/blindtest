import { Copy, Link, Logo, go, html, songs, useEffect, useRef, useState } from './ui.js';
import { api } from './net.js';
import { groupCode, hasGroup } from './store.js';
import { formatTime, parseLinks, parseTime } from './text.js';
import { Player, playlistIds, videoInfo } from './youtube.js';

/** Lien d'invitation : range les listes de l'ami sous le code du groupe. */
function invited() {
  const code = new URLSearchParams(location.search).get('groupe');
  if (code) {
    history.replaceState(null, '', '/listes');
    const change = !hasGroup() || groupCode() === code
      || confirm(`Passer au groupe « ${code} » ? Note d’abord ton code actuel, « ${groupCode()} », pour retrouver tes listes.`);
    if (change) return groupCode(code);
  }
  return groupCode();
}

export function Lists() {
  const [group, setGroup] = useState(invited);
  const [draft, setDraft] = useState(null);
  const [lists, setLists] = useState(null);
  const [error, setError] = useState('');

  const load = () => api(`groups/${encodeURIComponent(group)}/lists`).then((l) => { setLists(l); setError(''); });
  useEffect(() => {
    setLists(null);
    load().catch((e) => { setLists([]); setError(e.message); });
  }, [group]);

  async function create() {
    const id = crypto.randomUUID().slice(0, 12);
    try {
      await api(`groups/${encodeURIComponent(group)}/lists/${id}`, { method: 'PUT', body: { name: 'Nouvelle liste', tracks: [] } });
      go(`/listes/${id}`);
    } catch (e) { setError(e.message); }
  }

  return html`<main class="page narrow">
    <${Logo} />
    <h1>Mes listes de musiques</h1>
    <p class="error" role="alert">${error}</p>
    ${lists === null ? html`<p>Chargement…</p>` : html`
      <ul class="lists">
        ${lists.map((l) => html`<li key=${l.id}><${Link} to=${`/listes/${l.id}`}><b>${l.name}</b><span>${songs(l.count)}</span><//></li>`)}
      </ul>
      ${!lists.length && !error && html`<p>Aucune liste pour l’instant. Crée la première et colle tes liens YouTube dedans.</p>`}
      <button class="btn main wide" onClick=${create}>Nouvelle liste</button>
      <${ReadyLists} key=${group} group=${group} lists=${lists} onAdded=${() => load().catch((e) => setError(e.message))} />`}
    <section class="group">
      <h2>Préparer la musique à plusieurs</h2>
      <p>Envoie ce lien à tes amis : chacun crée sa propre liste avec ses goûts. Au moment de jouer, coche toutes les listes et l’appli les mélange.</p>
      <${Copy} text=${`${location.origin}/listes?groupe=${encodeURIComponent(group)}`} class="btn">Copier le lien pour mes amis<//>
      <h2>Code de groupe</h2>
      <p>Toutes ces listes sont rangées sous ce code. Entre-le sur un autre appareil pour les retrouver.</p>
      ${draft === null ? html`<div class="row"><output class="group-code">${group}</output>
          <${Copy} text=${group}>Copier<//>
          <button class="btn" onClick=${() => setDraft('')}>Utiliser un autre code</button></div>`
        : html`<form class="row" onSubmit=${(e) => {
          e.preventDefault();
          const v = draft.trim();
          if (v.replace(/[^\p{L}\p{N}]/gu, '').length < 6) return setError('Le code de groupe doit faire au moins 6 lettres ou chiffres.');
          setGroup(groupCode(v));
          setDraft(null);
        }}>
          <input aria-label="Code de groupe" value=${draft} placeholder="disco-panda-1234" maxlength="60" onInput=${(e) => setDraft(e.target.value)} />
          <button class="btn main">Valider</button>
          <button type="button" class="btn quiet" onClick=${() => setDraft(null)}>Annuler</button>
        </form>`}
    </section>
  </main>`;
}

/** Listes fournies avec l'appli. Les morceaux ne sont jamais montrés ici : celui qui les ajoute peut jouer aussi. */
function ReadyLists({ group, lists, onAdded }) {
  const [ready, setReady] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { fetch('/listes-de-base.json').then((r) => r.json()).then(setReady).catch(() => {}); }, []);
  const idOf = (l) => `base-${l.id}`;
  // Une liste déjà ajoutée n'est jamais réécrite : elle a pu être modifiée.
  const missing = ready.filter((l) => !lists.some((x) => x.id === idOf(l)));

  async function add(some) {
    setBusy(true);
    setError('');
    try {
      for (const l of some) await api(`groups/${encodeURIComponent(group)}/lists/${idOf(l)}`, { method: 'PUT', body: { name: l.name, tracks: l.tracks } });
    } catch (e) { setError(e.message); }
    await onAdded();
    setBusy(false);
  }

  if (!ready.length) return null;
  return html`<section class="ready">
    <h2>Listes toutes prêtes</h2>
    <p>Ajoute celles qui te plaisent. Pour jouer aussi sans connaître les réponses, ne les ouvre pas ensuite : coche-les directement en créant la partie.</p>
    <ul>${ready.map((l) => html`<li key=${l.id}><b>${l.name}</b><span>${songs(l.tracks.length)}</span>
      ${missing.includes(l) ? html`<button class="btn small" aria-label=${`Ajouter ${l.name}`} disabled=${busy} onClick=${() => add([l])}>Ajouter</button>` : html`<span class="tag ok">Ajoutée</span>`}</li>`)}</ul>
    <p class="error" role="alert">${error}</p>
    ${missing.length > 1 && html`<button class="btn" disabled=${busy} onClick=${() => add(missing)}>${busy ? 'Ajout en cours…' : 'Tout ajouter'}</button>`}
  </section>`;
}

/** Transforme un texte collé en morceaux, en remplissant titre et artiste. */
export async function readLinks(text, onProgress = () => {}) {
  const items = parseLinks(text);
  if (!items.length) throw new Error('Aucun lien YouTube reconnu. Colle un lien de vidéo ou de playlist.');
  const videos = [];
  for (const item of items) {
    if (item.videoId) videos.push(item);
    else {
      onProgress('Lecture de la playlist…');
      const ids = await playlistIds(item.playlistId);
      if (!ids.length) throw new Error('Playlist illisible. Vérifie qu’elle est publique ou « non répertoriée ».');
      videos.push(...ids.map((videoId) => ({ videoId, start: 0 })));
    }
  }
  const queue = videos.map((v, i) => [v, i]);
  const out = [];
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [v, i] = job;
      const info = await videoInfo(v.videoId);
      out[i] = { videoId: v.videoId, start: v.start, title: info.title || '', artist: info.artist || '', playable: info.playable };
      onProgress(`${++done} sur ${videos.length}…`);
    }
  }));
  return out;
}

export function AddLinks({ onAdd }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  return html`<form class="add" onSubmit=${async (e) => {
    e.preventDefault();
    setError('');
    setStatus('Recherche des titres…');
    try {
      const tracks = await readLinks(text, setStatus);
      onAdd(tracks.filter((t) => t.playable !== false));
      setText('');
      const refused = tracks.filter((t) => t.playable === false).length;
      if (refused) setError(`${songs(refused)} non ajouté${refused > 1 ? 's' : ''} : vidéo absente, privée ou interdite hors de YouTube.`);
    } catch (err) { setError(err.message); }
    setStatus('');
  }}>
    <label for="links">Ajouter des musiques</label>
    <textarea id="links" rows="2" value=${text} disabled=${!!status} placeholder="Colle un ou plusieurs liens YouTube, ou une playlist" onInput=${(e) => setText(e.target.value)}></textarea>
    <button class="btn main" disabled=${!text.trim() || !!status}>${status || 'Ajouter'}</button>
    <p class="error" role="alert">${error}</p>
  </form>`;
}

function Preview({ track, onStart }) {
  const box = useRef(null);
  const player = useRef(null);
  useEffect(() => {
    const p = new Player(box.current, {});
    player.current = p;
    p.sync({ videoId: track.videoId, pos: track.start, at: Date.now() });
    return () => p.destroy();
  }, []);
  // Après un déplacement volontaire dans la vidéo, on repart de ce point.
  const jump = (delta) => player.current.sync({ videoId: track.videoId, pos: Math.max(0, player.current.time() + delta), at: Date.now() });
  return html`<div class="preview">
    <div class="yt direct" ref=${box}></div>
    <div class="row">
      <button type="button" class="btn" onClick=${() => jump(-10)}>−10 s</button>
      <button type="button" class="btn" onClick=${() => jump(10)}>+10 s</button>
      <button type="button" class="btn main" onClick=${() => onStart(Math.floor(player.current.time()))}>L’extrait commence ici</button>
    </div>
  </div>`;
}

export function ListEditor({ id }) {
  const group = groupCode();
  const path = `groups/${encodeURIComponent(group)}/lists/${id}`;
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(null);
  const pending = useRef(null);
  const timer = useRef(0);

  useEffect(() => { api(path).then(setList).catch((e) => setError(e.message)); }, []);

  async function flush() {
    clearTimeout(timer.current);
    const data = pending.current;
    if (!data) return;
    pending.current = null;
    try { await api(path, { method: 'PUT', body: data }); if (!pending.current) setSaved('Enregistré'); } catch (e) {
      pending.current ||= data;
      setSaved('Pas enregistré, nouvel essai…');
      timer.current = setTimeout(flush, 4000);
    }
  }
  useEffect(() => {
    const warn = (e) => { if (pending.current) { flush(); e.preventDefault(); } };
    addEventListener('beforeunload', warn);
    return () => { removeEventListener('beforeunload', warn); flush(); };
  }, []);

  function change(update) {
    setList((prev) => {
      const next = { ...prev, ...update(prev) };
      pending.current = { name: next.name, tracks: next.tracks };
      setSaved('Enregistrement…');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 600);
      return next;
    });
  }
  const edit = (i, patch) => change((l) => ({ tracks: l.tracks.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const swap = (i, j) => { setOpen(null); change((l) => { const t = [...l.tracks]; [t[i], t[j]] = [t[j], t[i]]; return { tracks: t }; }); };

  if (!list) return html`<main class="page narrow"><${Logo} />${error ? html`<p class="alert">${error}</p><${Link} to="/listes" class="btn">Retour aux listes<//>` : html`<p>Chargement…</p>`}</main>`;

  return html`<main class="page">
    <header class="bar"><${Link} to="/listes" class="btn quiet">← Mes listes<//><span class="saved" role="status">${saved}</span></header>
    <input class="title-input" aria-label="Nom de la liste" value=${list.name} maxlength="60" onInput=${(e) => change(() => ({ name: e.target.value }))} />
    <${AddLinks} onAdd=${(added) => change((l) => {
      const known = new Set(l.tracks.map((t) => t.videoId));
      return { tracks: [...l.tracks, ...added.filter((t) => !known.has(t.videoId))] };
    })} />
    <p class="hint">${songs(list.tracks.length)}. Titre et artiste sont les réponses à trouver : corrige-les si besoin, avec des mots que tes amis peuvent taper. Pour accepter deux titres, sépare-les par « / ».</p>
    <ol class="tracks">
      ${list.tracks.map((t, i) => html`<li key=${t.videoId}>
        <div class="track">
          <span class="num">${i + 1}</span>
          <label class="field"><span>Titre à trouver</span><input placeholder="Titre" value=${t.title} maxlength="120" onInput=${(e) => edit(i, { title: e.target.value })} /></label>
          <label class="field"><span>Artiste à trouver</span><input placeholder="Artiste" value=${t.artist} maxlength="120" onInput=${(e) => edit(i, { artist: e.target.value })} /></label>
          <label class="field start"><span>Début</span><input key=${t.start} defaultValue=${formatTime(t.start)} inputmode="numeric" title="Minute et seconde où démarre l’extrait" onChange=${(e) => edit(i, { start: parseTime(e.target.value) })} /></label>
          <div class="row tight">
            <button class="btn small" aria-expanded=${open === t.videoId} onClick=${() => setOpen(open === t.videoId ? null : t.videoId)}>${open === t.videoId ? 'Fermer' : 'Écouter'}</button>
            <button class="btn small" aria-label="Monter" disabled=${!i} onClick=${() => swap(i, i - 1)}>↑</button>
            <button class="btn small" aria-label="Descendre" disabled=${i === list.tracks.length - 1} onClick=${() => swap(i, i + 1)}>↓</button>
            <button class="btn small" onClick=${() => change((l) => ({ tracks: l.tracks.filter((_, j) => j !== i) }))}>Retirer</button>
          </div>
        </div>
        ${open === t.videoId && html`<${Preview} track=${t} onStart=${(start) => edit(i, { start })} />`}
      </li>`)}
    </ol>
    <footer class="bar">
      <button class="btn main" disabled=${!list.tracks.length} onClick=${async () => { await flush(); go(`/creer?liste=${id}`); }}>Jouer cette liste</button>
      <button class="btn quiet" onClick=${async () => {
        if (!confirm(`Supprimer la liste « ${list.name} » ?`)) return;
        clearTimeout(timer.current);
        pending.current = null;
        try { await api(path, { method: 'DELETE' }); go('/listes', true); } catch (e) { alert(e.message); }
      }}>Supprimer la liste</button>
    </footer>
  </main>`;
}
