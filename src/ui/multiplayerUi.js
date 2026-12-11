import { setProperty } from './dom.js';
import { bodyRadius, moonAt } from '../physics/bodies.js';
import { length, sub } from '../physics/vectors.js';
import { normalizeRoom, openTransport } from '../net/transport.js';
import './multiplayer.css';

function offsetText(offset) {
  const n = Math.round(Math.abs(offset));
  return (offset < 0 ? '−' : '+') + (n >= 60 ? Math.floor(n/60) + 'm ' : '') + n%60 + 's';
}

export function createMultiplayerUi(mp, getSimulation, register) {
  const pill = document.createElement('button');
  pill.className = 'mp-pill';
  pill.textContent = 'MP';
  pill.title = 'Multiplayer rooms';
  pill.setAttribute('aria-controls', 'multiplayer-panel');
  pill.setAttribute('aria-expanded', 'false');
  document.querySelector('.top-actions').append(pill);
  const panel = document.createElement('section');
  panel.className = 'mp-panel panel';
  panel.id = 'multiplayer-panel';
  panel.hidden = true;
  panel.innerHTML = `<h2>Multiplayer</h2>
    <label>Callsign<input name="pilot" maxlength="24" value="Pilot"></label>
    <label>Transport<select name="mode"><option value="online">Online (WebRTC)</option>
      <option value="local">Local Tabs</option></select></label>
    <label>Room Mode<select name="roomMode"><option value="subspace">Subspace (Default)</option>
      <option value="hardcore">Hardcore (Shared Clock)</option></select></label>
    <label>Room code<input name="code" placeholder="ORBIT-4821" maxlength="24" autocapitalize="characters"></label>
    <div class="mp-actions"><button data-do="create">Create Room</button><button data-do="join">Join Room</button>
      <button data-do="copy" hidden>Copy Invite Link</button><button data-do="leave" hidden>Disconnect</button></div>
    <small class="shared-clock" hidden>Shared Clock</small><output role="status"></output><output class="mp-relay" hidden></output><div class="mp-roster"></div>`;
  document.querySelector('.flight-rail').prepend(panel);
  const field = name => panel.querySelector('[name='+name+']');
  const button = action => panel.querySelector('[data-do='+action+']');
  const status = panel.querySelector('output');
  const relay = panel.querySelector('.mp-relay');
  const list = panel.querySelector('.mp-roster');
  const rows = new Map();
  let busy = false;
  let lastPaint = -Infinity;
  const url = new URL(location.href);
  field('code').value = url.searchParams.get('room') || '';
  if (url.searchParams.get('transport') === 'local') field('mode').value = 'local';
  if (url.searchParams.get('mode') === 'hardcore') field('roomMode').value = 'hardcore';
  field('pilot').oninput = () => mp.setCallsign(field('pilot').value);
  const toggle = register('mp', open => {
    panel.hidden = !open;
    pill.setAttribute('aria-expanded', String(open));
    lastPaint = -Infinity;
  });
  pill.onclick = () => toggle(panel.hidden);
  function controls() {
    field('roomMode').disabled = field('mode').disabled = field('code').disabled = busy || mp.connected;
    for (const key of ['create','join']) {
      button(key).hidden = mp.connected;
      button(key).disabled = busy;
    }
    for (const key of ['copy','leave']) button(key).hidden = !mp.connected;
    const turnServerCount = mp.turnServerCount;
    relay.hidden = turnServerCount === undefined;
    relay.textContent = turnServerCount ? `Relay: TURN active (${turnServerCount} servers)` : 'Relay: STUN only';
    pill.textContent = mp.connected ? 'MP · ' + mp.count : 'MP';
  }
  async function join(create) {
    if (busy || mp.connected) return;
    busy = true;
    controls();
    try {
      if (create) field('code').value = 'ORBIT-' + (1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
      const code = normalizeRoom(field('code').value);
      field('code').value = code;
      const mode = field('mode').value;
      status.textContent = mode === 'online' ? 'Connecting to online room…' : 'Opening room…';
      const transport = await openTransport(mode, code);
      const simulation = getSimulation();
      const snapshot = simulation?.snapshot();
      mp.connect(transport, {mode:field('roomMode').value, create, time:snapshot?.time ?? 0,
        snapshot:document.getElementById('vab').hidden ? snapshot : null, limit:simulation && Math.min(simulation.warpLimit(), simulation.maxRailsRate)});
      status.textContent = mp.error || 'Room ' + code;
      mp.error = '';
    } catch (e) { status.textContent = e.message; }
    finally { busy = false; controls(); }
  }
  button('create').onclick = () => join(true);
  button('join').onclick = () => join(false);
  function leave() {
    mp.disconnect();
    mp.error = '';
    status.textContent = 'Disconnected';
    rows.clear(); list.replaceChildren();
    controls();
  }
  button('leave').onclick = leave;
  window.addEventListener('pagehide', leave);
  button('copy').onclick = async () => {
    const invite = new URL(location.href);
    invite.searchParams.set('room', field('code').value);
    invite.searchParams.set('transport', field('mode').value);
    if (mp.room) invite.searchParams.set('mode', 'hardcore');
    else invite.searchParams.delete('mode');
    try { await navigator.clipboard.writeText(invite.href); status.textContent = 'Invite link copied'; }
    catch { status.textContent = invite.href; }
  };
  function rowFor(id) {
    if (rows.has(id)) return rows.get(id);
    const row = document.createElement('article');
    row.innerHTML = '<strong></strong><small></small><button>Sync</button><button>Target</button>';
    const [name, detail, sync, target] = row.children;
    sync.onclick = () => { status.textContent = mp.sync(id, getSimulation()) || 'Clocks synced'; };
    target.onclick = () => mp.target(id, getSimulation().snapshot().time);
    const entry = {row, name, detail, sync, target};
    rows.set(id, entry); list.append(row);
    return entry;
  }
  if (field('code').value) { toggle(true); join(false); }
  return (peers, now) => {
    if (now-lastPaint < 180) return;
    lastPaint = now;
    setProperty(pill, 'textContent', mp.connected ? 'MP · ' + mp.count : 'MP');
    if (panel.hidden) return;
    panel.querySelector('.shared-clock').hidden = !mp.room;
    if (mp.connected) field('roomMode').value = mp.roomMode;
    if (mp.error) { setProperty(status, 'textContent', mp.error); mp.error = ''; }
    const live = new Set(peers.map(p => p.peerId));
    for (const [id, entry] of rows) if (!live.has(id)) { entry.row.remove(); rows.delete(id); }
    for (const p of peers) {
      const {name, detail, sync, target} = rowFor(p.peerId);
      setProperty(name, 'textContent', p.callsign || 'Pilot');
      setProperty(sync, 'hidden', !!mp.room || p.idle || p.offset <= 2.5);
      setProperty(target, 'hidden', !p.synced || p.crashed);
      setProperty(target, 'textContent', mp.targetId === p.peerId ? 'Untarget' : 'Target');
      if (p.idle) { setProperty(detail, 'textContent', 'Awaiting flight'); continue; }
      const lunar = p.soi === 'moon';
      const pos = lunar ? sub(p.position, moonAt(p.synced ? p.simTime - p.offset : p.simTime).position) : p.position;
      const altitude = (length(pos)-bodyRadius(p.soi))/1000;
      setProperty(detail, 'textContent', (lunar ? 'Moon' : 'Earth') + ' · ' + altitude.toFixed(1) + ' km · '
        + (p.synced ? 'Synced' : offsetText(p.offset)));
    }
  };
}
