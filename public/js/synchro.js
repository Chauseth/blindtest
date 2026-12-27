// Preuve de la synchro du son, et réglage du retard d'un casque ou d'une enceinte sans fil.
import { html, useEffect, useNow, useRef, useState } from './ui.js';
import { CLOSE, detail, seconds, verdict, within } from './gap.js';
import { soundDelay } from './store.js';

/** Pendant l'extrait : l'écart mesuré sur cet appareil. La ligne garde sa place pour ne rien faire bouger. */
export function MySound({ state, yt, now }) {
  const at = state.play?.at ?? null;
  const time = useNow(now, at !== null);
  if (state.phase !== 'playing') return null;
  const mine = yt.sound?.at === at ? yt.sound : null;
  let tone = '';
  let text = '';
  if (at === null || time < at) text = 'Mesure du son au départ';
  else if (!mine) { text = time - at > 1500 ? 'Ton son n’est pas encore parti' : 'Mesure du son…'; if (time - at > 1500) tone = 'late'; }
  else if (mine.drift === null) text = 'Mesure du son…';
  else if (Math.abs(mine.drift) <= CLOSE) { tone = 'ok'; text = `Ton son est calé, ${within(mine.drift)}`; }
  else { tone = 'late'; text = `Ton son a ${seconds(mine.drift)} ${mine.drift < 0 ? 'de retard' : 'd’avance'}, recalage…`; }
  return html`<p class=${`my-sound ${tone}`}><i aria-hidden="true"></i>${text}</p>`;
}

/** Au buzz et à la réponse : quand le son est parti chez chacun, et ce que chacun avait entendu. */
export function SoundProof({ state, me, children }) {
  const all = state.starts || [];
  // Au buzz, seul le départ en cours compte ; à la réponse, on revoit le premier et ceux qui ont mené à un buzz.
  const starts = state.phase === 'buzzed' ? all.slice(-1) : all.filter((s, i) => i === 0 || s.buzz);
  if (!starts.length) return null;
  const results = starts.map((s) => verdict(s, me));
  const main = results.find((r) => r.ok === false) || results.at(-1);
  return html`<details class="proof">
    <summary><i class=${main.ok ? 'ok' : main.ok === false ? 'late' : ''} aria-hidden="true"></i><span>${main.text}</span></summary>
    ${starts.map((s, i) => html`<section key=${s.at}>
      ${starts.length > 1 && html`<h3>${s.again ? 'Après une reprise' : 'Premier départ'}</h3><p>${results[i].text}</p>`}
      ${s.buzz && html`<p>${s.buzz.playerId === me ? 'Tu as' : `${s.buzz.name} a`} buzzé ${seconds(s.buzz.after)} après l’heure du départ.</p>`}
      <ul>${s.rows.map((r) => html`<li key=${r.id}><b>${r.id === me ? 'Toi' : r.name}</b><span>${detail(r, s.buzz)}</span></li>`)}</ul>
    </section>`)}
    <p class="hint">Mesuré par l’appli sur chaque appareil. Le retard d’un casque ou d’une enceinte Bluetooth peut s’y ajouter sans être vu : teste le tien une fois.</p>
    ${children}
  </details>`;
}

const RATE = 16000;
const LOOP = 8;
const BEEP = 0.5;

/** Une boucle de bips, un par seconde. Un vrai fichier son : il suit le même chemin que la musique jusqu'au casque. */
function beeps() {
  const n = RATE * LOOP;
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = (i / RATE) % 1 - BEEP;
    const on = t >= 0 && t < 0.07;
    view.setInt16(44 + i * 2, on ? Math.sin(2 * Math.PI * 1000 * t) * 14000 * Math.min(1, t * 400, (0.07 - t) * 400) : 0, true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** L'éclair suit le bip annoncé par le navigateur : s'il arrive avant le bip entendu, la différence est le retard du casque. */
export function HeadsetTest({ delay, setDelay }) {
  const dialog = useRef(null);
  const flash = useRef(null);
  const audio = useRef(null);
  const wait = useRef(delay);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  wait.current = delay;
  const stop = () => {
    if (audio.current) { audio.current.pause(); URL.revokeObjectURL(audio.current.src); audio.current = null; }
    setRunning(false);
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (!running) return undefined;
    let frame;
    const draw = () => {
      if (!audio.current) return;
      const t = audio.current.currentTime - wait.current / 1000 - BEEP;
      flash.current?.classList.toggle('on', t >= 0 && t % 1 < 0.1);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [running]);
  const start = async () => {
    const sound = new Audio(URL.createObjectURL(beeps()));
    sound.loop = true;
    audio.current = sound;
    setFailed(false);
    try { await sound.play(); if (audio.current === sound) setRunning(true); } catch { stop(); setFailed(true); }
  };
  const set = (ms) => { const value = Math.min(600, Math.max(0, ms)); soundDelay(value); setDelay(value); };
  return html`<div class="headset">
    <button type="button" class="btn small" onClick=${() => dialog.current.showModal()}>${delay ? `Casque réglé : ${seconds(delay)}` : 'Casque Bluetooth ? Teste son retard'}</button>
    <dialog ref=${dialog} aria-labelledby="headset-title" onClose=${stop}>
      <h2 id="headset-title">Retard du casque</h2>
      <p class="hint">Mets le casque ou l’enceinte que tu utilises pour jouer, puis lance les bips.</p>
      <div class="flash" ref=${flash} aria-hidden="true"></div>
      <button type="button" class=${`btn ${running ? '' : 'main'}`} onClick=${running ? stop : start}>${running ? 'Arrêter les bips' : 'Lancer les bips'}</button>
      ${failed && html`<p class="near" role="alert">Le son n’a pas pu démarrer. Réessaie.</p>`}
      <p>L’éclair arrive <b>avant</b> le bip ? Appuie sur + jusqu’à ce qu’ils tombent ensemble.</p>
      <div class="stepper" role="group" aria-label="Retard du casque">
        <button type="button" aria-label="Moins de retard" disabled=${delay <= 0} onClick=${() => set(delay - 20)}>−</button>
        <output>${delay ? seconds(delay) : 'Aucun'}</output>
        <button type="button" aria-label="Plus de retard" disabled=${delay >= 600} onClick=${() => set(delay + 20)}>+</button>
      </div>
      <p class="hint">Ta musique partira d’autant plus tôt. Le réglage reste sur cet appareil : remets « Aucun » si tu enlèves le casque.</p>
      <button type="button" class="btn quiet" onClick=${() => dialog.current.close()}>Terminé</button>
    </dialog>
  </div>`;
}
