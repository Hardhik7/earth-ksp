const get = id => document.getElementById(id);
const signed = n => `${n > 0 ? '+' : ''}${Number(n.toFixed(2))}`;
const axes = [
  ['prograde', 'Prograde', 'Retrograde'],
  ['normal', 'Normal', 'Anti-normal'],
  ['radial', 'Radial out', 'Radial in'],
];

function clock(seconds) {
  const total = Math.ceil(Math.abs(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}
const countdown = t => (t >= 0 ? 'T−' : 'T+') + clock(t);

export function createManeuverEditor(command, warpToBurn) {
  const editor = get('node-editor');
  const burnHud = get('burn-hud');
  const hold = document.querySelector('[data-sas="maneuver"]');
  const warp = get('warp-burn');
  const stepButtons = editor.querySelectorAll('[data-step]');
  const values = {};
  let step = 10;
  for (const button of stepButtons) button.onclick = () => {
    step = Number(button.dataset.step);
    for (const b of stepButtons) b.setAttribute('aria-pressed', Number(b.dataset.step) === step);
  };

  function setAxis(axis, value) {
    values[axis] = value;
    command({ editNode: { axis, value } });
  }
  const scrubs = axes.map(([axis, positive, negative]) => {
    const row = document.createElement('div');
    row.className = 'node-axis';
    row.innerHTML = `<div>${positive} / ${negative}</div><div class="scrub-row">
      <button aria-label="${negative} step">−</button>
      <span role="spinbutton" tabindex="0" aria-label="${positive} delta-v in metres per second"
        title="Drag horizontally or use the arrow keys"></span>
      <button aria-label="${positive} step">+</button></div>`;
    get('node-axes').append(row);
    const [minus, plus] = row.querySelectorAll('button');
    const scrub = row.querySelector('[role="spinbutton"]');
    minus.onclick = () => setAxis(axis, values[axis] - step);
    plus.onclick = () => setAxis(axis, values[axis] + step);
    let drag = null;
    scrub.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary) return;
      scrub.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, base: values[axis] };
    };
    scrub.onpointermove = e => {
      if (drag && e.isPrimary) setAxis(axis, drag.base + Math.round((e.clientX - drag.x) / 7) * step);
    };
    scrub.onlostpointercapture = () => { drag = null; };
    scrub.onkeydown = e => {
      if (!['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      setAxis(axis, values[axis] + (['ArrowRight', 'ArrowUp'].includes(e.key) ? step : -step));
    };
    return scrub;
  });

  get('delete-node').onclick = () => command({ deleteNode: true });
  get('circularize').onclick = () => command({ editNode: 'circularize' });
  warp.onclick = warpToBurn;
  function put(id, text) {
    const el = get(id);
    if (el.textContent !== text) el.textContent = text;
  }
  return (snapshot, map, railsAllowed, armed) => {
    const { maneuver: node, burn, time } = snapshot;
    get('node-hint').hidden = !map.active || !map.orbit || snapshot.landed || snapshot.crashed;
    put('node-hint', node ? 'Click the orbit to move the node.' : 'Click the orbit to place a node.');
    if (node && editor.hidden) editor.open = true;
    editor.hidden = burnHud.hidden = hold.hidden = !node;
    if (!node) return;
    axes.forEach(([axis], i) => {
      const value = node.axes[axis];
      values[axis] = value;
      const formatted = signed(value);
      if (scrubs[i].textContent !== formatted) {
        scrubs[i].textContent = formatted;
        scrubs[i].setAttribute('aria-valuenow', value);
      }
    });
    const km = apsis => (apsis.altitude / 1000).toFixed(1) + ' km';
    put('predicted-ap', node.predicted?.ap ? km(node.predicted.ap) : node.predicted ? 'Escape' : '—');
    put('predicted-pe', node.predicted ? km(node.predicted.pe) : '—');
    put('burn-remaining', burn.remaining.toFixed(1) + ' m/s');
    put('burn-duration', Number.isFinite(burn.duration) ? burn.duration.toFixed(1) + ' s' : 'Insufficient Δv');
    put('node-countdown', countdown(node.epoch - time));
    put('burn-countdown', Number.isFinite(burn.start) ? countdown(burn.start - time) : '—');
    hold.disabled = burn.remaining < 1e-8 || snapshot.crashed;
    warp.disabled = !armed && (!railsAllowed || hold.disabled || burn.warpStop <= time);
    warp.title = 'Coast outside the atmosphere at zero throttle. Returns to 1× 45 seconds before burn start.';
    put('warp-burn', armed ? 'Cancel warp' : 'Warp to Burn');
  };
}
