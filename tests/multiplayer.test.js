import test from 'node:test';
import assert from 'node:assert/strict';
import { createMultiplayer } from '../src/net/multiplayer.js';
import { blueprint, decodeState, encodeState, revision, validParts } from '../src/net/protocol.js';
import { synced, interpolate, syncForward } from '../src/net/subspace.js';
import { normalizeRoom, openTransport } from '../src/net/transport.js';
import { createSimulation } from '../src/physics/simulation.js';
import { presets } from '../src/rocket/builder.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { Scene } from 'three';
import { createRemoteCrafts } from '../src/render/remoteCrafts.js';
import { ATMOSPHERE_TOP } from '../src/physics/constants.js';

function stubWebRtc(t) {
  const original = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class {};
  t.after(() => {
    if (original) globalThis.RTCPeerConnection = original;
    else delete globalThis.RTCPeerConnection;
  });
}

test('online rooms use curated Nostr relays and fetched ICE servers', async t => {
  stubWebRtc(t);
  const {mock} = t;
  const turnApiUrl = 'https://turn.example.test/ice';
  const iceServers = [{urls: 'stun:stun.example.test'}, {
    urls: ['turn:turn.example.test?transport=udp', 'turns:turn.example.test?transport=tcp'],
    username: 'pilot', credential: 'temporary-token',
  }];
  const request = mock.method(globalThis, 'fetch', async () => ({ok: true, json: async () => ({iceServers})}));
  let roomError;
  const joinRoom = mock.fn(() => ({
    onError(handler) { roomError = handler; },
    makeAction: () => ({onMessage() {}}),
    getSelf: async () => ({peerId: 'pilot'}),
    onPeerLeave() {},
    onPeerJoin() {},
  }));
  const transport = await openTransport('online', 'orb', {turnApiUrl, loadTrystero: async () => ({joinRoom})});
  const [config, code] = joinRoom.mock.calls[0].arguments;
  assert.equal(code, 'ORB');
  assert.deepEqual(config.relayConfig.urls, [
    'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.snort.social',
  ]);
  assert.ok(config.relayConfig.urls.every(url => new URL(url).hostname !== 'nostr-pub.wellorder.net'));
  assert.equal(config.rtcConfig, undefined);
  assert.deepEqual(config.turnConfig, [{
    ...iceServers[1], urls: [...iceServers[1].urls].reverse(),
  }]);
  assert.equal(request.mock.calls[0].arguments[0], turnApiUrl);
  const error = mock.fn();
  transport.start({error});
  roomError({code: 'peer-connect-failed'});
  assert.match(error.mock.calls[0].arguments[0], /Could not connect to a peer/);
});

test('Metered raw TURN credentials reach joinRoom after the full JSON body loads', async t => {
  stubWebRtc(t);
  const iceServers = [
    {urls: 'stun:stun.relay.metered.ca:80'},
    {urls: 'turn:global.relay.metered.ca:80', username: 'u', credential: 'p'},
    {urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'u', credential: 'p'},
  ];
  const body = Promise.withResolvers();
  const json = t.mock.fn(() => body.promise);
  t.mock.method(globalThis, 'fetch', async () => ({ok: true, json}));
  const joinRoom = t.mock.fn(() => ({
    onError() {}, makeAction() {}, getSelf: async () => ({peerId: 'pilot'}),
    onPeerJoin() {}, onPeerLeave() {}, leave() {},
  }));
  const joining = openTransport('online', 'orb', {
    turnApiUrl: 'https://turn.example.test/ice', loadTrystero: async () => ({joinRoom}),
  });
  await Promise.resolve();
  assert.equal(json.mock.callCount(), 1);
  assert.equal(joinRoom.mock.callCount(), 0);
  body.resolve(iceServers);
  const transport = await joining;
  const [config] = joinRoom.mock.calls[0].arguments;
  assert.deepEqual(config.turnConfig, [iceServers[2], iceServers[1]].map(server => ({
    ...server, urls: [server.urls],
  })));
  assert.equal(transport.turnActive, true);
  assert.equal(transport.turnServerCount, 2);
});

test('online rooms retain default STUN when the TURN response times out', async t => {
  stubWebRtc(t);
  const {mock} = t;
  mock.timers.enable({apis: ['setTimeout']});
  const request = mock.method(globalThis, 'fetch', async (_url, {signal}) => ({
    ok: true,
    json: () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    }),
  }));
  const joinRoom = mock.fn(() => ({onError() {}, makeAction() {}, getSelf: async () => ({peerId: 'pilot'})}));
  const joining = openTransport('online', 'orb', {
    turnApiUrl: 'https://turn.example.test/ice', loadTrystero: async () => ({joinRoom}),
  });
  await Promise.resolve();
  const signal = request.mock.calls[0].arguments[1].signal;
  mock.timers.tick(5999);
  assert.equal(signal.aborted, false);
  assert.equal(joinRoom.mock.callCount(), 0);
  mock.timers.tick(1);
  const transport = await joining;
  assert.equal(signal.aborted, true);
  assert.equal(joinRoom.mock.calls[0].arguments[0].rtcConfig, undefined);
  assert.equal(joinRoom.mock.calls[0].arguments[0].turnConfig, undefined);
  assert.equal(transport.turnActive, false);
  assert.equal(transport.turnServerCount, 0);
});

function network() {
  const rooms = new Map(), queue = [], sent = [];
  function transport(code, id) {
    code = normalizeRoom(code);
    if (!rooms.has(code)) rooms.set(code, new Map());
    const room = rooms.get(code);
    return {
      id,
      start(handler) {
        for (const [peer,h] of room) { h.join(id); handler.join(peer); }
        room.set(id, handler);
      },
      send(data, target) {
        sent.push({data, target, id});
        queue.push(() => {
          for (const [peer,h] of room) if (peer !== id && (!target || peer === target)) h.message(structuredClone(data), id);
        });
      },
      close() { room.delete(id); for (const h of room.values()) h.leave(id); },
    };
  }
  return {transport, sent, flush() { while (queue.length) queue.shift()(); }};
}
const newSim = () => createSimulation(false, compileCraft(presets[1].craft));
const craftPackets = net => net.sent.filter(({data}) => data.parts);

test('room discovery, late join, bandwidth cadence, stage and relaunch blueprints', () => {
  const net = network(), a = createMultiplayer(), b = createMultiplayer(), outsider = createMultiplayer();
  const sim = newSim();
  a.connect(net.transport('orbit-4821','A'));
  a.update(sim.snapshot(), 1, 0);
  net.flush();
  outsider.connect(net.transport('ORBIT-1234','C'));
  b.connect(net.transport('ORBIT-4821','B'));
  net.flush();
  assert.equal(outsider.count, 0);
  assert.equal(a.count, 1);
  const initial = b.roster(0)[0];
  assert.equal(initial.parts.length, blueprint(sim.snapshot()).length);
  assert.equal(craftPackets(net).at(-1).target, 'B');
  const before = net.sent.length;
  for (let i=1;i<=60;i++) a.update(sim.snapshot(), 1, i*1000/60);
  assert.equal(net.sent.length-before, 15);
  assert.equal(craftPackets(net).length, 2);
  let count = initial.parts.length;
  for (let i=0; i<12 && count === initial.parts.length; i++) {
    sim.applyCommands({stage:true});
    a.update(sim.snapshot(), 1, 1200+i);
    net.flush();
    count = b.roster(0)[0].parts.length;
  }
  assert.ok(count < initial.parts.length);
  a.idle(); net.flush();
  assert.ok(b.roster(0)[0].idle);
  a.update(newSim().snapshot(), 1, 2000); net.flush();
  assert.equal(b.roster(0)[0].craftRevision, initial.craftRevision);
  a.disconnect();
  assert.equal(b.count, 0);
});

test('little-endian double packet and velocity-assisted lunar rendezvous', () => {
  const s = createSimulation('lunar-orbit').snapshot();
  const bytes = encodeState(s, 'id', 'Luna', 'craft', 1);
  const p = decodeState(bytes, 'id');
  assert.ok(bytes.length < 200);
  assert.deepEqual(p.position, s.position);
  assert.deepEqual(p.velocity, s.velocity);
  assert.deepEqual(p.attitude, s.attitude);
  assert.equal(p.soi, 'moon');
  assert.equal(decodeState(bytes, 'imposter'), undefined);
  assert.equal(decodeState(bytes.subarray(0, 14), 'id'), undefined);
  const a = {...p, simTime:10, position:{x:384400000.0001,y:0,z:0}, velocity:{x:0.25,y:0,z:0}};
  const b = {...a, simTime:11, position:{...a.position,x:a.position.x+0.5}, velocity:{...a.velocity,x:0.75}};
  const middle = interpolate(a,b,10.5);
  assert.equal(middle.position.x, a.position.x+0.1875);
  assert.equal(middle.velocity.x, 0.5);
  assert.equal(interpolate(a,b,11.1).position.x, b.position.x+0.0775);
  assert.ok(validParts(blueprint(s)));
  assert.ok(!validParts([{key:'bad'}]));
  assert.equal(revision(blueprint(s)), revision(JSON.parse(JSON.stringify(blueprint(s)))));
});

test('subspaces are independent and forward sync uses the local orbit', () => {
  const a = createMultiplayer(), b = createMultiplayer(), net = network();
  const leader = createSimulation(true), follower = createSimulation(true);
  a.connect(net.transport('ORB','a')); b.connect(net.transport('ORB','b'));
  leader.advanceRails(862);
  a.update(leader.snapshot(), 1000, 0); net.flush();
  assert.equal(follower.snapshot().time, 0);
  assert.equal(b.roster(0)[0].offset, 862);
  assert.equal(b.sync('a',follower), '');
  assert.equal(follower.snapshot().time, 862);
  assert.deepEqual(follower.snapshot().position,leader.snapshot().position);
  assert.ok(synced(862,864.5) && synced(862,859.5));
  assert.ok(!synced(862,864.501));
  follower.advanceRails(30);
  const before = follower.snapshot();
  assert.match(b.sync('a',follower), /forward/);
  assert.deepEqual(follower.snapshot().position, before.position);
  assert.equal(follower.snapshot().time, before.time);
  const pad = newSim(), start = pad.snapshot();
  assert.equal(syncForward(pad, 862), '');
  assert.notDeepEqual(pad.snapshot().position, start.position);
  assert.equal(pad.snapshot().time, 862);
});

test('rendezvous target uses live ECI state and expires on loss of sync or connection', () => {
  const a = createMultiplayer(), b = createMultiplayer(), net = network(), sim = createSimulation(true);
  a.connect(net.transport('ORB','a')); b.connect(net.transport('ORB','b'));
  a.update(sim.snapshot(),1,0); net.flush();
  b.target('a',10);
  assert.equal(b.targetId,null);
  b.target('a',0);
  assert.equal(b.targetId,'a');
  sim.advanceRails(1);
  const current = sim.snapshot();
  a.update(current,1,1000); net.flush();
  const target = b.roster(1).find(p => p.peerId === b.targetId);
  assert.deepEqual(target.position,current.position);
  assert.deepEqual(target.velocity,current.velocity);
  b.roster(5);
  assert.equal(b.targetId,null);
  b.target('a',1);
  a.disconnect();
  assert.equal(b.targetId,null);
  assert.equal(b.roster(1).length,0);
});

test('sync cannot skip entry or move a powered craft onto rails', () => {
  const sim = createSimulation(true);
  sim.applyCommands({throttle:1});
  assert.match(syncForward(sim, 3600), /unpowered/);
  assert.equal(sim.snapshot().time,0);
  sim.applyCommands({throttle:0});
  sim.mutateState(s => { s.velocity.z *= 0.8; });
  assert.match(syncForward(sim, 3600), /flight event/);
  assert.ok(sim.snapshot().time < 3600);
  assert.ok(Math.abs(sim.snapshot().telemetry.altitude - ATMOSPHERE_TOP) < 1e-5);
});

test('remote hull, map track, photo mode and cleanup share the active floating origin', () => {
  const scene = new Scene(), labels = new Set();
  const layer = {append: tag => labels.add(tag), ownerDocument: {
    createElement: () => ({style:{}, classList:{toggle(){}}, remove() { labels.delete(this); }}),
  }};
  const draw = createRemoteCrafts(scene, layer);
  const s = createSimulation('lunar-orbit').snapshot();
  const parts = blueprint(s);
  const peer = {...decodeState(encodeState(s,'peer','Pilot',revision(parts),1),'peer'), parts, synced:true};
  peer.position.x += 0.125;
  const project = () => ({x:50,y:50});
  draw([peer], s, s.position, false, project, false);
  const [root, line] = scene.children, [tag] = labels;
  assert.equal(root.position.x, 0.125);
  assert.equal(root.children[0].children.filter(p => p.name).length, parts.length);
  assert.match(tag.textContent,/Pilot/);
  draw([peer], s, s.position, true, project, true);
  assert.ok(line.visible && tag.hidden && !root.visible);
  assert.ok(line.geometry.getAttribute('position').array.every(Number.isFinite));
  draw([{...peer,synced:false}], s, s.position, false, project, false);
  assert.equal(scene.children.length,0);
  assert.equal(labels.size,0);
});
