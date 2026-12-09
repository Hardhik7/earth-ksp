import { DataTexture, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, InstancedBufferAttribute,
  LinearFilter, MeshStandardMaterial, Object3D, PlaneGeometry, Quaternion, RGBAFormat,
  TetrahedronGeometry, Vector3 } from 'three';

function mistTexture() {
  const size=64, data=new Uint8Array(size*size*4);
  for(let i=0;i<size*size;i++){
    const x=(i%size+.5)/32-1,y=(Math.floor(i/size)+.5)/32-1;
    const edge=Math.max(0,1-x*x-y*y);
    data.set([255,255,255,Math.round(130*edge**2*(.85+.15*Math.cos(x*9+y*5)))],i*4);
  }
  const tex=new DataTexture(data,size,size,RGBAFormat);
  tex.magFilter=tex.minFilter=LinearFilter;
  tex.needsUpdate=true;
  return tex;
}
function pool(count,vapour) {
  const geometry=vapour?new PlaneGeometry(1,1):new TetrahedronGeometry(1);
  const alpha=new InstancedBufferAttribute(new Float32Array(count),1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('particleOpacity',alpha);
  const material=new MeshStandardMaterial({color:vapour?0xe9eff0:0xcde5ee,transparent:true,
    depthWrite:false,roughness:.75,map:vapour?mistTexture():null,side:DoubleSide});
  // Extend the built-in lit shader, retaining its standard logarithmic depth pipeline.
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float particleOpacity; varying float fade;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nfade=particleOpacity;');
    shader.fragmentShader='varying float fade;\n'+shader.fragmentShader.replace(
      '#include <alphamap_fragment>','#include <alphamap_fragment>\ndiffuseColor.a *= fade;');
  };
  const mesh=new InstancedMesh(geometry,material,count);
  mesh.count=0; mesh.frustumCulled=false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const slots=Array.from({length:count},()=>({pos:new Vector3(),vel:new Vector3(),life:0,age:0,size:0}));
  return {mesh,alpha,slots,vapour,cursor:0,credit:0};
}

export function createCryoEffect() {
  const vapour=pool(48,true), ice=pool(72,false), pools=[vapour,ice];
  const group=new Group(), dummy=new Object3D(), axis=new Vector3(), up=new Vector3();
  const q=new Quaternion(), aim=new Vector3();
  group.add(vapour.mesh,ice.mesh); group.visible=false;
  let vehicle,stage,tanks=[],last=NaN,ignition=Infinity,seed=1337;
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  function clear(){
    for(const p of pools){
      p.mesh.count=p.credit=0;
      for(const s of p.slots) s.life=0;
    }
    group.visible=false;
  }
  function sheddingTank(state,start){
    for(let j=0;j<tanks.length;j++){
      const tank=tanks[(start+j)%tanks.length];
      if(state.propellant?.[tank.key]===0) continue;
      if(!state.engines) return tank;
      for(let k=0;k<state.engines.length;k++){
        const engine=state.engines[k].part;
        if(engine.type==='engine' && engine.section===tank.section &&
          (engine.branch===tank.branch || tank.crossfeed || engine.crossfeed)) return tank;
      }
    }
  }
  function update(state,origin,camera,mapActive=false,warp=1){
    const t=state.time, alt=state.telemetry?.altitude ?? Infinity;
    if(vehicle!==state.vehicle || stage!==state.activeStage || t<last){
      clear(); ignition=Infinity;
      vehicle=state.vehicle; stage=state.activeStage;
      tanks=vehicle.slice(stage).flatMap(section=>section.nodes.filter(n=>n.type==='tank'));
    }
    const dt=Number.isFinite(last)?Math.max(0,Math.min(.12,t-last)):1/60;
    last=t;
    if(alt>250 || mapActive || warp>4 || !tanks.length || state.crashed || state.dominantBody==='moon'){
      if(group.visible) clear();
      return;
    }
    const {x,y,z,w}=state.attitude;
    q.set(x,y,z,w);
    up.copy(state.position).normalize();
    const lit=state.throttle>.1 && state.liquidThrust>0;
    if(lit && alt<180 && ignition===Infinity) ignition=t;
    for(const p of pools){
      const vent=p.vapour;
      const emit=vent ? alt<150 && (state.landed || state.telemetry.surfaceSpeed<45)
        : lit && alt<180 && t-ignition<6;
      if(emit) p.credit+=dt*(vent?16:31);
      while(p.credit>=1){
        p.credit--;
        const start=Math.floor(random()*tanks.length);
        const tank=vent?tanks[start]:sheddingTank(state,start);
        if(!tank) continue;
        const s=p.slots[p.cursor++%p.slots.length];
        const angle=vent ? .45 : random()*Math.PI*2, radius=tank.diameter*.5;
        axis.set(Math.cos(angle),0,Math.sin(angle));
        s.pos.copy(axis).multiplyScalar(radius);
        s.pos.x+=tank.x; s.pos.z+=tank.z;
        s.pos.y=tank.y-vehicle[stage].base-state.comY+tank.height*(vent?.43:random()-.5);
        s.pos.applyQuaternion(q).add(state.position);
        s.vel.copy(axis).multiplyScalar(vent?1.8:.4+random()).applyQuaternion(q);
        if(state.velocity) s.vel.add(state.velocity);
        s.pos.addScaledVector(s.vel,-dt);
        s.life=1.5+random()*1.2; s.age=0; s.size=vent?.6+random():.05+random()*.13;
      }
      let count=0;
      for(let i=0;i<p.slots.length;i++){
        const s=p.slots[i];
        if(!s.life) continue;
        s.age+=dt;
        if(s.age>=s.life){s.life=0;continue;}
        s.vel.addScaledVector(up,dt*(vent?.18:-11));
        s.pos.addScaledVector(s.vel,dt);
        dummy.position.copy(s.pos).sub(origin);
        if(vent){
          aim.copy(camera ?? defaultCamera).sub(dummy.position).normalize();
          dummy.quaternion.setFromUnitVectors(forward,aim);
          dummy.scale.setScalar(s.size*(.45+s.age));
        } else {
          dummy.rotation.set(i+s.age*2,i*.6+s.age,i*.2+s.age*3);
          dummy.scale.set(s.size,s.size*.14,s.size*.72);
        }
        dummy.updateMatrix(); p.mesh.setMatrixAt(count,dummy.matrix);
        p.alpha.setX(count++,Math.min(1,s.age*7)*(1-s.age/s.life));
      }
      p.mesh.count=count;
      if(count){p.mesh.instanceMatrix.needsUpdate=p.alpha.needsUpdate=true;}
    }
    group.visible=Boolean(vapour.mesh.count || ice.mesh.count);
  }
  function dispose(){
    group.removeFromParent();
    for(const {mesh} of pools){
      mesh.dispose(); mesh.geometry.dispose(); mesh.material.map?.dispose(); mesh.material.dispose();
    }
  }
  return {group,update,dispose};
}
const defaultCamera=new Vector3(0,0,50);
const forward=new Vector3(0,0,1);
