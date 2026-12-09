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
  const state={vehicle:compileCraft({core:['methalox-small']}),activeStage:0,comY:2,time:0,
    position:new Vector3(0,6371000,0),attitude:{x:0,y:0,z:0,w:1},landed:true,
    throttle:0,liquidThrust:0,telemetry:{altitude:0,surfaceSpeed:0}};
  const cam=new Vector3(0,0,50),[mist,ice]=effect.group.children;
  function frames(count,map=false,warp=1){
    for(let i=0;i<count;i++){
      state.time+=1/60;
      effect.update(state,state.position,cam,map,warp);
    }
  }
  frames(20); assert.ok(mist.count>0); assert.equal(ice.count,0);
  state.throttle=1; state.liquidThrust=100;
  frames(10); assert.ok(ice.count>0);
  const matrix=new Matrix4();
  ice.getMatrixAt(0,matrix); const y=matrix.elements[13];
  frames(12); ice.getMatrixAt(0,matrix); assert.ok(matrix.elements[13]<y);
  for(const [alt,map,warp] of [[251,false,1],[0,false,10],[0,true,1]]){
    state.telemetry.altitude=0; frames(12); assert.ok(effect.group.visible);
    state.telemetry.altitude=alt; frames(1,map,warp);
    assert.equal(effect.group.visible,false); assert.equal(mist.count+ice.count,0);
  }
  state.vehicle=compileCraft({core:[{id:'srb',stageIndex:0}]});
  frames(60); assert.equal(effect.group.visible,false);
  effect.dispose();
});
