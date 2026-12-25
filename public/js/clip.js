// Chronomètre d'un extrait, calculé à partir de l'état du serveur et de son horloge.
export const SEGMENTS = 24;

/**
 * Où en est l'extrait à l'heure serveur `t` : durée totale, temps restant (en ms) et si le temps s'écoule.
 * Renvoie null quand l'extrait n'a pas de fin, comme souvent avec un animateur.
 */
export function clipAt(state, t) {
  const total = state.mode === 'host' ? state.clip?.length : state.duration * 1000;
  if (!total) return null;
  let left = total;
  let running = false;
  if (state.phase === 'playing' && !state.paused && state.endsAt != null) {
    // La musique peut démarrer un peu plus tard : le chronomètre l'attend.
    const from = state.startsAt ?? t;
    left = state.endsAt - Math.max(t, from);
    running = t >= from && left > 0;
  } else left = state.left ?? state.buzz?.left ?? state.clip?.left ?? total;
  return { total, left: Math.min(total, Math.max(0, left)), running };
}

/** Segments encore allumés : le dernier ne s'éteint qu'à la toute fin. */
export const litSegments = ({ left, total }) => Math.min(SEGMENTS, Math.ceil((left / total) * SEGMENTS));

/** Cinq dernières secondes en orange, trois dernières en rouge. */
export const urgency = ({ left }) => (left <= 3000 ? 'last' : left <= 5000 ? 'soon' : '');
