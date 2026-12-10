import test from 'node:test';
import assert from 'node:assert/strict';
import { network } from './memoryTransport.js';
import { createMultiplayer } from '../src/net/multiplayer.js';
import { createSimulation } from '../src/physics/simulation.js';
import { alignFlight, flyFrame, relocateOnPad } from '../src/flightStep.js';
import { avoidOccupiedPad } from '../src/ui/warpVoteUi.js';
import { launchSiteFrame } from '../src/physics/launchSites.js';
import { earthAngle } from '../src/physics/earthFrame.js';
import { add, scale, unit } from '../src/physics/vectors.js';

function setup() {
  const net = network(), players = [];
  let now = 0;
  function join(id, {orbit = true, pad, time = 0, mode} = {}) {
    const sim = createSimulation(orbit, undefined, pad), mp = createMultiplayer(() => now);
    alignFlight(sim, time);
    const create = !players.length;
    mp.setCallsign('Pilot ' + id);
    mp.connect(net.transport('ROOM', id), {mode:mode ?? (create ? 'hardcore' : 'subspace'),
      create, time, snapshot:sim.snapshot(), limit:sim.warpLimit()});
    net.flush();
    const player = {id, mp, sim, update() {
      mp.update(player.sim.snapshot(), mp.room?.warpRate ?? 1, now, player.sim.warpLimit());
      net.flush();
    }};
    players.push(player);
    player.update();
    return player;
  }
  function rates(rate) {
    for (const {mp} of players) if (mp.connected) assert.equal(mp.room.warpRate, rate);
  }
  function advance(ms) {
    now += ms;
    for (const {mp} of players) mp.room?.tick();
    net.flush();
  }
  return { join, rates, advance, flush:net.flush };
}

test('lower-ID join inherits the existing epoch, then authority fails over without a clock jump', () => {
  const n = setup();
  const host = n.join('z', {time:7200});
  n.advance(1500);
  const late = n.join('a', {orbit:false});
  const third = n.join('m', {mode:'hardcore'});
  for (const {mp} of [host, late, third]) {
    assert.equal(mp.roomMode, 'hardcore');
    assert.equal(mp.room.authority, 'a');
    assert.equal(mp.room.clockTime, 7201.5);
  }
  flyFrame(late.sim, {}, 1, 0, late.mp.room, 0, true);
  assert.equal(late.sim.time, 7201.5);
  assert.ok(Math.abs(late.sim.snapshot().telemetry.altitude) < 1e-6);
  late.mp.disconnect(); n.flush(); n.advance(500);
  assert.equal(host.mp.room.authority, 'm');
  assert.equal(third.mp.room.clockTime, 7202);
  assert.equal(host.mp.room.clockTime, third.mp.room.clockTime);
});

test('small drift slews, background pad resync keeps contact and idle VAB keeps the clock alive', () => {
  const n = setup(), a = n.join('a', {orbit:false}), b = n.join('b');
  n.advance(200);
  flyFrame(a.sim, {}, 1, 0, a.mp.room, 0.016, false);
  assert.ok(a.sim.time > 0 && a.sim.time < 0.2);
  b.mp.idle(); n.advance(5000);
  flyFrame(a.sim, {}, 1, 5, a.mp.room, 5, false);
  assert.equal(a.sim.time, b.mp.room.clockTime);
  assert.ok(Math.abs(a.sim.snapshot().telemetry.altitude) < 1e-6);
});

test('incumbent keeps Alpha across authority transfer; join relocates, and liftoff releases at 150 m', () => {
  const n = setup(), host = n.join('z', {orbit:false}), late = n.join('a', {orbit:false});
  const room = late.mp.room;
  assert.equal(room.blocked('pad-a'), 'Pad Alpha is in use by Pilot z — select another launch pad.');
  room.spawn('pad-a', assert.fail);
  assert.match(room.notice, /in use by Pilot z/);
  avoidOccupiedPad(room, late.sim.snapshot(), pad => {
    assert.equal(pad, 'pad-b');
    const before = late.sim.snapshot();
    relocateOnPad(late.sim, pad);
    const after = late.sim.snapshot();
    assert.deepEqual(after.fuel, before.fuel);
    assert.equal(after.time, before.time);
    assert.equal(after.selectedLaunchSiteId, 'pad-b');
    assert.ok(Math.abs(after.telemetry.altitude) < 1e-6);
  }, assert.fail);
  late.update();
  assert.match(host.mp.room.blocked('pad-b'), /Bravo is in use by Pilot a/);
  const initial = host.sim.snapshot().position;
  function climb(h) {
    host.sim.mutateState(s => { s.landed = false; s.position = add(initial, scale(unit(initial), h)); });
    host.update();
  }
  climb(149.9);
  assert.match(room.blocked('pad-a'), /in use/);
  climb(150.1);
  assert.equal(room.blocked('pad-a'), '');
  host.sim.mutateState(s => { s.landed = true; s.position = launchSiteFrame('pad-c', earthAngle(s.time)).position; });
  host.update();
  assert.equal(room.blocked('pad-a'), '');
  late.mp.disconnect(); n.flush();
  assert.equal(host.mp.room.blocked('pad-b'), '');
});

test('authority serializes simultaneous requests and full-pad joins return to VAB', () => {
  const n = setup(), a = n.join('a', {orbit:false}), b = n.join('b'), c = n.join('c');
  let spawned = 0;
  b.mp.room.spawn('pad-b', () => spawned++);
  c.mp.room.spawn('pad-b', assert.fail);
  n.flush();
  assert.equal(spawned, 1);
  assert.match(c.mp.room.notice, /Bravo is in use by Pilot b/);
  c.mp.room.spawn('pad-c', () => {}); n.flush();
  n.join('d', {orbit:false, pad:'pad-d'});
  const extra = n.join('e', {orbit:false});
  let inVab = false;
  avoidOccupiedPad(extra.mp.room, extra.sim.snapshot(), assert.fail, () => { inVab = true; extra.mp.idle(); });
  n.flush();
  assert.ok(inVab);
  assert.match(extra.mp.room.notice, /All four/);
  assert.deepEqual(Object.keys(a.mp.room.padLocks).sort(), ['pad-a','pad-b','pad-c','pad-d']);
});

for (const count of [2, 3]) test(count + ' peers require unanimous agreement and any pilot can stop warp', () => {
  const n = setup(), players = ['a','b','c'].slice(0,count).map(id => n.join(id));
  const proposer = players.at(-1).mp.room;
  proposer.propose(50); n.flush(); n.rates(1);
  assert.equal(proposer.activeVote.proposerCallsign, 'Pilot ' + players.at(-1).id);
  for (const {mp} of players.slice(0,-1)) {
    n.rates(1); mp.room.vote(true); n.flush();
  }
  n.rates(50); assert.equal(proposer.activeVote, null);
  n.advance(400); assert.equal(proposer.clockTime, 20);
  players[1].mp.room.stop(); n.flush(); n.rates(1);
  players[0].mp.room.propose(10); n.flush();
  for (const {mp} of players.slice(1)) { mp.room.vote(true); n.flush(); }
  n.rates(10);
  players[1].sim.applyCommands({throttle:1}); players[1].update();
  n.rates(1);
});

test('an interrupted rails interval stops the shared clock at atmosphere entry, including a suspended tab', () => {
  const n = setup(), a = n.join('a'), b = n.join('b');
  b.sim.mutateState(state => { state.velocity.z *= 0.8; });
  a.mp.room.propose(1000); n.flush(); b.mp.room.vote(true); n.flush();
  n.rates(1000);
  n.advance(3600);
  const frame = flyFrame(b.sim, {}, 1000, 3.6, b.mp.room, 3.6, false);
  n.flush();
  n.rates(1);
  assert.equal(frame.warp, 1);
  assert.ok(Math.abs(b.sim.snapshot().telemetry.altitude - 140000) < 1e-4);
  assert.equal(b.sim.time, a.mp.room.clockTime);
});

test('decline, expiry, and rails eligibility cancel with a room-wide reason', () => {
  const n = setup(), a = n.join('a'), b = n.join('b');
  a.mp.room.propose(50); n.flush(); b.mp.room.vote(false); n.flush();
  assert.match(a.mp.room.notice, /declined/);
  a.mp.room.propose(50); n.flush(); n.advance(14999);
  assert.ok(b.mp.room.activeVote); n.advance(1);
  assert.match(b.mp.room.notice, /expired/);
  b.sim = createSimulation(false); b.update();
  a.mp.room.propose(50); n.flush();
  assert.match(a.mp.room.notice, /Warp blocked: Pilot b is in atmosphere/);
  b.sim.applyCommands({throttle:1}); b.update();
  a.mp.room.propose(50); n.flush();
  assert.match(a.mp.room.notice, /under thrust/);
  n.rates(1); assert.equal(b.mp.room.activeVote, null);
});

test('solo Hardcore warp is immediate; joining an existing Subspace overrides an invite hint', () => {
  const n = setup(), a = n.join('a');
  a.mp.room.propose(50); n.rates(50);
  assert.equal(a.mp.room.activeVote, null);
  const vanilla = setup();
  vanilla.join('z', {mode:'subspace'});
  const late = vanilla.join('a', {mode:'hardcore'});
  assert.equal(late.mp.room, null);
});
