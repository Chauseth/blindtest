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
  'service-not-allowed': 'La reconnaissance vocale est désactivée ou indisponible dans ce navigateur. Écris ta réponse.',
  'audio-capture': 'Aucun micro trouvé. Écris ta réponse.',
  'no-speech': 'Rien entendu. Parle près du micro, ou écris ta réponse.',
  nomatch: 'Je t’ai entendu, mais sans reconnaître de mot. Redis-le dans une petite phrase, comme « je crois que c’est… », ou écris-le.',
  network: 'La reconnaissance vocale ne répond pas. Écris ta réponse.',
  'language-not-supported': 'Cette langue n’est pas disponible ici. Change de langue ou écris ta réponse.',
  failed: 'La dictée n’a pas marché. Réessaie, ou écris ta réponse.',
  unsure: 'Pas sûr d’avoir bien entendu. Vérifie le texte avant de valider.',
};
export const speechError = (code) => ERRORS[code] || ERRORS.failed;

/**
 * Le micro de la partie. Sur ordinateur, on l'ouvre une seule fois et on le prête à chaque dictée : sinon le
 * navigateur en rouvre un à chaque réponse, redemande l'autorisation et choisit lui-même l'appareil.
 * Entre deux réponses il est coupé (« enabled » à faux) : aucun son n'est capté.
 */
export class Mic {
  constructor(scope = globalThis, memory = {}) {
    Object.assign(this, { scope, memory, track: null, devices: [], watchers: new Set() });
  }

  /**
   * Les téléphones ignorent le micro qu'on leur prête et refusent parfois d'en ouvrir deux : ils gèrent le leur.
   * « available » est arrivé après la possibilité de prêter un micro, donc sa présence la garantit.
   */
  get shared() {
    const { navigator } = this.scope;
    return typeof api(this.scope)?.available === 'function' && !!navigator?.mediaDevices?.getUserMedia
      && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '');
  }

  get live() { return this.track?.readyState === 'live'; }
  get device() { return this.track?.getSettings?.().deviceId || ''; }

  watch(run) { this.watchers.add(run); return () => this.watchers.delete(run); }
  changed() { for (const run of this.watchers) run(); }

  /** Ouvre le micro demandé, sinon celui de la dernière fois. Un seul appel à la fois, donc une seule fenêtre. */
  open(id) {
    if (!id && this.live) return Promise.resolve(this.track);
    this.opening ||= this.request(id || this.memory.get?.()).finally(() => { this.opening = null; });
    return this.opening;
  }

  async request(id) {
    const { mediaDevices } = this.scope.navigator;
    const visit = this.visit;
    let stream;
    try {
      stream = await mediaDevices.getUserMedia({ audio: id ? { deviceId: { exact: id } } : true });
    } catch (e) {
      // Micro débranché depuis la dernière fois : on repart de celui que propose le navigateur.
      if (!id || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e;
      stream = await mediaDevices.getUserMedia({ audio: true });
    }
    const [track] = stream.getAudioTracks();
    if (visit !== this.visit) { track.stop(); throw new Error('abandon'); }
    this.track?.stop();
    this.track = track;
    track.enabled = false;
    track.onended = () => { if (this.track === track) { this.track = null; this.changed(); } };
    if (this.device) this.memory.set?.(this.device);
    // Les noms des micros ne sont lisibles qu'après l'autorisation.
    this.devices = (await mediaDevices.enumerateDevices().catch(() => []))
      .filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ id: d.deviceId, name: d.label || 'Micro' }));
    this.changed();
    return track;
  }

  close() {
    this.visit = (this.visit || 0) + 1;
    this.track?.stop();
    this.track = null;
    this.changed();
  }
}

/** Module de dictée du navigateur pour cette langue : 'ok', 'download' (à télécharger d'abord, cas de Firefox) ou 'unavailable'. */
export async function modelState(lang, scope = globalThis) {
  const Recognition = api(scope);
  if (typeof Recognition?.available !== 'function') return 'ok';
  try {
    if (await Recognition.available({ langs: [lang], processLocally: false }) !== 'unavailable') return 'ok';
    const local = await Recognition.available({ langs: [lang], processLocally: true });
    return local === 'available' ? 'ok' : local === 'unavailable' ? 'unavailable' : 'download';
  } catch { return 'ok'; }
}
/** Vrai si la dictée tourne sur l'ordinateur (Firefox) : son module, assez lourd, est rechargé à chaque dictée. */
export async function runsLocally(lang, scope = globalThis) {
  const Recognition = api(scope);
  if (typeof Recognition?.available !== 'function') return false;
  try {
    return await Recognition.available({ langs: [lang], processLocally: false }) === 'unavailable'
      && await Recognition.available({ langs: [lang], processLocally: true }) === 'available';
  } catch { return false; }
}
/** À appeler pendant un clic : le navigateur demande son accord au joueur. */
export const installModel = (lang, scope = globalThis) => api(scope).install({ langs: [lang], processLocally: true }).catch(() => false);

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
  constructor({ onState, onText, onError, onHeard }, scope = globalThis, patience = 15000, mic = null) {
    Object.assign(this, { onState, onText, onError, onHeard, scope, patience, mic });
    this.current = null;
  }

  /** Charge le module à l'avance, micro coupé : rien n'est capté avant l'appui du joueur. En cas d'échec, start() repart de zéro. */
  prepare(lang = 'fr-FR') {
    if (!this.current && this.mic?.shared && this.mic.live) this.listen(lang, this.mic.track, true);
  }

  start(lang = 'fr-FR') {
    if (this.current?.wake?.(lang)) return true;
    this.cancel();
    if (!this.mic?.shared) return this.listen(lang);
    if (this.mic.live) return this.listen(lang, this.mic.track);
    // Première fois : l'attente de l'autorisation ne compte pas comme une panne.
    const wait = {};
    this.current = wait;
    this.onState?.('starting');
    this.mic.open().then(
      (track) => { if (this.current === wait) this.listen(lang, track); },
      ({ name }) => {
        if (this.current !== wait) return;
        this.forget();
        this.onError?.(['NotAllowedError', 'SecurityError'].includes(name) ? 'not-allowed' : 'audio-capture');
      },
    );
    return true;
  }

  listen(lang, track, quiet = false) {
    const Recognition = api(this.scope);
    let rec;
    try { rec = new Recognition(); } catch { if (!quiet) this.onError?.('failed'); return false; }
    // Les évènements d'une dictée abandonnée arrivent parfois plus tard : on les ignore.
    const on = (name, run) => { rec[name] = (e) => { if (this.current === rec) run(e); }; };
    let heard = false;
    let sound = false;
    let failed = false;
    let ready = false;
    const fail = (code) => { failed = true; if (!quiet) this.onError?.(code); };
    const listening = () => { clearTimeout(this.timer); this.onHeard?.(); this.onState?.('listening'); };
    // Des navigateurs annoncent la dictée mais ne répondent jamais.
    const waiting = () => {
      this.onState?.('starting');
      this.timer = setTimeout(() => { this.cancel(); this.onError?.('network'); }, this.patience);
    };
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    on('onstart', () => { ready = true; if (!quiet) listening(); });
    on('onsoundstart', () => { sound = true; });
    on('onspeechend', () => { if (!quiet) this.onState?.('transcribing'); });
    on('onresult', ({ results }) => {
      if (quiet) return;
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
      fail(error === 'no-speech' && sound ? 'nomatch' : error);
    });
    on('onend', () => {
      this.forget();
      if (!heard && !failed) fail(sound ? 'nomatch' : 'no-speech');
    });
    // Un arrêt demandé avant que le module soit prêt ferait perdre ce qui vient d'être dit.
    rec.early = () => !!track && !ready;
    rec.wake = (wanted) => {
      if (!quiet || wanted !== lang || track !== this.mic.track) return false;
      quiet = false;
      track.enabled = true;
      if (ready) listening(); else waiting();
      return true;
    };
    this.current = rec;
    if (!quiet) waiting();
    try {
      if (track) { track.enabled = !quiet; rec.start(track); } else rec.start();
    } catch (e) {
      this.cancel();
      if (!quiet) this.onError?.(e.name === 'NotAllowedError' ? 'service-not-allowed' : 'failed');
      return false;
    }
    return true;
  }

  /** Fin de phrase : le micro se coupe, la transcription en cours arrive encore. Firefox garde le dernier mot jusque-là. */
  finish() {
    const rec = this.current;
    if (!rec) return;
    if (!rec.stop) { this.cancel(); return; }
    if (rec.early()) return;
    clearTimeout(this.timer);
    this.onState?.('transcribing');
    this.timer = setTimeout(() => this.cancel(), 10000);
    try { rec.stop(); } catch { this.cancel(); }
  }

  /** Arrêt immédiat : validation, saisie au clavier, temps écoulé ou changement de morceau. */
  cancel() {
    const rec = this.current;
    if (!rec) return;
    this.forget();
    try { rec.abort?.(); } catch { /* déjà arrêté */ }
  }

  forget() {
    clearTimeout(this.timer);
    this.current = null;
    if (this.mic?.track) this.mic.track.enabled = false;
    this.onState?.('idle');
  }
}
