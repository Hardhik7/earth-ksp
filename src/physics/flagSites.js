import { add, scale } from './vectors.js';
import { fixedNormal } from './eva.js';

export function flagSite(s) {
  if (!s.eva?.grounded) return null;
  const body = s.dominantBody;
  const normal = fixedNormal(add(s.eva.position, scale(s.eva.facing, 1.2)), body, s.time);
  const name = body === 'moon' ? 'Mare Tranquillitatis' : body[0].toUpperCase() + body.slice(1) + ' Landing Site';
  return { body, normal, name, plaque: 'First footsteps' };
}

export function createFlagStore(storage) {
  const key = body => 'earth-flight.flags.v1.' + body;
  let revision = 0;
  const cache = new Map();
  function sites(body) {
    if (!cache.has(body)) {
      let records = [];
      try {
        records = Object.values(JSON.parse(storage?.getItem(key(body)) || '{}')).filter(s =>
          s?.body === body && Math.abs(Math.hypot(s.normal?.x,s.normal?.y,s.normal?.z)-1) < 1e-8 &&
          typeof s.name === 'string' && typeof s.plaque === 'string');
      } catch { /* Empty or unavailable local store. */ }
      cache.set(body, records);
    }
    return cache.get(body);
  }
  function save(site) {
    const id = Object.values(site.normal).map(n => n.toFixed(10)).join(',');
    const records = [...sites(site.body).filter(s => s.id !== id), { ...site, id }];
    storage.setItem(key(site.body), JSON.stringify(Object.fromEntries(records.map(s => [s.id,s]))));
    cache.set(site.body, records);
    revision++;
  }
  return { sites, save, get revision() { return revision; } };
}
