export const SURFACE_DETAIL_COMMON_GLSL = /* glsl */ `
const mat3 DETAIL_ROT = mat3(
   0.3520, -0.4752,  0.8064,
   0.8640, -0.1664, -0.4752,
   0.3600,  0.8640,  0.3520
);

vec3 toDetailSpace(vec3 worldPos, vec2 bodyRot) {
  vec3 pBody = vec3(
    bodyRot.x * worldPos.x - bodyRot.y * worldPos.z,
    worldPos.y,
    bodyRot.y * worldPos.x + bodyRot.x * worldPos.z
  );
  return DETAIL_ROT * pBody;
}

vec3 gradToWorld(vec3 gRot, vec2 bodyRot) {
  vec3 gBody = gRot * DETAIL_ROT;
  return vec3(
    bodyRot.x * gBody.x + bodyRot.y * gBody.z,
    gBody.y,
    bodyRot.x * gBody.z - bodyRot.y * gBody.x
  );
}

float hash31P(vec3 p, float period) {
  p = mod(p, period);
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33P(vec3 p, float period) {
  p = mod(p, period);
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Periodic 3D value noise with exact analytic gradient (zero Float32 smearing).
vec4 noise3GradP(vec3 x, float period) {
  vec3 i = floor(x);
  vec3 f = x - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  float a  = hash31P(i + vec3(0.0, 0.0, 0.0), period);
  float b  = hash31P(i + vec3(1.0, 0.0, 0.0), period);
  float c  = hash31P(i + vec3(0.0, 1.0, 0.0), period);
  float d  = hash31P(i + vec3(1.0, 1.0, 0.0), period);
  float e  = hash31P(i + vec3(0.0, 0.0, 1.0), period);
  float f1 = hash31P(i + vec3(1.0, 0.0, 1.0), period);
  float g  = hash31P(i + vec3(0.0, 1.0, 1.0), period);
  float h  = hash31P(i + vec3(1.0, 1.0, 1.0), period);

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f1;
  float k7 = -a + b + c - d + e - f1 - g + h;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z
            + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x
            + k7 * u.x * u.y * u.z;

  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );
  return vec4(val, grad);
}

float computeLanderShadow(vec3 worldPos, vec3 shadowCenter, vec3 shadowAxis, vec4 params) {
  if (params.z <= 0.001) return 1.0;
  vec3 rel = worldPos - shadowCenter;
  float maxR = params.x * (1.0 + params.w) + params.y + 4.0;
  if (dot(rel, rel) > maxR * maxR) return 1.0;

  float along = clamp(dot(rel, shadowAxis), 0.0, params.y);
  float frac = params.y > 0.1 ? (along / params.y) : 0.0;
  float d = length(rel - shadowAxis * along);
  float r = params.x * mix(1.0, 0.72, frac);
  float inner = r * (1.0 - params.w);
  float outer = r * (1.0 + params.w * 0.85);
  float mask = 1.0 - smoothstep(inner, outer, d);
  float tailFade = mix(1.0, 0.72, frac);
  return 1.0 - mask * tailFade * params.z;
}
`;

export const EARTH_CLOSE_DETAIL_GLSL = /* glsl */ `
void evalEarthOceanDetail(
  vec3 dMid,
  vec3 dFine,
  vec3 dRot,
  float dist,
  float waveTime,
  out vec3 outGradRot,
  out float outFoam
) {
  outGradRot = vec3(0.0);
  outFoam = 0.0;
  float wSwell = 1.0 - smoothstep(2200.0, 34000.0, dist);
  if (wSwell <= 0.002) return;

  vec3 swellDriftA = vec3(0.11, -0.05, 0.07) * waveTime;
  vec3 swellDriftB = vec3(-0.08, 0.06, 0.09) * waveTime;
  vec4 nSwellA = noise3GradP((dMid + dRot) / 128.0 + swellDriftA, 128.0);
  vec4 nSwellB = noise3GradP((dMid + dRot) / 64.0 + swellDriftB + vec3(19.0, 7.0, 31.0), 256.0);
  outGradRot += (nSwellA.yzw * 0.24 + nSwellB.yzw * 0.18) * wSwell;
  float crest = (nSwellA.x * 0.55 + nSwellB.x * 0.45);

  float wChop = 1.0 - smoothstep(280.0, 4200.0, dist);
  if (wChop > 0.002) {
    vec3 chopDriftA = vec3(0.28, 0.14, -0.22) * waveTime;
    vec3 chopDriftB = vec3(-0.22, 0.26, 0.18) * waveTime;
    vec4 nChopA = noise3GradP((dFine + dRot) / 16.0 + chopDriftA, 64.0);
    vec4 nChopB = noise3GradP((dFine + dRot) / 8.0 + chopDriftB + vec3(11.0, 29.0, 5.0), 128.0);
    outGradRot += (nChopA.yzw * 0.26 + nChopB.yzw * 0.22) * wChop;
    crest = mix(crest, crest * 0.55 + (nChopA.x * 0.5 + nChopB.x * 0.5) * 0.45, wChop);
  }

  float wRipple = 1.0 - smoothstep(35.0, 480.0, dist);
  if (wRipple > 0.002) {
    vec3 ripDrift = vec3(-0.62, 0.44, 0.51) * waveTime;
    vec4 nRip = noise3GradP((dFine + dRot) / 2.0 + ripDrift, 512.0);
    outGradRot += nRip.yzw * 0.28 * wRipple;
    crest += (nRip.x - 0.5) * 0.22 * wRipple;
  }

  float wMicro = 1.0 - smoothstep(6.0, 85.0, dist);
  if (wMicro > 0.002) {
    vec3 microDrift = vec3(1.15, -0.92, 0.78) * waveTime;
    vec4 nMicro = noise3GradP((dFine + dRot) / 0.5 + microDrift, 2048.0);
    outGradRot += nMicro.yzw * 0.22 * wMicro;
  }

  float foamMask = smoothstep(0.66, 0.86, crest) * (0.30 * wSwell + 0.70 * wChop);
  outFoam = clamp(foamMask, 0.0, 0.65);
}

void evalEarthLandDetail(
  vec3 dCoarse,
  vec3 dMid,
  vec3 dFine,
  vec3 dRot,
  float dist,
  vec3 albedo,
  float iceMask,
  out vec3 outGradRot,
  out vec3 outAlbedo
) {
  outGradRot = vec3(0.0);
  outAlbedo = albedo;
  float wMacro = 1.0 - smoothstep(4500.0, 56000.0, dist);
  if (wMacro <= 0.002) return;

  float desertMask = smoothstep(0.06, 0.22, albedo.r - albedo.b) * (1.0 - iceMask);
  float vegMask = smoothstep(0.01, 0.09, albedo.g - albedo.r * 0.85) * (1.0 - iceMask) * (1.0 - desertMask);
  float rockMask = clamp(1.0 - desertMask - vegMask - iceMask, 0.0, 1.0);

  vec4 n1 = noise3GradP((dCoarse + dRot) / 1024.0, 128.0);
  float ridge1 = 1.0 - abs(n1.x * 2.0 - 1.0);
  float sgn1 = n1.x < 0.5 ? 1.0 : -1.0;
  vec3 g1 = mix(n1.yzw, n1.yzw * (2.0 * sgn1 * ridge1), 0.55);
  outGradRot += g1 * 0.36 * wMacro;
  float shade = (n1.x - 0.5) * 0.24 * wMacro + (ridge1 - 0.5) * 0.14 * wMacro;

  float wMeso = 1.0 - smoothstep(900.0, 13000.0, dist);
  if (wMeso > 0.002) {
    vec4 n2 = noise3GradP((dMid + dRot) / 128.0 + vec3(13.0, 29.0, 7.0), 128.0);
    float ridge2 = 1.0 - abs(n2.x * 2.0 - 1.0);
    float sgn2 = n2.x < 0.5 ? 1.0 : -1.0;
    vec3 g2 = mix(n2.yzw, n2.yzw * (2.0 * sgn2 * ridge2), 0.45 + 0.30 * rockMask);
    outGradRot += g2 * 0.42 * wMeso;
    shade += (n2.x - 0.5) * 0.28 * wMeso + (ridge2 - 0.5) * 0.14 * wMeso;
  }

  float wLocal = 1.0 - smoothstep(140.0, 1900.0, dist);
  if (wLocal > 0.002) {
    vec4 n3 = noise3GradP((dFine + dRot) / 16.0 + vec3(23.0, 5.0, 41.0), 64.0);
    outGradRot += n3.yzw * (0.44 + 0.18 * rockMask) * wLocal;
    shade += (n3.x - 0.5) * 0.32 * wLocal;
  }

  float wClose = 1.0 - smoothstep(18.0, 260.0, dist);
  if (wClose > 0.002) {
    vec4 n4 = noise3GradP((dFine + dRot) / 2.0 + vec3(7.0, 17.0, 31.0), 512.0);
    outGradRot += n4.yzw * 0.46 * wClose;
    shade += (n4.x - 0.5) * 0.30 * wClose;
  }

  float wTouch = 1.0 - smoothstep(3.0, 45.0, dist);
  if (wTouch > 0.002) {
    vec4 n5 = noise3GradP((dFine + dRot) / 0.5 + vec3(43.0, 11.0, 19.0), 2048.0);
    outGradRot += n5.yzw * 0.38 * wTouch;
    shade += (n5.x - 0.5) * 0.24 * wTouch;
  }

  float slope = clamp(length(outGradRot) * 0.55, 0.0, 1.0);
  vec3 rockTint = vec3(0.11, 0.10, 0.09);
  vec3 sandTint = vec3(0.24, 0.18, 0.11);
  vec3 soilTint = vec3(0.06, 0.09, 0.04);
  vec3 snowTint = vec3(0.55, 0.60, 0.66);
  vec3 strata = desertMask * sandTint + vegMask * soilTint + iceMask * snowTint + rockMask * rockTint;
  vec3 tinted = mix(albedo, strata, slope * 0.34 * wMacro);
  outAlbedo = max(vec3(0.008), tinted * (1.0 + clamp(shade, -0.42, 0.45)));
}
`;
