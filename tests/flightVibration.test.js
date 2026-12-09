import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene, Vector3 } from 'three';
import { createSimulation } from '../src/physics/simulation.js';
import { createRocketView } from '../src/render/rocketView.js';

test('hull and attached effects vibrate together under thrust and reset immediately at cutoff, pause, or rails warp', () => {
  const scene = new Scene();
  const draw = createRocketView(scene);
  const sim = createSimulation(false);
  const idle = sim.snapshot();
  const camera = new Vector3(0, 15, 70);
  draw(idle, undefined, camera);
  const [anchor] = scene.children;
  const [visual] = anchor.children;
  const [plume, plasma, , hull] = visual.children;
  assert.equal(visual.position.length(), 0);

  sim.step({ throttle: 1 });
  const burn = sim.snapshot();
  const position = { ...burn.position };
  assert.ok(burn.liquidThrust > 0);
  draw(burn, undefined, camera);
  const offset = visual.position.clone();
  assert.ok(offset.length() > 0 && offset.length() <= 0.035);
  assert.equal(anchor.position.length(), 0);
  for (const effect of [plume, plasma]) {
    assert.deepEqual(effect.getWorldPosition(new Vector3()).toArray(), hull.getWorldPosition(new Vector3()).toArray());
  }
  draw({ ...burn, time: burn.time + 1 / 60 }, undefined, camera);
  assert.ok(visual.position.distanceTo(offset) > 0);

  const solidBurn = { ...burn, throttle: 0, solidThrust: burn.liquidThrust, liquidThrust: 0 };
  draw(solidBurn);
  assert.ok(visual.position.length() > offset.length());
  draw({ ...burn, liquidThrust: 0, solidThrust: 0 });
  assert.equal(visual.position.length(), 0);
  for (const options of [{ warp: 10 }, { paused: true }]) {
    draw(burn, undefined, camera);
    assert.ok(visual.position.length() > 0);
    draw(burn, undefined, camera, burn.position, options);
    assert.equal(visual.position.length(), 0);
  }
  assert.deepEqual(burn.position, position);
  assert.deepEqual(camera.toArray(), [0, 15, 70]);
  draw.dispose();
});
