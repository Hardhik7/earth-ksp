// Circular, coplanar ephemerides share the registry's arbitrary simulation epoch.
export function outerPlanets(body, au) {
  function giant(radius, mu, hours, distance, phase, density, scale, top) {
    const atmosphere = { density, scale, fade: 0.8 * top, top };
    return Object.freeze({ ...body('sun', radius, mu, hours * 3600, distance * au, phase, atmosphere), isGasGiant: true });
  }
  return {
    jupiter: giant(69_911_000, 1.26686534e17, 9.925, 5.204, 0.60, 0.16, 27000, 1000000),
    saturn: giant(58_232_000, 3.7931187e16, 10.7, 9.582, 2.72, 0.19, 59500, 1200000),
    uranus: giant(25_362_000, 5.793939e15, -17.24, 19.20, 4.71, 0.42, 27700, 800000),
    neptune: giant(24_622_000, 6.836529e15, 16.11, 30.07, 5.31, 0.45, 19700, 700000),
  };
}
