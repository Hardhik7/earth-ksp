import { computeHeatingIntensity, densityAt } from '../physics/atmosphere.js';
import { RAILS_WARP_THRESHOLD, SEA_LEVEL_DENSITY } from '../physics/constants.js';

export const MIN_LOWPASS_HZ = 90;
export const MAX_LOWPASS_HZ = 14_000;
export const HULL_HUM_FLOOR = 0.14;

const REFERENCE_THRUST = 3_420_000;
const MIN_AERO_Q = 50;
const MAX_AERO_Q = 65_000;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const clamp01 = value => clamp(value, 0, 1);

export function isWarpMuted(warp = 1) {
  return Number(warp) > RAILS_WARP_THRESHOLD;
}

export function computeDensityMuffling(altitude = 0) {
  const density = densityAt(altitude);
  const densityRatio = clamp01(density / SEA_LEVEL_DENSITY);
  const transmission = densityRatio > 0 ? Math.log1p(2000 * densityRatio) / Math.log1p(2000) : 0;
  const lowpassHz = transmission >= 1
    ? MAX_LOWPASS_HZ
    : MIN_LOWPASS_HZ * Math.pow(MAX_LOWPASS_HZ / MIN_LOWPASS_HZ, transmission);
  return { density, densityRatio, transmission, lowpassHz };
}

function thrustSizeScale(maxThrust) {
  return maxThrust > 0 ? clamp(0.62 + 0.38 * Math.pow(maxThrust / REFERENCE_THRUST, 0.25), 0.62, 1.08) : 0;
}

export function computeEngineAudio(snapshot, transmission) {
  const stage = snapshot?.vehicle?.[snapshot?.activeStage ?? 0];
  const crashed = Boolean(snapshot?.crashed);
  const liquidThrust = crashed ? 0 : Math.max(0, snapshot?.liquidThrust ?? 0);
  const solidThrust = crashed ? 0 : Math.max(0, snapshot?.solidThrust ?? 0);
  const totalThrust = liquidThrust + solidThrust;

  const maxLiquid = stage?.engine?.thrust ?? (liquidThrust > 0 ? liquidThrust : 0);
  const maxSolid = stage?.booster?.thrust ?? (solidThrust > 0 ? solidThrust : 0);
  const liquidRatio = maxLiquid > 0 && liquidThrust > 0 ? clamp01(liquidThrust / maxLiquid) : 0;
  const solidRatio = maxSolid > 0 && solidThrust > 0 ? clamp01(solidThrust / maxSolid) : 0;
  const srbMix = totalThrust > 0 ? clamp01(solidThrust / totalThrust) : 0;

  const liquidScale = thrustSizeScale(maxLiquid);
  const solidScale = thrustSizeScale(maxSolid);
  const thrustScale = thrustSizeScale(totalThrust);

  const liquidDrive = liquidRatio > 0 ? Math.pow(liquidRatio, 0.58) * liquidScale : 0;
  const solidDrive = solidRatio > 0 ? Math.pow(solidRatio, 0.58) * solidScale : 0;
  const engineDrive = Math.hypot(liquidDrive, solidDrive * 0.75);
  const activeRatio = clamp01(Math.max(liquidRatio, solidRatio));
  const subDensityFactor = HULL_HUM_FLOOR + (1 - HULL_HUM_FLOOR) * transmission;

  return {
    liquidThrust,
    solidThrust,
    totalThrust,
    activeRatio,
    solidRatio,
    srbMix,
    thrustScale,
    subGain: engineDrive * 0.48 * subDensityFactor,
    midGain: engineDrive * 0.38 * transmission,
    crackleGain: (liquidDrive * 0.16 + solidDrive * 0.42) * transmission,
    subHz: 72 + 28 * activeRatio,
    midHz: 190 + 185 * activeRatio + 75 * srbMix,
    crackleHz: 1850 + 450 * activeRatio + 550 * srbMix,
    crackleQ: 0.85 + 0.55 * srbMix,
  };
}

export function computeAeroAudio(snapshot) {
  const crashed = Boolean(snapshot?.crashed);
  const q = crashed ? 0 : Math.max(0, snapshot?.telemetry?.dynamicPressure ?? 0);
  const speed = crashed ? 0 : Math.max(0, snapshot?.telemetry?.surfaceSpeed ?? 0);
  const heating = crashed || snapshot?.landed ? 0 : computeHeatingIntensity(speed, q);
  const sqrtMin = Math.sqrt(MIN_AERO_Q);
  const qNorm = q > MIN_AERO_Q
    ? clamp01((Math.sqrt(q) - sqrtMin) / (Math.sqrt(MAX_AERO_Q) - sqrtMin))
    : 0;

  return {
    qNorm,
    heating,
    windGain: clamp01(0.24 * Math.pow(qNorm, 1.15) + 0.16 * heating),
    windHz: 240 + 520 * qNorm + 650 * heating,
    buffetDepthHz: 75 * clamp01(qNorm + 0.6 * heating),
  };
}

export function computeAudioParams(snapshot, { warp = 1, inBuilder = false, muted = false } = {}) {
  const warpMuted = isWarpMuted(warp);
  const silenced = Boolean(muted || inBuilder || warpMuted || snapshot?.crashed);
  const altitude = snapshot?.telemetry?.altitude ?? 0;
  const muffling = computeDensityMuffling(snapshot?.dominantBody === 'moon' ? Infinity : altitude);
  const engine = computeEngineAudio(snapshot, muffling.transmission);
  const aero = computeAeroAudio(snapshot);

  return {
    ...muffling,
    ...engine,
    ...aero,
    muted: Boolean(muted),
    inBuilder: Boolean(inBuilder),
    warpMuted,
    silenced,
    flightBusGain: silenced ? 0 : 1,
    subGain: silenced ? 0 : engine.subGain,
    midGain: silenced ? 0 : engine.midGain,
    crackleGain: silenced ? 0 : engine.crackleGain,
    windGain: silenced ? 0 : aero.windGain,
    buffetDepthHz: silenced ? 0 : aero.buffetDepthHz,
  };
}
