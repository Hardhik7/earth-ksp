import assert from 'node:assert/strict';
import test from 'node:test';
import { MeshBasicMaterial, Scene } from 'three';
import { EARTH_RADIUS } from '../src/physics/constants.js';
import { createState, PAD_ANCHOR } from '../src/physics/state.js';
import { add, vec } from '../src/physics/vectors.js';
import { createRocketView } from '../src/render/rocketView.js';
import { createSurfacePatches } from '../src/render/surfacePatches.js';

test('rocket stays at the render origin and nearby Earth vertices use small patch offsets', () => {
  const rocketScene = new Scene();
  const terrainScene = new Scene();
  const rocketView = createRocketView(rocketScene);
  const surfaceView = createSurfacePatches(terrainScene, new MeshBasicMaterial());
  for (const inOrbit of [false, true]) {
    const flight = createState(inOrbit);
    const savedPosition = { ...flight.position };
    const camera = add(flight.position, vec(45, 75, 90));
    rocketView(flight);
    surfaceView(camera, flight.position);
    assert.deepEqual(rocketScene.children[0].position.toArray(), [0, 0, 0]);
    assert.deepEqual(flight.position, savedPosition);

    const padOffset = PAD_ANCHOR.x - savedPosition.x;
    const closestTile = terrainScene.children.reduce((closest, tile) => {
      const distance = mesh => Math.hypot(mesh.position.x - padOffset, mesh.position.y, mesh.position.z);
      return distance(tile) < distance(closest) ? tile : closest;
    });
    const vertices = closestTile.geometry.attributes.position.array;
    if (!inOrbit) {
      assert.ok(vertices.every(value => Math.abs(value) < 400));
    }
    const surfaceX = savedPosition.x + closestTile.position.x + vertices[0];
    const surfaceY = closestTile.position.y + vertices[1];
    const surfaceZ = closestTile.position.z + vertices[2];
    const tolerance = inOrbit ? 0.02 : 0.001;
    assert.ok(Math.abs(Math.hypot(surfaceX, surfaceY, surfaceZ) - EARTH_RADIUS) < tolerance);
  }
});
