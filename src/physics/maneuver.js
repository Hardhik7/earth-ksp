import { bodyGM } from './bodies.js';
import { predictEncounter } from './encounter.js';
import { propagateKepler } from './kepler.js';
import { orbitalElements } from './orbit.js';
import { add, cross, dot, length, scale, sub, unit, vec } from './vectors.js';

const zeroAxes = { prograde: 0, normal: 0, radial: 0 };

export function maneuverFrame(state) {
  const { position, velocity } = state.relative ?? state;
  const prograde = unit(velocity);
  const normal = unit(cross(position, velocity));
  return { prograde, normal, radial: cross(prograde, normal) };
}

export function nodeDeltaV(state, axes) {
  const { prograde, normal, radial } = maneuverFrame(state);
  return add(add(scale(prograde, axes.prograde), scale(normal, axes.normal)), scale(radial, axes.radial));
}

export function circularizeAxes(input) {
  const state = input.relative ?? input;
  const frame = maneuverFrame(state);
  const tangent = cross(frame.normal, unit(state.position));
  const circularVelocity = scale(tangent, Math.sqrt(bodyGM(state.dominantBody) / length(state.position)));
  const delta = sub(circularVelocity, state.velocity);
  return { prograde: dot(delta, frame.prograde), normal: 0, radial: dot(delta, frame.radial) };
}

function plan(node, axes) {
  const delta = nodeDeltaV(node, axes);
  const postBurn = { dominantBody: node.dominantBody, position: node.position, velocity: add(node.velocity, delta) };
  return { ...node, axes, delta, postBurn, predicted: orbitalElements(postBurn),
    encounter: predictEncounter(postBurn, node.epoch), remaining: sub(delta, node.delivered) };
}

export function placeNode(state, epoch) {
  if (!Number.isFinite(epoch) || epoch <= state.time || state.landed || state.crashed) return null;
  const point = propagateKepler(state, epoch - state.time);
  if (!orbitalElements(point)) return null;
  return plan({ ...point, epoch, delivered: vec() }, { ...(state.maneuver?.axes ?? zeroAxes) });
}

export function editNode(node, edit) {
  if (edit === 'circularize') return plan(node, circularizeAxes(node));
  if (!Object.hasOwn(zeroAxes, edit.axis) || !Number.isFinite(edit.value)) return node;
  return plan(node, { ...node.axes, [edit.axis]: edit.value });
}

// A burn segment has constant thrust and flow. Sample its thrust direction at
// mid-step and integrate its changing mass analytically over actual burn time.
export function recordImpulse(node, segment, axis, startMass, duration) {
  if (!node || !segment.flow || !length(node.delta)) return node;
  const dv = -(segment.thrust / segment.flow) * Math.log1p(-segment.flow * duration / startMass);
  const delivered = add(node.delivered, scale(axis, dv));
  return { ...node, delivered, remaining: sub(node.delta, delivered) };
}
