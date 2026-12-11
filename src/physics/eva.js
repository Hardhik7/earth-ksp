import { attachedParts } from '../rocket/feeds.js';
import { bodies } from './solarSystem.js';
import { spinRate } from './bodies.js';
import { groundVelocity, localFrame, rotateEarth } from './earthFrame.js';
import { groundRadius } from './state.js';
import { TERRAIN_BIOMES } from './terrainBiomes.js';
import { paddedElevation } from './terrainNoise.js';
import { add, cross, dot, length, scale, sub, unit, vec } from './vectors.js';

const tankSeconds = 75;
const tangent = (v, up) => sub(v, scale(up, dot(v, up)));
export const canEva = s => s.landed && !s.crashed && !s.docked && ['moon','mars','earth','venus'].includes(s.dominantBody);
export const fixedNormal = (p, body, time) => rotateEarth(unit(p), -spinRate(body) * time);

export function surfaceRadius(position, craft, body, time, site, relief = true) {
  const radius = groundRadius(position, time, body, site);
  if (!relief || !TERRAIN_BIOMES[body]) return radius;
  const p = scale(fixedNormal(position, body, time), radius);
  const pad = scale(fixedNormal(craft, body, time), radius);
  return radius + paddedElevation(p.x, p.y, p.z, pad, TERRAIN_BIOMES[body]);
}

function enter(s) {
  const parts = attachedParts(s);
  const hull = Math.max(...parts.map(p => Math.hypot(p.x, p.z) + p.diameter / 2));
  const height = Math.max(...parts.map(p => p.y + p.height / 2)) - Math.min(...parts.map(p => p.y - p.height / 2));
  const { east } = localFrame(s.position);
  const body = s.dominantBody;
  const p = add(s.position, scale(east, hull + 1.5));
  const position = scale(unit(p), surfaceRadius(p, s.position, body, s.time, s.selectedLaunchSiteId));
  s.throttle = 0;
  s.rcsFiring = null;
  return { body, position, velocity: groundVelocity(position, body), up: unit(position), facing: unit(tangent(east, unit(position))),
    hull, height, distance: 1.5, grounded: true, fuel: 100, jetpack: false, light: false, firing: 0, speed: 0 };
}

// EVA owns vehicle commands until boarding. Boarding range is measured to the hull.
export function evaCommand(s, commands) {
  if (!s.eva) {
    if (commands.enterEva && canEva(s)) s.eva = enter(s);
    return Boolean(commands.enterEva);
  }
  if (commands.board && s.eva.distance <= 12) s.eva = null;
  else if (commands.jetpack || commands.helmetLight) s.eva = { ...s.eva,
    jetpack: commands.jetpack ? !s.eva.jetpack : s.eva.jetpack,
    light: commands.helmetLight ? !s.eva.light : s.eva.light };
  return true;
}

export function stepEva(s, commands, dt) {
  const e = s.eva, input = commands.evaInput ?? {};
  const { body, up } = e;
  const right = unit(tangent(commands.cameraBasis?.camRight ?? localFrame(up).east, up));
  const forward = unit(cross(up, right));
  const wish = add(scale(forward, input.forward ?? 0), scale(right, input.right ?? 0));
  const facing = length(wish) ? unit(wish) : e.facing;
  const walk = scale(unit(wish), input.sprint ? 5.4 : 2.6);
  const spin = spinRate(body) * dt;
  const time = s.time + dt;
  const craft = rotateEarth(s.position, spin);
  let position, velocity, fuel = e.fuel;
  const thrust = e.jetpack ? add(wish, scale(up, Number(!!input.up) - Number(!!input.down))) : vec();
  const demand = Math.min(1, length(thrust));
  const firing = Math.min(demand, fuel * tankSeconds / (100 * dt));
  fuel = Math.max(0, fuel - firing * 100 * dt / tankSeconds);
  const jump = !e.jetpack && input.up && !e.upHeld && e.grounded;
  let grounded = e.grounded && !jump && !firing;
  if (grounded) {
    position = rotateEarth(add(e.position, scale(e.jetpack ? vec() : walk, dt)), spin);
    velocity = add(groundVelocity(position, body), e.jetpack ? vec() : rotateEarth(walk, spin));
  } else {
    velocity = e.velocity;
    if (e.grounded && !e.jetpack) velocity = add(groundVelocity(e.position, body), walk);
    if (jump) velocity = add(velocity, scale(up, 3.6));
    const accel = add(scale(up, -bodies[body].mu / length(e.position) ** 2), scale(unit(thrust), 15 * firing));
    position = add(e.position, scale(add(velocity, scale(accel, dt / 2)), dt));
    velocity = add(velocity, scale(accel, dt));
  }
  const craftUp = unit(craft);
  const base = scale(craftUp, groundRadius(craft, time, body, s.selectedLaunchSiteId));
  const offset = sub(position, base), lateral = tangent(offset, craftUp);
  const horizontal = length(lateral), altitude = dot(offset, craftUp);
  const clearance = e.hull + 0.36;
  if (horizontal < clearance && altitude < e.height && altitude > -2) {
    const outward = horizontal > 1e-9 ? unit(lateral) : localFrame(craftUp).east;
    position = add(position, scale(outward, clearance - horizontal));
    const inward = dot(sub(velocity, groundVelocity(position, body)), outward);
    if (inward < 0) velocity = sub(velocity, scale(outward, inward));
  }
  const normal = unit(position);
  const floor = surfaceRadius(position, craft, body, time, s.selectedLaunchSiteId, input.relief !== false);
  const contact = length(position) - floor;
  grounded ||= contact <= 0 || (contact < 1e-7 && dot(sub(velocity, groundVelocity(position,body)),normal) <= 0);
  if (grounded) {
    position = scale(normal, floor);
    const motion = tangent(sub(velocity, groundVelocity(position,body)), normal);
    velocity = add(groundVelocity(position, body), motion);
  }
  const delta = sub(position, base);
  const distance = Math.hypot(Math.max(0, length(tangent(delta, craftUp)) - e.hull), Math.max(0, dot(delta, craftUp) - e.height));
  s.eva = { ...e, position, velocity, up: normal, facing: unit(tangent(rotateEarth(facing, spin), normal)),
    fuel, distance, grounded, thrustDirection: unit(thrust), upHeld: !!input.up, firing, speed: length(tangent(sub(velocity, groundVelocity(position, body)), normal)) };
}

export function rotateEvaFrame(s, angle) {
  if (!s.eva) return;
  const e = s.eva;
  s.eva = { ...e, position: rotateEarth(e.position, angle), velocity: rotateEarth(e.velocity, angle),
    facing: rotateEarth(e.facing, angle), up: rotateEarth(e.up, angle) };
}
