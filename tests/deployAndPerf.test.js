import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { PerspectiveCamera, Scene } from 'three';
import { textureUrl } from '../src/render/planetaryTextures.js';
import { createLaunchpad } from '../src/render/launchpad.js';
import { createCryoEffect } from '../src/render/cryoEffect.js';
import { createProjection } from '../src/render/projection.js';
import { createRemoteCrafts } from '../src/render/remoteCrafts.js';
import { createStackView, disposeRocket, highlightStack } from '../src/render/rocketView.js';
import { craftModel } from '../src/vab/model.js';
import { createMultiplayer } from '../src/net/multiplayer.js';
import { PEER_TIMEOUT_MS } from '../src/net/subspace.js';
import { blueprint, decodeState, encodeState, revision } from '../src/net/protocol.js';
import { createSimulation } from '../src/physics/simulation.js';

test('public assets resolve at the root and under the Pages repository path', () => {
  for (const file of readdirSync('src', {recursive:true, withFileTypes:true})) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    const source = readFileSync(path, 'utf8');
    assert.doesNotMatch(source, /(?:["'`(=]|^)[ \t]*\/assets\//m, path);
    if (/["'\x60](?:\.\/)?assets\//.test(source)) assert.match(source, /import\.meta\.env\??\.BASE_URL/, path);
  }
  for (const prefix of ['/', '/earth-ksp/']) {
    for (const name of readdirSync('public/assets/textures')) {
      const url = new URL(textureUrl(name), 'https://example.test' + prefix);
      assert.equal(url.pathname, prefix + 'assets/textures/' + name);
    }
  }
});

test('production entry and module preloads keep the WebRTC relay behind a dynamic import', async () => {
  const {output} = await build({logLevel:'silent', build:{write:false}});
  const chunks = output.filter(file => file.type === 'chunk');
  const network = chunks.find(chunk => Object.keys(chunk.modules).some(id => /[\\/]trystero[\\/]/.test(id)));
  assert.ok(network);
  const eager = new Set();
  function visit(chunk) {
    if (eager.has(chunk)) return;
    eager.add(chunk);
    for (const name of chunk.imports) visit(chunks.find(c => c.fileName === name));
  }
  visit(chunks.find(chunk => chunk.isEntry));
  assert.ok(!eager.has(network));
  assert.ok([...eager].some(chunk => chunk.dynamicImports.includes(network.fileName)));
  const html = output.find(file => file.fileName === 'index.html').source;
  assert.ok(!html.includes(network.fileName));
  for (const chunk of chunks) assert.ok(Buffer.byteLength(chunk.code) < 500_000, chunk.fileName);
  for (const [, asset] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (asset.startsWith('data:')) continue;
    assert.ok(asset.startsWith('./'), asset);
    assert.ok(output.some(file => file.fileName === asset.slice(2)), asset);
  }
});

const s = createSimulation(true).snapshot();
const parts = blueprint(s);
const id = 'peer';
const craftRevision = revision(parts);
const packet = encodeState(s, id, 'Pilot', craftRevision, 1);
const peer = {...decodeState(packet, id), parts, synced:true};

test('background packet gaps extrapolate in ECI and expire by wall clock', () => {
  let now = 0, handlers;
  const mp = createMultiplayer(() => now);
  mp.connect({start(h) { handlers = h; }, close() {}});
  handlers.join(id);
  handlers.message({parts, revision:craftRevision}, id);
  handlers.message(packet, id);
  mp.target(id, s.time);
  assert.ok(PEER_TIMEOUT_MS >= 10_000);
  now = 9000;
  const [projected] = mp.roster(s.time + 9);
  assert.ok(projected.synced);
  assert.equal(mp.targetId, id);
  for (const axis of ['x','y','z']) {
    assert.equal(projected.position[axis], s.position[axis] + 9 * s.velocity[axis]);
  }
  assert.equal(mp.roster(s.time + 100)[0].synced, false);
  mp.target(id, s.time + 9);
  now = PEER_TIMEOUT_MS;
  assert.ok(mp.roster(s.time)[0].idle);
  assert.equal(mp.targetId, null);
  handlers.message(packet, id);
  assert.equal(mp.roster(s.time)[0].parts, parts);
  handlers.leave(id);
  assert.deepEqual(mp.roster(s.time), []);
});

function disposalCounts(resources) {
  const counts = new Map();
  for (const resource of new Set(resources)) {
    counts.set(resource, 0);
    resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1));
  }
  return expected => {
    assert.ok(counts.size > 0);
    for (const count of counts.values()) assert.equal(count, expected);
  };
}

test('100 km callsign survives projection and peer resources are released on replacement and disconnect', () => {
  const camera = new PerspectiveCamera(47, 1, 0.15, 5.1e9);
  camera.updateMatrixWorld();
  const project = createProjection(camera);
  const scene = new Scene(), labels = new Set();
  const layer = {append(label) { labels.add(label); }, ownerDocument:{
    createElement: () => ({style:{}, classList:{toggle(){}}, remove() { labels.delete(this); }}),
  }};
  const draw = createRemoteCrafts(scene, layer);
  const distant = {...peer, position:{...s.position, z:s.position.z - 100_000}};
  function renderPeers(peers) { draw(peers, s, s.position, false, project, false); }
  function owned() {
    const resources = [];
    scene.traverse(mesh => {
      if (mesh.geometry) resources.push(mesh.geometry);
      if (mesh.material?.isMeshBasicMaterial || mesh.isLine) resources.push(mesh.material);
    });
    return disposalCounts(resources);
  }
  renderPeers([distant]);
  const [tag] = labels;
  assert.equal(tag.hidden, false);
  assert.match(tag.textContent, /Pilot.*100\.0 km/);
  assert.equal(parseFloat(tag.style.left), 50);
  assert.equal(parseFloat(tag.style.top), 50);
  const first = owned();
  renderPeers([{...distant, craftRevision:'replacement'}]);
  first(1);
  assert.ok(!labels.has(tag));
  const second = owned();
  renderPeers([]);
  second(1);
  assert.equal(scene.children.length, 0);
  assert.equal(labels.size, 0);
});

test('VAB rebuild and flight reload dispose private hulls and highlights while preserving shared finishes', () => {
  const keys = new Set(parts.map(p => p.key));
  for (const vab of [true, false]) {
    const model = vab ? craftModel(s.vehicle) : createStackView(s.vehicle);
    const geometry = [], original = [], tinted = [];
    model.group.traverse(mesh => {
      if (mesh.isMesh) { geometry.push(mesh.geometry); original.push(mesh.material); }
    });
    if (vab) model.highlight(null, null, keys);
    else highlightStack(model.group, keys);
    model.group.traverse(mesh => { if (mesh.isMesh) tinted.push(mesh.material); });
    const hulls = disposalCounts(geometry), shared = disposalCounts(original), clones = disposalCounts(tinted);
    if (vab) model.dispose();
    else disposeRocket(model.group);
    hulls(1);
    shared(0);
    clones(1);
  }
});

test('launch complex and cryo pools cull at altitude and from a distant free camera', () => {
  const pad = createLaunchpad(), cryo = createCryoEffect();
  const s = createSimulation(false).snapshot();
  const eye = {x:0, y:0, z:20};
  for (let i = 0; i < 30; i++) {
    s.time += 1/60;
    cryo.update(s, s.position, eye);
  }
  assert.ok(cryo.group.visible);
  function assertCulled() {
    assert.equal(cryo.group.visible, false);
    assert.ok(cryo.group.children.every(mesh => mesh.count === 0));
    assert.equal(pad.group.visible, false);
    assert.equal(pad.plumeLight.visible, false);
  }
  const distant = {...s.position, x:s.position.x + 40_000};
  cryo.update(s, distant, eye);
  pad.update(distant, s.time, undefined, {altitude:0, cameraPosition:distant});
  assertCulled();
  s.telemetry.altitude = 35_001;
  cryo.update(s, s.position, eye);
  pad.update(s.position, s.time, undefined, {altitude:s.telemetry.altitude});
  assertCulled();
  pad.dispose();
  cryo.dispose();
});
