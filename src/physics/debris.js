import { attachedParts } from '../rocket/feeds.js';
import { hullDepth, partMass } from '../rocket/massProperties.js';
import { dragAcceleration } from './atmosphere.js';
import { bodyRadius, switchPrimary } from './bodies.js';
import { bodies } from './solarSystem.js';
import { PHYSICS_STEP } from './constants.js';
import { integratedSoiCrossing, soiCrossingTime } from './encounter.js';
import { groundVelocity, localFrame, surfaceVelocity } from './earthFrame.js';
import { contactTime, impactPosition } from './events.js';
import { followGround } from './flight.js';
import { gravity } from './gravity.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { integrate } from './rk4.js';
import { add, cross, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from './vectors.js';

export const railsBoundary = body => bodyRadius(body) + (bodies[body ?? 'earth'].atmosphere?.top ?? 0);

export function scatterWreck(state) {
  const { dominantBody, attitude, legsDeployed } = state;
  const impact = state.mission.result === 'Crash';
  const { up, east, north } = localFrame(state.position);
  const relative = surfaceVelocity(state);
  const inherited = impact
    ? add(groundVelocity(state.position, dominantBody), scale(sub(relative, scale(up, dot(relative, up))), 0.2))
    : state.velocity;
  const groups = new Map();
  for (const part of attachedParts(state)) {
    const key = part.branch ?? part.section;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(part);
  }
  const sections = [...groups.values()];
  const fragments = sections.length === 1 ? sections[0].map(part => [part]) : sections;
  const center = vec(0, state.vehicle[state.activeStage].base + state.comY);
  const speed = Math.max(4, Math.min(35, 0.15 * length(relative)));
  for (const [i, nodes] of fragments.entries()) {
    const mass = nodes.reduce((sum, part) => sum + partMass(state, part), 0);
    if (mass <= 0) continue;
    const pivot = scale(nodes.reduce((sum, part) => add(sum, scale(part, partMass(state, part))), vec()), 1 / mass);
    const offset = sub(pivot, center);
    const angle = i * 2.399963229728653;
    const branchOffset = rotate(vec(pivot.x, 0, pivot.z), attitude);
    const outward = sub(branchOffset, scale(up, dot(branchOffset, up)));
    const tangent = length(outward) > 0.01 ? unit(outward) : add(scale(east, Math.cos(angle)), scale(north, Math.sin(angle)));
    const scatter = scale(add(tangent, scale(up, impact ? 0.75 : 0.25 * Math.cos(i))), speed);
    state.debris.push({
      stage: nodes[0].section, nodes, pivot, dominantBody, attitude, legsDeployed, landed: false,
      position: add(state.position, rotate(offset, attitude)),
      velocity: add(add(inherited, rotate(cross(state.angularVelocity, offset), attitude)), scatter),
      angularVelocity: add(state.angularVelocity, vec(Math.cos(angle), 0.4, Math.sin(angle))),
      dryMass: nodes.reduce((sum, part) => sum + part.dryMass, 0),
      fuel: nodes.reduce((sum, part) => sum + (state.propellant[part.key] ?? 0), 0),
      ablator: nodes.reduce((sum, part) => sum + (part.type === 'shield' ? state.ablator[part.section] : 0), 0),
      diameter: Math.max(...nodes.map(part => part.diameter)),
    });
  }
}

export function advanceDebris(debris, dt, epoch, vehicle, launchSiteId) {
  if (debris.landed) return followGround(debris, dt);
  const body = debris.dominantBody;
  const stage = debris.diameter ? debris : vehicle[debris.stage];
  const mass = debris.dryMass + debris.fuel + debris.ablator;
  const start = { position: debris.position, velocity: debris.velocity, fuel: debris.fuel };
  const sample = time => integrate(start, time, point => ({
    position: point.velocity,
    velocity: add(gravity(point.position, body), dragAcceleration({ ...point, dominantBody: body },
      stage.dragArea ?? stage.diameter, mass)),
    fuel: 0,
  }));
  const end = sample(dt);
  const attitudeAt = t => debris.angularVelocity ? rotateLocal(debris.attitude, debris.angularVelocity, t) : debris.attitude;
  const depth = (position, t) => debris.nodes ? hullDepth(debris.nodes, debris.pivot, position, attitudeAt(t), debris.legsDeployed) : 0;
  const contact = contactTime(debris, end, dt, sample, epoch, body, depth, launchSiteId);
  if (contact !== null) {
    if (bodies[body ?? 'earth'].isGasGiant) {
      debris.crushed = true;
      return;
    }
    const { position } = sample(contact);
    debris.position = impactPosition(position, epoch + contact, body, depth(position, contact), launchSiteId);
    debris.attitude = attitudeAt(contact);
    debris.landed = true;
    followGround(debris, dt - contact);
    return;
  }
  const crossing = integratedSoiCrossing(body, start, end, epoch, dt, sample);
  debris.attitude = attitudeAt(crossing ?? dt);
  if (crossing === null) Object.assign(debris, end);
  else {
    Object.assign(debris, sample(crossing));
    switchPrimary(debris, epoch + crossing);
    if (dt > crossing) advanceDebris(debris, dt - crossing, epoch + crossing, vehicle, launchSiteId);
  }
}

export function coastDebris(debris, duration, epoch, vehicle, launchSiteId) {
  let elapsed = 0;
  while (elapsed < duration && !debris.landed && !debris.crushed) {
    const remaining = duration - elapsed;
    // Tumble gives a time-dependent contact radius. Integrate the final hull
    // length above the Moon so a fast coast cannot bury the detached mesh.
    const reach = debris.dominantBody === 'moon' && debris.nodes ? Math.max(...debris.nodes.map(p =>
      Math.hypot(p.x - debris.pivot.x, p.y - debris.pivot.y, p.z - debris.pivot.z)
      + p.height / 2 + p.diameter + (p.reach ?? 0))) : 0;
    const boundary = railsBoundary(debris.dominantBody) + reach;
    if (length(debris.position) > boundary + 1e-6) {
      const entry = inboundCrossingTime(debris, boundary);
      const soi = soiCrossingTime(debris, epoch + elapsed, Math.min(entry, remaining));
      const dt = Math.min(entry, remaining, soi);
      Object.assign(debris, propagateKepler(debris, dt));
      if (debris.angularVelocity) debris.attitude = rotateLocal(debris.attitude, debris.angularVelocity, dt);
      elapsed += dt;
      if (dt === soi) switchPrimary(debris, epoch + elapsed);
      else if (dt === entry && debris.dominantBody === 'moon' && !reach) {
        debris.landed = true;
        followGround(debris, 0);
      }
      continue;
    }
    const dt = Math.min(PHYSICS_STEP, remaining);
    advanceDebris(debris, dt, epoch + elapsed, vehicle, launchSiteId);
    elapsed += dt;
  }
  if (debris.landed) followGround(debris, duration - elapsed);
}
