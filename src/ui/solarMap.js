import { earthCenteredBody, transferPhase } from '../physics/solarSystem.js';

const degrees = radians => (radians * 180 / Math.PI).toFixed(1) + '°';
export function createSolarControls(focus) {
  const panel = document.getElementById('transfer');
  const select = document.getElementById('transfer-target');
  const phase = document.getElementById('transfer-phase');
  const labels = ['Sun', 'Venus', 'Earth', 'Mars'].map(name => {
    const id = name.toLowerCase();
    const button = document.getElementById('planet-' + id);
    button.onclick = () => {
      focus(name);
      if (id === 'venus' || id === 'mars') select.value = id;
    };
    return { button, id };
  });
  return (map, snapshot, pin) => {
    panel.hidden = !map.active;
    if (!map.active) return;
    map.planetTarget = select.value;
    const angles = select.value && transferPhase(select.value, snapshot.time);
    phase.textContent = angles ? 'Transfer phase angle ' + degrees(angles.current) + ' / ideal ' + degrees(angles.ideal) : '';
    for (const { button, id } of labels) {
      pin(button, map.solarVisible && earthCenteredBody(id, snapshot.time).position);
    }
  };
}
