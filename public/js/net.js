// API et connexion temps réel, avec reconnexion automatique et horloge commune.
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('Pas de connexion. Vérifie ton réseau et réessaie.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Le serveur ne répond pas, réessaie.'), { status: res.status });
  return data;
}

export function connect(code, params, { onState, onStatus, onError, onGone }) {
  let ws; let timer; let beat; let tries = 0; let closed = false; let lastPong = 0;
  const clock = { offset: 0, rtt: Infinity };
  // Quelques allers-retours suffisent : le plus rapide donne la meilleure estimation de l'heure du serveur.
  let measured = 0;
  const measure = () => {
    measured = Date.now();
    for (let i = 0; i < 4; i++) setTimeout(() => raw({ t: 'time', c: Date.now() }), i * 250);
  };
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v));

  function open() {
    clearTimeout(timer);
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${code}/ws?${query}`);
    ws = socket;
    socket.onopen = () => {
      tries = 0;
      lastPong = Date.now();
      clock.rtt = Infinity;
      onStatus(true);
      measure();
      clearInterval(beat);
      beat = setInterval(() => {
        if (Date.now() - lastPong > 45000) return socket.close();
        if (socket.readyState === 1) socket.send('ping');
      }, 15000);
    };
    socket.onmessage = ({ data }) => {
      lastPong = Date.now();
      if (data === 'pong') return;
      const msg = JSON.parse(data);
      if (msg.t === 'time') {
        const rtt = Date.now() - msg.c;
        const offset = msg.s - msg.c - rtt / 2;
        // Deux mesures incompatibles : l'horloge de l'appareil a été remise à l'heure entre-temps.
        const moved = Math.abs(offset - clock.offset) > (rtt + clock.rtt) / 2;
        if (rtt < clock.rtt || moved) Object.assign(clock, { rtt, offset });
      } else if (msg.t === 'state') {
        if (clock.rtt === Infinity) clock.offset = msg.now - Date.now();
        if (Date.now() - measured > 30000) measure();
        onState(msg.state);
      } else if (msg.t === 'error') onError(msg.error);
    };
    socket.onclose = (e) => {
      if (closed || socket !== ws) return;
      clearInterval(beat);
      if (e.code === 4003 || e.code === 4004) { closed = true; onGone(e.code); return; }
      onStatus(false);
      timer = setTimeout(open, Math.min(8000, 400 * 2 ** tries++));
    };
  }

  function raw(msg) {
    if (ws?.readyState !== 1) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }
  // Un téléphone qui sort de veille se reconnecte tout de suite.
  const wake = () => {
    if (document.visibilityState !== 'visible' || closed) return;
    if (ws.readyState > 1) open();
    else if (Date.now() - lastPong > 20000 && ws.readyState === 1) { const old = ws; open(); old.close(); }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  open();

  return {
    send: raw,
    now: () => Date.now() + clock.offset,
    close() {
      closed = true;
      clearTimeout(timer);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      ws.close();
    },
  };
}
