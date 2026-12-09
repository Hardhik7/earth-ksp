import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Matrix4, Vector3 } from 'three';
import { EARTH_RADIUS } from '../src/physics/constants.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { catalog } from '../src/rocket/catalog.js';
import { partMeshes } from '../src/render/partMeshes.js';
import { rocketFinishes } from '../src/render/rocketTextures.js';
import { createCryoEffect } from '../src/render/cryoEffect.js';
import { createPlumeEffect } from '../src/render/plumeEffect.js';
import { createConformalMirror } from '../src/render/plasmaGeometry.js';

import { highlightStack } from '../src/render/rocketView.js';

const origin=new Vector3();
test('symmetry groups highlight and restore shared finishes on every mesh',()=>{
  for(const symmetry of [2,4]){
    const [stage]=compileCraft({core:[{id:'kerolox-medium',key:'core'}],radial:[
      {parent:'core',symmetry,stageIndex:0,parts:[{id:'srb',stageIndex:0}]}
    ]});
    const group=partMeshes(stage.nodes,origin);
    const keys=new Set(stage.nodes.filter(p=>p.type==='srb').map(p=>p.key));
    assert.equal(keys.size,symmetry);
    highlightStack(group,keys);
    group.traverse(m=>{
      if(!m.isMesh) return;
      assert.equal(m.material!==m.userData.originalMaterial,keys.has(m.userData.partKey));
      assert.equal(m.userData.originalMaterial.emissive.getHex(),0);
    });
    highlightStack(group,new Set());
    group.traverse(m=>{if(m.isMesh) assert.equal(m.material,m.userData.originalMaterial);});
  }
});
test('catalog meshes build headlessly and retain compiled attachment planes and selection keys',()=>{
  for(const mat of Object.values(rocketFinishes)){
    assert.ok(mat.isMeshStandardMaterial);
    assert.equal(mat.map,null);
  }
  for(const spec of Object.values(catalog)){
    const [stage]=compileCraft({core:[{id:spec.id,stageIndex:0}]});
    const p=stage.nodes[0], view=partMeshes(stage.nodes,origin);
    assert.equal(stage.height,spec.height);
    assert.equal(p.diameter,spec.diameter);
    let count=0;
    view.traverse(m=>{
      if(m.isMesh){count++; assert.equal(m.userData.partKey,p.key);}
    });
    assert.ok(count>0,spec.id);
    const box=new Box3().setFromObject(view,true);
    if(p.height>0){
      assert.ok(Math.abs(box.min.y)<1e-6,spec.id+' bottom');
      assert.ok(Math.abs(box.max.y-p.height)<1e-6,spec.id+' top');
      if(!['fin','radial_decoupler'].includes(p.type))
        assert.ok(Math.abs(box.max.x-p.diameter/2)<1e-6,spec.id+' radius');
    }
    const mirror=createConformalMirror(view,rocketFinishes.collar);
    for(const {src} of mirror.pairs) assert.equal(Boolean(src.userData.skipPlasmaMirror),false);
  }
});

test('cryo pools vent, shed falling ice at ignition and clear when ineligible',()=>{
  const effect=createCryoEffect();
  const vehicle=compileCraft({core:[{id:'trainer',stageIndex:0},'methalox-small']});
  const state={vehicle,activeStage:0,comY:2,time:0,
    position:new Vector3(0,EARTH_RADIUS,0),attitude:{x:0,y:0,z:0,w:1},landed:true,
    throttle:0,engines:[],telemetry:{altitude:0,surfaceSpeed:0}};
  const cam=new Vector3(0,0,50),[mist,ice]=effect.group.children;
  assert.equal(effect.group.children.length,2);
  assert.ok(mist.isInstancedMesh && ice.isInstancedMesh);
  assert.ok(mist.instanceMatrix.count>=90 && mist.instanceMatrix.count<=110);
  assert.ok(ice.instanceMatrix.count>=220 && ice.instanceMatrix.count<=260);
  for (const mesh of [mist,ice]) {
    const {vertexShader,fragmentShader}=mesh.material;
    assert.match(vertexShader,/#include <common>[\s\S]+<logdepthbuf_pars_vertex>[\s\S]+<logdepthbuf_vertex>/);
    assert.match(fragmentShader,/#include <common>[\s\S]+<logdepthbuf_pars_fragment>[\s\S]+<logdepthbuf_fragment>/);
  }
  function frames(count,map=false,warp=1){
    for(let i=0;i<count;i++){
      state.time+=1/60;
      effect.update(state,state.position,cam,map,warp);
    }
  }
  frames(20); assert.ok(mist.count>0); assert.equal(ice.count,0);
  state.throttle=1;
  state.engines=[{part:vehicle[0].nodes[0],thrust:150_000}];
  frames(10); assert.ok(ice.count>0); assert.equal(ice.material.uniforms.uThrottle.value,1);
  const matrix=new Matrix4();
  ice.getMatrixAt(0,matrix); const y=matrix.elements[13];
  frames(12); ice.getMatrixAt(0,matrix); assert.ok(matrix.elements[13]<y);
  state.landed=false;
  state.telemetry.altitude=350; frames(1); assert.ok(effect.group.visible);
  for(const [alt,map,warp] of [[351,false,1],[270,false,10],[270,true,1]]){
    state.telemetry.altitude=270; frames(20); assert.ok(effect.group.visible);
    assert.ok(mist.count>0 && ice.count>0);
    state.telemetry.altitude=alt; frames(1,map,warp);
    assert.equal(effect.group.visible,false); assert.equal(mist.count+ice.count,0);
    frames(10,map,warp); assert.equal(mist.count+ice.count,0);
  }
  state.telemetry.altitude=310; frames(20); assert.equal(mist.count+ice.count,0);
  state.telemetry.altitude=0; state.landed=true;
  state.vehicle=compileCraft({core:[{id:'srb',stageIndex:0},'methalox-small']});
  state.engines=[{part:state.vehicle[0].nodes[0],thrust:800_000}];
  frames(60); assert.equal(effect.group.visible,false);
  assert.equal(mist.count+ice.count,0);
  effect.dispose();
});

test('cryo ice sheds from wet crossfeed tanks before falling back to the core feed', () => {
  const vehicle = compileCraft({
    core: [{ id: 'trainer', stageIndex: 0 }, { id: 'methalox-small', key: 'core' }],
    radial: [{
      parent: 'core', symmetry: 2, stageIndex: 0, crossfeed: true, surfaceRadius: 4, parts: ['methalox-small'],
    }],
  });
  const [engine, core] = vehicle[0].nodes;
  const tanks = vehicle[0].nodes.filter(p => p.type === 'tank');
  const state = {
    vehicle, activeStage: 0, comY: 2, time: 0, position: { x: 0, y: EARTH_RADIUS, z: 0 },
    attitude: { x: 0, y: 0, z: 0, w: 1 }, throttle: 1, telemetry: { altitude: 0 },
    engines: [{ part: engine, thrust: engine.thrust }],
    propellant: Object.fromEntries(tanks.map(tank => [tank.key, tank.capacity])),
  };
  for (const crossfeedActive of [true, false]) {
    if (!crossfeedActive) {
      for (const tank of tanks) {
        if (tank.branch) state.propellant[tank.key] = 0;
      }
    }
    const effect = createCryoEffect();
    effect.update(state);
    const [, ice] = effect.group.children;
    assert.ok(ice.count > 0);
    const matrix = new Matrix4();
    for (let i = 0; i < ice.count; i++) {
      ice.getMatrixAt(i, matrix);
      const radius = Math.hypot(matrix.elements[12], matrix.elements[14]);
      assert.equal(radius > core.diameter / 2 + 0.2, crossfeedActive);
    }
    effect.dispose();
  }
});

function shaderDeclarations(shader, qualifier) {
  const pattern = new RegExp(`\\b${qualifier}\\s+(\\w+)\\s+(\\w+)\\s*;`, 'g');
  return new Map(Array.from(shader.matchAll(pattern), ([,type,name]) => [name,type]));
}

test('plume shader uniforms and varyings match the material and connected shader stage', () => {
  const effect = createPlumeEffect();
  const vehicle = compileCraft({ core: [{ id: 'trainer', stageIndex: 0 }, 'methalox-small'] });
  const part = vehicle[0].nodes[0];
  effect.update({
    vehicle, activeStage: 0, comY: 2, time: 1, position: { x: 0, y: EARTH_RADIUS, z: 0 },
    attitude: { x: 0, y: 0, z: 0, w: 1 }, engines: [{ part, thrust: part.thrust }],
  });
  for (const { material } of effect.group.children[0].children) {
    const { vertexShader, fragmentShader, uniforms } = material;
    const allUniforms = new Map();
    for (const shader of [vertexShader, fragmentShader]) {
      const declared = shaderDeclarations(shader, 'uniform');
      for (const name of shader.match(/\bu[A-Z]\w*\b/g)) assert.ok(declared.has(name), name);
      for (const [name, type] of declared) {
        assert.ok(Object.hasOwn(uniforms, name), name);
        assert.equal(allUniforms.get(name) ?? type, type, name);
        allUniforms.set(name, type);
      }
    }
    assert.deepEqual(Object.keys(uniforms).sort(), [...allUniforms.keys()].sort());
    assert.equal(allUniforms.get('uPlumeBend'), 'vec2');
    assert.deepEqual(shaderDeclarations(fragmentShader, 'varying'), shaderDeclarations(vertexShader, 'varying'));
  }
  effect.dispose();
});

test('plume stays visible at launch, during turns and in vacuum with bounded, damped bend', () => {
  const effect = createPlumeEffect();
  const vehicle = compileCraft({ core: [{ id: 'trainer', stageIndex: 0 }, 'kerolox-small'] });
  const part = vehicle[0].nodes[0];
  const engines = [{ part, thrust: part.thrust }];
  const state = {
    vehicle, activeStage: 0, comY: 2, time: 0, engines, landed: true,
    position: { x: 0, y: EARTH_RADIUS, z: 0 }, velocity: { x: 200, y: 0, z: -200 },
    attitude: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: { x: 4, y: 0, z: 4 },
  };
  effect.update(state);
  const [jet] = effect.group.children;
  const { uniforms } = jet.children[0].material;
  const bend = uniforms.uPlumeBend.value;
  assert.ok(jet.visible && uniforms.uThrottle.value > 0);
  assert.equal(bend.length(), 0);
  state.landed = false;
  state.time += 1 / 60;
  effect.update(state);
  const firstBend = bend.length();
  assert.ok(bend.x < 0 && bend.y > 0 && firstBend < 0.2);
  for (let i = 0; i < 60; i++) {
    state.time += 1 / 60;
    effect.update(state);
    assert.ok(bend.length() <= 0.45 + 1e-12);
  }
  assert.ok(bend.length() > firstBend);
  for (const altitude of [28_000, 170_000]) {
    state.position.y = EARTH_RADIUS + altitude;
    state.time += 1 / 60;
    effect.update(state);
    assert.ok(jet.visible && uniforms.uLength.value > 0);
    assert.ok(bend.toArray().every(Number.isFinite));
  }
  assert.equal(uniforms.uVacuumBlend.value, 1);
  effect.update(state, 10);
  assert.equal(bend.length(), 0);
  assert.ok(jet.visible);
  state.time += 1 / 60;
  effect.update(state);
  assert.ok(bend.length() > 0);
  state.angularVelocity.x = NaN;
  state.angularVelocity.z = Infinity;
  state.velocity.x = NaN;
  state.position.y = EARTH_RADIUS;
  state.time = Infinity;
  effect.update(state);
  effect.update(state);
  assert.ok(bend.toArray().every(Number.isFinite));
  state.engines = [];
  effect.update(state);
  assert.equal(jet.visible, false);
  assert.equal(bend.length(), 0);
  effect.dispose();
});
