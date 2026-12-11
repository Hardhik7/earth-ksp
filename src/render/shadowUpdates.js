import { Quaternion, Vector3 } from 'three';
import { bodies } from '../physics/solarSystem.js';
import { rotateEarth } from '../physics/earthFrame.js';

export function createShadowUpdates(renderer, sun) {
  const shadow = renderer.shadowMap;
  shadow.autoUpdate = false;
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: -100, far: 100 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0003;
  const position = new Vector3(), eye = new Vector3(), light = new Vector3();
  const currentAttitude = new Quaternion(), attitude = new Quaternion(), cameraRotation = new Quaternion();
  let stage, site, body, mapMode, dirty = true;
  return {
    invalidate() { dirty = true; },
    update(quality, state, camera, map) {
      shadow.enabled = sun.castShadow = quality.shadows;
      if (!shadow.enabled) { dirty = true; return; }
      const angle = state.time * 2 * Math.PI / bodies[state.dominantBody].rotationPeriod;
      const ground = rotateEarth(state.relative.position, -angle);
      const moved = !state.landed || state.throttle > 0 || position.distanceToSquared(ground) > 0.0001 ||
        eye.distanceToSquared(camera.position) > 0.0001 || cameraRotation.angleTo(camera.quaternion) > 0.0001 ||
        attitude.angleTo(currentAttitude.copy(state.attitude)) > 0.0003 || light.distanceToSquared(sun.position) > 1e-8;
      if (dirty || moved || stage !== state.activeStage || site !== state.selectedLaunchSiteId ||
          body !== state.dominantBody || mapMode !== map) {
        shadow.needsUpdate = true;
        dirty = false;
        stage = state.activeStage;
        site = state.selectedLaunchSiteId;
        body = state.dominantBody;
        mapMode = map;
        position.copy(ground);
        eye.copy(camera.position);
        light.copy(sun.position);
        attitude.copy(state.attitude);
        cameraRotation.copy(camera.quaternion);
      }
    },
  };
}
