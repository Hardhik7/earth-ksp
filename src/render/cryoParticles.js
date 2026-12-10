import {
  DataTexture, DoubleSide, DynamicDrawUsage, ExtrudeGeometry, InstancedBufferAttribute,
  InstancedMesh, LinearFilter, PlaneGeometry, RGBAFormat, ShaderMaterial, Shape, Vector3,
} from 'three';
import { DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { CRYO_FRAGMENT_SHADER, CRYO_VERTEX_SHADER } from './shaders/cryo.glsl.js';

function mistTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size + 0.5) * 2 / size - 1;
    const y = (Math.floor(i / size) + 0.5) * 2 / size - 1;
    const edge = Math.max(0, 1 - x * x - y * y);
    const billows = 0.70 + 0.17 * Math.cos(x * 8 + y * 5) + 0.13 * Math.cos(x * 13 - y * 10);
    data[i * 4 + 3] = Math.round(151 * edge ** 1.7 * billows);
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function iceGeometry() {
  const shape = new Shape();
  shape.moveTo(-0.50, -0.15);
  shape.lineTo(-0.34, -0.37);
  shape.lineTo(0.10, -0.29);
  shape.lineTo(0.28, -0.40);
  shape.lineTo(0.50, -0.08);
  shape.lineTo(0.32, 0.10);
  shape.lineTo(0.38, 0.28);
  shape.lineTo(-0.03, 0.36);
  shape.lineTo(-0.22, 0.21);
  shape.lineTo(-0.42, 0.25);
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 0.075, bevelEnabled: false }).translate(0, 0, -0.0375);
}

export function createPool(count, mist) {
  const geometry = mist ? new PlaneGeometry(1, 1) : iceGeometry();
  const opacity = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('particleOpacity', opacity);
  const uniforms = mist ? { uMistMap: { value: mistTexture() } } : {
    uSunDirection: { value: new Vector3().copy(DEFAULT_SUN_DIRECTION) },
    uRocketUp: { value: new Vector3(0, 1, 0) },
    uNozzlePosition: { value: new Vector3() },
    uThrottle: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms, defines: mist ? { CRYO_MIST: 1 } : {},
    vertexShader: CRYO_VERTEX_SHADER, fragmentShader: CRYO_FRAGMENT_SHADER,
    transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
  });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = mist ? 3.44 : 3.46;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const slots = Array.from({ length: count }, () => ({
    position: new Vector3(), velocity: new Vector3(), spin: new Vector3(),
    life: 0, age: 0, size: 0, phase: 0, venting: false,
  }));
  return { mesh, opacity, slots, mist, cursor: 0, credit: 0, limit: count, density: 1 };
}

