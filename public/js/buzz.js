// Écrans du buzzer automatique : buzzer, réponse à la voix ou au clavier, résultats.
import { html, useEffect, useNow, useRef, useState, waitingFor } from './ui.js';
import { Dictation, MIC, Mic, installModel, micStatus, modelState, runsLocally, speechError, speechSupported } from './speech.js';
import { SEGMENTS, clipAt, litSegments, urgency } from './clip.js';
import { answerWith, micChoice, voiceLang } from './store.js';

/** Un seul micro pour toute la partie, partagé entre le salon et les réponses. */
const device = new Mic(globalThis, micChoice);
export const closeMic = () => device.close();

const WORDS = { title: 'le titre', artist: 'l’artiste' };
const KEYS = ['title', 'artist'];
const pts = (n) => `${n} point${n > 1 ? 's' : ''}`;
const teamOf = (state, id) => state.teams.find((t) => t.id === id);
const missing = (state) => KEYS.filter((k) => state.asks?.[k] && !state.found[k]);
const list = (keys) => keys.map((k) => WORDS[k]).join(' et ');
/** « Il reste l'artiste », seulement quand une moitié est déjà trouvée. */
const remains = (state) => {
  const left = missing(state);
  return left.length === 1 && KEYS.every((k) => state.asks?.[k]) ? `Il reste ${WORDS[left[0]]} à trouver` : '';
};

/** Appui sur le buzzer, au doigt ou avec la barre d'espace. Renvoie l'action et si le bouton est enfoncé. */
export function usePress(state, open, send) {
  const [pressed, setPressed] = useState(-1);
  useEffect(() => { if (state.phase !== 'playing') setPressed(-1); }, [state.phase]);
  const press = () => {
    if (!open || pressed === state.idx) return;
    // L'envoi d'abord : l'animation ne doit jamais retarder le buzz.
    if (send({ t: 'buzz', idx: state.idx })) { setPressed(state.idx); navigator.vibrate?.(40); setTimeout(() => setPressed(-1), 1500); }
  };
  useEffect(() => {
    const key = (e) => { if (e.code === 'Space' && !e.repeat && !e.target.closest?.('.report, input, select, textarea')) { e.preventDefault(); press(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  return [press, pressed === state.idx];
}

// Un arc par segment, dans le sens horaire à partir de midi. Les bouts arrondis dépassent de l'arc.
const ARCS = Array.from({ length: SEGMENTS }, (_, i) => {
  const at = (deg) => { const a = ((deg - 90) * Math.PI) / 180; return `${(100 + 92 * Math.cos(a)).toFixed(2)} ${(100 + 92 * Math.sin(a)).toFixed(2)}`; };
  const step = 360 / SEGMENTS;
  return `M${at((i + 0.24) * step)}A92 92 0 0 1 ${at((i + 0.76) * step)}`;
});

/**
 * Le buzzer entouré de son chronomètre, puis le temps restant. Un contenu remplace « Buzz » s'il y en a un.
 * Pour un extrait sans fin, l'anneau montre seulement si l'on peut buzzer.
 */
export function BuzzButton({ state, now, open, press, down, mine, blocked, label, children }) {
  const time = useNow(now, state.phase === 'playing' && !state.paused);
  const clip = clipAt(state, time);
  const lit = clip ? litSegments(clip) : open ? SEGMENTS : 0;
  return html`<button type="button" class=${`buzzer ${clip ? urgency(clip) : ''} ${clip?.running ? 'running' : ''} ${down || mine ? 'down' : ''} ${mine ? 'mine' : ''} ${blocked ? 'blocked' : ''}`}
      disabled=${!open} onPointerDown=${press} onClick=${press} aria-label=${label}>
      <svg viewBox="0 0 200 200" aria-hidden="true">${ARCS.map((d, i) => html`<path key=${i} d=${d} class=${i >= SEGMENTS - lit ? 'on' : ''} />`)}</svg>
      <span>${children || 'Buzz'}</span>
    </button>
    ${clip && html`<p class="time-left" role="timer">${Math.ceil(clip.left / 1000)} s</p>`}`;
}

/** Ce qu'il y a à trouver, coché au fur et à mesure pour tout le monde. */
export const Targets = ({ state }) => html`<div class="chips targets">${KEYS.filter((k) => state.asks?.[k]).map((k) => html`
  <span class=${state.found[k] ? 'ok' : ''}>${k === 'title' ? 'Titre' : 'Artiste'}${state.found[k] && html` <small>✓ ${state.found[k]}</small>`}</span>`)}</div>`;

/** Anneau qui se vide pendant la réponse. */
function Ring({ state, now, children }) {
  const left = Math.max(0, state.endsAt - useNow(now, true));
  const seconds = Math.ceil(left / 1000);
  return html`<div class=${`ring ${seconds <= 5 ? 'hurry' : ''}`} style=${`--p:${Math.min(1, left / (state.answerTime * 1000))}`}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" /><circle class="left" cx="50" cy="50" r="46" pathLength="1" /></svg>
    <div>${children(seconds)}</div>
  </div>`;
}

const RESULTS = {
  right: (l) => ['Bonne réponse !', `+${pts(l.points)}`],
  partial: (l) => [`${l.parts[0] === 'title' ? 'Titre' : 'Artiste'} trouvé !`, `+${pts(l.points)}`],
  wrong: () => ['Mauvaise réponse', 'La musique reprend'],
  timeout: () => ['Temps écoulé', 'La musique reprend'],
};

/** Résultat de la dernière tentative sur ce morceau, tant qu'il est d'actualité. */
export function useResult(state, now, length) {
  const { last, phase } = state;
  const fresh = !!last && !!RESULTS[last.kind] && last.at && last.idx === state.idx && state.format === 'buzz';
  const time = useNow(now, fresh && phase === 'playing');
  if (!fresh || !['playing', 'reveal'].includes(phase)) return null;
  // La réponse complète reste affichée avec la révélation ; le reste s'efface après la reprise.
  if (phase === 'reveal' ? last.kind !== 'right' : time > last.at + length) return null;
  return last;
}

export function Result({ state, last, me }) {
  const team = teamOf(state, last.teamId);
  const [title, text] = RESULTS[last.kind](last);
  const reply = me && last.playerId === me.id && me.reply;
  const near = last.kind === 'wrong' && reply && reply.near?.length ? reply.near : [];
  return html`<section class=${`result ${last.kind}`} role="status" key=${last.id}>
    <i aria-hidden="true">${{ right: '★', partial: '½', wrong: '✕', timeout: '⏱' }[last.kind]}</i>
    <div><h2>${title}</h2>
      <p><b>${me && last.playerId === me.id ? 'Toi' : last.name}</b>${team && ` · ${team.name}`} · ${text}</p>
      ${last.kind === 'partial' && html`<p>${remains(state)}</p>`}
      ${near.length > 0 && html`<p>C’était presque ça pour ${list(near)}.</p>`}</div>
  </section>`;
}

/** Zone de jeu d'un joueur pendant une manche au buzzer. */
export function BuzzGame({ state, send, now, online }) {
  const { me, buzz, phase } = state;
  const time = useNow(now, phase === 'playing' && !state.paused);
  const result = useResult(state, now, 2000);
  const soon = phase === 'playing' && !state.paused && time < state.startsAt;
  const blocked = me.blocked && state.blockedUntil > time;
  const over = phase === 'playing' && !state.paused && time >= state.endsAt;
  const open = online && phase === 'playing' && !state.paused && !soon && !blocked && !over;
  const [press, down] = usePress(state, open, send);
  if (buzz?.playerId === me.id) return html`<${MyTurn} key=${buzz.id} state=${state} send=${send} now=${now} />`;
  if (buzz) return html`<${Targets} state=${state} /><${Answering} state=${state} now=${now} me=${me} />`;
  const seconds = Math.ceil((state.blockedUntil - time) / 1000);
  const resuming = state.last?.idx === state.idx && state.last.at;
  const held = soon && state.waiting?.length > 0;
  const wait = soon && !held && state.endsAt - state.startsAt === state.duration * 1000 && Math.ceil((state.startsAt - time) / 1000);
  const label = !online ? 'On se reconnecte…' : state.paused ? 'Pause' : held ? waitingFor(state) : soon ? (resuming ? 'La musique reprend…' : 'Prépare-toi')
    : blocked ? `${me.teamId ? 'Ton équipe est bloquée' : 'Ton buzzer est bloqué'}` : over ? 'C’est fini !' : 'Buzze dès que tu sais';
  return html`<${Targets} state=${state} />
    ${result ? html`<${Result} state=${state} last=${result} me=${me} />` : html`<p class="buzz-label short" role="status">${label}</p>`}
    <${BuzzButton} state=${state} now=${now} open=${open} press=${press} down=${down} blocked=${blocked && !soon} label=${open ? 'Buzz' : 'Buzzer verrouillé'}>
      ${wait ? html`<b key=${wait}>${wait}</b>` : blocked && !soon && html`<b>${Math.min(5, seconds)}</b>`}<//>
    <p class="wait">${blocked ? `Tu pourras rebuzzer dans un instant, ou dès qu’${me.teamId ? 'une autre équipe' : 'une autre personne'} se trompe.` : [remains(state), `Morceau ${state.idx + 1} sur ${state.total}`].filter(Boolean).join(' · ')}</p>`;
}

/** Vu par tous les autres : qui répond, et combien de temps il lui reste. */
export function Answering({ state, now, me }) {
  const { buzz } = state;
  const team = teamOf(state, buzz.teamId);
  const mate = me?.teamId && me.teamId === buzz.teamId;
  return html`<section class="answering" style=${`--c:${team?.color || '#ffc83d'}`} role="status">
    <${Ring} state=${state} now=${now}>${(s) => html`<b>${s}</b>`}<//>
    <div><h2>${buzz.name}</h2>${team && html`<b class="team">${team.name}</b>`}
      <p>${buzz.away ? 'Connexion perdue, on l’attend quelques secondes' : mate ? 'répond pour ton équipe : concertez-vous à voix haute !' : 'a buzzé et répond…'}</p></div>
  </section>
  <p class="wait">${me ? 'Buzzers verrouillés. ' : ''}Musique en pause${buzz.left ? `, encore ${Math.ceil(buzz.left / 1000)} s à écouter` : ''}.</p>`;
}

const LANGS = [['fr-FR', 'Français'], ['en-US', 'Anglais']];
const PRIVACY = 'La dictée passe par ton navigateur, qui peut envoyer ta voix à son fournisseur (Google, Apple…). Blindtest n’enregistre aucun son.';

function LangSwitch({ lang, setLang }) {
  return html`<div class="lang" role="group" aria-label="Langue de la dictée">${LANGS.map(([id, name]) => html`
    <button type="button" aria-pressed=${lang === id} onClick=${() => { voiceLang(id); setLang(id); }}>${name}</button>`)}</div>`;
}

/** Une dictée liée à l'écran : elle s'arrête toujours quand il disparaît. */
function useDictation(onText, onHeard, patience) {
  const [mic, setMic] = useState('idle');
  const [error, setError] = useState('');
  const latest = useRef({});
  latest.current = { onText, onHeard };
  const rec = useRef(null);
  rec.current ||= new Dictation({
    onState: setMic, onError: setError, onText: (t) => latest.current.onText?.(t), onHeard: () => latest.current.onHeard?.(),
  }, globalThis, patience, device);
  useEffect(() => {
    // Quitter l'appli ou verrouiller le téléphone coupe aussi le micro.
    const hide = () => { if (document.visibilityState !== 'visible') rec.current.cancel(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); rec.current.cancel(); };
  }, []);
  return { mic, error, prepare: (lang) => rec.current.prepare(lang), start: (lang) => { setError(''); rec.current.start(lang); }, finish: () => rec.current.finish(), cancel: () => rec.current.cancel() };
}

function useMic() {
  const [, refresh] = useState(0);
  useEffect(() => device.watch(() => refresh((n) => n + 1)), []);
  return device;
}

/** Choix du micro, une fois l'autorisation donnée. */
function MicSelect({ onError }) {
  const mic = useMic();
  if (!mic.shared || !mic.live || !mic.devices.length) return null;
  return html`<label class="mic-select">Micro utilisé<select value=${mic.device} onChange=${(e) => {
    const el = e.target;
    mic.open(el.value).then(() => onError?.(''), () => { el.value = mic.device; onError?.('Ce micro n’a pas pu être ouvert. L’ancien reste utilisé.'); });
  }}>${mic.devices.map((d) => html`<option value=${d.id}>${d.name}</option>`)}</select></label>`;
}

/** Entre deux buzz : de quoi autoriser le micro à l'avance, pour ne pas y perdre son temps de réponse. */
export function MicReady() {
  const mic = useMic();
  const [note, setNote] = useState('');
  if (!mic.shared || answerWith() !== 'voice') return null;
  return html`<div class="mic-ready">${mic.live ? html`<${MicSelect} onError=${setNote} />` : html`
    <button type="button" class="btn small" onClick=${() => mic.open().then(() => setNote(''), () => setNote('Micro refusé ou introuvable. Tu peux répondre au clavier.'))}>Activer mon micro pour la partie</button>`}
    ${note && html`<p class="near" role="alert">${note}</p>`}</div>`;
}

const MicIcon = () => html`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;

/** À toi de répondre : micro ou clavier, puis validation. */
function MyTurn({ state, send, now }) {
  const { buzz } = state;
  const [text, setText] = useState('');
  const [voice, setVoice] = useState(speechSupported() && answerWith() === 'voice');
  const [lang, setLang] = useState(voiceLang());
  const [sent, setSent] = useState(false);
  const [lost, setLost] = useState(false);
  const input = useRef(null);
  const dictation = useDictation(setText);
  const { mic, error } = dictation;
  const over = useNow(now, true) >= state.endsAt;
  const team = teamOf(state, buzz.teamId);
  const wanted = missing(state);
  useEffect(() => { if (over) dictation.cancel(); }, [over]);
  useEffect(() => { if (!voice) input.current?.focus(); }, [voice]);
  // Le module de Firefox met du temps à se charger : on commence dès le buzz, micro coupé, puis avant chaque nouvel essai.
  useEffect(() => {
    if (!voice || mic !== 'idle' || over || text) return undefined;
    let on = true;
    runsLocally(lang).then((local) => on && local && dictation.prepare(lang));
    return () => { on = false; };
  }, [voice, lang, mic, over]);
  // Sans nouvelle du serveur, on rend la main : l'envoi a pu se perdre avec la connexion.
  useEffect(() => {
    if (!sent) return undefined;
    const t = setTimeout(() => { setSent(false); setLost(true); }, 3000);
    return () => clearTimeout(t);
  }, [sent]);
  const submit = (e) => {
    e.preventDefault();
    if (!text.trim() || over || sent) return;
    dictation.cancel();
    const ok = send({ t: 'answer', idx: state.idx, buzz: buzz.id, text });
    setSent(ok);
    setLost(!ok);
  };
  const choose = (value) => { dictation.cancel(); answerWith(value); if (value !== 'voice') closeMic(); setVoice(value === 'voice'); };
  const talking = mic !== 'idle';
  const status = { starting: device.live ? 'Un instant, attends pour parler…' : 'Autorise le micro si on te le demande…', listening: 'Je t’écoute, parle !', transcribing: 'Transcription en cours…' }[mic]
    || (text ? 'Vérifie, corrige si besoin, puis valide' : `Touche le micro et dis ${list(wanted)}`);
  return html`<section class=${`my-turn ${talking ? 'live' : ''}`} style=${`--c:${team?.color || 'var(--sun)'}`} aria-label="À toi de répondre">
    <header><${Ring} state=${state} now=${now}>${(s) => html`<b role="timer">${s}</b>`}<//>
      <div><h2>${over ? 'Temps écoulé' : 'À toi de répondre !'}</h2><p>${team ? `Tu joues pour ${team.name}. ` : ''}Trouve ${list(wanted)}.</p></div></header>
    ${voice && html`<button type="button" class=${`mic ${mic}`} disabled=${over || sent} aria-pressed=${talking}
        aria-label=${talking ? 'Arrêter la dictée' : text ? 'Recommencer la dictée' : 'Dicter ma réponse'}
        onClick=${() => (talking ? dictation.finish() : dictation.start(lang))}><${MicIcon} /></button>
      <p class="mic-status" role="status">${status}</p>`}
    <form class="write" onSubmit=${submit}>
      <input ref=${input} aria-label="Ta réponse" placeholder=${wanted.length > 1 ? 'Titre, artiste ou les deux' : wanted[0] === 'artist' ? 'Artiste' : 'Titre, film ou série'}
        value=${text} maxlength="120" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send" disabled=${over}
        onInput=${(e) => { dictation.cancel(); setText(e.target.value); }} />
      <button class="btn main" disabled=${over || sent || !text.trim()}>${sent ? 'Envoi…' : 'Valider'}</button>
    </form>
    ${(error || lost) && html`<p class="near" role="alert">${lost ? 'Connexion instable : ta réponse n’est pas encore partie. Valide de nouveau.' : speechError(error)}</p>`}
    <p class="hint">Une seule réponse par buzz.</p>
    ${speechSupported() && html`<div class="row voice-row">
      ${voice && html`<${LangSwitch} lang=${lang} setLang=${(l) => { dictation.cancel(); setLang(l); }} />`}
      <button type="button" class="textlink" onClick=${() => choose(voice ? 'keyboard' : 'voice')}>${voice ? 'Clavier seulement' : 'Répondre au micro'}</button></div>`}
    ${voice && html`<p class="hint small">${PRIVACY}</p>`}
  </section>`;
}

/** Salon d'attente : chacun choisit sa façon de répondre et peut essayer son micro. */
export function VoiceSetup() {
  const supported = speechSupported();
  const [choice, setChoice] = useState(supported ? answerWith() : 'keyboard');
  const [status, setStatus] = useState(supported ? 'ask' : 'unsupported');
  const [lang, setLang] = useState(voiceLang());
  const [heard, setHeard] = useState('');
  const { mic, error, start, finish, cancel } = useDictation(setHeard, () => setStatus('ready'), 30000);
  const [model, setModel] = useState('ok');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  useEffect(() => { let on = true; setModel('ok'); if (supported) modelState(lang).then((m) => on && setModel(m)); return () => { on = false; }; }, [lang]);
  useEffect(() => { let on = true; micStatus().then((s) => on && setStatus(device.live ? 'ready' : s)); return () => { on = false; }; }, []);
  useEffect(() => { if (error === 'not-allowed') setStatus('denied'); if (error === 'audio-capture') setStatus('none'); }, [error]);
  const [tone, label] = MIC[status];
  const pick = (value) => { cancel(); answerWith(value); if (value !== 'voice') closeMic(); setChoice(value); };
  const test = async () => {
    if (mic !== 'idle') { finish(); return; }
    setHeard(''); setNote('');
    if (model === 'download') {
      setBusy(true);
      const ok = await installModel(lang);
      if (!here.current) return;
      setBusy(false);
      if (!ok) { setNote('Le module de dictée n’a pas été installé. Réessaie, ou joue au clavier.'); return; }
      setModel('ok');
    }
    start(lang);
  };
  return html`<section class="voice-setup panel">
    <h2>Au buzzer, tu réponds…</h2>
    <div class="formats">
      <button type="button" class=${`btn ${choice === 'voice' ? 'main' : ''}`} aria-pressed=${choice === 'voice'} disabled=${!supported} onClick=${() => pick('voice')}>Au micro</button>
      <button type="button" class=${`btn ${choice === 'keyboard' ? 'main' : ''}`} aria-pressed=${choice === 'keyboard'} onClick=${() => pick('keyboard')}>Au clavier</button>
    </div>
    <p class=${`mic-state ${tone}`} role="status"><i aria-hidden="true"></i>${label}</p>
    ${!supported && html`<p class="hint">Ce navigateur ne sait pas transcrire la voix. Tu joueras au clavier, sans rien changer d’autre.</p>`}
    ${supported && choice === 'voice' && html`
      <${LangSwitch} lang=${lang} setLang=${(l) => { cancel(); setLang(l); }} />
      ${model === 'download' && html`<p class="hint">Ton navigateur doit d’abord télécharger son module de dictée. Fais-le maintenant plutôt que pendant la partie.</p>`}
      ${model === 'unavailable' && html`<p class="near">Ton navigateur ne sait pas dicter dans cette langue, ou sa dictée est désactivée.</p>`}
      <button type="button" class="btn" disabled=${busy} onClick=${test}>${busy ? 'Installation du module…' : mic === 'idle' ? (model === 'download' ? 'Installer et tester mon micro' : 'Tester mon micro') : mic === 'starting' ? (device.live ? 'Un instant, attends pour parler…' : 'Autorise le micro…') : mic === 'transcribing' ? 'Transcription en cours…' : 'Je t’écoute, dis un titre'}</button>
      <${MicSelect} onError=${setNote} />
      ${note && html`<p class="near" role="alert">${note}</p>`}
      ${heard && html`<p>J’ai compris : <b>« ${heard} »</b></p>`}
      ${error && html`<p class="near" role="alert">${speechError(error)}</p>`}
      <p class="hint small">${PRIVACY} Le clavier reste toujours disponible.</p>`}
  </section>`;
}
