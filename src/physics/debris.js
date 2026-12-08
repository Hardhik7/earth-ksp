import { dragAcceleration } from './atmosphere.js';
import { bodyRadius, switchPrimary } from './bodies.js';
import { ATMOSPHERE_TOP, PHYSICS_STEP } from './constants.js';
import { integratedSoiCrossing, soiCrossingTime } from './encounter.js';
import { contactTime, impactPosition } from './events.js';
import { followGround } from './flight.js';
import { gravity } from './gravity.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { integrate } from './rk4.js';
import { add, length } from './vectors.js';

export const railsBoundary = body => bodyRadius(body) + (body === 'moon' ? 0 : ATMOSPHERE_TOP);

export function advanceDebris(debris, dt, epoch, vehicle) {
  if (debris.landed) return followGround(debris, dt);
  const body = debris.dominantBody;
  const stage = vehicle[debris.stage];
  const mass = debris.dryMass + debris.fuel + debris.ablator;
  const start = { position: debris.position, velocity: debris.velocity, fuel: debris.fuel };
  const sample = time => integrate(start, time, point => ({
    position: point.velocity,
    velocity: add(gravity(point.position, body), dragAcceleration({ ...point, dominantBody: body },
      stage.dragArea ?? stage.diameter, mass)),
    fuel: 0,
  }));
  const end = sample(dt);
  const contact = contactTime(debris, end, dt, sample, epoch, body);
  if (contact !== null) {
    debris.position = impactPosition(sample(contact).position, epoch + contact, body);
    debris.landed = true;
    followGround(debris, dt - contact);
    return;
  }
  const crossing = integratedSoiCrossing(body, start, end, epoch, dt, sample);
  if (crossing === null) Object.assign(debris, end);
  else {
    Object.assign(debris, sample(crossing));
    switchPrimary(debris, epoch + crossing);
    if (dt > crossing) advanceDebris(debris, dt - crossing, epoch + crossing, vehicle);
  }
}

export function coastDebris(debris, duration, epoch, vehicle) {
  let elapsed = 0;
  while (elapsed < duration && !debris.landed) {
    const remaining = duration - elapsed;
    const boundary = railsBoundary(debris.dominantBody);
    if (length(debris.position) > boundary + 1e-6) {
      const entry = inboundCrossingTime(debris, boundary);
      const soi = soiCrossingTime(debris, epoch + elapsed, Math.min(entry, remaining));
      const dt = Math.min(entry, remaining, soi);
      Object.assign(debris, propagateKepler(debris, dt));
      elapsed += dt;
      if (dt === soi) switchPrimary(debris, epoch + elapsed);
      else if (dt === entry && debris.dominantBody === 'moon') {
        debris.landed = true;
        followGround(debris, 0);
      }
      continue;
    }
    const dt = Math.min(PHYSICS_STEP, remaining);
    advanceDebris(debris, dt, epoch + elapsed, vehicle);
    elapsed += dt;
  }
  if (debris.landed) followGround(debris, duration - elapsed);
}
