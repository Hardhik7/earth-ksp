export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const add = (a, b) => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a, b) => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a, s) => vec(a.x * s, a.y * s, a.z * s);
export const length = (a) => Math.hypot(a.x, a.y, a.z);
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const unit = (a) => scale(a, 1 / (length(a) || 1));
export const cross = (a, b) => vec(
  a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x,
);

export function rotate(v, q) {
  const t = scale(cross(q, v), 2);
  return add(v, add(scale(t, q.w), cross(q, t)));
}

export function rotateLocal(q, angularVelocity, dt) {
  const speed = length(angularVelocity);
  if (!speed) return q;
  const halfAngle = speed * dt / 2;
  const axis = scale(angularVelocity, Math.sin(halfAngle) / speed);
  const c = Math.cos(halfAngle);
  const v = add(add(scale(q, c), scale(axis, q.w)), cross(q, axis));
  const w = q.w * c - dot(q, axis);
  const norm = Math.hypot(v.x, v.y, v.z, w);
  return { ...scale(v, 1 / norm), w: w / norm };
}
