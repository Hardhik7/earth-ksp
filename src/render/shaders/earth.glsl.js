import { SCATTERING_GLSL } from './scattering.glsl.js';
import { EARTH_CLOSE_DETAIL_GLSL, SURFACE_DETAIL_COMMON_GLSL } from './surfaceDetail.glsl.js';

export const EARTH_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vToFragment;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vToFragment = worldPosition.xyz - cameraPosition;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const EARTH_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uTerrainMap;
uniform sampler2D uNightMap;
uniform sampler2D uSpecularMap;
uniform float uHasNightMap;
uniform float uHasSpecularMap;
uniform vec3 uSunDirection;
uniform vec3 uCameraUp;
uniform float uCamAltNorm;
uniform float uCEarth;
uniform float uCAtmo;
uniform float uCameraAltitude;
uniform vec2 uEarthRot;
uniform float uTime;
uniform float uWaveTime;
uniform vec3 uDetailCoarse;
uniform vec3 uDetailMid;
uniform vec3 uDetailFine;
uniform vec3 uShadowCenter;
uniform vec3 uShadowAxis;
uniform vec4 uShadowParams;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vToFragment;
varying vec3 vWorldPos;

${SCATTERING_GLSL}
${SURFACE_DETAIL_COMMON_GLSL}
${EARTH_CLOSE_DETAIL_GLSL}

const mat3 OCTAVE_ROT = mat3(
   0.80,  0.60,  0.00,
  -0.48,  0.64,  0.60,
   0.36, -0.48,  0.80
);

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float detectOcean(vec3 col) {
  return smoothstep(0.025, 0.011, col.r) * smoothstep(0.004, 0.030, col.b - col.g);
}

void main() {
  vec3 sunDir = normalize(uSunDirection);
  float meshDistMeters = length(vToFragment);
  vec3 rd = vToFragment / max(meshDistMeters, 1e-4);
  vec3 V = -rd;

  // Analytical ray-sphere intersection on the true Earth sphere eliminates chord-sagitta grid
  vec3 ro = uCameraUp * (1.0 + uCamAltNorm);
  float b = dot(ro, rd);
  vec3 dPerp = ro - rd * b;
  float discEarth = uCamAltNorm < 1.0 ? (b * b - uCEarth) : (1.0 - dot(dPerp, dPerp));
  float meshDistNorm = meshDistMeters / 6371000.0;
  bool useAnalytic = (b < 0.0 && uCEarth > 1e-8);
  float tHitEarth = meshDistNorm;
  if (useAnalytic) {
    tHitEarth = discEarth > 0.0
      ? (uCEarth / max(1e-7, -b + sqrt(discEarth)))
      : (-b);
  }
  float distMeters = tHitEarth * 6371000.0;
  vec3 N = useAnalytic ? normalize(ro + rd * tHitEarth) : normalize(vWorldNormal);
  vec3 localN = normalize(vec3(
    uEarthRot.x * N.x - uEarthRot.y * N.z,
    N.y,
    uEarthRot.y * N.x + uEarthRot.x * N.z
  ));

  vec3 albedo = texture2D(uTerrainMap, vUv).rgb;
  float oceanMask = uHasSpecularMap > 0.5
    ? smoothstep(0.15, 0.85, texture2D(uSpecularMap, vUv).r)
    : detectOcean(albedo);
  float iceMask = smoothstep(0.32, 0.55, albedo.r) * smoothstep(0.35, 0.62, albedo.b);
  float landMask = clamp(1.0 - oceanMask, 0.0, 1.0);

  // Lift deep NASA Blue Marble ocean scatter floor while keeping coastal bathymetry & reefs vivid
  vec3 deepOceanFloor = vec3(0.005, 0.020, 0.062);
  vec3 oceanAlbedo = deepOceanFloor + albedo * vec3(0.95, 1.35, 1.85);
  albedo = mix(albedo, oceanAlbedo, oceanMask * 0.85);

  // Float64-safe multi-scale close-range detail (animated ocean waves + biome-tinted land relief)
  vec3 Nsurf = N;
  float foamAmount = 0.0;
  float closeDist = min(meshDistMeters, distMeters);
  if (closeDist < 58000.0) {
    vec3 dRot = toDetailSpace(vWorldPos, uEarthRot);
    vec3 oceanGradRot = vec3(0.0);
    vec3 landGradRot = vec3(0.0);
    vec3 landAlbedo = albedo;

    if (oceanMask > 0.02 && closeDist < 36000.0) {
      evalEarthOceanDetail(uDetailMid, uDetailFine, dRot, closeDist, uWaveTime, oceanGradRot, foamAmount);
    }
    if (landMask > 0.02) {
      evalEarthLandDetail(uDetailCoarse, uDetailMid, uDetailFine, dRot, closeDist, albedo, iceMask, landGradRot, landAlbedo);
    }

    albedo = mix(landAlbedo, albedo, oceanMask);
    vec3 combinedGradRot = oceanGradRot * oceanMask + landGradRot * landMask;
    vec3 gWorld = gradToWorld(combinedGradRot, uEarthRot);
    vec3 gTan = gWorld - N * dot(gWorld, N);
    float gLen = length(gTan);
    if (gLen > 1.35) gTan *= 1.35 / gLen;
    Nsurf = normalize(N - gTan);
  }

  // Sun irradiance with warm atmospheric sunset attenuation across the terminator
  float ndotl = dot(N, sunDir);
  float dayWrap = smoothstep(-0.12, 0.22, ndotl);
  float macroLit = smoothstep(-0.08, 0.14, ndotl);
  float diffuse = max(0.0, dot(Nsurf, sunDir)) * mix(1.0, macroLit, 0.65);
  float sunVis = 1.0;
  vec3 sunOd = sunOpticalDepth(N * 1.00008, 0.00008, sunDir, 0.0, sunVis);
  vec3 sunTrans = exp(-(BETA_R * sunOd.x + BETA_M * 0.85 * sunOd.y + BETA_OZONE * sunOd.z));
  vec3 terminatorTint = mix(vec3(1.18, 0.42, 0.14), vec3(1.0, 0.97, 0.92), smoothstep(-0.04, 0.30, ndotl));
  vec3 sunLight = mix(terminatorTint * 0.25, sunTrans * 1.48 + vec3(0.06, 0.05, 0.04), smoothstep(-0.08, 0.24, ndotl));

  // Ocean specular sunlight reflection + close-range wave Fresnel sky reflection & foam
  vec3 H = normalize(sunDir + V);
  float ndoth = max(0.0, dot(Nsurf, H));
  float ndotv = max(0.0, dot(N, V));
  float surfNdotV = max(0.0, dot(Nsurf, V));
  float fresnel = 0.04 + 0.96 * pow(1.0 - surfNdotV, 4.5);
  float waveSparkle = 1.0 - smoothstep(2000.0, 30000.0, closeDist);
  float glintTight = pow(ndoth, mix(110.0, 210.0, waveSparkle)) * mix(1.65, 2.85, waveSparkle);
  float glintBroad = pow(ndoth, 22.0) * 0.28;
  vec3 specColor = (glintTight + glintBroad) * oceanMask * (0.35 + 0.65 * fresnel) * dayWrap * sunTrans * 1.55;

  // Blend subtle wave crest foam & sky reflection sheen on close ocean
  vec3 foamCol = vec3(0.52, 0.62, 0.68);
  albedo = mix(albedo, foamCol, foamAmount * oceanMask * (1.0 - 0.55 * fresnel));
  vec3 oceanSkyRefl = vec3(0.05, 0.13, 0.24) * fresnel * oceanMask * dayWrap * waveSparkle * 0.95;

  // Dynamic lander ground contact shadow below ~350 m
  float landerShadow = computeLanderShadow(vWorldPos, uShadowCenter, uShadowAxis, uShadowParams);
  float ambShadow = mix(1.0, landerShadow, 0.42);

  // Subtle ambient earthshine on the night side and sky fill on the day side
  vec3 ambient = mix(vec3(0.006, 0.010, 0.018), vec3(0.036, 0.062, 0.104), smoothstep(-0.22, 0.35, ndotl));
  vec3 surface = albedo * (ambient * ambShadow + diffuse * sunLight * 1.38 * landerShadow)
               + (specColor + oceanSkyRefl) * landerShadow;

  // Real NASA Black Marble night lights (with procedural fallback while texture loads)
  float nightMask = smoothstep(0.04, -0.20, ndotl);
  if (nightMask > 0.01) {
    float padFade = smoothstep(25000.0, 130000.0, uCameraAltitude + distMeters * 0.25);
    if (uHasNightMap > 0.5) {
      vec3 rawNight = texture2D(uNightMap, vUv).rgb;
      float nightLum = dot(rawNight, vec3(0.2126, 0.7152, 0.0722));
      float warmth = smoothstep(-0.02, 0.04, rawNight.r - rawNight.b * 0.65);
      float cityIntensity = (smoothstep(0.042, 0.28, nightLum) + 0.60 * pow(max(0.0, nightLum - 0.042), 1.35)) * warmth;
      vec3 cityTint = mix(vec3(1.0, 0.58, 0.20), vec3(1.0, 0.88, 0.62), smoothstep(0.15, 0.75, nightLum));
      vec3 cityCol = mix(cityTint, rawNight * vec3(1.15, 0.96, 0.72), 0.35);
      surface += cityCol * cityIntensity * nightMask * padFade * 1.45;
    } else if (landMask > 0.1) {
      float coastal = max(
        max(detectOcean(texture2D(uTerrainMap, vUv + vec2(0.004, 0.0)).rgb),
            detectOcean(texture2D(uTerrainMap, vUv - vec2(0.004, 0.0)).rgb)),
        max(detectOcean(texture2D(uTerrainMap, vUv + vec2(0.0, 0.006)).rgb),
            detectOcean(texture2D(uTerrainMap, vUv - vec2(0.0, 0.006)).rgb))
      );
      float lat = abs(localN.y);
      float latWeight = smoothstep(0.84, 0.20, lat);
      float desertPenalty = 1.0 - 0.70 * smoothstep(0.20, 0.36, albedo.r - albedo.b);
      vec3 r1 = OCTAVE_ROT * localN;
      float region = noise3(localN * 14.0);
      float metro = noise3(r1 * 64.0);
      float cluster = noise3(localN * 195.0);
      float grid = noise3(r1 * 520.0);

      float density = smoothstep(0.44, 0.80, region + coastal * 0.28)
                    * smoothstep(0.48, 0.82, metro + coastal * 0.22)
                    * smoothstep(0.46, 0.78, cluster)
                    * (0.35 + 0.65 * smoothstep(0.48, 0.84, grid));
      float cityGlow = density * landMask * (1.0 - iceMask) * latWeight * desertPenalty * nightMask * padFade;
      vec3 cityCol = mix(vec3(1.0, 0.58, 0.20), vec3(1.0, 0.88, 0.62), smoothstep(0.30, 0.85, grid));
      surface += cityCol * cityGlow * 1.35;
    }
  }

  // Calibrated Rayleigh aerial perspective matched analytically to the atmosphere shell at the horizon
  float discAtmo = uCamAltNorm < 1.0
    ? (b * b - uCAtmo)
    : (R_ATMO_NORM * R_ATMO_NORM - dot(dPerp, dPerp));
  if (discAtmo > 0.0) {
    float sq = sqrt(discAtmo);
    float tNear = (uCAtmo > 0.0 && b < 0.0)
      ? (uCAtmo / max(1e-7, -b + sq))
      : max(0.0, -b - sq);
    float tAtmoFar = (uCAtmo < 0.0 && b > 0.0)
      ? ((-uCAtmo) / max(1e-7, b + sq))
      : (-b + sq);
    float tFar = min(tAtmoFar, tHitEarth);
    if (tFar > tNear + 1e-6) {
      float grazing = pow(1.0 - ndotv, 2.6);
      float orbitalWeight = smoothstep(70000.0, 220000.0, uCameraAltitude);
      vec3 inScatter;
      vec3 trans;
      integrateAtmosphere(ro, rd, uCEarth, tNear, tFar, sunDir, grazing * orbitalWeight * 0.75, inScatter, trans);

      float hazeStrength = mix(0.28, 1.0, grazing);
      vec3 softTrans = mix(vec3(1.0), trans, mix(0.42, 1.0, grazing));
      surface = surface * softTrans + inScatter * hazeStrength;

      if (orbitalWeight > 0.01) {
        float termBand = exp(-pow((ndotl - 0.02) / 0.16, 2.0));
        float dayLimb = smoothstep(0.02, 0.38, ndotl);
        float rimEdge = pow(grazing, 4.0) * orbitalWeight;
        surface += (vec3(0.08, 0.32, 0.92) * dayLimb * 0.78 + vec3(1.15, 0.34, 0.07) * termBand * 1.05) * rimEdge;
      }
    }
  }

  vec3 color = toneMapHDR(surface, ATMOSPHERE_EXPOSURE);
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
