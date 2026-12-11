import { bodyGM, bodyRadius } from './bodies.js';
import { groundVelocity } from './earthFrame.js';
import { heliocentricState } from './solarSystem.js';
import { add, scale, unit, vec } from './vectors.js';

export const ORBIT_PRESETS = Object.freeze([
  { id: 'venus-orbit', label: 'Venus orbit', body: 'venus', altitude: 400_000, inclination: 0, sunlit: true, location: 'Venus orbit / 400 km' },
  { id: 'orbit', label: '500 km Earth orbit', body: 'earth', altitude: 500_000, inclination: 0, sunlit: false, location: 'Circular orbit start · 500 km' },
  { id: 'lunar-orbit', label: 'Lunar orbit', body: 'moon', altitude: 100_000, inclination: 0, sunlit: false, location: 'Lunar orbit start / 100 km' },
  { id: 'mars-orbit', label: 'Mars orbit', body: 'mars', altitude: 300_000, inclination: 0, sunlit: false, location: 'Mars orbit start / 300 km' },
  { id: 'jupiter-orbit', label: 'Jupiter orbit', body: 'jupiter', altitude: 50_000_000, inclination: 0, sunlit: true, location: 'Jupiter orbit / 50,000 km' },
  { id: 'saturn-orbit', label: 'Saturn orbit', body: 'saturn', altitude: 80_000_000, inclination: 12 * Math.PI / 180, sunlit: false, location: 'Saturn orbit / 80,000 km' },
  { id: 'uranus-orbit', label: 'Uranus orbit', body: 'uranus', altitude: 20_000_000, inclination: 0, sunlit: true, location: 'Uranus orbit / 20,000 km' },
  { id: 'neptune-orbit', label: 'Neptune orbit', body: 'neptune', altitude: 20_000_000, inclination: 0, sunlit: true, location: 'Neptune orbit / 20,000 km' },
  { id: 'moon-landing', label: 'Moon landing (1 km)', body: 'moon', altitude: 1_000, inclination: 0, sunlit: true, landing: true, location: 'Moon approach · 1 km' },
  { id: 'mars-landing', label: 'Mars landing (1 km)', body: 'mars', altitude: 1_000, inclination: 0, sunlit: true, landing: true, location: 'Mars approach · 1 km' },
  { id: 'venus-landing', label: 'Venus landing (1 km)', body: 'venus', altitude: 1_000, inclination: 0, sunlit: true, landing: true, location: 'Venus approach · 1 km' },
]);

const presetById = new Map(ORBIT_PRESETS.map(preset => [preset.id, preset]));

export function getOrbitPreset(orbit) {
  if (!orbit) return null;
  if (orbit === true || orbit === 'rendezvous') return presetById.get('orbit');
  return presetById.get(orbit) ?? presetById.get('orbit');
}

export function isOrbitPreset(value) {
  return presetById.has(value);
}

export function framesIlluminatedGlobe(orbit) {
  const preset = presetById.get(orbit);
  return Boolean(preset && !preset.landing && (preset.sunlit || preset.id === 'saturn-orbit'));
}

export function orbitPresetLocation(orbit) {
  if (orbit === 'rendezvous') return 'Rendezvous start · 500 km (30 m)';
  return getOrbitPreset(orbit)?.location ?? null;
}

export function radialAttitudeFor(angle = 0) {
  const half = angle / 2;
  const c = Math.cos(half) * Math.SQRT1_2;
  const s = Math.sin(half) * Math.SQRT1_2;
  return { x: c, y: c, z: -s, w: -s };
}

export function orbitPresetSpawn(orbit) {
  const preset = getOrbitPreset(orbit);
  const dominantBody = preset.body;
  const altitude = preset.altitude;
  const radius = bodyRadius(dominantBody) + altitude;
  const speed = Math.sqrt(bodyGM(dominantBody) / radius);

  if (preset.sunlit) {
    const sunDir = scale(unit(heliocentricState(dominantBody, 0).position), -1);
    const position = scale(sunDir, radius);
    const velocity = preset.landing
      ? add(groundVelocity(position, dominantBody), scale(sunDir, -2))
      : vec(sunDir.z * speed, 0, -sunDir.x * speed);
    const attitude = radialAttitudeFor(Math.atan2(-sunDir.z, sunDir.x));
    return { dominantBody, altitude, position, velocity, attitude };
  }

  // Start Saturn's orbit at northern maximum latitude for a view above the rings.
  const position = preset.inclination
    ? vec(radius * Math.cos(preset.inclination), radius * Math.sin(preset.inclination), 0)
    : vec(radius, 0, 0);
  return {
    dominantBody,
    altitude,
    position,
    velocity: vec(0, 0, -speed),
    attitude: radialAttitudeFor(0),
  };
}
