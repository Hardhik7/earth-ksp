import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { localFrame } from '../src/physics/earthFrame.js';
import { targetDirection, targetAngles, planeDrag, snapTarget } from '../src/physics/navSphereMath.js';
import { dot, length, rotate, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { createSimulation } from '../src/physics/simulation.js';
import { sasTargetVector, thrustAxis } from '../src/physics/attitude.js';
import { createNavSphere } from '../src/render/navSphere.js';

const rad = degrees => degrees * Math.PI / 180;
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-9, a + ' vs ' + b);

test('local target round trips at cardinal headings and both geographic and pitch poles', () => {
  for (const r of [vec(6371000), vec(0,6371000), vec(0,-6371000), vec(.001,6371000,.002)]) {
    const frame = localFrame(r);
    for (const [i,axis] of [frame.north,frame.east,scale(frame.north,-1),scale(frame.east,-1)].entries()) {
      const heading = i * Math.PI / 2;
      close(dot(targetDirection(frame,heading),axis),1);
      for (const pitch of [-90,-45,0,45,90].map(rad)) {
        const dir = targetDirection(frame,heading,pitch);
        close(length(dir),1);
        const angles = targetAngles(frame,dir,heading);
        close(angles.headingRad,heading); close(angles.pitchRad,pitch);
      }
    }
  }
});

test('plane drags cross north and approach both pitch poles without reversing heading', () => {
  const frame = localFrame(vec(1000)), origin = vec(3,4,6);
  const angles = { headingRad:rad(40), pitchRad:0 };
  for (const kind of ['heading','pitch']) {
    for (const angle of (kind === 'heading' ? [359,359.9,0,.1,1] : [-90,-89.9,0,89.9,90]).map(rad)) {
      const dir = kind === 'heading' ? targetDirection(frame,angle) : targetDirection(frame,angles.headingRad,angle);
      close(planeDrag(kind,frame,angles,origin,unit(sub(dir,origin)),1),angle);
    }
  }
  assert.equal(planeDrag('heading',frame,angles,origin,frame.east,1),null);
  close(snapTarget('pitch',frame,{ ...angles,pitchRad:rad(42) },vec()).pitchRad,rad(45));
  for (const sign of [1,-1]) {
    const velocity = scale(targetDirection(frame,rad(42),rad(1)),sign * 500);
    const snap = snapTarget('heading',frame,angles,velocity);
    close(snap.headingRad,rad(42)); close(snap.pitchRad,rad(1));
  }
});

test('released local target drives SAS to rest and a preset replaces the lock', () => {
  const sim = createSimulation(true);
  sim.mutateState(s => { s.cheats = { freezePhysics:true }; });
  const navTarget = { headingRad:.61, pitchRad:.43 };
  sim.applyCommands({ navTarget });
  const before = sim.snapshot(), target = targetDirection(localFrame(before.relative.position),.61,.43);
  const alignment = s => dot(rotate(thrustAxis,s.attitude),target);
  assert.ok(alignment(before) < .99);
  sim.step({},60);
  const after = sim.snapshot();
  assert.equal(after.sasMode,'navsphere'); assert.ok(after.sas);
  assert.ok(alignment(after) > .999999); assert.ok(length(after.angularVelocity) < .0001);
  sim.applyCommands({ sasMode:'retrograde' });
  assert.equal(sim.snapshot().sasMode,'retrograde');
});

test('scene overlay isolates mobile gestures, follows SAS presets and disposes its resources', () => {
  const scene = new Scene(), camera = new PerspectiveCamera(47,2,.1,1e8);
  camera.position.set(30,20,60); camera.lookAt(0,0,0); camera.updateMatrixWorld();
  const canvas = new EventTarget(), aims = [], rect = { left:0,top:0,width:800,height:400 };
  canvas.getBoundingClientRect = () => rect;
  let capture;
  canvas.setPointerCapture = id => { capture = id; };
  canvas.hasPointerCapture = id => capture === id;
  canvas.releasePointerCapture = () => { capture = null; };
  const sphere = createNavSphere(scene,camera,canvas,aim => aims.push(aim));
  const sim = createSimulation(true), options = { mobile:true,height:10 };
  let s = sim.snapshot();
  let orbitInputs = 0;
  canvas.addEventListener('pointerdown',()=>orbitInputs++);
  function pointer(type,x,y) {
    canvas.dispatchEvent(Object.assign(new Event(type),{ clientX:x, clientY:y, pointerId:7, button:0 }));
  }
  for (const hidden of [{ mobile:false }, { map:true }, { builder:true }, { hidden:true }]) {
    sphere.update(s,{ ...options,...hidden }); assert.equal(sphere.group.visible,false);
    pointer('pointerdown',400,200);
  }
  for (const mode of ['eva','dockingMode']) {
    sphere.update({ ...s,[mode]:true },options); assert.equal(sphere.group.visible,false);
  }
  assert.equal(orbitInputs,4); assert.equal(aims.length,0);
  for (const mode of ['prograde','retrograde','radialOut','normal','target']) {
    sim.applyCommands({ sasMode:mode }); s = sim.snapshot(); sphere.update(s,options);
    const target = sasTargetVector({ ...s,...s.relative });
    const handle = sphere.group.children[3];
    close(dot(handle.position,target),1);
  }
  const handle = sphere.group.children[3].getWorldPosition(new Vector3()).project(camera);
  pointer('pointerdown',400*(1+handle.x),200*(1-handle.y));
  assert.equal(capture,7); assert.equal(orbitInputs,4); assert.equal(sphere.dragging,true);
  pointer('pointermove',410*(1+handle.x),205*(1-handle.y));
  assert.ok(aims.length >= 2);
  sphere.update(s,{ ...options,map:true });
  assert.equal(capture,null); assert.equal(sphere.dragging,false);
  const released = [];
  for (const object of sphere.group.children) for (const resource of [object.geometry,object.material]) {
    released.push(false);
    const index = released.length - 1;
    resource.addEventListener('dispose',()=>{ released[index] = true; });
  }
  sphere.dispose(); assert.ok(released.every(Boolean)); assert.equal(scene.children.length,0);
  pointer('pointerdown',400,200); assert.equal(orbitInputs,5);
});
import { parseHTML } from 'linkedom';
import { readFileSync } from 'node:fs';
import { createMobileFlightHud } from '../src/ui/mobileFlightHud.js';
import { createRightDrawers } from '../src/ui/rightDrawers.js';
import { createControls } from '../src/ui/controls.js';

test('phone visibility toggle and drag pill leave desktop instruments and keyboard axes intact', t => {
  const { document } = parseHTML(readFileSync('index.html','utf8'));
  const media = { matches:false, addEventListener() {} };
  Object.assign(globalThis,{ document,window:new EventTarget(),matchMedia:()=>media });
  t.after(()=>{ delete globalThis.window; delete globalThis.matchMedia; delete globalThis.document; });
  const root = document.querySelector('#flight-interface');
  root.insertAdjacentHTML('beforeend','<div class="mission-drawer" hidden></div>');
  const ball = root.querySelector('#navball'), parent = ball.parentNode;
  const controls = createControls({ inBuilder:()=>false });
  const hud = createMobileFlightHud(root,controls,createRightDrawers(media,()=>{}));
  const toggle = root.querySelector('[data-sphere]');
  toggle.click();
  assert.equal(hud.navSphere.mobile(),false); assert.equal(hud.navSphere.hidden(),false);
  for (const code of ['KeyW','KeyD','KeyQ','KeyZ','Space']) {
    window.dispatchEvent(Object.assign(new Event('keydown'),{ code }));
  }
  const { axes, commands } = controls.read(); hud.applyAxes(axes);
  assert.deepEqual(axes,{ pitch:1,yaw:-1,roll:1,throttleAxis:0 });
  assert.deepEqual(commands,{ throttle:1,stage:true });
  assert.equal(ball.parentNode,parent); assert.equal(ball.hidden,false);
  media.matches = true; hud.reset();
  toggle.click(); assert.ok(hud.navSphere.hidden());
  toggle.click(); assert.equal(hud.navSphere.hidden(),false);
  hud.navSphere.readout({ headingRad:Math.PI/2,pitchRad:Math.PI/4,snapped:true });
  const pill = root.querySelector('.mf-aim');
  assert.equal(pill.textContent,'HDG 090\u00b0 \u00b7 PIT +45\u00b0');
  assert.ok(pill.classList.contains('snapped'));
  hud.navSphere.readout(null); assert.equal(pill.classList.contains('visible'),false);
  hud.dispose();
});
