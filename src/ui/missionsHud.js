import { missionDefs } from '../physics/missionDefs.js';
import { createMissionTracker } from '../physics/missions.js';
import { orbitalElements } from '../physics/orbit.js';
import './missionsHud.css';

export function createMissionsHud(flight) {
  const tracker = createMissionTracker();
  const pill = document.createElement('button');
  flight.querySelector('.top-actions').prepend(pill);
  pill.className = 'mission-pill';
  const root = document.createElement('aside');
  root.className = 'mission-log';
  root.innerHTML = `<button class="mission-strip" title="Hide pinned mission"></button>
    <section class="mission-drawer" hidden aria-label="Exploration contracts">
      <header><strong>Exploration contracts</strong><button data-action="close" aria-label="Close missions">&times;</button></header>
      <p class="mission-total"></p><label>Program <select></select></label><div class="mission-list"></div>
      <footer><button data-action="strip"></button><button data-action="reset">Reset progress</button></footer>
    </section><output aria-live="polite" hidden></output>`;
  flight.append(root);
  const get = selector => root.querySelector(selector);
  const drawer = get('section'), strip = get('.mission-strip'), toast = get('output'), tiers = get('select');
  for (const tier of new Set(missionDefs.map(m => m.tier))) tiers.add(new Option(tier, tier));
  let showStrip = true, timer, next = 0, previous;
  function render() {
    const done = missionDefs.filter(m => tracker.status(m).done);
    pill.textContent = 'Missions ' + done.length + '/' + missionDefs.length;
    pill.setAttribute('aria-expanded', String(!drawer.hidden));
    get('.mission-total').textContent = done.length + ' completed · ' + done.reduce((sum,m) => sum + m.points, 0) + ' exploration points';
    const active = tracker.active;
    strip.dataset.objective = showStrip && tracker.pinned ? active.objectives[tracker.status(active).count]?.label ?? '' : '';
    strip.hidden = !showStrip || !drawer.hidden;
    strip.textContent = active.title + '  ' + active.objectives.map((_,i) => i < tracker.status(active).count ? '✓' : '○').join(' ');
    get('[data-action="strip"]').textContent = showStrip ? 'Hide mini-tracker' : 'Show mini-tracker';
    get('.mission-list').innerHTML = missionDefs.filter(m => m.tier === tiers.value).map(m => {
      const s = tracker.status(m);
      return `<article><strong>${m.title}</strong> <small>${m === active ? 'Active ' : ''}${s.done ? 'Done ' : ''}${s.fromPad ? '<b>Pad</b>' : ''}</small>
        <p>${m.summary} &middot; ${m.points} pts</p>
        ${m.objectives.map((o,i) => i < s.count ? `<div class="checked">✓ ${o.label}</div>` : `<div>○ ${o.label}</div>`).join('')}
        <button data-pin="${m.id}">Pin</button></article>`;
    }).join('');
  }
  function toggle() { drawer.hidden = !drawer.hidden; render(); }
  pill.onclick = toggle;
  tiers.onchange = render;
  root.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.action === 'close') return toggle();
    if (b.dataset.pin) tracker.pin(b.dataset.pin);
    if (b === strip || b.dataset.action === 'strip') showStrip = !showStrip;
    if (b.dataset.action === 'reset' && confirm('Erase all mission progress and Pad badges?')) {
      tracker.reset(); toast.hidden = true;
    }
    render();
  };
  function announce(events) {
    if (!events.length) return;
    render();
    toast.textContent = events.map(e => e.done ? 'Mission Complete · ' + e.mission.title : e.mission.title + ' · ✓ ' + e.label).join('  /  ');
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { toast.hidden = true; }, 4000);
  }
  render();
  return {
    beginFlight(pad) { tracker.beginFlight(pad); next = 0; previous = null; },
    flag(body) { announce(tracker.recordFlagPlanted(body)); },
    update(s, now) {
      if (now < next && previous?.dominantBody === s.dominantBody && previous.landed === s.landed &&
          !!previous.eva === !!s.eva && previous.docked === s.docked) return;
      next = now + 220;
      previous = s;
      const orbit = !s.landed && !s.crashed && orbitalElements(s);
      announce(tracker.evaluate({ soi: s.dominantBody, altitude: s.telemetry.altitude, periapsis: orbit?.pe?.altitude,
        apoapsis: orbit?.ap?.altitude, landed: s.landed, crashed: s.crashed, eva: !!s.eva,
        distance: s.docking?.distance, docked: s.docked }));
    },
  };
}
