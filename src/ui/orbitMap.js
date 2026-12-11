import { createSolarControls } from './solarMap.js';
import { setProperty } from './dom.js';
import { add } from '../physics/vectors.js';

import { createApproachOverlay } from './approachOverlay.js';
const get = id => document.getElementById(id);

function formatApsis(apsis, missing) {
  if (!apsis) return missing;
  const altitude = `${(apsis.altitude / 1000).toFixed(1)} km`;
  if (apsis.eta === null) return altitude;
  const remaining = Math.max(0, Math.round(apsis.eta));
  const days = Math.floor(remaining / 86_400);
  const hours = Math.floor(remaining / 3600) % 24;
  const minutes = Math.floor(remaining / 60) % 60;
  const seconds = remaining % 60;
  const countdown = days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m ${seconds}s`;
  return `${altitude} · ${countdown}`;
}

const km = distance => Math.round(distance / 1000).toLocaleString() + ' km';
function encounterData(element, encounter) {
  setProperty(element, 'hidden', !encounter);
  if (!encounter) return;
  const periapsis = encounter.position ? 'Lunar periapsis ' + km(encounter.periapsis) + '\n' : '';
  setProperty(element, 'textContent', periapsis + 'Closest approach ' + km(encounter.closest));
  setProperty(element, 'title', 'Periapsis altitude above the lunar surface. Closest approach is measured from the lunar centre. Search covers the next orbit or 14 days, whichever comes first.');
}

export function createOrbitMap(project, focus = () => {}) {
  const approach = createApproachOverlay();
  const layer = get('map-layer');
  const solarControls = createSolarControls(focus);
  const summary = get('apsides');
  const ship = get('map-ship');
  const ap = get('map-ap');
  const pe = get('map-pe');
  const apText = get('apsis-ap');
  const peText = get('apsis-pe');

  return (map, snapshot) => {
    const { position, landed } = snapshot;
    setProperty(layer, 'hidden', !map.active);
    setProperty(summary, 'hidden', !map.active || landed === true);
    setProperty(get('map-focus'), 'hidden', !map.active);
    encounterData(get('flight-encounter'), map.encounter);
    encounterData(get('planned-encounter'), map.node?.encounter);
    solarControls(map, snapshot, pin);
    if (!map.active) return;
    setProperty(get('map-focus').firstChild, 'nodeValue', 'Focus: ' + map.focus + ' ');
    function pin(element, point) {
      const projected = point && project(point, position);
      setProperty(element, 'hidden', !projected);
      if (!projected) return;
      setProperty(element.style, 'left', `${projected.x}%`);
      setProperty(element.style, 'top', `${projected.y}%`);
      return projected;
    }
    approach(snapshot, map, pin);
    const { orbit } = map;
    setProperty(apText, 'textContent', formatApsis(orbit?.ap, orbit ? 'Open orbit' : '—'));
    setProperty(peText, 'textContent', formatApsis(orbit?.pe, '—'));
    setProperty(ap, 'textContent', `Ap · ${apText.textContent}`);
    setProperty(pe, 'textContent', `Pe · ${peText.textContent}`);
    pin(ship, position);
    pin(ap, !landed && orbit?.ap?.altitude >= 0 && orbit.ap.position && add(map.center, orbit.ap.position));
    pin(pe, !landed && orbit?.pe?.altitude >= 0 && orbit.pe.position && add(map.center, orbit.pe.position));
    pin(get('map-moon'), map.focus === 'Earth' || map.relative.dominantBody === 'earth' ? map.moon.position : null);
    pin(get('map-encounter'), map.encounter?.position);
    pin(get('node-encounter'), map.node?.encounter?.position);
  };
}
