import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Group, LatheGeometry, Mesh,
  MeshStandardMaterial, Shape, TorusGeometry, Vector2, Vector3 } from 'three';
import { dockingCollar } from './dockingCollar.js';
import { rocketFinishes as skin } from './rocketTextures.js';

const paint = (color, metalness=.35) => new MeshStandardMaterial({color,metalness,roughness:.48});
const metal = paint(0x98a6ac,.68), dark = paint(0x212b31), amber = paint(0xc28b46);
const glass = paint(0x263f51,.7);
function mesh(node,geometry,material,x=0,y=0,z=0,detail=false) {
  const m=new Mesh(geometry,material);
  m.position.set(x,y,z);
  m.userData.skipPlasmaMirror=detail;
  node.add(m);
  return m;
}
function cyl(n,top,bottom,h,y,mat) {
  return mesh(n,new CylinderGeometry(top,bottom,h,48),mat,0,y);
}
function rod(n,a,b,r,mat) {
  const start=new Vector3(...a), end=new Vector3(...b);
  const dir=end.clone().sub(start);
  const m=mesh(n,new CylinderGeometry(r,r,dir.length(),8),mat,0,0,0,true);
  m.position.addVectors(start,end).multiplyScalar(.5);
  m.quaternion.setFromUnitVectors(new Vector3(0,1,0),dir.normalize());
}
function lathe(n,r,h,points,mat) {
  return mesh(n,new LatheGeometry(points.map(([x,y])=>new Vector2(x*r,y*h)),48),mat);
}
function engine(n,p,r,h) {
  const lip=p.id==='vacuum'? .98:.78;
  const profile=[[lip-.035,-.5],[lip,-.5]];
  for(let i=1;i<=16;i++){
    const t=i/16;
    profile.push([.23+(lip-.23)*(1-t)**1.55,-.5+.7*t]);
  }
  lathe(n,r,h,profile,skin.bell);
  cyl(n,r,.93*r,.16*h,.42*h,skin.collar);
  cyl(n,.42*r,.32*r,.22*h,.25*h,p.id==='vacuum'?skin.foil:metal);
  cyl(n,.41*r,.41*r,.045*h,.16*h,metal);
  for(let i=0;i<3;i++){
    const a=i*2*Math.PI/3, x=Math.cos(a)*r,z=Math.sin(a)*r;
    rod(n,[.72*x,.34*h,.72*z],[.39*x,-.05*h,.39*z],.045*r,metal);
  }
  rod(n,[.59*r,.34*h,0],[.68*r,.08*h,0],.13*r,p.id==='vacuum'?skin.foil:dark);
  rod(n,[.68*r,.08*h,0],[.8*r,-.02*h,0],.075*r,metal);
}
function radial(n,p,r,h,legs) {
  if(p.type==='fin'){
    const shape=new Shape();
    shape.moveTo(.02*r,-.48*h); shape.lineTo(1.98*r,-.45*h);
    shape.lineTo(1.68*r,-.15*h); shape.lineTo(.02*r,.48*h); shape.closePath();
    mesh(n,new ExtrudeGeometry(shape,{depth:.05,bevelThickness:.01,bevelSize:.012,bevelSegments:1}),metal,0,0,-.025);
    mesh(n,new BoxGeometry(.08,h,.1),dark,.04);
  } else if(p.type==='radial_decoupler'){
    for(const s of [-1,1]){
      mesh(n,new BoxGeometry(.33,.14*h,.5),metal,0,s*.43*h);
      for(const z of [-.18,.18]){
        rod(n,[-.13,s*.36*h,z],[.13,-s*.36*h,z],.035,amber);
        mesh(n,new BoxGeometry(.04,.08,.08),dark,.14,s*.43*h,z,true);
      }
    }
  } else {
    const hinge=new Group(); n.add(hinge); legs.push(hinge);
    cyl(hinge,.09,.085,p.reach*.56,-p.reach*.28,metal);
    cyl(hinge,.065,.055,p.reach*.44,-p.reach*.78,skin.bell);
    cyl(hinge,.23,.33,.16,-p.reach,dark);
    rod(hinge,[0,0,.13],[0,-p.reach*.73,0],.035,metal);
    hinge.rotation.z=2.95;
  }
}
function body(n,p,r,h) {
  switch(p.type){
    case 'port': n.add(dockingCollar(r,h)); break;
    case 'rcs':
      cyl(n,.88*r,.88*r,h,0,metal);
      for (let i=0; i<4; i++) {
        const pod = new Group();
        pod.rotation.y = i*Math.PI/2;
        n.add(pod);
        mesh(pod,new BoxGeometry(.24*r,.9*h,.4*r),dark,.88*r);
      }
      break;
    case 'engine': return engine(n,p,r,h);
    case 'tank':
      // Flatten a narrow panel for the raceway inside the catalog envelope.
      const shell=cyl(n,r,r,.96*h,0,skin[p.fuelType]??skin.kerolox);
      const vertices=shell.geometry.attributes.position;
      for(let i=0;i<vertices.count;i++) vertices.setX(i,Math.min(.965*r,vertices.getX(i)));
      shell.geometry.computeVertexNormals();
      for(const s of [-1,1]) cyl(n,r,r,.02*h,s*.49*h,metal);
      rod(n,[.966*r,-.47*h,0],[.966*r,.47*h,0],.034*r,metal);
      break;
    case 'pod':
      cyl(n,.43*r,r,.84*h,-.08*h,skin.pod);
      cyl(n,.34*r,.43*r,.16*h,.42*h,skin.collar);
      for(const sign of [-1,1]){
        const frame=mesh(n,new BoxGeometry(.42*r,.19*h,.07*r),dark,0,.08*h,sign*.60*r,true);
        frame.rotation.x=-sign*Math.atan(.57*r/(.84*h));
        mesh(frame,new BoxGeometry(.32*r,.14*h,.03*r),glass,0,0,sign*.036*r,true);
      }
      break;
    case 'nose': {
      const curve=Array.from({length:25},(_,i)=>[Math.cos(i/24*Math.PI/2),i/24-.5]);
      lathe(n,r,h,[[0,-.5],...curve.slice(0,23)],skin.pod);
      lathe(n,r,h,curve.slice(22),metal);
      break;
    }
    case 'srb':
      cyl(n,r,r,.77*h,-.015*h,skin.srb);
      cyl(n,.05*r,r,.13*h,.435*h,amber);
      cyl(n,.68*r,.87*r,.1*h,-.45*h,skin.bell);
      break;
    case 'stack_decoupler':
      cyl(n,.98*r,.98*r,h,0,skin.collar);
      cyl(n,r,r,.12*h,0,metal);
      break;
    case 'shield': cyl(n,r,.89*r,h,0,skin.shield); break;
    case 'chutes': cyl(n,.81*r,r,h,0,amber); break;
  }
}
export function partMeshes(parts,pivot) {
  const group=new Group();
  group.userData.legs=[];
  for(const p of parts){
    const node=new Group(), r=p.diameter/2;
    node.name=p.key;
    node.position.set(p.x-pivot.x,p.y-pivot.y,p.z-pivot.z);
    if(p.outward) node.rotation.y=-Math.atan2(p.outward.z,p.outward.x);
    group.add(node);
    if(p.id==='capsule-mount'){
      mesh(node,new TorusGeometry(r,.065,8,48),amber).rotation.x=Math.PI/2;
    } else if(['fin','radial_decoupler','landing_legs'].includes(p.type)){
      radial(node,p,r,p.height,group.userData.legs);
    } else body(node,p,r,p.height);
    node.traverse(item=>{
      item.userData.partKey=p.key;
      item.userData.mountIndex=p.mountIndex;
      item.userData.branch=p.branch;
    });
  }
  return group;
}
