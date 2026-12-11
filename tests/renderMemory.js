import { RGBAFormat, UnsignedByteType } from 'three';
import { WebGLGeometries } from 'three/src/renderers/webgl/WebGLGeometries.js';
import { WebGLInfo } from 'three/src/renderers/webgl/WebGLInfo.js';
import { WebGLProperties } from 'three/src/renderers/webgl/WebGLProperties.js';
import { WebGLTextures } from 'three/src/renderers/webgl/WebGLTextures.js';

// Exercise the renderer's allocation, caching and disposal bookkeeping in Node.
// Only the driver commands are inert. Counters are maintained entirely by Three.
export function createMemoryProbe() {
  const noop = () => {};
  const gl = { TEXTURE0: 33984, TEXTURE_2D: 3553, RGBA: 6408, RGBA8: 32856, SRGB8_ALPHA8: 35907, UNSIGNED_BYTE: 5121,
    createTexture: () => ({}), deleteTexture: noop, texParameteri: noop, generateMipmap: noop };
  const state = { bindTexture: noop, activeTexture: noop, pixelStorei: noop, texStorage2D: noop, texSubImage2D: noop };
  const info = WebGLInfo(gl);
  const geometries = WebGLGeometries(gl, { remove: noop }, info, { releaseStatesOfGeometry: noop });
  const formats = new Map([[RGBAFormat, gl.RGBA], [UnsignedByteType, gl.UNSIGNED_BYTE]]);
  const textures = new WebGLTextures(gl, { has: () => false, get: () => null }, state, WebGLProperties(),
    { maxTextureSize: 4096 }, { convert: value => formats.get(value) }, info);
  return { info, register(resource) {
    if (resource.isTexture) textures.setTexture2D(resource, 0);
    if (resource.isBufferGeometry) geometries.get(null, resource);
  } };
}
