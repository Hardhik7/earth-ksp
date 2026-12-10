import { ATMO_RADIUS_NORM } from '../atmosphereMath.js';

export const SCATTERING_GLSL = /* glsl */ `
const float R_EARTH_NORM = 1.0;
const float R_ATMO_NORM = ${ATMO_RADIUS_NORM.toFixed(8)};
const float H_RAYLEIGH = 0.00133417;     // 8.5 km / 6371 km
const float H_MIE = 0.00018835;          // 1.2 km / 6371 km
const float H_LIMB_EXT = 0.00486580;     // 31.0 km / 6371 km (mesospheric orbital halo)
const float ATMOSPHERE_EXPOSURE = 0.72;

// Physical Rayleigh + Mie + Ozone coefficients scaled to Earth-radius units
const vec3 BETA_R = vec3(16.5, 52.0, 152.0);
const vec3 BETA_M = vec3(1.5);
const vec3 BETA_OZONE = vec3(3.6, 4.8, 0.25);

float acesScalar(float v) {
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
}

// Consistent filmic ACES tone mapping with hue preservation on luminous horizon rays
vec3 toneMapHDR(vec3 hdr, float exposure) {
  vec3 x = max(hdr, vec3(0.0)) * exposure;
  vec3 perChan = vec3(acesScalar(x.r), acesScalar(x.g), acesScalar(x.b));
  float lum = dot(x, vec3(0.2126, 0.7152, 0.0722));
  if (lum < 1e-5) return vec3(0.0);
  float mappedLum = acesScalar(lum) * 0.88;
  vec3 huePreserving = clamp(x * (mappedLum / lum), 0.0, 0.94);
  float peakBlend = smoothstep(0.6, 2.2, lum) * 0.30;
  return mix(huePreserving, perChan, peakBlend);
}

float phaseRayleigh(float cosTheta) {
  return 0.0596831036 * (1.0 + cosTheta * cosTheta);
}

float phaseMie(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.0001, 1.0 + g2 - 2.0 * g * cosTheta);
  return 0.0795774715 * ((1.0 - g2) / (denom * sqrt(denom)));
}

float ozoneDensity(float h) {
  return max(0.0, 1.0 - abs(h - 0.00392) / 0.00280);
}

vec3 sampleDensity(float h, float limbWeight) {
  float safeH = max(0.0, h);
  float topMask = 1.0 - smoothstep(0.0155, 0.0280, safeH);
  float dR = exp(-safeH / H_RAYLEIGH);
  float dLimb = limbWeight * 0.16 * exp(-safeH / H_LIMB_EXT) * topMask;
  float dM = exp(-safeH / H_MIE) * (1.0 - smoothstep(0.004, 0.010, safeH));
  float dO = ozoneDensity(safeH);
  return vec3(dR + dLimb, dM, dO);
}

// 3-step midpoint quadrature for sun optical depth (cancellation-free Earth shadow)
vec3 sunOpticalDepth(vec3 p, float h, vec3 sunDir, float limbWeight, out float sunVis) {
  float r = 1.0 + max(0.0, h);
  float b = dot(p, sunDir);
  float r2Minus1 = h * (2.0 + h);

  float rMinSqMinus1 = r2Minus1 - b * b;
  sunVis = b >= 0.0 ? 1.0 : smoothstep(-0.0024, 0.0018, rMinSqMinus1);
  if (sunVis <= 0.001) return vec3(80.0);

  float cAtmo = (r - R_ATMO_NORM) * (r + R_ATMO_NORM);
  float disc = max(0.0, b * b - cAtmo);
  float tExit = max(0.0, -b + sqrt(disc));

  vec3 od = vec3(0.0);
  float prev = 0.0;
  for (int i = 1; i <= 3; i++) {
    float u = float(i) / 3.0;
    float cur = tExit * u * u;
    float dt = cur - prev;
    float ts = 0.5 * (prev + cur);
    prev = cur;

    float sR2M1 = r2Minus1 + ts * (2.0 * b + ts);
    float sR = sqrt(1.0 + max(0.0, sR2M1));
    float sh = sR2M1 / (sR + 1.0);
    od += sampleDensity(sh, limbWeight * 0.30) * dt;
  }
  return od;
}

// Integrates Rayleigh + Mie in-scattering along [tNear, tFar] in Earth-radius units.
// Uses 12-step exact segment transmittance to avoid grazing blue quadrature collapse.
void integrateAtmosphere(
  vec3 ro,
  vec3 rd,
  float cEarth,
  float tNear,
  float tFar,
  vec3 sunDir,
  float limbWeight,
  out vec3 scatter,
  out vec3 transmittance
) {
#ifndef ATMOSPHERE_STEPS
#define ATMOSPHERE_STEPS 12
#endif
  const int STEPS = ATMOSPHERE_STEPS;
  float span = max(0.0, tFar - tNear);
  float b = dot(ro, rd);
  float cosTheta = dot(rd, sunDir);
  float pR = phaseRayleigh(cosTheta);
  float pM = min(phaseMie(cosTheta, 0.76), 0.70);
  bool clusterNear = (tNear <= 1e-6);

  vec3 odView = vec3(0.0);
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  float msBlue = 0.0;
  float prevT = tNear;

  for (int i = 1; i <= STEPS; i++) {
    float u = float(i) / float(STEPS);
    float frac = clusterNear ? (u * u) : u;
    float curT = tNear + span * frac;
    float dt = curT - prevT;
    float t = 0.5 * (prevT + curT);
    prevT = curT;

    float r2Minus1 = cEarth + t * (2.0 * b + t);
    float r = sqrt(1.0 + max(0.0, r2Minus1));
    float h = r2Minus1 / (r + 1.0);
    vec3 p = ro + rd * t;

    vec3 d = sampleDensity(h, limbWeight);
    vec3 stepOd = d * dt;
    vec3 startOd = odView;
    odView += stepOd;

    float sunVis = 1.0;
    vec3 odSun = sunOpticalDepth(p, h, sunDir, limbWeight, sunVis);
    if (sunVis > 0.001) {
      vec3 tauStart = BETA_R * (startOd.x + odSun.x)
                    + BETA_M * 1.15 * (startOd.y + odSun.y)
                    + BETA_OZONE * (startOd.z + odSun.z);
      vec3 stepTau = BETA_R * stepOd.x + BETA_M * 1.15 * stepOd.y + BETA_OZONE * stepOd.z;
      vec3 safeTau = max(stepTau, vec3(1e-4));
      vec3 stepTrans = mix(1.0 - 0.5 * stepTau, (1.0 - exp(-stepTau)) / safeTau, step(vec3(1e-4), stepTau));
      vec3 atten = exp(-tauStart) * stepTrans * sunVis;
      sumR += d.x * atten * dt;
      sumM += d.y * atten * dt;

      float pDotSun = dot(p, sunDir) / r;
      float dayFactor = smoothstep(0.18, 0.55, pDotSun) * (1.0 - smoothstep(0.015, 0.025, h));
      float vTauB = BETA_R.b * startOd.x;
      float sTauB = BETA_R.b * stepOd.x;
      float sTransB = sTauB > 1e-4 ? (1.0 - exp(-sTauB)) / sTauB : 1.0 - 0.5 * sTauB;
      msBlue += d.x * exp(-vTauB) * sTransB * dayFactor * dt;
    }
  }

  vec3 viewTau = BETA_R * odView.x + BETA_M * 1.15 * odView.y + BETA_OZONE * odView.z;
  transmittance = exp(-viewTau);
  vec3 msFill = vec3(0.22, 0.58, 1.0) * (msBlue * BETA_R.b * 0.022);
  scatter = 16.5 * (sumR * BETA_R * pR + sumM * BETA_M * pM + msFill);
}
`;
