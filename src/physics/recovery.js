import { densityAt } from './atmosphere.js';
import { bodies } from './solarSystem.js';
import { EARTH_RADIUS, SEA_LEVEL_DENSITY, SURFACE_GRAVITY } from './constants.js';
import { landAt } from './coastlines.js';
import { earthAngle, rotateEarth, surfaceVelocity } from './earthFrame.js';
import { orbitalElements } from './orbit.js';
import { altitudeOf, groundRadius } from './state.js';
import { dot, length, rotate, scale, sub, unit, vec } from './vectors.js';
import { dryMass } from '../rocket/vehicle.js';

const shieldAlignment = Math.cos(35 * Math.PI / 180);
const ambient = 288;

export function packStageIndex(state) {
  return state.vehicle.findIndex((stage, i) => i >= state.activeStage && stage.chutes);
}

export function updateChute(state, dt) {
  const chute = state.chute;
  if (!densityAt(0, state.dominantBody) || chute.phase === 'packed' || state.landed || packStageIndex(state) < 0) return;
  const relative = surfaceVelocity(state);
  const height = altitudeOf(state.position, state.dominantBody);
  if (dot(relative, state.position) < 0) {
    const speed = length(relative);
    if (chute.phase === 'armed' && height < 8000 && speed < 650) chute.phase = 'drogue';
    else if (chute.phase === 'drogue' && chute.inflation >= 1 && height < 2500 && speed < 280) {
      chute.phase = 'main';
      chute.inflation = 0;
    }
  }
  chute.inflation = inflationAfter(chute, dt);
}

export function inflationAfter(chute, dt) {
  if (chute.phase !== 'main' && chute.phase !== 'drogue') return 0;
  return Math.min(1, chute.inflation + dt / (chute.phase === 'main' ? 6 : 3));
}

// Each stage is fitted with a canopy sized for its rated dry recovery mass.
// Excess payload and unused propellant still increase the actual descent speed.
export function canopyArea(stage, chute, inflation = chute.inflation) {
  if (!stage?.chutes || !inflation) return 0;
  const ratedMass = stage.chutes.recoveryMass;
  const speed = chute.phase === 'main' ? 7 : 60;
  return inflation ** 2 * 2 * ratedMass * SURFACE_GRAVITY / (SEA_LEVEL_DENSITY * speed ** 2);
}

export function updateThermal(state, dt) {
  const i = state.activeStage;
  const relative = surfaceVelocity(state);
  const speed = length(relative);
  const rho = densityAt(altitudeOf(state.position, state.dominantBody), state.dominantBody);
  // Stagnation-point convective flux (W/m²), lumped skin heat capacity (J/m²/K).
  const flux = 0.00013 * Math.sqrt(rho) * speed ** 3;
  state.heatFlux = flux;
  state.mission.peakHeating = Math.max(state.mission.peakHeating, flux);
  const axis = rotate({ x: 0, y: 1, z: 0 }, state.attitude);
  const aligned = speed && -dot(relative, axis) >= speed * shieldAlignment;
  const energy = flux * dt;
  const shield = state.vehicle[i].shield;
  let absorbed = 0;
  if (aligned && shield && state.deployedShields?.[shield.key] && flux > 10_000) {
    const area = Math.PI * (shield.diameter / 2) ** 2;
    const loss = Math.min(state.ablator[i], energy * 0.985 * area / 40e6);
    absorbed = loss * 40e6 / area;
    state.ablator[i] -= loss;
  }
  const temp = state.skinTemperature[i];
  const radiation = 0.8 * 5.67e-8 * (temp ** 4 - ambient ** 4);
  // Heat capacity scales with the skin mass exposed per unit frontal area.
  const area = Math.PI * (state.vehicle[i].diameter / 2) ** 2;
  const thermalMass = dryMass(state.vehicle[i], 0, state.propellant) + 0.5 * (state.fuel[i] + state.solids[i]);
  const capacity = Math.max(35_000, 420 * thermalMass / area);
  state.skinTemperature[i] = Math.max(ambient, temp + (energy - absorbed - radiation * dt) / capacity);
  if (!state.cheats?.unbreakable && state.skinTemperature[i] > 1150) destroyVehicle(state, 'Reentry Burnup');
}

export function recordFlight(state, properAcceleration = 0) {
  const altitude = altitudeOf(state.position, state.dominantBody);
  const mission = state.mission;
  mission.maxAltitude = Math.max(mission.maxAltitude, altitude);
  mission.peakG = Math.max(mission.peakG, properAcceleration / SURFACE_GRAVITY);
  const top = bodies[state.dominantBody ?? 'earth'].atmosphere?.top ?? 0;
  if (!mission.orbitAchieved && altitude > top) {
    const orbit = orbitalElements(state);
    mission.orbitAchieved = Boolean(orbit?.bound && orbit.pe.altitude > top);
  }
}

export function destroyVehicle(state, result) {
  state.mission.result = result;
  state.ignited = {};
  state.crashed = true;
  state.landed = false;
  state.lunarTouchdown = false;
  state.solidLit = false;
  state.throttle = 0;
}

export function resolveContact(state, time) {
  if (state.landed || state.crashed) return;
  const localUp = unit(state.position);
  const surfVel = surfaceVelocity(state);
  const radialSpeed = dot(surfVel, localUp);
  const verticalImpact = Math.max(0, -radialSpeed);
  const horizontalSpeed = length(sub(surfVel, scale(localUp, radialSpeed)));
  const noseWorld = rotate(vec(0, 1, 0), state.attitude);
  const tiltDeg = Math.acos(Math.max(-1, Math.min(1, dot(noseWorld, localUp)))) * 180 / Math.PI;

  const lunar = state.dominantBody === 'moon';
  const ground = rotateEarth(localUp, -earthAngle(time));
  const splashdown = (state.dominantBody ?? 'earth') === 'earth' && groundRadius(state.position, time, 'earth', state.selectedLaunchSiteId) <= EARTH_RADIUS &&
    !landAt(Math.atan2(-ground.z, ground.x) * 180 / Math.PI, Math.asin(ground.y) * 180 / Math.PI);
  const deployed = state.chute.phase === 'main' || state.chute.phase === 'drogue';
  const main = state.chute.phase === 'main' && packStageIndex(state) >= 0 && state.chute.inflation > 0;
  const legs = state.legsDeployed && state.vehicle.slice(state.activeStage).some(s => s.legs);
  const assisted = legs || main || splashdown;
  const unsafe = verticalImpact > (assisted ? 12 : 8) || horizontalSpeed > (assisted ? 6.5 : 4.5) ||
    tiltDeg > (assisted ? 28 : 20);
  state.mission.impactSpeed = length(surfVel);
  if (!state.cheats?.unbreakable && unsafe) {
    destroyVehicle(state, 'Crash');
    return;
  }
  state.landed = true;
  state.lunarTouchdown = lunar;
  if (deployed) state.chute = { phase: 'packed', inflation: 0 };
  if (lunar) return;
  state.mission.result = splashdown ? 'Safe Splashdown' : 'Safe Touchdown';
}
