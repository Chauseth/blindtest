import { reasonSummary, Copy, Link, Logo, go, html, songs, useEffect, useRef, useState } from './ui.js';
import { api } from './net.js';
import { groupCode, hasGroup } from './store.js';
import { isBase } from './catalog.js';
import { formatTime, parseLinks, parseTime, VIDEO_ID, normalize } from './text.js';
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
  const [lists, setLists] = useState(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const matches = (l) => normalize(l.name).includes(normalize(query));
  const own = (lists || []).filter((l) => !isBase(l) && matches(l));
  if (sort === 'name') own.sort((a,b) => a.name.localeCompare(b.name, 'fr'));
  if (sort === 'size') own.sort((a,b) => b.count - a.count);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');

  const load = () => api(`groups/${encodeURIComponent(group)}/lists`).then((l) => { setLists(l); setError(''); });
  useEffect(() => {
    setLists(null);
    load().catch((e) => { setLists([]); setError(e.message); });
  }, [group]);

  async function create(data = {}) {
    const id = crypto.randomUUID().slice(0, 12);
    try {
      await api(`groups/${encodeURIComponent(group)}/lists/${id}`, { method: 'PUT', body: { name: data.name || 'Nouvelle liste', tracks: data.tracks || [] } });
      go(`/listes/${id}`);
    } catch (e) { setError(e.message); }
  }

  return html`<main class="page narrow">
    <${Logo} />
    <h1>Mes listes de musiques</h1>
    <p class="error" role="alert">${error}</p>
    ${lists === null ? html`<p>Chargement…</p>` : html`
      <${GroupReports} key=${group} group=${group} lists=${lists} />
      <div class="library-tools"><input type="search" aria-label="Rechercher une liste" placeholder="Rechercher une liste…" value=${query} onInput=${(e) => setQuery(e.target.value)} />
        <select aria-label="Trier mes listes" value=${sort} onChange=${(e) => setSort(e.target.value)}><option value="recent">Plus récentes</option><option value="name">Nom</option><option value="size">Taille</option></select></div>
      <section class="collection"><h2>Mes listes <small>${own.length}</small></h2>
      <p class="hint">Les créations de ton groupe.</p>
      <ul class="lists">
        ${own.map((l) => html`<li key=${l.id}><${Link} to=${`/listes/${l.id}`}><b>${l.name}</b><span>${songs(l.count)}</span><//></li>`)}
      </ul>
      ${!own.length && html`<p>${query ? 'Aucune création trouvée.' : 'Crée ta première liste ou importe un fichier.'}</p>`}
      <div class="row"><button class="btn main" onClick=${() => create()}>Nouvelle liste</button>
      <label class="btn file">Importer JSON ou CSV<input type="file" accept=".json,.csv" onChange=${async (e) => {
        const input = e.target;
        try { await create(await importList(input.files[0])); } catch (err) { setError(err.message); }
        input.value = '';
      }} /></label></div></section>
      <${ReadyLists} matches=${matches} />`}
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

function GroupReports({ group, lists }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const path = `groups/${encodeURIComponent(group)}/reports`;
  const load = () => api(path).then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [group]);
  async function resolve(row) {
    setError('');
    try {
      await api(`${path}/${row.id}?version=${row.updated}`, { method: 'DELETE' });
    } catch (e) { setError(e.message); }
    await load();
  }
  if (!rows.length && !error) return null;
  return html`<details class="issues"><summary>Extraits signalés · ${rows.length}</summary>
    <p class="error" role="alert">${error}</p>
    ${rows.map((row) => {
      const list = lists.find((l) => l.id === row.listId);
      return html`<article key=${row.id}>
        <b>${row.title || 'Sans titre'} ${row.artist && '· ' + row.artist}</b>
        <small>${list?.name || 'Hors liste'} · ${formatTime(row.start)}${row.end ? ' – ' + formatTime(row.end) : ''}</small>
        <p>${reasonSummary(row.reasons)}</p>
        <div class="row">
          ${list && html`<${Link} class="btn small" to=${`/listes/${list.id}?extrait=${encodeURIComponent(row.ref)}`}>Vérifier l’extrait<//>`}
          <button type="button" class="btn small" onClick=${() => resolve(row)}>Marquer comme traité</button>
        </div>
      </article>`;
    })}
  </details>`;
}

function ReadyLists({ matches }) {
  const [ready, setReady] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => { api('catalog').then(setReady).catch((e) => setError(e.message)); }, []);
  const available = ready.filter(matches);
  return html`<section class="ready collection">
    <h2>Catalogue Blindtest <small>${available.length}</small></h2>
    <p class="hint">Les morceaux restent secrets jusqu’au jeu. Choisis un thème ou combine plusieurs manches en mode Soirée.</p>
    <ul>${available.map((l) => html`<li key=${l.id}><b>${l.name}</b><span>${songs(l.count)}</span>
      <${Link} class="btn small" aria-label=${`Jouer ${l.name}`} to=${`/creer?format=quick&liste=${l.id}`}>Jouer<//></li>`)}</ul>
    <p class="error" role="alert">${error}</p>
    <${Link} class="btn" to="/creer?format=party">Composer une soirée<//>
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

function Preview({ track, onStart, onEnd }) {
  const box = useRef(null);
  const player = useRef(null);
  useEffect(() => {
    const p = new Player(box.current, {});
    player.current = p;
    p.sync({ videoId: track.videoId, pos: track.start, at: Date.now() });
    const timer = setInterval(() => {
      if (track.end && p.time() >= track.end) p.sync({ videoId: track.videoId, pos: track.end, at: null });
    }, 100);
    return () => { clearInterval(timer); p.destroy(); };
  }, [track.start, track.end]);
  // Après un déplacement volontaire dans la vidéo, on repart de ce point.
  const jump = (delta) => player.current.sync({ videoId: track.videoId, pos: Math.max(0, player.current.time() + delta), at: Date.now() });
  return html`<div class="preview">
    <div class="yt direct" ref=${box}></div>
    <div class="row">
      <button type="button" class="btn" onClick=${() => jump(-10)}>−10 s</button>
      <button type="button" class="btn" onClick=${() => jump(10)}>+10 s</button>
      <button type="button" class="btn main" onClick=${() => onStart(Math.floor(player.current.time()))}>L’extrait commence ici</button>
      <button type="button" class="btn" onClick=${() => onEnd(Math.floor(player.current.time()))}>Fin ici</button>
      <button type="button" class="btn" onClick=${() => player.current.sync({ videoId: track.videoId, pos: track.start, at: Date.now() })}>Rejouer l’extrait</button>
    </div>
  </div>`;
}

const columns = ['videoId', 'title', 'artist', 'start', 'end', 'titleAliases', 'artistAliases'];

function download(list, csv) {
  const quote = (v) => '"' + String(v ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const content = csv ? [columns.join(','), ...list.tracks.map((t) => columns.map((k) => quote(t[k])).join(','))].join('\r\n')
    : JSON.stringify({ name: list.name, tracks: list.tracks }, null, 2);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: csv ? 'text/csv' : 'application/json' }));
  link.download = list.name + (csv ? '.csv' : '.json');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function importList(file) {
  if (!file || file.size > 500000) throw Error('Choisis un fichier de moins de 500 ko.');
  const raw = (await file.text()).trim();
  let list;
  if (/\.json$/i.test(file.name)) {
    list = JSON.parse(raw);
  } else {
    const [head, ...rows] = raw.split(/\r?\n/);
    const keys = head.split(',');
    if (!keys.includes('videoId')) throw Error('Colonne videoId manquante. Utilise le modèle exporté.');
    const tracks = rows.map((row) => {
      const fields = [...row.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) =>
        m[1].replace(/^"|"$/g, '').replaceAll('""', '"').replace(/^'(?=[=+@-])/, ''));
      return Object.fromEntries(keys.map((k,i) => [k, fields[i]]));
    });
    list = { name: file.name.slice(0,-4), tracks };
  }
  if (!Array.isArray(list?.tracks) || list.tracks.length > 300 || !list.tracks.every((t) => typeof t?.videoId === 'string' && VIDEO_ID.test(t.videoId))) throw Error('Format invalide. Utilise le modèle exporté, avec 300 vidéos au maximum.');
  return { name: list.name, tracks: [...new Map(list.tracks.map((t) => [t.videoId,t])).values()] };
}

export function ListEditor({ id }) {
  if (isBase({ id })) return html`<main class="page narrow"><${Logo} /><h1>Thème secret</h1>
    <p>Les titres du catalogue sont révélés pendant la partie.</p>
    <${Link} to="/listes" class="btn">Retour aux listes<//></main>`;
  const group = groupCode();
  const path = `groups/${encodeURIComponent(group)}/lists/${id}`;
  const [list, setList] = useState(null);
  const [focus, setFocus] = useState(() => new URLSearchParams(location.search).get('extrait'));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(null);
  const pending = useRef(null);
  const timer = useRef(0);

  const version = useRef(null);
  const saving = useRef(null);
  const conflict = useRef(false);
  const [others, setOthers] = useState([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [checked, setChecked] = useState([]);
  const [target, setTarget] = useState('');
  const [checks, setChecks] = useState({});
  const [checking, setChecking] = useState(false);
  const [duplicates, setDuplicates] = useState({});
  const drag = useRef(null);
  const root = path.slice(0, path.lastIndexOf('/'));
  useEffect(() => {
    api(path).then((data) => { version.current = data.updated; setList(data); }).catch((e) => setError(e.message));
    api(root).then((all) => setOthers(all.filter((l) => l.id !== id))).catch((e) => setError(e.message));
  }, []);

  async function flush() {
    clearTimeout(timer.current);
    if (conflict.current) return false;
    if (saving.current) return (await saving.current) && flush();
    const data = pending.current;
    if (!data) return true;
    pending.current = null;
    saving.current = api(path, { method: 'PUT', body: { ...data, version: version.current } }).then((result) => {
      version.current = result.updated;
      if (!pending.current) setSaved('Enregistré');
      return true;
    }).catch((e) => {
      pending.current ||= data;
      if (e.status === 409) {
        conflict.current = true;
        setSaved('Conflit de versions');
        setError('Liste modifiée ailleurs. Duplique tes changements pour les conserver ou recharge la page.');
      } else {
        setSaved(e.message);
        if (!e.status || e.status >= 500) timer.current = setTimeout(flush, 4000);
      }
      return false;
    }).finally(() => { saving.current = null; });
    return (await saving.current) && flush();
  }
  useEffect(() => {
    const warn = (e) => { if (pending.current || saving.current) { flush(); e.preventDefault(); } };
    addEventListener('beforeunload', warn);
    return () => { removeEventListener('beforeunload', warn); flush(); };
  }, []);

  function change(update) {
    setList((prev) => {
      const next = { ...prev, ...update(prev) };
      pending.current = { name: next.name, tracks: next.tracks };
      if (!conflict.current) setSaved('Enregistrement…');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 600);
      return next;
    });
  }
  const edit = (i, patch) => change((l) => ({ tracks: l.tracks.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const swap = (i, j) => { setOpen(null); change((l) => { const t = [...l.tracks]; [t[i], t[j]] = [t[j], t[i]]; return { tracks: t }; }); };

  async function duplicate() {
    try {
      const copy = crypto.randomUUID().slice(0,12);
      await api(root + '/' + copy, { method: 'PUT', body: { name: list.name + ' (copie)', tracks: list.tracks } });
      go('/listes/' + copy);
    } catch (e) { setError(e.message); }
  }

  async function move() {
    if (!(await flush())) return;
    try {
      await api(path + '/move', { method: 'POST', body: { version: version.current, to: target, ids: checked } });
      location.reload();
    } catch (e) { setError(e.message); }
  }

  async function verify() {
    setChecking(true);
    try {
      const dup = {};
      for (const other of others) {
        const { tracks } = await api(root + '/' + other.id);
        for (const t of tracks) (dup[t.videoId] ||= []).push(other.name);
      }
      setDuplicates(dup);
      const queue = [...list.tracks];
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const t = queue.shift();
          const info = await videoInfo(t.videoId);
          setChecks((prev) => ({ ...prev, [t.videoId]: info.playable }));
        }
      }));
    } catch (e) { setError(e.message); }
    finally { setChecking(false); }
  }

  function timing(i, start, end) {
    if (start > 36000 || end > 36000 || (end && end <= start)) return alert('La fin doit suivre le début. Maximum 10 heures.');
    edit(i, { start, end: end || undefined });
  }
  function replace(i) {
    const link = prompt('Nouveau lien YouTube. Les réponses et le minutage seront conservés.');
    if (!link) return;
    const videoId = parseLinks(link)[0]?.videoId;
    if (!videoId || list.tracks.some((t) => t.videoId === videoId)) return alert('Lien invalide ou vidéo déjà présente.');
    setChecked([]);
    if (focus) setFocus(videoId);
    edit(i, { videoId });
  }
  const visible = (t) => (!focus || focus === t.videoId) && normalize(t.title + ' ' + t.artist).includes(normalize(query)) &&
    (!filter || (filter === 'missing' && (!t.title || !t.artist)) || (filter === 'duplicate' && duplicates[t.videoId])
    || (filter === 'broken' && checks[t.videoId] === false));
  if (!list) return html`<main class="page narrow"><${Logo} />${error ? html`<p class="alert">${error}</p><${Link} to="/listes" class="btn">Retour aux listes<//>` : html`<p>Chargement…</p>`}</main>`;

  return html`<main class="page">
    <header class="bar"><${Link} to="/listes" class="btn quiet">← Mes listes<//><span class="saved" role="status">${saved}</span></header>
    <p class="hint">Mes listes · création du groupe</p>
    <p class="error" role="alert">${error}</p>
    <input class="title-input" aria-label="Nom de la liste" value=${list.name} maxlength="60" onInput=${(e) => change(() => ({ name: e.target.value }))} />
    <div class="row"><button class="btn small" onClick=${duplicate}>Dupliquer</button>
      <button class="btn small" onClick=${() => download(list,false)}>Exporter JSON</button>
      <button class="btn small" onClick=${() => download(list,true)}>Exporter CSV</button>
      <button class="btn small" disabled=${checking || !list.tracks.length} onClick=${verify}>${checking ? 'Vérification…' : 'Vérifier vidéos et doublons'}</button>
    </div>
    ${Object.keys(checks).length > 0 && html`<p role="status">${Object.keys(checks).length} vérifiées · ${Object.values(checks).filter((x) => x === false).length} indisponibles · ${Object.values(checks).filter((x) => x === null).length} incertaines. Le contrôle des métadonnées ne garantit pas la lecture.</p>`}
    <${AddLinks} onAdd=${(added) => change((l) => {
      const known = new Set(l.tracks.map((t) => t.videoId));
      const tracks = [...l.tracks, ...added.filter((t) => !known.has(t.videoId) && known.add(t.videoId))];
      if (tracks.length > 300) { setError('Ajout annulé. Maximum de 300 morceaux par liste.'); return {}; }
      return { tracks };
    })} />
    <p class="hint">${songs(list.tracks.length)}. Titre et artiste sont les réponses à trouver : corrige-les si besoin, avec des mots que tes amis peuvent taper. Pour accepter deux titres, sépare-les par « / ».</p>
    ${focus && html`<div class="row"><b>${list.tracks.some((t) => t.videoId === focus) ? 'Extrait signalé' : 'Cet extrait ne figure plus dans la liste.'}</b>
      <button class="btn small" onClick=${() => setFocus(null)}>Afficher toute la liste</button></div>`}
    <div class="library-tools"><input type="search" aria-label="Filtrer les morceaux" placeholder="Titre ou artiste…" value=${query} onInput=${(e) => setQuery(e.target.value)} />
      <select aria-label="Filtre" value=${filter} onChange=${(e) => setFilter(e.target.value)}>
        <option value="">Tous les morceaux</option><option value="missing">Champ manquant</option>
        <option value="duplicate">Doublons vérifiés</option><option value="broken">Indisponibles</option>
      </select>
    </div>
    <div class="row"><button class="btn small" onClick=${() => setChecked(checked.length ? [] : list.tracks.filter(visible).map((t) => t.videoId))}>${checked.length ? 'Désélectionner (' + checked.length + ')' : 'Sélectionner les résultats'}</button>
      ${['title','artist'].map((k) => html`<button class="btn small" onClick=${() => change((l) => ({ tracks: [...l.tracks].sort((a,b) => a[k].localeCompare(b[k],'fr')) }))}>Trier par ${k === 'title' ? 'titre' : 'artiste'}</button>`)}
    </div>
    ${checked.length > 0 && html`<div class="round-card">
      <select aria-label="Liste de destination" value=${target} onChange=${(e) => setTarget(e.target.value)}><option value="">Vers quelle liste ?</option>
        ${others.map((l) => html`<option value=${l.id}>${l.name}</option>`)}</select>
      <div class="row"><button class="btn" disabled=${!target} onClick=${move}>Déplacer</button>
      <button class="btn" onClick=${() => {
        if (!confirm('Retirer les morceaux sélectionnés ?')) return;
        change((l) => ({ tracks: l.tracks.filter((t) => !checked.includes(t.videoId)) })); setChecked([]);
      }}>Retirer la sélection</button></div>
    </div>`}
    <ol class="tracks">
      ${list.tracks.map((t, i) => visible(t) && html`<li key=${t.videoId} onDragOver=${(e) => e.preventDefault()} onDrop=${(e) => {
        e.preventDefault();
        if (drag.current === null) return;
        const from = drag.current;
        change((l) => { const tracks = [...l.tracks]; tracks.splice(i,0,...tracks.splice(from,1)); return { tracks }; });
      }}>
        <div class="track">
          <label class="grip" draggable="true" onDragStart=${(e) => { drag.current = i; e.dataTransfer.setData('text/plain', String(i)); }} onDragEnd=${() => { drag.current = null; }}>
            ${i + 1}<input type="checkbox" aria-label=${`Sélectionner ${i+1}`} checked=${checked.includes(t.videoId)} onChange=${(e) => setChecked(e.target.checked ? [...checked,t.videoId] : checked.filter((v) => v !== t.videoId))} /></label>
          <label class="field"><span>Titre à trouver</span><input placeholder="Titre" value=${t.title} maxlength="120" onInput=${(e) => edit(i, { title: e.target.value })} /></label>
          <label class="field"><span>Artiste à trouver</span><input placeholder="Artiste" value=${t.artist} maxlength="120" onInput=${(e) => edit(i, { artist: e.target.value })} /></label>
          <label class="field start"><span>Début</span><input key=${t.start} defaultValue=${formatTime(t.start)} inputmode="numeric" title="Minute et seconde où démarre l’extrait" onChange=${(e) => timing(i, parseTime(e.target.value), t.end)} /></label>
          <div class="row tight">
            <button class="btn small" aria-expanded=${open === t.videoId} onClick=${() => setOpen(open === t.videoId ? null : t.videoId)}>${open === t.videoId ? 'Fermer' : 'Écouter'}</button>
            <button class="btn small" aria-label="Monter" disabled=${!i} onClick=${() => swap(i, i - 1)}>↑</button>
            <button class="btn small" aria-label="Descendre" disabled=${i === list.tracks.length - 1} onClick=${() => swap(i, i + 1)}>↓</button>
            <button class="btn small" onClick=${() => { setChecked(checked.filter((v) => v !== t.videoId)); change((l) => ({ tracks: l.tracks.filter((_, j) => j !== i) })); }}>Retirer</button>
          </div>
        </div>
        <div class="row quality">
          ${!t.title && !t.artist ? html`<span class="error">Réponses à compléter</span>` : html`<small>${t.title && t.artist ? 'Titre et artiste' : t.title ? 'Titre seul' : 'Artiste seul'}</small>`}
          ${t.end && html`<small>Extrait de ${t.end-t.start} s</small>`}
          ${duplicates[t.videoId] && html`<small>Déjà dans ${duplicates[t.videoId].join(', ')}</small>`}
          ${checks[t.videoId] !== undefined && html`<small>${checks[t.videoId] === null ? 'À vérifier' : checks[t.videoId] ? 'Vidéo référencée' : 'Vidéo indisponible'}</small>`}
        </div>
        <details class="variants"><summary>Extrait et réponses acceptées</summary>
          <div class="round-card">
          <label>Fin de l’extrait (facultative)<input key=${t.end} placeholder="mm:ss" defaultValue=${t.end ? formatTime(t.end) : ''} onChange=${(e) => timing(i,t.start,parseTime(e.target.value))} /></label>
          <small>Sépare les variantes par un point-virgule. Exemple pour un titre international <b>SNK ; Attack on Titan ; AOT</b>.</small>
          ${['title','artist'].map((k) => html`<label>${k === 'title' ? 'Autres titres acceptés' : 'Autres noms d’artiste'}<input maxlength="120" disabled=${!t[k]} value=${t[k+'Aliases'] || ''} onInput=${(e) => edit(i,{ [k+'Aliases']: e.target.value })} /></label>`)}
          <button class="btn" onClick=${() => replace(i)}>Remplacer la vidéo</button>
          </div>
        </details>
        ${open === t.videoId && html`<${Preview} track=${t} onStart=${(start) => timing(i,start,t.end)} onEnd=${(end) => timing(i,t.start,end)} />`}
      </li>`)}
    </ol>
    <footer class="bar">
      <button class="btn main" disabled=${!list.tracks.length} onClick=${async () => { if (await flush()) go(`/creer?liste=${id}`); }}>Jouer cette liste</button>
      <button class="btn quiet" onClick=${async () => {
        if (!confirm(`Supprimer la liste « ${list.name} » ?`)) return;
        if (!(await flush())) return;
        try { await api(path + '?version=' + version.current, { method: 'DELETE' }); go('/listes', true); } catch (e) { alert(e.message); }
      }}>Supprimer la liste</button>
    </footer>
  </main>`;
}
