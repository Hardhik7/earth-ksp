import { KARMAN_ALTITUDE } from './constants.js';

const objective = (id, label, test) => ({ id, label, test });
const arrival = body => objective('arrival', 'Enter the sphere of influence', s => s.soi === body);
const landing = body => objective('landing', 'Touch down safely', s => s.soi === body && s.landed && !s.crashed);
const orbit = (body, minimum, label) => objective('orbit', label, s =>
  s.soi === body && !s.landed && Number.isFinite(s.apoapsis) && s.apoapsis >= s.periapsis && s.periapsis >= minimum);
const expedition = body => [
  landing(body),
  objective('eva', 'Step onto the surface', s => s.soi === body && s.eva),
  objective('flag', 'Plant a flag', s => s.flag === body),
];
const mission = (id, tier, title, summary, points, ...objectives) => ({ id, tier, title, summary, points, objectives });
const earth = 'Earth & LEO', lunar = 'Lunar Program', inner = 'Inner Solar System', outer = 'Outer Gas Giants';

export const missionDefs = [
  mission('karman', earth, 'Karman Line', 'Reach space and bring the crew home.', 50,
    objective('space', 'Cross 100 km above Earth', s => s.soi === 'earth' && s.altitude >= KARMAN_ALTITUDE), landing('earth')),
  mission('first-orbit', earth, 'First Orbit', 'Establish a stable Earth orbit.', 100,
    orbit('earth', 150000, 'Raise periapsis and apoapsis to 150 km')),
  mission('docking', earth, 'Orbital Rendezvous & Docking', 'Bring two spacecraft together in orbit.', 150,
    objective('approach', 'Approach within 50 m', s => s.distance <= 50 || s.docked),
    objective('dock', 'Achieve a hard dock', s => s.docked)),
  mission('lunar-orbit', lunar, 'Lunar Orbit', 'Survey the Moon from orbit.', 150,
    arrival('moon'), orbit('moon', 15000, 'Close orbit with periapsis at least 15 km')),
  mission('tranquility', lunar, 'Tranquility Base', 'Establish a landing site on the Moon.', 200, ...expedition('moon')),
  mission('mars-orbit', inner, 'Red Planet Arrival', 'Capture a spacecraft around Mars.', 250,
    arrival('mars'), orbit('mars', 0, 'Capture into a closed Martian orbit')),
  mission('ares', inner, 'Ares Footsteps', 'Leave a marker on the Martian surface.', 300, ...expedition('mars')),
  mission('venera', inner, 'Venera Descent', 'Survive the descent to Venus.', 300, arrival('venus'), landing('venus')),
  mission('jovian', outer, 'Jovian Flyby', 'Make a close pass above Jupiter.', 350, arrival('jupiter'),
    objective('flyby', 'Pass within 250,000 km altitude', s => s.soi === 'jupiter' && s.altitude <= 250000000)),
  mission('saturn', outer, 'Lord of the Rings', 'Survey Saturn and its rings.', 400,
    arrival('saturn'), orbit('saturn', 5000000, 'Close orbit with periapsis at least 5,000 km')),
  mission('ice', outer, 'Ice Giant Expedition', 'Reach the far solar system.', 450,
    objective('arrival', 'Enter Uranus or Neptune SOI', s => ['uranus','neptune'].includes(s.soi))),
];
