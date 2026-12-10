import { groundRadius } from './state.js';
import { dot, length, scale, sub } from './vectors.js';

export function contactTime(start, end, dt, sample, epoch = 0, body, depth = () => 0, launchSiteId) {
  const displacement = sub(end.position, start.position);
  const squaredDistance = dot(displacement, displacement);

  const clearance = (position, t) => length(position) - groundRadius(position, epoch + t, body, launchSiteId) - depth(position, t);
  const closest = Math.max(0, Math.min(1, -dot(start.position, displacement) / (squaredDistance || 1)));
  let high = dt;
  if (clearance(end.position, dt) > 0) {
    high = closest * dt;
    if (high === 0 || clearance(sample(high).position, high) > 0) return null;
  }
  let low = 0;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (clearance(sample(mid).position, mid) > 0) low = mid;
    else high = mid;
  }
  return high;
}

export function impactPosition(position, time = 0, body, depth = 0, launchSiteId) {
  return scale(position, (groundRadius(position, time, body, launchSiteId) + depth) / length(position));
}
