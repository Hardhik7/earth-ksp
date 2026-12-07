import { ATMO_RADIUS_NORM } from '../atmosphereMath.js';

export const SCATTERING_GLSL = /* glsl */ `
const float R_EARTH_NORM = 1.0;
const float R_ATMO_NORM = ${ATMO_RADIUS_NORM.toFixed(8)};
const float H_RAYLEIGH = 0.00133417;     // 8.5 km / 6371 km
const float H_MIE = 0.00022000;          // 1.4 km / 6371 km
const float H_LIMB_EXT = 0.00486580;     // 31.0 km / 6371 km (mesospheric orbital halo)

// Physical Rayleigh + Mie + Ozone coefficients scaled to Earth-radius units
const vec3 BETA_R = vec3(31.5, 75.5, 152.0);
const vec3 BETA_M = vec3(3.6);
const vec3 BETA_OZONE = vec3(3.8, 10.6, 0.48);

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
  float dM = exp(-safeH / H_MIE) * (1.0 - smoothstep(0.005, 0.012, safeH));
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
// Uses quadratic step clustering near dense lower layers when inside atmosphere.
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
  const int STEPS = 7;
  float span = max(0.0, tFar - tNear);
  float b = dot(ro, rd);
  float cosTheta = dot(rd, sunDir);
  float pR = phaseRayleigh(cosTheta);
  float pM = phaseMie(cosTheta, 0.78);
  bool clusterNear = (tNear <= 1e-6);

  vec3 odView = vec3(0.0);
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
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
    vec3 midOdView = odView + stepOd * 0.5;
    odView += stepOd;

    float sunVis = 1.0;
    vec3 odSun = sunOpticalDepth(p, h, sunDir, limbWeight, sunVis);
    if (sunVis > 0.001) {
      vec3 tau = BETA_R * (midOdView.x + odSun.x)
               + BETA_M * 1.15 * (midOdView.y + odSun.y)
               + BETA_OZONE * (midOdView.z + odSun.z);
      vec3 atten = exp(-tau) * sunVis;
      sumR += d.x * atten * dt;
      sumM += d.y * atten * dt;
    }
  }

  vec3 viewTau = BETA_R * odView.x + BETA_M * 1.15 * odView.y + BETA_OZONE * odView.z;
  transmittance = exp(-viewTau);
  scatter = 16.5 * (sumR * BETA_R * pR + sumM * BETA_M * pM);
}
`;
