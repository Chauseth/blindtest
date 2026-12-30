// Lecteur YouTube piloté par l'état de la partie.
import { guessTrack } from './text.js';

let loading;
export function loadApi() {
  loading ||= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { loading = null; script.remove(); reject(new Error('YouTube est injoignable.')); };
    document.head.append(script);
  });
  return loading;
}

const PLAYING = 1; const PAUSED = 2; const BUFFERING = 3; const ENDED = 0;
// Quand chacun écoute sur son appareil : écart toléré avec l'horloge commune (en secondes),
// et nombre de recalages rapprochés par départ, pour ne pas hacher la musique sur un réseau instable.
// Un saut coupe la musique un court instant : au-delà de MAX_FIXES, seuls les vrais retards sont repris.
const TOLERANCE = 0.15;
const LOOSE = 0.3;
const MAX_FIXES = 3;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];

export class Player {
  /** callbacks : onBlocked(bool), onBroken(videoId), onOffline(), onPrepared(), onSound({ at, start, drift }), onWarmup(list) */
  constructor(parent, { now = Date.now, volume = 80, warmup = [], ...callbacks } = {}) {
    this.now = now;
    this.volume = volume;
    this.cb = callbacks;
    this.want = null;
    this.loaded = null;
    this.blocked = false;
    this.lastSeek = 0;
    this.fixes = 0;
    // Temps que met cet appareil à repartir après un saut, mesuré à chaque recalage.
    this.lag = 0.2;
    // Temps entre l'ordre de lecture et le premier son (en ms), d'après les derniers départs : on appuie d'autant plus tôt.
    this.warmup = warmup;
    const slot = document.createElement('div');
    parent.append(slot);
    this.parent = parent;
    // YouTube écrit le titre de la vidéo dans l'attribut « title » de l'iframe : on le neutralise.
    this.guard = new MutationObserver(() => this.hideTitle());
    this.guard.observe(parent, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
    loadApi().then((YT) => {
      if (this.dead) return;
      this.yt = new YT.Player(slot, {
        width: '100%',
        height: '100%',
        playerVars: { controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => { this.ready = true; this.loaded = null; this.yt.setVolume(this.volume); this.apply(); },
          onStateChange: ({ data }) => {
            if (data === PLAYING) {
              this.setBlocked(false);
              this.playingSince = Date.now();
              if (!this.shouldPlay()) this.yt.pauseVideo();
              else if (!this.muted) this.hear();
              clearTimeout(this.checker);
              this.checker = setTimeout(() => this.apply(), 700);
            } else if (data === PAUSED) {
              // Une pause demandée juste avant le départ peut arriver juste après : rien n'a encore été entendu.
              if (this.shouldPlay() && !this.told) this.heard = null;
              this.apply();
            }
          },
          onError: () => this.loaded && this.cb.onBroken?.(this.loaded),
          onAutoplayBlocked: () => this.shouldPlay() && this.setBlocked(true),
        },
      });
    }, () => this.cb.onOffline?.());
    this.timer = setInterval(() => this.apply(), 1000);
  }

  hideTitle() {
    const frame = this.parent.querySelector('iframe');
    if (frame && frame.title !== 'Lecteur') frame.title = 'Lecteur';
  }

  setBlocked(value) {
    if (this.blocked === value) return;
    this.blocked = value;
    this.cb.onBlocked?.(value);
  }

  /** Relance complète, à appeler pendant un toucher : c'est ce geste qui autorise le son. */
  retry() {
    this.loaded = null;
    this.asked = 0;
    this.fixes = 0;
    this.setBlocked(false);
    this.apply();
  }

  setVolume(volume) {
    this.volume = volume;
    if (!this.ready) return;
    this.yt.setVolume(volume);
    if (this.muted) this.yt.mute();
  }

  silence(value) {
    if (this.muted === value) return;
    this.muted = value;
    if (value) this.yt.mute(); else this.yt.unMute();
  }

  /**
   * want : { videoId, pos, at, together } où « at » est l'heure serveur de départ, ou null si en pause,
   * et « together » indique que plusieurs appareils jouent la même musique et doivent rester calés.
   * « quiet » : la musique sort d'un autre appareil, celui-ci ne fait que suivre, sans le son.
   * « delay » est le retard du casque ou de l'enceinte (en ms) : tout est joué d'autant plus tôt.
   */
  sync(want) {
    const old = this.want;
    const same = !!old && !!want && old.at === want.at && old.videoId === want.videoId;
    // La musique s'arrête avant la première mesure : on dit au moins si le son était parti.
    if (!same && old?.together && old.at !== null && this.now() >= old.at && !this.told) this.tell(old.at, null);
    this.want = want;
    this.fixes = 0;
    this.landing = false;
    this.prepared = false;
    this.placed = false;
    if (!same) { this.heard = null; this.told = null; this.launch = null; }
    this.apply();
  }

  /** L'heure commune, avancée du retard du casque. */
  clock() { return this.now() + (this.want?.delay || 0); }

  shouldPlay() { return !!this.want && this.want.at !== null && this.clock() + this.early() >= this.want.at; }

  /** Avance prise sur l'ordre de lecture, en ms. La médiane écarte un départ raté par le réseau. */
  early() { return this.want?.together && this.warmup.length ? Math.min(500, Math.max(0, median(this.warmup))) : 0; }

  /** Premier son de ce départ : retard sur l'heure prévue, en ms. */
  hear() { this.heard ??= Math.round(this.clock() - this.want.at); }

  /** Transmet la mesure, sans répéter un écart qui n'a presque pas bougé. */
  tell(at, drift) {
    if (this.told && drift !== null && this.told.drift !== null && Math.abs(this.told.drift - drift) < 50) return;
    this.told = { at, start: this.heard ?? null, drift };
    this.cb.onSound?.(this.told);
  }

  target() {
    const { pos, at } = this.want;
    return pos + (at === null ? 0 : Math.max(0, this.clock() - at) / 1000);
  }

  time() { return this.ready && this.loaded ? this.yt.getCurrentTime?.() || 0 : 0; }
  length() { return this.ready && this.loaded ? this.yt.getDuration?.() || 0 : 0; }

  apply() {
    if (!this.ready || this.dead) return;
    clearTimeout(this.starter);
    const { yt, want } = this;
    if (!want) {
      if (this.loaded) { yt.stopVideo(); this.loaded = null; }
      this.setBlocked(false);
      return;
    }
    const playing = this.shouldPlay();
    // Avant l'heure, la vidéo se charge en silence : au départ, il n'y a plus rien à attendre du réseau.
    this.silence(!playing || !!want.quiet);
    if (this.loaded !== want.videoId) {
      this.loaded = want.videoId;
      this.asked = 0;
      this.landing = false;
      yt.loadVideoById({ videoId: want.videoId, startSeconds: this.target() });
      this.lastSeek = Date.now();
    } else {
      const state = yt.getPlayerState();
      if (playing) {
        const duration = yt.getDuration() || Infinity;
        const target = this.target();
        if (state === ENDED || target > duration - 1) return;
        if (state === PLAYING) { this.hear(); this.follow(yt.getCurrentTime() - target); }
        else if (!this.asked) {
          this.asked = Date.now();
          // Déjà prête au bon endroit : un saut inutile ferait perdre du temps.
          const placed = state === PAUSED && Math.abs(yt.getCurrentTime() - target) < LOOSE;
          // Seul un départ préparé, à l'heure et sans saut renseigne sur le temps de démarrage.
          this.launch = placed && this.prepared && this.clock() < want.at + 50 ? this.early() : null;
          if (!placed && state !== BUFFERING) this.seek(target);
          yt.playVideo();
        } else if (state !== BUFFERING && Date.now() - this.asked > 3500) this.setBlocked(true);
      } else {
        // Pendant le chargement on laisse venir la première image : la pause suivra, et le son est coupé.
        if (state === PLAYING) yt.pauseVideo();
        if (state === PAUSED) {
          const off = Math.abs(yt.getCurrentTime() - this.target());
          // On vise juste, une fois ; ensuite une image près suffit, pour ne pas chercher sans fin.
          const placed = off <= (this.placed ? 0.1 : 0.03);
          if (placed && !this.prepared && want.together) { this.prepared = true; this.cb.onPrepared?.(); }
          if (!placed && Date.now() - this.lastSeek > 800) { this.placed = true; this.seek(this.target()); }
        }
      }
      if (!playing || state === PLAYING) { this.asked = 0; if (!playing) this.setBlocked(false); }
    }
    if (want.at !== null && !playing) this.starter = setTimeout(() => this.apply(), Math.min(1000, Math.max(0, want.at - this.early() - this.clock())));
  }

  /** Rattrape l'écart avec l'horloge commune (négatif : cet appareil est en retard). */
  follow(drift) {
    const now = Date.now();
    if (!this.want.together) {
      if (Math.abs(drift) > 1.5 && now - this.lastSeek > 4000) this.seek(this.target());
      return;
    }
    // Juste après un départ ou un saut, la position annoncée par YouTube n'est pas encore fiable.
    if (now - this.lastSeek < 1000 || now - this.playingSince < 600) return;
    if (this.launch !== null && this.launch !== undefined) {
      this.warmup = [...this.warmup, Math.round(this.launch - drift * 1000)].slice(-5);
      this.launch = null;
      this.cb.onWarmup?.(this.warmup);
    }
    if (this.landing) {
      this.landing = false;
      this.lag = Math.min(2, Math.max(0, this.lag - drift));
    }
    this.tell(this.want.at, Math.round(drift * 1000));
    // Au-delà de quelques recalages on espace, mais personne ne reste en retard jusqu'à la fin.
    const tired = this.fixes >= MAX_FIXES;
    if (Math.abs(drift) <= (tired ? LOOSE : TOLERANCE) || (tired && now - this.lastSeek < 8000)) return;
    this.fixes++;
    this.landing = true;
    this.seek(this.target() + this.lag);
  }

  seek(target) { this.lastSeek = Date.now(); this.yt.seekTo(target, true); }

  destroy() {
    this.dead = true;
    clearInterval(this.timer);
    clearTimeout(this.starter);
    clearTimeout(this.checker);
    this.guard.disconnect();
    this.yt?.destroy?.();
    this.parent.replaceChildren();
  }
}

/** Identifiants des vidéos d'une playlist publique, lus par le lecteur lui-même (aucune clé nécessaire). */
export async function playlistIds(list) {
  const YT = await loadApi();
  const box = document.createElement('div');
  box.className = 'yt-reader';
  const slot = document.createElement('div');
  box.append(slot);
  document.body.append(box);
  let yt;
  try {
    return await new Promise((resolve) => {
      const started = Date.now();
      yt = new YT.Player(slot, {
        width: '200',
        height: '200',
        playerVars: { listType: 'playlist', list, origin: location.origin },
        events: {
          onReady: () => {
            const poll = setInterval(() => {
              const ids = yt.getPlaylist?.();
              if (ids?.length || Date.now() - started > 12000) { clearInterval(poll); resolve(ids || []); }
            }, 300);
          },
        },
      });
      setTimeout(() => resolve([]), 15000);
    });
  } finally {
    yt?.destroy?.();
    box.remove();
  }
}

/** Artiste et titre de la vidéo, et si YouTube autorise sa lecture hors de son site (null : on ne sait pas). */
export async function videoInfo(id) {
  try {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = await res.json();
      return { playable: true, ...guessTrack(data.title, data.author_name) };
    }
    // 401/403 : intégration interdite. 400/404 : vidéo absente ou privée.
    if ([400, 401, 403, 404].includes(res.status)) return { playable: false };
  } catch { /* YouTube injoignable : on laisse remplir à la main */ }
  return { playable: null };
}
