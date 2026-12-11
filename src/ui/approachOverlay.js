import { earthCenteredBody, parentState } from '../physics/solarSystem.js';
import { closestApproach } from '../physics/rendezvous.js';
import { sub, add } from '../physics/vectors.js';

export function createApproachOverlay() {
  const data = document.getElementById('ca-data');
  const craftPin = document.getElementById('ca-craft');
  const targetPin = document.getElementById('ca-target');
  let result, epoch, lastId, lastNode;
  return (snapshot, map, pin) => {
    const { time, maneuver, relative } = snapshot;
    const planet = relative.dominantBody === 'sun' && map.planetTarget;
    const target = planet ? { ...parentState(planet, time), soi: 'sun', peerId: planet } : snapshot.target;
    const eligible = target && target.soi === relative.dominantBody && !snapshot.landed && !snapshot.crashed && !target.landed;
    const node = maneuver?.epoch >= time ? maneuver : null;
    if (!eligible) {
      result = null;
      lastId = null;
    } else if (lastId !== target.peerId || lastNode !== node || Math.abs(time - epoch) >= 0.25) {
      const center = earthCenteredBody(target.soi, time);
      const orbit = planet ? { ...target, dominantBody: 'sun' } : { dominantBody: target.soi,
        position:sub(target.position,center.position), velocity:sub(target.velocity,center.velocity) };
      result = closestApproach(node?.postBurn ?? relative, orbit, node ? node.epoch-time : 0);
      epoch = time;
      lastId = target.peerId;
      lastNode = node;
    }
    data.hidden = !result;
    pin(craftPin, result && add(map.center,result.craft));
    pin(targetPin, result && add(map.center,result.target));
    if (!result) return;
    const eta = Math.max(0, Math.round(result.time + epoch - time));
    const text = 'CA: ' + (result.distance/1000).toFixed(2) + ' km · T−' + Math.floor(eta/60) +
      'm ' + eta%60 + 's · Rel ' + result.speed.toFixed(1) + ' m/s · AN/DN ±' + result.inclination.toFixed(2) + '°';
    if (data.textContent !== text) data.textContent = text;
  };
}
