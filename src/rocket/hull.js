// Axial segments of one part. Radii are fractions of its catalog radius,
// length and centre are fractions of its height measured from the lower face.
const profiles = {
  port: [[1, 1, 1, 0.5, 'steel']], rcs: [[1, 1, 1, 0.5, 'steel']],
  engine: [[0.92, 0.92, 0.34, 0.83, 'graphite'], [0.38, 0.71, 0.68, 0.34, 'steel'], [0.73, 0.76, 0.085, 0.06, 'graphite']],
  tank: [[1, 1, 1, 0.5, 'ivory'], [1.013, 1.013, 0.07, 0.91, 'stripe'],
    ...[0.07, 0.23, 0.76, 0.97].map(y => [1.007, 1.007, 0.012, y, 'steel'])],
  shield: [[1, 0.89, 1, 0.5, 'graphite']],
  chutes: [[0.81, 1, 1, 0.5, 'amber']],
  pod: [[0.49, 1, 0.78, 0.44, 'ivory'], [0.36, 0.49, 0.18, 0.91, 'graphite'],
    [1.009, 1.009, 0.06, 0.03, 'graphite'], [0.59, 0.67, 0.105, 0.62, 'window']],
  stack_decoupler: [[1, 1, 1, 0.5, 'graphite'], [1.025, 1.025, 0.35, 0.5, 'amber']],
  nose: [[0.05, 1, 1, 0.5, 'ivory'], [0.96, 1.01, 0.06, 0.03, 'steel']],
  srb: [[1, 1, 0.77, 0.48, 'ivory'], [0.055, 1, 0.13, 0.935, 'amber'],
    [0.68, 0.87, 0.10, 0.05, 'graphite'], [1.03, 1.03, 0.07, 0.24, 'graphite']],
};
const vacuum = profiles.engine.map((segment, i) => i === 1 ? [0.38, 0.9, ...segment.slice(2)] : segment);

export function hullProfile(part) {
  return part.id === 'vacuum' ? vacuum : profiles[part.type] ?? [];
}
