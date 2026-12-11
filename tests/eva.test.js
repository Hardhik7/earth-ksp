import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { createSimulation } from '../src/physics/simulation.js';
import { canEva, fixedNormal, surfaceRadius } from '../src/physics/eva.js';
import { flagSite, createFlagStore } from '../src/physics/flagSites.js';
import { groundVelocity, localFrame } from '../src/physics/earthFrame.js';
import { bodies } from '../src/physics/solarSystem.js';
import { add, dot, length, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { createEvaFlags } from '../src/render/evaFlags.js';
import { createEvaAstronaut } from '../src/render/evaAstronaut.js';
import { createCamera } from '../src/render/camera.js';
import { mapFrame } from '../src/render/trajectory.js';
import { createMemoryProbe } from './renderMemory.js';
import { createSurfaceTerrain } from '../src/render/surfaceTerrain.js';
import { presets } from '../src/render/graphicsSettings.js';

function landed(body) {
  const sim = createSimulation();
  sim.mutateState(s => {
    s.dominantBody = body;
    s.position = scale(unit(vec(.2,.7,.3)), bodies[body].radius - s.bottomY);
    s.velocity = groundVelocity(s.position, body);
  });
  return sim;
}
const near = (a,b,tol) => assert.ok(Math.abs(a-b) <= tol, `${a} differs from ${b} by more than ${tol}`);
const commands = (forward, extra) => ({ evaInput: { forward, ...extra } });

test('EVA entry is limited to intact landed craft on the four supported surfaces', () => {
  for (const id of Object.keys(bodies)) {
    const sim = landed(id);
    sim.applyCommands({ enterEva:true });
    assert.equal(sim.onEva,['earth','mars','venus','moon'].includes(id));
  }
  assert.equal(canEva({ landed:true, dominantBody:"mars", docked:true }),false);
  for (const prop of [{landed:false},{crashed:true}]) {
    const sim = landed('mars');
    sim.mutateState(s => Object.assign(s,prop));
    sim.applyCommands({ enterEva:true });
    assert.equal(sim.onEva,false);
  }
});

test('EVA isolates flight commands, enforces boarding range and refills on board', () => {
  const sim = landed('moon');
  sim.applyCommands({ enterEva:true });
  const original = sim.snapshot();
  sim.step({stage:true, throttle:1, toggleRcs:true, pitch:1, evaInput:{forward:1,sprint:true}},4);
  assert.equal(sim.warpLimit(),1);
  assert.equal(sim.advanceRails(30),0);
  assert.equal(sim.snapshot().activeStage,original.activeStage);
  assert.equal(sim.snapshot().throttle,0);
  assert.ok(sim.snapshot().eva.distance > 12);
  sim.applyCommands({board:true});
  assert.ok(sim.onEva);
  sim.step(commands(-1,{sprint:true}),3);
  assert.ok(sim.snapshot().eva.distance <= 12);
  sim.applyCommands({jetpack:true});
  sim.step(commands(0,{up:true}),.2);
  assert.ok(sim.snapshot().eva.fuel < 100);
  sim.applyCommands({board:true});
  assert.equal(sim.onEva,false);
  sim.applyCommands({enterEva:true});
  assert.equal(sim.snapshot().eva.fuel,100);
});

for (const id of ['moon','mars','earth','venus']) {
  test(id+' has drift-free co-rotation, radial alignment, ballistic jumps and finite jetpack thrust', () => {
    const sim = landed(id);
    sim.applyCommands({enterEva:true});
    const initial = sim.snapshot().eva;
    sim.step({},10);
    let s = sim.snapshot(), e = s.eva;
    near(length(sub(fixedNormal(e.position,id,s.time), unit(initial.position))) * bodies[id].radius,0,1e-5);
    near(length(sub(e.velocity,groundVelocity(e.position,id))),0,1e-5);
    const g = bodies[id].mu / bodies[id].radius**2;
    sim.step(commands(0,{up:true}));
    assert.equal(flagSite(sim.snapshot()),null);
    let maxHeight = 0;
    for (let i=0;i<400;i++) {
      e = sim.snapshot().eva;
      maxHeight = Math.max(maxHeight,length(e.position)-bodies[id].radius);
      near(dot(unit(e.position),e.up),1,2e-14);
      if (e.grounded) break;
      sim.step();
    }
    assert.ok(e.grounded);
    near(maxHeight,3.6**2/(2*g),.015);
    sim.applyCommands({jetpack:true});
    sim.step(commands(0,{up:true}),1);
    s = sim.snapshot(); e = s.eva;
    near(e.fuel,100-100/75,1e-9);
    near(dot(sub(e.velocity,groundVelocity(e.position,id)),e.up),15-g,.055);
    assert.equal(e.grounded,false);
    near(length(sub(e.up,unit(e.position))),0,1e-14);
    sim.step(commands(0,{down:true}),3);
    assert.ok(sim.snapshot().eva.grounded);
  });
}

test('walking follows shared relief, keeps the touchdown pad flat and respects the hull', () => {
  const sim = landed('mars');
  sim.applyCommands({enterEva:true});
  const start = sim.snapshot(), { east } = localFrame(start.relative.position);
  sim.step({ cameraBasis:{camRight:east}, evaInput:{right:-1} },5);
  const blocked = sim.snapshot().eva;
  near(blocked.distance,.36,.01);
  sim.step({ cameraBasis:{camRight:east}, evaInput:{right:1,sprint:true} },22);
  const s = sim.snapshot(), p = s.eva.position, craft = s.relative.position, radius = bodies.mars.radius;
  const expected = surfaceRadius(p,craft,'mars',s.time);
  assert.ok(expected > radius + 1);
  near(length(p),expected,1e-7);
  const scene = new Scene(), terrain = createSurfaceTerrain(scene,'mars',radius);
  const spin = s.time * 2*Math.PI/bodies.mars.rotationPeriod;
  terrain.update(vec(),craft,p,spin,new Vector3(1,0,0),presets.default,s.eva);
  const group = scene.children[0], mesh = group.children[0];
  group.updateMatrixWorld(true);
  const attr = mesh.geometry.attributes.position;
  const middle = new Vector3().fromBufferAttribute(attr,(attr.count-1)/2).applyMatrix4(mesh.matrixWorld);
  near(middle.distanceTo(sub(p,craft)),.08,.002);
  terrain.dispose();
  sim.step(commands(0,{relief:false}));
  near(length(sim.snapshot().eva.position),radius,1e-7);
});

test('flags retain planet-fixed plaque coordinates and release renderer resources on SOI exit', () => {
  const storage = new Map();
  const local = { getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v) };
  const store = createFlagStore(local), sim = landed('moon');
  sim.applyCommands({enterEva:true});
  const site = {...flagSite(sim.snapshot()),name:'Ridge A',plaque:'A soft landing.'};
  store.save(site); store.save(site);
  const restored = createFlagStore(local);
  assert.equal(restored.sites('moon').length,1);
  assert.deepEqual(restored.sites('moon')[0].normal,site.normal);
  sim.applyCommands({board:true});
  sim.step({},5);
  const scene = new Scene(), flags = createEvaFlags(scene,restored), probe = createMemoryProbe();
  const away = landed('mars').snapshot(), here = sim.snapshot();
  for (let i=0;i<4;i++) {
    const label = flags(here,here.position);
    assert.equal(label.site.plaque,site.plaque);
    assert.equal(label.site.name,site.name);
    near(dot(unit(sub(label.position, sub(here.position,here.relative.position))),unit(here.relative.position)),1,1e-9);
    const materials = new Set();
    scene.traverse(({geometry,material}) => {
      if (!geometry) return;
      probe.register(geometry); materials.add(material);
      if (material.map) probe.register(material.map);
    });
    let disposed = 0;
    for (const mat of materials) mat.addEventListener('dispose',()=>disposed++);
    assert.equal(probe.info.memory.geometries,3);
    assert.equal(probe.info.memory.textures,1);
    assert.equal(flags(away,away.position),null);
    assert.equal(scene.children.length,0);
    assert.equal(disposed,materials.size);
    assert.equal(probe.info.memory.geometries,0);
    assert.equal(probe.info.memory.textures,0);
  }
});

test('jetpack thrust ends when the 75-second tank empties', () => {
  const sim = landed('earth');
  sim.applyCommands({enterEva:true});
  sim.applyCommands({jetpack:true});
  sim.step(commands(0,{down:true}),76);
  const e = sim.snapshot().eva;
  near(e.fuel,0,1e-12);
  assert.equal(e.firing,0);
  sim.step(commands(0,{up:true}),1);
  assert.ok(sim.snapshot().eva.grounded);
});

test('EVA orbits a radial astronaut and restores the original flight camera distance', () => {
  const sim = landed('mars'), scene = new Scene(), actor = createEvaAstronaut(scene);
  const { camera, update } = createCamera({addEventListener() {}});
  function frame() {
    const snapshot = sim.snapshot(), map = mapFrame(snapshot,false);
    update(snapshot.position,0,map,1/60,{snapshot});
    actor(snapshot,snapshot.position,1/60,presets['very-low']);
    return snapshot;
  }
  frame();
  const before = camera.position.length();
  sim.applyCommands({enterEva:true});
  sim.applyCommands({helmetLight:true});
  for (let i=0;i<180;i++) frame();
  const e = sim.snapshot().eva, root = scene.children[0];
  assert.equal(root.visible,true);
  near(new Vector3(0,1,0).applyQuaternion(root.quaternion).distanceTo(e.up),0,1e-12);
  const target = root.position.clone().addScaledVector(e.up,1.1);
  // The shared camera keeps a three-metre clearance above the planet.
  near(camera.position.distanceTo(target),8,.25);
  assert.equal(root.getObjectByProperty('isSpotLight',true).visible,false);
  actor(sim.snapshot(),sim.snapshot().position,1/60,presets.default);
  assert.equal(root.getObjectByProperty('isSpotLight',true).visible,true);
  sim.applyCommands({board:true});
  for (let i=0;i<180;i++) frame();
  assert.equal(root.visible,false);
  near(camera.position.length(),before,.001);
});
