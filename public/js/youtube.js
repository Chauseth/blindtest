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

export class Player {
  /** callbacks : onBlocked(bool), onBroken(videoId), onOffline() */
  constructor(parent, { now = Date.now, volume = 80, ...callbacks } = {}) {
    this.now = now;
    this.volume = volume;
    this.cb = callbacks;
    this.want = null;
    this.loaded = null;
    this.blocked = false;
    this.lastSeek = 0;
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
              if (!this.shouldPlay()) this.yt.pauseVideo();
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
    this.setBlocked(false);
    this.apply();
  }

  setVolume(volume) { this.volume = volume; if (this.ready) this.yt.setVolume(volume); }

  /** want : { videoId, pos, at } où « at » est l'heure serveur de départ, ou null si en pause. */
  sync(want) { this.want = want; this.apply(); }

  shouldPlay() { return !!this.want && this.want.at !== null && this.now() >= this.want.at; }

  target() {
    const { pos, at } = this.want;
    return pos + (at === null ? 0 : Math.max(0, this.now() - at) / 1000);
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
    if (this.loaded !== want.videoId) {
      this.loaded = want.videoId;
      this.since = Date.now();
      const options = { videoId: want.videoId, startSeconds: this.target() };
      if (playing) yt.loadVideoById(options); else yt.cueVideoById(options);
      this.lastSeek = Date.now();
    } else {
      const state = yt.getPlayerState();
      if (playing) {
        const duration = yt.getDuration() || Infinity;
        const target = this.target();
        if (state === ENDED || target > duration - 1) return;
        if (state === PLAYING) {
          if (Math.abs(yt.getCurrentTime() - target) > 1.5 && Date.now() - this.lastSeek > 4000) this.seek(target);
        } else if (state !== BUFFERING) {
          if (!this.asked) {
            this.asked = Date.now();
            this.seek(target);
            yt.playVideo();
          } else if (Date.now() - this.asked > 3500) this.setBlocked(true);
        }
      } else {
        if (state === PLAYING || state === BUFFERING) yt.pauseVideo();
        if (state === PAUSED && Math.abs(yt.getCurrentTime() - this.target()) > 1) this.seek(this.target());
      }
      if (!playing || state === PLAYING) { this.asked = 0; if (!playing) this.setBlocked(false); }
    }
    if (want.at !== null && !playing) this.starter = setTimeout(() => this.apply(), Math.min(1000, Math.max(0, want.at - this.now())));
  }

  seek(target) { this.lastSeek = Date.now(); this.yt.seekTo(target, true); }

  destroy() {
    this.dead = true;
    clearInterval(this.timer);
    clearTimeout(this.starter);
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
