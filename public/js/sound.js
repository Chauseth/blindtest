// Petits sons de jeu, et écran gardé allumé pendant la partie.
let ctx;
function tone(freqs, { type = 'square', step = 0.09, length = 0.16, gain = 0.16 } = {}) {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
    freqs.forEach((f, i) => {
      const at = ctx.currentTime + i * step;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f, at);
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + length);
      osc.connect(g).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + length);
    });
  } catch { /* son indisponible */ }
}
export const play = {
  buzz: () => tone([196, 147], { length: 0.3, step: 0.12 }),
  right: () => tone([523, 659, 784, 1047], { type: 'triangle', gain: 0.25 }),
  partial: () => tone([523, 784], { type: 'triangle', gain: 0.25 }),
  timeout: () => tone([330, 262, 196], { type: 'triangle', step: 0.14, length: 0.24, gain: 0.2 }),
  wrong: () => tone([220, 165], { type: 'sawtooth', step: 0.18, length: 0.28, gain: 0.12 }),
};

export function keepAwake() {
  let lock;
  let stopped = false;
  const ask = async () => {
    if (document.visibilityState !== 'visible' || stopped) return;
    try { lock = await navigator.wakeLock?.request('screen'); if (stopped) lock?.release(); } catch { /* refusé */ }
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => { stopped = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}); };
}
