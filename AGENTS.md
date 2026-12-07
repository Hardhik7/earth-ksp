# AGENTS.md

## Scope and coding rules

Build a browser-based, Kerbal Space Program-inspired rocket simulator using Vite, Three.js, and vanilla JavaScript.

- Use ES modules. No TypeScript, UI frameworks, or external physics engines.
- Keep every handwritten source file under 300 lines. Split modules by responsibility.
- Physics must run independently of rendering, DOM, and Three.js.
- Use SI units throughout: metres, seconds, kilograms, newtons, pascals, radians.
- Runtime must work offline after local dependency installation and build. Bundle all dependencies locally.
- During development, agents may install npm packages and download public-domain assets into public/assets/. Keep all runtime asset dependencies local in public/assets/ or node_modules/. Never hotlink external URLs at runtime. Cap planet textures at 4096 pixels on the longest side.
- Do not replace physical behaviour with scripted altitude, velocity, orbital paths, or fuel consumption.

## Exact constants

Centralize these values in src/physics/constants.js:

export const EARTH_RADIUS = 6_371_000;           // m
export const EARTH_GM = 3.986004418e14;          // m^3/s^2
export const SURFACE_GRAVITY = 9.80665;         // m/s^2; reference g0
export const KARMAN_ALTITUDE = 100_000;         // m
export const ATMOSPHERE_TOP = 140_000;          // m
export const SEA_LEVEL_DENSITY = 1.225;         // kg/m^3
export const ATMOSPHERE_SCALE_HEIGHT = 8_500;   // m; simplified model
export const PHYSICS_STEP = 1 / 60;            // simulated seconds
export const RAILS_WARP_THRESHOLD = 4;

SURFACE_GRAVITY is the conventional surface reference used for Isp conversion. Gravitational acceleration must use EARTH_GM; the supplied radius and GM do not yield exactly 9.80665 m/s². Do not alter either constant to hide this difference.

Use an Earth-centred inertial frame and a spherical, nonrotating Earth for the initial implementation.

## Precision and rendering

- Store all authoritative positions and velocities as 64-bit JavaScript Number components, such as { x, y, z }. Never use THREE.Vector3, Float32Array, GPU buffers, or scene transforms as physics state.
- Store mass, time, orientation, integration intermediates, and orbital parameters as JavaScript numbers.
- Implement a floating origin equal to the active rocket’s current inertial position.
- Render the active rocket at exactly (0, 0, 0) every frame.
- Before GPU upload, subtract that same origin from Earth, launchsite, debris, trajectory points, and starfield anchors using CPU double precision.
- Keep camera position and controls local to the rocket. Rendering must never modify authoritative state.
- Floating-origin subtraction alone is insufficient for a planet-sized mesh: use locally anchored surface patches with LOD or high/low coordinate encoding. Do not send large absolute surface coordinates into float32 vertex calculations.
- Avoid coplanar surfaces and unreasonable near-plane values. Verify surface contact and distant planetary views without visible precision jitter.
- Construct the renderer with both required flags:

new THREE.WebGLRenderer({
  antialias: true,
  logarithmicDepthBuffer: true,
});

Custom depth-writing shaders must support Three.js logarithmic depth.

## Physics and rocket behaviour

### Forces and integration

Compute altitude as length(position) - EARTH_RADIUS and gravity as:

accelerationGravity = -EARTH_GM * position / |position|³

Use coupled RK4 integration for position, velocity, and propellant mass during atmospheric flight, thrusting, and ordinary coast simulation. Evaluate forces using each RK4 intermediate state.

Run fixed simulation steps independently of display frame rate. Reduce achieved warp when processing cannot keep up; never silently discard simulated time.

Use this continuous atmosphere:

h = max(0, altitude)
density = SEA_LEVEL_DENSITY * exp(-h / ATMOSPHERE_SCALE_HEIGHT)
density *= 1 - smoothstep(KARMAN_ALTITUDE, ATMOSPHERE_TOP, h)
density = 0 when h >= ATMOSPHERE_TOP

Implement clamped cubic smoothstep. The Kármán line is a displayed reference, not an abrupt force boundary.

For the initial nonrotating atmosphere:

vAir = velocity
q = 0.5 * density * |vAir|²
dragForce = -0.5 * density * Cd * referenceArea * |vAir| * vAir

Handle zero speed safely. Display current dynamic pressure and Max Q, the maximum recorded since launch.

### Propellant and staging

- Represent engines, tanks, structural parts, and decouplers explicitly.
- Track dry mass and remaining propellant separately; derive total attached mass from parts.
- Compute thrust from throttle and configured engine thrust.
- Burn propellant using massFlow = thrust / (Isp * SURFACE_GRAVITY).
- Apply thrust acceleration using instantaneous mass.
- Validate ideal vacuum burns against deltaV = Isp * SURFACE_GRAVITY * ln(initialMass / finalMass).
- Split steps at fuel exhaustion and staging events. Never permit negative fuel or thrust from an empty engine feed.
- Decoupling removes the detached section’s dry mass, remaining fuel, and assigned decoupler mass exactly once.
- Detached objects inherit their separation position and velocity. Any separation impulse must be explicit.

### Time warp and on-rails flight

Use analytical Keplerian two-body propagation when warp > 4×, altitude > 140,000 m, and thrust is zero.

- Use a universal-variable Kepler solver supporting elliptic, parabolic, and hyperbolic trajectories.
- Propagate from a stored inertial state and epoch; do not approximate rails with large integration steps.
- Thrusting and atmospheric flight require RK4; cap warp at 4× while either applies.
- Switch modes without position, velocity, mass, or time discontinuities.
- Predict and split at the first atmosphere-entry, surface-contact, staging, or burn event. Endpoint-only checks must not skip an atmospheric passage during a large warp step.
- Handle surface collision without tunnelling or NaNs.

## Procedural visuals and sound

Earth visuals may use bundled public-domain assets or procedural CanvasTexture and GLSL. Use deterministic seeds for procedural generation.

Rocket geometry and optional audio may be generated or sourced locally under the asset rules above. Initialize audio only after user interaction.

Atmosphere and cloud shells are visual effects and must not alter collision radius or physics density.

## File structure

index.html
package.json
src/
  main.js
  physics/
    constants.js
    state.js
    vectors.js
    gravity.js
    atmosphere.js
    rk4.js
    kepler.js
    events.js
    simulation.js
  render/
    renderer.js
    floatingOrigin.js
    camera.js
    earth.js
    surfacePatches.js
    clouds.js
    atmosphere.js
    stars.js
    rocketView.js
    shaders/
      earth.glsl
      atmosphere.glsl
  rocket/
    parts.js
    vehicle.js
    propulsion.js
    staging.js
  ui/
    controls.js
    hud.js
    orbitMap.js
    styles.css
  audio/
    engineAudio.js
tests/
  physics.test.js
  kepler.test.js
  staging.test.js

main.js wires modules together. physics/ and rocket/ must not import rendering or UI modules. UI submits commands; rendering consumes simulation snapshots.

## Four-milestone build plan

1. Foundation and precision
   - Establish Vite, constants, numeric state, renderer, floating origin, camera, and procedural Earth/launchsite.
   - Exit: rocket remains at render origin; pad, surface, and orbital views remain stable at real scale; production build loads without external requests.
2. Launch, atmosphere, and staging
   - Implement RK4, gravity, throttle, attitude control, mass flow, drag, collision, staging, and flight telemetry.
   - Exit: fuel exhaustion and decoupling preserve correct mass accounting; ideal vacuum delta-v matches Tsiolkovsky; Max Q records correctly; results are independent of display frame rate.
3. Orbits and time warp
   - Implement orbital elements, trajectory display, Kepler propagation, warp eligibility, and event-boundary transitions.
   - Exit: rails conserve two-body energy and angular momentum within documented tolerances; mode changes are continuous; high warp cannot skip reentry.
4. Visual completion and verification
   - Complete procedural clouds, stars, atmosphere, audio, controls, reset flow, and responsive HUD.
   - Exit: automated physics checks and production build pass; manually verify launch, staging, orbit, warp, and reentry offline; confirm no missing assets, console errors, visible precision jitter, or files exceeding the line limit.