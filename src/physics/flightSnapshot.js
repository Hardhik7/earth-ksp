import { canUseDockingMode, dockingGeometry } from './docking.js';
import { monoSupply } from './rcs.js';
import { bodies } from './solarSystem.js';
import { inertialState } from './bodies.js';
import { poweredSegment } from '../rocket/feeds.js';
import { burnSchedule } from '../rocket/burnTime.js';
import { dragDiameter, supportDepth } from '../rocket/massProperties.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { referenceVelocity, thrustAxis, velocityModeOf } from './attitude.js';
import { SURFACE_GRAVITY } from './constants.js';
import { groundVelocity, surfaceVelocity } from './earthFrame.js';
import { gravity } from './gravity.js';
import { canopyArea, packStageIndex } from './recovery.js';
import { altitudeOf, elevation, groundRadius } from './state.js';
import { add, dot, length, rotate, scale, unit } from './vectors.js';

export function flightSnapshot(state) {
  const i = state.activeStage;
  const fuel = state.fuel[i];
  const stage = state.vehicle[i];
  const axis = rotate(thrustAxis, state.attitude);
  const relative = { position: { ...state.position }, velocity: { ...state.velocity }, dominantBody: state.dominantBody };
  const asl = altitudeOf(state.position, state.dominantBody);
  const radarAltitude = bodies[state.dominantBody ?? 'earth'].isGasGiant ? asl : length(state.position) - groundRadius(state.position, state.time, state.dominantBody, state.selectedLaunchSiteId)
    - supportDepth(state);
  const speed = length(state.velocity);
  const solidFuel = state.solids[i];
  const maxThrust = state.crashed ? 0 : poweredSegment(state, 1, Infinity, true).thrust;
  const { liquidThrust, solidThrust, engines } = poweredSegment(state, state.throttle);
  const totalThrust = state.crashed || state.docked ? 0 : liquidThrust + solidThrust;
  const totalMass = state.wetMass;
  const capacity = stage.tank.capacity + (stage.booster?.capacity ?? 0);
  const gravMult = state.cheats?.gravityMultiplier ?? 1;
  let gForce = 0;
  if (state.landed && !state.crashed) {
    const radial = unit(state.position);
    const support = length(gravity(state.position, state.dominantBody, gravMult)) + dot(groundVelocity(state.velocity, state.dominantBody), radial);
    gForce = dot(radial, axis) * support / SURFACE_GRAVITY;
  } else if (!state.crashed && totalMass > 0) {
    const packStage = state.chute.phase === 'packed' ? null : state.vehicle[packStageIndex(state)];
    const drag = dragAcceleration(state, dragDiameter(state), totalMass, canopyArea(packStage, state.chute, state.chute.inflation));
    gForce = dot(add(drag, scale(axis, totalThrust / totalMass)), axis) / SURFACE_GRAVITY;
  }
  return {
    ...state, eva: state.eva && { ...state.eva, position: { ...state.eva.position }, velocity: { ...state.eva.velocity },
      thrustDirection: { ...state.eva.thrustDirection }, up: { ...state.eva.up }, facing: { ...state.eva.facing } }, dockingModeAvailable: canUseDockingMode(state), docking: dockingGeometry(state), monopropellant: monoSupply(state),
    engines: state.crashed || state.docked ? [] : engines,
    propellant: { ...state.propellant }, ignited: { ...state.ignited },
    mission: { ...state.mission },
    chute: { ...state.chute },
    skinTemperature: [...state.skinTemperature],
    ablator: [...state.ablator],
    burn: burnSchedule(state),
    ...inertialState(state, state.time),
    relative,
    attitude: { ...state.attitude },
    angularVelocity: { ...state.angularVelocity },
    fuel: [...state.fuel],
    solids: [...state.solids],
    liquidThrust: state.crashed || state.docked ? 0 : liquidThrust,
    solidThrust: state.crashed || state.docked ? 0 : solidThrust,
    debris: state.debris.map(item => ({
      ...item, ...inertialState(item, state.time), attitude: { ...item.attitude },
    })),
    telemetry: {
      // The landing altimeter measures hull clearance. Orbital altitude uses the inertial CoM.
      altitude: asl < 10_000 ? radarAltitude : asl, radarAltitude,
      surfaceSpeed: length(surfaceVelocity(state)),
      orbitalSpeed: speed,
      velocityMode: velocityModeOf(state),
      referenceVelocity: referenceVelocity(state),
      fuelRatio: capacity ? (fuel + solidFuel) / capacity : 0,
      peakTwr: gravMult > 0 ? maxThrust / (totalMass * length(gravity(state.position, state.dominantBody, gravMult))) : 0,
      pitch: elevation(state.position, axis),
      dynamicPressure: dynamicPressure(state),
      gForce,
    },
  };
}
