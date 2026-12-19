// Visual tuning for the shared effect renderer (mouse, manual camera and
// gestures all use it). Screen-space sizes are fractions of the shorter
// viewport dimension, so effects keep their proportions in any aspect ratio.
// The Effects panel scales these through three user settings; everything else
// is an internal default kept here for review and tuning.
export const effectConfig = Object.freeze({
  // Envelope time constants (seconds). Attack reaches ~95% in 3τ, so drive
  // becomes legible within ~0.25 s. Force release is quick so attraction and
  // repulsion stop promptly after a valid release.
  attackTau: 0.085,
  releaseTau: 0.16,
  // A quick mouse tap or one-shot press keeps its field alive briefly.
  tapHoldSeconds: 0.32,

  gravity: {
    radius: 0.27,            // of short dimension
    tracerRate: 240,         // decorative orbiting tracers per second at full drive
    tracerLife: [1.3, 2.4],  // seconds
    angularSpeed: 2.3,       // rad/s at mid radius; inner orbits turn faster
    inflow: 0.34,            // radius fractions per second
  },
  repulsion: {
    radius: 0.30,
    shockSeconds: 0.95,      // activation wavefront travel time
    shockReach: 1.32,        // wavefront final radius / field radius
    pulseSeconds: 2.4,       // optional subtle sustained pulses (low frequency)
    burst: 90,               // outward sparks at activation
    tracerRate: 46,          // sustained outward sparks per second
  },
  nebula: {
    brushDiameter: 0.12,     // of short dimension
    spacing: 0.19,           // deposit spacing, fraction of brush diameter
    stationaryRate: 3.2,     // deposits per second while the brush is still
    maxDepositsPerFrame: 14,
    life: [2, 5],            // seconds, mapped from Trail persistence
  },
  meteor: {
    trail: 0.26,             // of viewport diagonal (spec range 15–35%)
    travel: 0.62,            // distance covered over life, of viewport diagonal
    life: 0.95,              // seconds at default persistence
    fragments: 11,
    cooldown: 0.17,          // mouse/manual drag re-trigger cooldown (Phase 1)
    dragDistance: 0.55,      // world units the pointer must move between drag meteors
  },
  idleMeteor: {
    interval: [14, 38],      // seconds between autonomous meteors
    gain: 0.55,
  },
  pools: {
    meteor: 12,
    shock: 10,
    puff: 620,
    spark: 1150,
  },
  // Star physics (slope units: screen offsets per unit view depth).
  stars: {
    spring: 10.24,           // ω² of the critically damped baseline recovery (ω = 3.2/s)
    damping: 6.4,            // 2ω; ~95% recovered in ~1.5 s, no overshoot
    maxSpeed: 1.4,
    maxOffset: 0.5,
    gravityPull: 7.5,
    gravitySwirl: 3.4,
    gravitySoftening: 0.18,  // of field radius; pull fades inside it, preventing collapse
    repulsionPush: 7.5,
    fieldSpringRelief: 0.72, // spring suppressed inside an active field
    totalIntensity: 1.6,     // summed force bound for two hands
  },
})

// Slider value (0–1, default 0.5) to the multiplier applied by the renderer.
export const effectIntensityScale = (value: number) => 0.35 + 1.3 * value
export const effectRadiusScale = (value: number) => 0.65 + 0.7 * value
export const persistenceScale = (value: number) => 0.7 + 0.6 * value
export const nebulaLife = (value: number) => effectConfig.nebula.life[0] + (effectConfig.nebula.life[1] - effectConfig.nebula.life[0]) * value
