// Initial tuning values for the built-in camera. Distances and velocities use
// the mapped interaction rectangle; pinch distance is relative to palm size.
export const gestureConfig = Object.freeze({
  poseConfidence: 0.70,
  poseReleaseConfidence: 0.55,
  openPalmGeometryConfidence: 0.55,
  openPalmGeometryRelease: 0.48,
  poseDwellMs: 170,
  releaseDwellMs: 85,
  pinchEnterRatio: 0.25,
  pinchReleaseRatio: 0.40,
  pinchDwellMs: 100,
  fistPinchConfidence: 0.60,
  rampMs: 140,
  swipeMinMs: 150,
  swipeMaxMs: 350,
  swipeDistance: 0.15,
  swipeSpeed: 1,
  swipeCoherence: 0.8,
  swipeMotionSamples: 3,
  // Require a settled open palm before each swipe. Suppress repulsion during
  // rapid motion while collecting sufficient displacement for a meteor.
  swipeReadyMs: 120,
  swipeSlowSpeed: 0.30,
  swipeRapidSpeed: 0.70,
  swipeCooldownMs: 600,
  brushMinSeparation: 0.06,
  brushMinScale: 0.75,
  brushMaxScale: 1.40,
  brushSmoothingMs: 100,
})
