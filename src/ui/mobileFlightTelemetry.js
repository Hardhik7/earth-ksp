import { bodyGM } from '../physics/bodies.js';
import { altitudeOf } from '../physics/state.js';
import { densityAt, dragAcceleration } from '../physics/atmosphere.js';
import { canopyArea, packStageIndex } from '../physics/recovery.js';
import { orbitalElements } from '../physics/orbit.js';
import { dot, length, unit } from '../physics/vectors.js';
import { dragDiameter } from '../rocket/massProperties.js';
import { attachedParts } from '../rocket/feeds.js';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const percent = value => Math.round(Math.max(0, Math.min(1, value || 0)) * 100);
const format = (n, units, digits = 0) => Number.isFinite(n)
  ? (digits ? n.toFixed(digits) : number.format(n)) + ' ' + units : '—';
export const distance = n => Math.abs(n) >= 1000 ? format(n / 1000, 'km', 1) : format(n, 'm');

export function capsuleValues(s) {
  const t = s.telemetry;
  const mode = { surface: 'SRF', orbit: 'ORBIT', target: 'TGT' }[t.velocityMode];
  const asl = altitudeOf(s.relative.position, s.dominantBody);
  return {
    speed: (mode ?? 'SRF') + ' · ' + format(length(t.referenceVelocity), 'm/s'),
    altitude: asl < 10000 ? 'AGL · ' + distance(t.radarAltitude) : 'ASL · ' + distance(asl),
    throttle: percent(s.throttle), fuel: percent(t.fuelRatio),
  };
}

export function infoValues(s, stageDeltaV) {
  const t = s.telemetry, frame = s.relative;
  const asl = altitudeOf(frame.position, s.dominantBody);
  const g = bodyGM(s.dominantBody) / length(frame.position) ** 2 * (s.cheats?.gravityMultiplier ?? 1);
  const thrust = s.liquidThrust + s.solidThrust, orbit = orbitalElements(s);
  let capacity = 0, remaining = 0;
  for (const p of attachedParts(s)) if (p.capacity) {
    capacity += p.capacity;
    remaining += s.propellant[p.key] ?? 0;
  }
  const canopy = canopyArea(s.vehicle[packStageIndex(s)], s.chute);
  const drag = dragAcceleration({ ...s, ...frame }, dragDiameter(s), s.wetMass, canopy);
  const ratio = (n, d) => d > 0 ? percent(n / d) + '%' : '—';
  return [
    [['Active stage', percent(t.fuelRatio) + '%'], ['All stages', ratio(remaining, capacity)],
      ['Monoprop', ratio(s.monopropellant.remaining, s.monopropellant.capacity)]],
    [['Surface', format(t.surfaceSpeed, 'm/s')], ['Orbital', format(t.orbitalSpeed, 'm/s')],
      ['Vertical', format(dot(frame.velocity, unit(frame.position)), 'm/s')]],
    [['Engine thrust', format(thrust / 1000, 'kN', 1)], ['TWR', format(thrust / (s.wetMass * g), '', 2).trim()],
      ['Stage Δv', format(stageDeltaV, 'm/s')], ['Craft mass', format(s.wetMass, 'kg')],
      ['Atm density', format(densityAt(asl, s.dominantBody), 'kg/m³', 4)], ['Drag', format(length(drag) * s.wetMass, 'N')]],
    [['Body', s.dominantBody.toUpperCase()], ['Apoapsis', distance(orbit?.ap?.altitude)],
      ['Periapsis', distance(orbit?.pe?.altitude)], ['Time to Ap', format(orbit?.ap?.eta, 's')],
      ['Time to Pe', format(orbit?.pe?.eta, 's')], ['Gravity', format(g, 'm/s²', 2)]],
    [['SAS', s.sas ? s.sasMode : 'Off']],
  ];
}
