// Dictée facultative avec la reconnaissance vocale du navigateur. Aucun son n'est enregistré ni envoyé à Blindtest.
const api = (scope = globalThis) => scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
export const speechSupported = (scope) => !!api(scope);

export const MIC = {
  ready: ['ok', 'Microphone disponible'],
  ask: ['ask', 'Autorisation nécessaire'],
  none: ['off', 'Microphone indisponible'],
  denied: ['off', 'Microphone indisponible'],
  unsupported: ['off', 'Reconnaissance vocale incompatible'],
};

const ERRORS = {
  'not-allowed': 'Micro refusé. Écris ta réponse, ou autorise le micro dans les réglages du navigateur.',
  'audio-capture': 'Aucun micro trouvé. Écris ta réponse.',
  'no-speech': 'Rien entendu. Parle près du micro, ou écris ta réponse.',
  network: 'La reconnaissance vocale ne répond pas. Écris ta réponse.',
  'language-not-supported': 'Cette langue n’est pas disponible ici. Change de langue ou écris ta réponse.',
  failed: 'La dictée n’a pas marché. Réessaie, ou écris ta réponse.',
  unsure: 'Pas sûr d’avoir bien entendu. Vérifie le texte avant de valider.',
};
export const speechError = (code) => ERRORS[code] || ERRORS.failed;

/** État du micro, sans déclencher de demande d'autorisation. */
export async function micStatus(scope = globalThis) {
  if (!speechSupported(scope)) return 'unsupported';
  const { permissions, mediaDevices } = scope.navigator || {};
  let permission = 'prompt';
  // Certains navigateurs ne savent pas répondre pour le micro : on le saura au premier essai.
  try { permission = (await permissions.query({ name: 'microphone' })).state; } catch { /* inconnu */ }
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'ask';
  try {
    if (!(await mediaDevices.enumerateDevices()).some((d) => d.kind === 'audioinput')) return 'none';
  } catch { /* liste indisponible, l'autorisation suffit */ }
  return 'ready';
}

/**
 * Une dictée à la fois. onState : 'idle', 'starting', 'listening' ou 'transcribing'.
 * onText reçoit le texte au fil de l'eau ; rien n'est envoyé tant que le joueur n'a pas validé.
 */
export class Dictation {
  constructor({ onState, onText, onError, onHeard }, scope = globalThis, patience = 8000) {
    Object.assign(this, { onState, onText, onError, onHeard, scope, patience });
    this.current = null;
  }

  start(lang = 'fr-FR') {
    this.cancel();
    const Recognition = api(this.scope);
    if (!Recognition) { this.onError?.('failed'); return false; }
    let rec;
    try { rec = new Recognition(); } catch { this.onError?.('failed'); return false; }
    // Les évènements d'une dictée abandonnée arrivent parfois plus tard : on les ignore.
    const on = (name, run) => { rec[name] = (e) => { if (this.current === rec) run(e); }; };
    let heard = false;
    let failed = false;
    const fail = (code) => { failed = true; this.onError?.(code); };
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    on('onstart', () => { clearTimeout(this.timer); this.onHeard?.(); this.onState?.('listening'); });
    on('onspeechend', () => this.onState?.('transcribing'));
    on('onresult', ({ results }) => {
      clearTimeout(this.timer);
      const parts = Array.from(results);
      const text = parts.map((r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!text) return;
      heard = true;
      this.onText?.(text);
      this.onState?.('transcribing');
      const { confidence } = parts.at(-1)[0];
      if (parts.at(-1).isFinal && confidence > 0 && confidence < 0.5) fail('unsure');
    });
    on('onerror', ({ error }) => {
      if (error === 'aborted') return;
      fail(error === 'service-not-allowed' ? 'not-allowed' : error);
    });
    on('onend', () => {
      this.forget();
      if (!heard && !failed) fail('no-speech');
    });
    this.current = rec;
    this.onState?.('starting');
    // Des navigateurs annoncent la dictée mais ne répondent jamais.
    this.timer = setTimeout(() => { this.cancel(); this.onError?.('network'); }, this.patience);
    try { rec.start(); } catch { this.cancel(); this.onError?.('failed'); return false; }
    return true;
  }

  /** Fin de phrase : le micro se coupe, la transcription en cours arrive encore. */
  finish() {
    const rec = this.current;
    if (!rec) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.cancel(), 2500);
    try { rec.stop(); } catch { this.cancel(); }
  }

  /** Arrêt immédiat : validation, saisie au clavier, temps écoulé ou changement de morceau. */
  cancel() {
    const rec = this.current;
    if (!rec) return;
    this.forget();
    try { rec.abort(); } catch { /* déjà arrêté */ }
  }

  forget() {
    clearTimeout(this.timer);
    this.current = null;
    this.onState?.('idle');
  }
}
