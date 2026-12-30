import { render } from '/vendor/preact-htm.js';
import { html, useEffect, useState } from './ui.js';
import { Create, Home } from './home.js';
import { ListEditor, Lists } from './lists.js';
import { Host } from './host.js';
import { PlayerPage } from './player.js';
import { Tv, TvJoin } from './tv.js';

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    addEventListener('popstate', update);
    return () => removeEventListener('popstate', update);
  }, []);
  const [first, second] = path.split('/').filter(Boolean);
  const code = (second || first || '').toUpperCase();
  if (first === 'creer') return html`<${Create} />`;
  if (first === 'listes') return second ? html`<${ListEditor} key=${second} id=${second} />` : html`<${Lists} />`;
  if (first === 'tv') return html`<${TvJoin} />`;
  if (first === 'animer' && second) return html`<${Host} key=${code} code=${code} />`;
  if (first === 'ecran' && second) return html`<${Tv} key=${code} code=${code} />`;
  if (first && /^[a-z]{4}$/i.test(first)) return html`<${PlayerPage} key=${code} code=${code} />`;
  return html`<${Home} />`;
}

render(html`<${App} />`, document.getElementById('app'));
