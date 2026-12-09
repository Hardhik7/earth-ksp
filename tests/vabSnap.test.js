import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Raycaster, Scene, Vector3 } from 'three';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/presets.js';
import { createVabEditor } from '../src/rocket/vabEditor.js';
import { palette } from '../src/ui/vabPanels.js';
import { createViewport } from '../src/vab/viewport.js';
import { bindGestures } from '../src/vab/gestures.js';
import { craftModel } from '../src/vab/model.js';
import { startPlacement } from '../src/vab/placement.js';
import { nearestNode, radialSurface, stackNodes, symmetryShortcut } from '../src/vab/snap.js';

const options = { symmetry: 2, crossfeed: true };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} differs from ${b}`);
const parts = vehicle => vehicle.flatMap(stage => stage.nodes);

test('stack handles cover both ends and every insertion index across stages, excluding branches', () => {
  const craft = compileCraft(presets[2].craft);
  const core = parts(craft).filter(p => !p.branch);
  const nodes = stackNodes(craft);
  assert.equal(nodes.length, core.length + 1);
  near(nodes[0].y, 0);
  let y = 0;
  for (const [i, part] of core.entries()) {
    y += part.height;
    assert.equal(nodes[i + 1].index, i + 1);
    near(nodes[i + 1].y, y);
  }
  assert.deepEqual(stackNodes(compileCraft({ core: [] })), [{ index: 0, y: 0 }]);
});

test('magnetic snapping picks the nearest projected joint and commits at precisely that slot', () => {
  for (const index of [0, 1, 2, 3]) {
    const editor = createVabEditor(presets[0]);
    const vehicle = compileCraft(editor.craft);
    const nodes = stackNodes(vehicle);
    const screen = nodes.map(n => ({ index: n.index, x: 96, y: 400 - n.y * 25 }));
    const pointer = { x: 103, y: screen[index].y + 5 };
    const snapped = nearestNode(pointer, screen);
    assert.equal(snapped.index, index);
    assert.equal(nearestNode({ ...pointer, x: 140 }, screen), null);
    startPlacement(editor, vehicle, 'shield').commit(nodes[snapped.index], options);
    const placed = parts(compileCraft(editor.craft))[index];
    assert.equal(placed.key, editor.selected.key);
    assert.equal(placed.id, 'shield');
    near(placed.y - placed.height / 2, nodes[index].y);
  }
});

function tankHit(vehicle, key, angle = 0.43) {
  const model = craftModel(vehicle);
  model.group.updateMatrixWorld(true);
  const tank = parts(vehicle).find(p => p.key === key);
  const outward = new Vector3(Math.cos(angle), 0, Math.sin(angle));
  const origin = outward.clone().multiplyScalar(16);
  origin.y = tank.y + 0.4;
  const hit = model.intersect(new Raycaster(origin, outward.negate()));
  model.dispose();
  assert.equal(hit.part.key, key);
  const target = radialSurface(hit.part, hit.point, hit.normal);
  near(target.offsetY, 0.4);
  near(target.angle, angle);
  assert.equal(target.parent, key);
  return target;
}

test('tank side hits use actual mesh radius and reject caps, out-of-height hits and branches', () => {
  const vehicle = compileCraft(presets[0].craft);
  const target = tankHit(vehicle, 'hopper');
  const tank = parts(vehicle)[1], side = { y: 0 };
  assert.ok(Math.abs(target.surfaceRadius - tank.diameter / 2) < 0.01);
  const point = { x: 1, y: tank.y, z: 0 };
  assert.equal(radialSurface(tank, point, { y: 1 }), null);
  assert.equal(radialSurface(tank, { ...point, y: 900 }, side), null);
  assert.equal(radialSurface({ ...tank, branch: 'mount-1-0' }, point, side), null);
  assert.equal(radialSurface(parts(vehicle)[0], point, side), null);
});

const geometry = p => [p.type, p.x, p.y, p.z, p.outward, p.height, p.diameter, p.reach];
for (const id of ['srb', 'liquid', 'radial_decoupler', 'fin', 'legs']) {
  test(id + ' symmetry ghosts match the dropped assembly at the hit height and angle', () => {
    for (const symmetry of [2, 4]) {
      const editor = createVabEditor(presets[1]);
      const vehicle = compileCraft(editor.craft);
      const target = tankHit(vehicle, 'upper');
      const settings = { ...options, symmetry };
      const held = startPlacement(editor, vehicle, id);
      const preview = held.radialPreview(target, settings);
      held.commit(target, settings);
      const placed = parts(compileCraft(editor.craft)).filter(p => p.branch);
      assert.deepEqual(placed.map(geometry), preview.map(geometry));
      const roots = placed.filter(p => p.parent === 'upper');
      assert.equal(roots.length, symmetry);
      if (id === 'radial_decoupler') assert.equal(placed.length, symmetry);
      const host = parts(vehicle).find(p => p.key === 'upper');
      for (const [i, root] of roots.entries()) {
        const angle = target.angle + i * 2 * Math.PI / symmetry;
        near(root.outward.x, Math.cos(angle));
        near(root.outward.z, Math.sin(angle));
        near(root.y, host.y + target.offsetY);
        const depth = root.type === 'radial_decoupler' ? 0.33 / 2 : 0;
        near(Math.hypot(root.x, root.z) - depth, target.surfaceRadius);
      }
    }
  });
}

test('X cycles the live radial ghost count and sidebar toggle together', () => {
  const editor = createVabEditor(presets[0]), vehicle = compileCraft(editor.craft);
  const held = startPlacement(editor, vehicle, 'fin'), hit = tankHit(vehicle, 'hopper');
  const settings = { ...options, category: 5 };
  for (const count of [4, 2]) {
    settings.symmetry = symmetryShortcut({ code: 'KeyX' }, settings.symmetry);
    assert.equal(held.radialPreview(hit, settings).length, count);
    assert.ok(palette(editor, settings, held).options.includes(`data-value="${count}" aria-pressed="true"`));
  }
  for (const event of [{ code: 'KeyX', repeat: true }, { code: 'KeyY' }, { code: 'KeyX', ctrlKey: true }]) {
    assert.equal(symmetryShortcut(event, 2), 2);
  }
  assert.equal(editor.craft.radial.length, 0);
});

test('pickup is reversible and preserves instance keys and attached radial sets on a move', () => {
  const editor = createVabEditor(presets[2]);
  const original = structuredClone(editor.craft), vehicle = compileCraft(editor.craft);
  const held = startPlacement(editor, vehicle, null, { moving: true });
  assert.ok(!parts(held.base).some(p => p.key === 'core' || p.branch));
  assert.equal(held.stackParts.length, 5);
  assert.deepEqual(editor.craft, original);
  held.commit(stackNodes(held.base).at(-1), options);
  assert.equal(editor.craft.core.at(-1).key, 'core');
  const [mount] = editor.craft.radial;
  assert.equal(mount.parent, 'core');
  assert.equal(mount.symmetry, 2);
  assert.deepEqual(mount.parts.map(p => p.id), ['srb']);
  assert.equal(parts(compileCraft(editor.craft)).filter(p => p.branch).length, 4);

  const move = startPlacement(editor, compileCraft(editor.craft), null, { moving: true, index: 0 });
  assert.ok(!parts(move.base).some(p => p.branch));
  const hit = tankHit(move.base, 'upper');
  move.commit(hit, { ...options, symmetry: 4 });
  assert.equal(editor.craft.radial.length, 1);
  assert.equal(editor.craft.radial[0].parent, 'upper');
  assert.equal(parts(compileCraft(editor.craft)).filter(p => p.type === 'srb').length, 4);
});

test('only clean clicks act, including when an orbit drag returns to its starting pixel', () => {
  const listeners = {}, actions = [];
  const canvas = { addEventListener(event, fn) { listeners[event] = fn; }, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) };
  bindGestures(canvas, { point() {}, draw() {}, orbit: () => actions.push('orbit'),
    click: () => actions.push('drop'), cancel: () => actions.push('cancel') });
  const send = (type, button, x) => listeners[type]({ button, clientX: x, clientY: 20, isPrimary: true, pointerId: 1 });
  for (const button of [0, 2]) {
    send('pointerdown', button, 10);
    send('pointermove', button, 15);
    send('pointerup', button, 10);
    assert.deepEqual(actions.splice(0), ['orbit', 'orbit']);
    send('pointerdown', button, 10);
    send('pointerup', button, 14);
    assert.deepEqual(actions.splice(0), [button === 0 ? 'drop' : 'cancel']);
    send('pointerdown', button, 10);
    listeners.pointercancel();
    send('pointerup', button, 10);
    assert.deepEqual(actions, []);
  }
});

test('viewport raycasts for hover, opens the chosen joint and clears ghosts and offsets on cancel', () => {
  const editor = createVabEditor(presets[0]);
  const vehicle = compileCraft(editor.craft), model = craftModel(vehicle);
  const scene = new Scene(), center = new Vector3(0, 4, 0);
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 4, 20);
  camera.lookAt(center);
  scene.add(model.group);
  const size = 600;
  const tip = { style: {}, offsetWidth: 100, offsetHeight: 20 };
  const canvas = { ownerDocument: { createElement: () => tip }, parentElement: { append() {} } };
  let chosen, dropped;
  const view = createViewport({ canvas, scene, camera, center,
    actions: { pick(p) { chosen = p; }, drop(hit) { dropped = hit; } } });
  view.setModel(model, vehicle);
  const update = () => view.refresh(size, size);
  function point(y) {
    const screen = new Vector3(0, y, 0).project(camera);
    view.point({ x: size / 2, y: (1 - screen.y) * size / 2 });
    update();
  }
  view.configure(null, options, null);
  update();
  point(3);
  view.click();
  assert.equal(chosen.key, 'hopper');
  assert.match(tip.textContent, /Small Kerolox Tank.*kg dry/);

  const held = startPlacement(editor, vehicle, 'methalox-small');
  view.configure(held, options, null);
  const joints = stackNodes(vehicle);
  point(joints[1].y);
  view.click();
  assert.equal(dropped.index, 1);
  const tank = model.group.getObjectByName('hopper');
  near(tank.position.y, chosen.y + held.height);
  // Reach the next handle in its displayed (raised) position. Repeated draws
  // and pointerup must keep selecting the joint the player actually saw.
  point(joints[2].y + held.height);
  update();
  view.click();
  assert.equal(dropped.index, 2);
  near(tank.position.y, chosen.y);

  dropped = undefined;
  view.point({ x: 0, y: 0 });
  update();
  view.click();
  assert.equal(dropped, undefined);
  view.configure(null, options, null);
  update();
  assert.ok(scene.children.every(g => g === model.group || !g.visible));
  model.dispose();
});

test('timed stack previews close smoothly and carry the visible lift into an instant drop', () => {
  const editor = createVabEditor(presets[0]);
  const vehicle = compileCraft(editor.craft);
  const held = startPlacement(editor, vehicle, 'methalox-small');
  const joint = stackNodes(vehicle)[1];
  const model = craftModel(vehicle);
  const tank = model.group.getObjectByName('hopper');
  const originalY = tank.position.y;

  model.openSlot(joint.index, held.height, 0);
  model.advance(120);
  near(tank.position.y, originalY + held.height * 0.875);
  model.openSlot(null, 0, 120);
  model.advance(240);
  near(tank.position.y, originalY + held.height * 0.875 * 0.125);
  model.advance(360);
  near(tank.position.y, originalY);

  model.openSlot(joint.index, held.height, 360);
  model.advance(440);
  const displayedY = tank.position.y;
  held.commit(joint, options);
  const compiled = compileCraft(editor.craft);
  near(compiled.flatMap(stage => stage.nodes).find(part => part.key === 'hopper').y, originalY + held.height);
  const dropped = craftModel(compiled);
  dropped.restorePositions(model.positions());
  dropped.openSlot(null, 0, 440);
  dropped.advance(440);
  near(dropped.group.getObjectByName('hopper').position.y, displayedY);
  dropped.advance(680);
  near(dropped.group.getObjectByName('hopper').position.y, originalY + held.height);
  model.dispose();
  dropped.dispose();
});
