import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Scene, Vector3 } from 'three';
import { build } from 'vite';
import { createGraphicsSettings, GRAPHICS_KEY, MOBILE_LAYOUT, presets } from '../src/render/graphicsSettings.js';
import { createEarth } from '../src/render/earth.js';
import { createCryoEffect } from '../src/render/cryoEffect.js';
import { createPlumeEffect } from '../src/render/plumeEffect.js';
import { createSimulation } from '../src/physics/simulation.js';
import { orbitGestures } from '../src/render/orbitGestures.js';
import { createRightDrawers } from '../src/ui/rightDrawers.js';
import { createControls } from '../src/ui/controls.js';
import { createMobileControls } from '../src/ui/mobileControls.js';
import { bindInstallPrompt, launchFullscreen } from '../src/ui/mobileLauncher.js';

function device(width, coarse, storage) {
  return { devicePixelRatio: 3, innerWidth: width, localStorage: storage, matchMedia(query) {
    assert.match(query, /\(pointer: coarse\)/);
    assert.match(query, /\(max-width: 920px\)/);
    return { matches: coarse || width <= 920 };
  } };
}

test('device defaults, live preset caps and feature budgets', () => {
  assert.equal(createGraphicsSettings().id, 'default');
  assert.equal(createGraphicsSettings(device(1200, false)).id, 'default');
  assert.equal(createGraphicsSettings(device(1200, true)).id, 'low');
  assert.equal(createGraphicsSettings(device(800, false)).id, 'low');
  const env = device(844, true);
  const settings = createGraphicsSettings(env);
  const updates = [];
  const remove = settings.subscribe(q => updates.push(q));
  for (const [id, ...expected] of [
    ['very-low', 0.75, false, false, 0, 0, 0, 1, 4],
    ['low', 0.85, false, false, 0, 0.2, 0, 2, 6],
    ['medium', 1.25, true, true, 0.5, 0.5, 0.5, 3, 8],
    ['default', 2, true, true, 1, 1, 1, 3, 12],
  ]) {
    settings.select(id);
    const q = settings.quality;
    assert.deepEqual([settings.pixelRatio, q.shadows, q.clouds, q.scatter, q.vapour, q.ice,
      q.plumeLayers, q.atmosphereSteps], expected);
    assert.equal(updates.at(-1), q);
  }
  remove();
  settings.select('low');
  assert.equal(updates.length, 4);
  env.devicePixelRatio = 0.8;
  assert.equal(settings.pixelRatio, 0.8);
});

test('graphics choice survives reload, invalid data and denied storage', () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) };
  const env = device(500, true, storage);
  const first = createGraphicsSettings(env);
  assert.equal(entries.get(GRAPHICS_KEY), 'low');
  first.select('default');
  assert.equal(entries.get(GRAPHICS_KEY), 'default');
  assert.equal(createGraphicsSettings(env).id, 'default');
  entries.set(GRAPHICS_KEY, '__proto__');
  const settings = createGraphicsSettings(env);
  settings.select('constructor');
  assert.equal(settings.id, 'low');
  Object.defineProperty(env, 'localStorage', { get() { throw Error('Access denied'); } });
  const session = createGraphicsSettings(env);
  session.select('medium');
  assert.equal(session.id, 'medium');
});

test('Earth switches cloud resources, scatter, atmospheric samples and contact shadows live', () => {
  const scene = new Scene();
  const sun = new Vector3(1, 0, 0);
  const eye = createSimulation(false).snapshot().position;
  const earth = createEarth(scene, sun, presets.low);
  const clouds = () => scene.children.find(mesh => mesh.material?.uniforms?.uCloudMap);
  assert.equal(clouds(), undefined);
  assert.equal(scene.getObjectByName('Coastal scrub'), undefined);
  earth.setQuality(presets.default);
  earth(eye, eye, 0, sun);
  const tile = scene.children.find(mesh => mesh.material?.uniforms?.uShadowParams);
  const sky = scene.children.find(mesh => mesh.material?.uniforms?.uCAtmo && mesh.renderOrder === 3);
  assert.ok(tile.material.uniforms.uShadowParams.value.z > 0);
  const scrub = scene.getObjectByName('Coastal scrub');
  const full = scrub.count;
  const cloud = clouds();
  let disposed = 0;
  for (const resource of [cloud.geometry, cloud.material, cloud.material.uniforms.uCloudMap.value]) {
    resource.addEventListener('dispose', () => disposed++);
  }
  earth.setQuality(presets.medium);
  assert.equal(clouds(), cloud);
  assert.equal(scrub.count, full / 2);
  assert.equal(sky.material.defines.ATMOSPHERE_STEPS, 8);
  earth.setQuality(presets['very-low']);
  earth(eye, eye, 0, sun);
  assert.equal(tile.material.uniforms.uShadowParams.value.z, 0);
  assert.equal(sky.material.defines.ATMOSPHERE_STEPS, 4);
  assert.equal(clouds(), undefined);
  assert.equal(scrub.visible, false);
  assert.equal(disposed, 3);
  earth.setQuality(presets.default);
  assert.equal(scrub.count, full);
  assert.notEqual(clouds(), cloud);
  earth.dispose();
  assert.equal(scene.children.length, 0);
});

test('low cryo emits only mist, and plume layer changes reuse the moving jet', () => {
  const state = createSimulation(false).snapshot();
  const cryo = createCryoEffect();
  const plume = createPlumeEffect();
  const [mist, ice] = cryo.group.children;
  const part = state.vehicle.flatMap(stage => stage.nodes).find(p => p.type === 'engine');
  state.engines = [{ part, thrust: part.thrust }];
  state.throttle = 1;
  for (const q of [presets.low, presets['very-low'], presets.medium, presets.default]) {
    cryo.setQuality(q);
    for (let i = 0; i < 30; i++) { state.time += 1 / 60; cryo.update(state); }
    assert.equal(ice.count > 0, q.ice > 0);
    assert.equal(mist.count > 0, q.vapour > 0);
    plume.setLayers(q.plumeLayers);
    plume.update(state);
    assert.equal(plume.group.children.length, 1);
    assert.equal(plume.group.children[0].children.filter(m => m.visible).length, q.plumeLayers);
  }
  cryo.dispose();
  plume.dispose();
});

test('mobile drawers replace each other and restore staging on close and resize', () => {
  let resize, staging;
  const media = { matches: true, addEventListener(_, fn) { resize = fn; } };
  const register = createRightDrawers(media, open => { staging = !open; });
  const visible = new Set();
  const drawer = name => register(name, open => open ? visible.add(name) : visible.delete(name));
  const mp = drawer('MP'), settings = drawer('Settings'), dev = drawer('DEV');
  for (const [toggle, name] of [[mp,'MP'], [settings,'Settings'], [dev,'DEV'], [mp,'MP']]) {
    toggle(true);
    assert.deepEqual([...visible], [name]);
    assert.equal(staging, false);
  }
  mp(false);
  assert.equal(staging, true);
  media.matches = false;
  resize();
  mp(true); dev(true);
  assert.equal(staging, true);
  assert.equal(visible.size, 2);
  media.matches = true;
  resize();
  assert.deepEqual([...visible], ['DEV']);
  dev(false);
  assert.equal(staging, true);
});

test('touch widgets submit flight commands and release axes on cancellation', t => {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, { style: { setProperty() {}, removeProperty() {} },
      append() {}, setAttribute() {}, classList: { remove() {}, contains: () => false }, querySelector: el });
    return elements.get(id);
  };
  const win = { addEventListener() {} };
  const doc = { getElementById: el, addEventListener() {} };
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  Object.assign(globalThis, { window: win, document: doc });
  t.after(() => Object.assign(globalThis, { window: previousWindow, document: previousDocument }));
  el('mobile-telemetry').querySelectorAll = () => Array.from({length:4}, () => ({}));
  let locked = true, builder = false, hidden = false;
  const actions = { inBuilder: () => builder, isHudHidden: () => hidden, isFreeCam: () => false,
    isVehicleLost: () => false, isStageLocked: () => locked };
  const controls = createControls(actions);
  createMobileControls({ matches: true, addEventListener() {} }, controls, actions);
  const stick = el('touch-stick');
  stick.getBoundingClientRect = () => ({ width: 100, height: 100, left: 0, top: 0 });
  stick.setPointerCapture = () => {};
  stick.onpointerdown({ pointerId: 1, clientX: 25, clientY: 25, button: 0 });
  assert.deepEqual(controls.read().axes, { pitch: 0.5, yaw: 0.5, roll: 0, throttleAxis: 0 });
  stick.onpointermove({ pointerId: 1, clientX: 200, clientY: 50 });
  assert.equal(controls.read().axes.yaw, -1);
  stick.onpointercancel({ pointerId: 1 });
  assert.equal(controls.read().axes.yaw, 0);
  el('touch-throttle').valueAsNumber = 53;
  el('touch-throttle').oninput();
  assert.equal(controls.read().commands.throttle, 0.53);
  el('touch-max').onclick();
  assert.equal(controls.read().commands.throttle, 1);
  el('touch-cut').onclick();
  assert.equal(controls.read().commands.throttle, 0);
  el('touch-stage').onclick();
  assert.deepEqual(controls.read().commands, {});
  locked = false;
  el('touch-stage').onclick();
  assert.deepEqual(controls.read().commands, { stage: true });
  el('touch-stage').onclick();
  assert.deepEqual(controls.read().commands, {});
  controls.requestStage();
  locked = true;
  assert.deepEqual(controls.read().commands, {});
  builder = true;
  el('touch-max').onclick();
  builder = false; hidden = true;
  el('touch-max').onclick();
  assert.deepEqual(controls.read().commands, {});
});

test('pinching zooms without rotating and the remaining finger continues dragging', () => {
  const events = {}, turns = [], zooms = [];
  orbitGestures({ addEventListener(type, fn) { events[type] = fn; } }, () => false,
    (...delta) => turns.push(delta), factor => zooms.push(factor));
  const touch = (type, id, x) => events[type]({ pointerId:id, pointerType:'touch', clientX:x, clientY:0 });
  touch('pointerdown', 1, 0); touch('pointerdown', 2, 50);
  touch('pointermove', 2, 100);
  assert.deepEqual(zooms, [0.5]);
  assert.deepEqual(turns, []);
  touch('pointerup', 1, 0); touch('pointermove', 2, 101);
  assert.deepEqual(turns, [[0.006, 0]]);
});

test('fullscreen requests precede landscape lock and unsupported APIs fall back', async () => {
  const calls = [];
  const doc = { documentElement: { async requestFullscreen() { calls.push('full'); } } };
  const screen = { orientation: { async lock(dir) { calls.push(dir); throw Error('Locked by OS'); } } };
  assert.equal(await launchFullscreen(doc, screen), true);
  assert.deepEqual(calls, ['full', 'landscape']);
  assert.equal(await launchFullscreen({}, screen), false);
  assert.equal(await launchFullscreen(), false);
});

test('installation stays available in settings after the launcher closes and consumes each prompt once', async () => {
  const events = {};
  const media = { matches: false };
  const launcher = { hidden: true }, settings = { hidden: true };
  let prompts = 0, prevented = 0;
  const event = { preventDefault() { prevented++; }, async prompt() { prompts++; }, userChoice: Promise.resolve() };
  bindInstallPrompt({ addEventListener(type, handler) { events[type] = handler; } }, media, [launcher, settings]);
  events.beforeinstallprompt(event);
  assert.equal(prevented, 0);
  assert.ok(settings.hidden && launcher.hidden);
  media.matches = true;
  events.beforeinstallprompt(event);
  assert.equal(prevented, 1);
  assert.ok(!settings.hidden && !launcher.hidden);
  await settings.onclick();
  await launcher.onclick();
  assert.equal(prompts, 1);
  events.beforeinstallprompt(event);
  events.appinstalled();
  assert.ok(settings.hidden && launcher.hidden);
});

test('production manifest, icons and offline shell resolve at root and on Pages', async () => {
  const { output } = await build({ logLevel: 'silent', build: { write: false } });
  const asset = name => output.find(f => f.fileName === name).source;
  const html = asset('index.html');
  assert.match(html, /viewport-fit=cover/);
  const link = html.match(/rel="manifest" href="([^"]+)"/)[1];
  const manifest = JSON.parse(asset('manifest.webmanifest').toString());
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.orientation, 'landscape');
  const files = JSON.parse(asset('sw.js').match(/const files = (\[.*?\]);/)[1]);
  for (const base of ['https://example.test/', 'https://example.test/earth-ksp/']) {
    const url = new URL(link, base);
    assert.equal(url.href, base + 'manifest.webmanifest');
    for (const path of [manifest.start_url, manifest.id, manifest.scope]) assert.equal(new URL(path, url).href, base);
    for (const [i, size] of [192, 512].entries()) {
      const icon = manifest.icons[i];
      const png = readFileSync(new URL('../public/' + icon.src, import.meta.url));
      assert.equal(new URL(icon.src, url).href, base + icon.src.slice(2));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
      assert.equal(icon.sizes, size + 'x' + size);
    }
    assert.ok(files.includes('index.html'));
    assert.ok(!files.some(path => path.includes('/network-')));
    for (const path of files) {
      assert.equal(new URL(path, base).href, base + path);
      assert.ok(output.some(f => f.fileName === path) || existsSync('public/' + path), path);
    }
  }
  assert.ok(readFileSync('src/ui/mobile.css', 'utf8').includes('@media ' + MOBILE_LAYOUT));
});
