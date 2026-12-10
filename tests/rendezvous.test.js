import test from 'node:test';
import assert from 'node:assert/strict';
import { closestApproach } from '../src/physics/rendezvous.js';
import { EARTH_RADIUS, EARTH_GM } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { createState } from '../src/physics/state.js';
import { steeringRate } from '../src/physics/attitude.js';
import { editNode, placeNode } from '../src/physics/maneuver.js';
import { vec, length } from '../src/physics/vectors.js';

const r = EARTH_RADIUS + 500000;
const v = Math.sqrt(EARTH_GM/r);
const period = 2*Math.PI*r/v;
const phase = 0.04;
const circular = a => ({dominantBody:'earth', position:vec(r*Math.cos(a),0,-r*Math.sin(a)),
  velocity:vec(-v*Math.sin(a),0,-v*Math.cos(a))});

test('equal circular orbits maintain their chord distance, with earliest CA at the observation epoch', () => {
  const ca = closestApproach(circular(0),circular(phase));
  assert.equal(ca.time,0);
  assert.ok(Math.abs(ca.distance-2*r*Math.sin(phase/2)) < 1e-6);
  assert.ok(Math.abs(ca.speed-2*v*Math.sin(phase/2)) < 1e-7);
  assert.equal(ca.inclination,0);
});

test('one shorter phasing revolution meets the target at the future burn point', () => {
  const delay = 745;
  const node = placeNode({...circular(0),time:0},delay);
  const duration = period*(1-phase/(2*Math.PI));
  const a = Math.cbrt(EARTH_GM*(duration/(2*Math.PI))**2);
  const dv = Math.sqrt(EARTH_GM*(2/r-1/a))-v;
  const predict = offset => closestApproach(editNode(node,{axis:'prograde',value:dv+offset}).postBurn,circular(phase),delay);
  const ca = predict(0);
  assert.ok(ca.distance < 0.001);
  assert.ok(Math.abs(ca.time-delay-duration) < 1e-4);
  assert.ok(Math.abs(ca.speed-Math.abs(dv)) < 1e-5);
  assert.ok(predict(0.1).distance > ca.distance);
});

test('station toggle, peer selection and manual velocity reference survive fixed steps and rails', () => {
  const sim = createSimulation(true);
  sim.targets.toggleStation();
  let s = sim.snapshot();
  assert.ok(Math.abs(length(s.station.position)-r)<1e-8);
  assert.equal(s.telemetry.velocityMode,'orbit');
  const peer = {...circular(0),peerId:'p',soi:'earth'};
  peer.position.x += 24999;
  peer.velocity.y = 3;
  sim.targets.trackPeers(() => peer);
  s = sim.snapshot();
  assert.equal(s.telemetry.velocityMode,'target');
  assert.equal(s.targetRelative.velocity.y,-3);
  assert.equal(s.targetRelative.position.x,24999);
  sim.applyCommands({velocityMode:'surface'});
  sim.step();
  assert.equal(sim.snapshot().telemetry.velocityMode,'surface');
  sim.targets.trackPeers(null);
  sim.advanceRails(140);
  s = sim.snapshot();
  assert.ok(Math.abs(length(s.station.position)-r)<1e-8);
  assert.equal(s.target,s.station);
  sim.targets.toggleStation();
  assert.equal(sim.snapshot().targetRelative,null);
});

test('retrograde steers away from relative velocity and damps safely at negligible speed', () => {
  const state = createState(true);
  Object.assign(state,{attitude:{x:0,y:0,z:0,w:1},velocityMode:'target',sasMode:'retrograde',
    targetRelative:{velocity:vec(1,0,0)}});
  // Rotating +Y toward -X requires positive rotation about the inertial Z axis.
  assert.ok(steeringRate(state,{},1/60,[]).z > 0);
  state.targetRelative.velocity = vec(1e-12,0,0);
  assert.equal(length(steeringRate(state,{},1/60,[])),0);
});

test('mutual inclination uses oriented angular momentum', () => {
  const target = circular(phase);
  const craft = circular(0);
  craft.velocity = vec(0,v/2,-v*Math.sqrt(3)/2);
  assert.ok(Math.abs(closestApproach(craft,target).inclination-30)<1e-8);
});
test('map overlay pairs both pins and refreshes the readout immediately on a node edit', async t => {
  const {createApproachOverlay} = await import('../src/ui/approachOverlay.js');
  const elements = new Map();
  const document = globalThis.document;
  globalThis.document = {getElementById(id) { elements.set(id,{}); return elements.get(id); }};
  t.after(() => { if (document) globalThis.document = document; else delete globalThis.document; });
  const draw = createApproachOverlay();
  const relative = circular(0);
  const target = {...circular(phase),soi:'earth',peerId:'test'};
  const s = {relative,target,time:0};
  const pin = (el,position) => { el.position = position; };
  const map = {center:vec()};
  draw(s,map,pin);
  const data = elements.get('ca-data');
  assert.match(data.textContent,/CA: 274\.82 km/);
  const node = placeNode({...relative,time:0},60);
  s.maneuver = editNode(node,{axis:'prograde',value:-10});
  draw(s,map,pin);
  assert.doesNotMatch(data.textContent,/CA: 274\.82 km/);
  assert.ok(elements.get('ca-craft').position && elements.get('ca-target').position);
  s.target = null;
  draw(s,map,pin);
  assert.ok(data.hidden);
  assert.equal(elements.get('ca-target').position,null);
});

test('Rendezvous quick-test scenario places craft ~30 m from target in 500 km orbit with matched velocity', () => {
  const sim = createSimulation('rendezvous');
  const s = sim.snapshot();
  assert.ok(s.target, 'expected active target');
  assert.equal(s.target, s.station);
  assert.equal(s.telemetry.velocityMode, 'target');
  assert.ok(Math.abs(s.telemetry.altitude - 500_000) < 10, `expected 500 km orbit, got ${s.telemetry.altitude}`);
  assert.ok(s.targetRelative.distance >= 25 && s.targetRelative.distance <= 35,
    `expected ~30 m distance, got ${s.targetRelative.distance}`);
  assert.ok(length(s.targetRelative.velocity) < 0.2,
    `expected near-zero relative speed, got ${length(s.targetRelative.velocity)}`);

  const peer = { ...circular(0.2), peerId: 'peer-1', callsign: 'Peer 1', soi: 'earth', landed: false };
  sim.targets.trackPeers(() => peer);
  sim.setupRendezvous(peer);
  const mp = sim.snapshot();
  assert.equal(mp.target.peerId, 'peer-1');
  assert.equal(mp.telemetry.velocityMode, 'target');
  assert.ok(mp.targetRelative.distance >= 29 && mp.targetRelative.distance <= 31);
  assert.ok(length(mp.targetRelative.velocity) < 1e-6);
});
