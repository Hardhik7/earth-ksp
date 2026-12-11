import { earthCenteredBody, planets, transferPhase } from '../physics/solarSystem.js';

const degrees = radians => (radians * 180 / Math.PI).toFixed(1) + '°';
export function createSolarControls(focus) {
  const panel = document.getElementById('transfer');
  const select = document.getElementById('transfer-target');
  const layer = document.getElementById('map-layer');
  const phase = document.getElementById('transfer-phase');
  const labels = ['sun', ...planets].map(id => {
    const name = id[0].toUpperCase() + id.slice(1);
    const button = document.getElementById('planet-' + id);
    button.onclick = () => {
      focus(name);
      if (id !== 'earth' && id !== 'sun') select.value = id;
    };
    return { button, id };
  });
  return (map, snapshot, pin) => {
    panel.hidden = !map.active;
    if (!map.active) return;
    map.planetTarget = select.value;
    const angles = select.value && transferPhase(select.value, snapshot.time);
    phase.textContent = angles ? 'Transfer phase angle ' + degrees(angles.current) + ' / ideal ' + degrees(angles.ideal) : '';
    const placed = [];
    const width = layer.clientWidth, height = layer.clientHeight;
    for (const { button, id } of labels) {
      const point = pin(button, map.solarVisible && earthCenteredBody(id, snapshot.time).position);
      if (!point) continue;
      const x = width * point.x / 100;
      const y = height * point.y / 100;
      let offset = 0;
      const step = y > height / 2 ? -18 : 18;
      while (placed.some(p => Math.abs(p.x - x) < 60 && Math.abs(p.y - y - offset) < 18)) offset += step;
      placed.push({ x, y: y + offset });
      button.style.translate = '0 ' + offset + 'px';
    }
  };
}
