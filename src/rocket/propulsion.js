import { SURFACE_GRAVITY } from '../physics/constants.js';

export function engineOutput(engine, throttle, fuel) {
  const thrust = engine && fuel > 0 ? engine.thrust * throttle : 0;
  return { thrust, flow: thrust ? thrust / (engine.isp * SURFACE_GRAVITY) : 0 };
}

// Over one burn segment each feed has a constant flow and either can run dry first.
export function burnSegment(stage, throttle, fuel, solidFuel, solidLit, duration = Infinity) {
  const liquid = engineOutput(stage.engine, throttle, fuel);
  const solid = engineOutput(stage.booster, Number(solidLit), solidFuel);
  const liquidEnd = liquid.flow ? fuel / liquid.flow : Infinity;
  const solidEnd = solid.flow ? solidFuel / solid.flow : Infinity;
  return {
    duration: Math.min(duration, liquidEnd, solidEnd),
    thrust: liquid.thrust + solid.thrust,
    liquidThrust: liquid.thrust,
    solidThrust: solid.thrust,
    flow: liquid.flow + solid.flow,
    remaining(time) {
      return {
        fuel: time >= liquidEnd ? 0 : Math.max(0, fuel - liquid.flow * time),
        solidFuel: time >= solidEnd ? 0 : Math.max(0, solidFuel - solid.flow * time),
      };
    },
  };
}

