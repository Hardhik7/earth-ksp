import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EARTH_RADIUS } from '../src/physics/constants.js';
import {
  ATMO_RADIUS_NORM,
  computeCameraMetrics,
  computeSkyTransition,
} from '../src/render/atmosphereMath.js';
import { ATMOSPHERE_FRAGMENT_SHADER, ATMOSPHERE_VERTEX_SHADER } from '../src/render/shaders/atmosphere.glsl.js';
import { CLOUDS_FRAGMENT_SHADER, CLOUDS_VERTEX_SHADER } from '../src/render/shaders/clouds.glsl.js';
import { EARTH_FRAGMENT_SHADER, EARTH_VERTEX_SHADER } from '../src/render/shaders/earth.glsl.js';

const SHADER_MODULES = [
  'src/render/earth.js',
  'src/render/atmosphere.js',
  'src/render/clouds.js',
  'src/render/atmosphereMath.js',
  'src/render/renderer.js',
  'src/render/trajectory.js',
  'src/render/shaders/scattering.glsl.js',
  'src/render/shaders/earth.glsl.js',
  'src/render/shaders/atmosphere.glsl.js',
  'src/render/shaders/clouds.glsl.js',
];

test('computeCameraMetrics preserves sub-meter precision without float cancellation', () => {
  const m1 = computeCameraMetrics({ x: EARTH_RADIUS + 1.5, y: 0, z: 0 });
  assert.ok(Math.abs(m1.altitude - 1.5) < 1e-6);
  assert.ok(m1.cEarth > 0);
  const expectedCEarth = (1.5 / EARTH_RADIUS) * (2 + 1.5 / EARTH_RADIUS);
  assert.ok(Math.abs(m1.cEarth - expectedCEarth) < 1e-12);
  assert.ok(m1.cAtmo < 0, 'Sea-level camera must be strictly inside atmosphere shell');

  const orbit = computeCameraMetrics({ x: EARTH_RADIUS + 12_000_000, y: 0, z: 0 });
  assert.ok(Math.abs(orbit.altitude - 12_000_000) < 1e-3);
  assert.ok(orbit.cAtmo > 0, 'Orbital camera must be outside atmosphere shell');
  assert.ok(ATMO_RADIUS_NORM > 1.02);
});

test('computeSkyTransition progresses smoothly from launchpad to 35 km indigo to 100 km black', () => {
  const pad = computeSkyTransition(0);
  assert.equal(pad.daylight, 1);
  assert.equal(pad.starDarkness, 0);

  const strato = computeSkyTransition(35_000);
  assert.ok(strato.daylight > 0.08 && strato.daylight < 0.25, `Expected dimmed 35 km daylight, got ${strato.daylight}`);
  assert.ok(strato.indigoFactor > 0.75, `Expected strong 35 km indigo factor, got ${strato.indigoFactor}`);
  assert.ok(strato.starDarkness > 0.1 && strato.starDarkness < 0.6);

  const karman = computeSkyTransition(100_000);
  assert.equal(karman.daylight, 0);
  assert.equal(karman.starDarkness, 1);
  assert.equal(karman.indigoFactor, 0);
});

test('all custom shaders include #include <common> and all four logdepthbuf chunks in position', () => {
  const pairs = [
    ['earth', EARTH_VERTEX_SHADER, EARTH_FRAGMENT_SHADER],
    ['atmosphere', ATMOSPHERE_VERTEX_SHADER, ATMOSPHERE_FRAGMENT_SHADER],
    ['clouds', CLOUDS_VERTEX_SHADER, CLOUDS_FRAGMENT_SHADER],
  ];

  for (const [name, vert, frag] of pairs) {
    const vCommon = vert.indexOf('#include <common>');
    const vPars = vert.indexOf('#include <logdepthbuf_pars_vertex>');
    const vPos = vert.indexOf('gl_Position');
    const vDepth = vert.indexOf('#include <logdepthbuf_vertex>');
    assert.ok(vCommon >= 0 && vPars > vCommon, `${name} vertex missing ordered common/logdepthbuf_pars_vertex`);
    assert.ok(vPos > vPars && vDepth > vPos, `${name} vertex logdepthbuf_vertex must follow gl_Position`);

    const fCommon = frag.indexOf('#include <common>');
    const fPars = frag.indexOf('#include <logdepthbuf_pars_fragment>');
    const fColor = frag.indexOf('gl_FragColor');
    const fDepth = frag.indexOf('#include <logdepthbuf_fragment>');
    assert.ok(fCommon >= 0 && fPars > fCommon, `${name} fragment missing ordered common/logdepthbuf_pars_fragment`);
    assert.ok(fColor > fPars && fDepth > fColor, `${name} fragment logdepthbuf_fragment must follow gl_FragColor`);

    assert.ok(!/\d_\d/.test(vert), `${name} vertex contains invalid JS underscore numeric literal`);
    assert.ok(!/\d_\d/.test(frag), `${name} fragment contains invalid JS underscore numeric literal`);
  }
});

test('all render shader modules stay under 300 lines and use ShaderMaterial (never RawShaderMaterial)', () => {
  for (const relPath of SHADER_MODULES) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    const lines = content.trimEnd().split('\n').length;
    assert.ok(lines < 300, `${relPath} has ${lines} lines (limit < 300)`);
    assert.ok(!content.includes('RawShaderMaterial'), `${relPath} must not use RawShaderMaterial`);
  }
});
