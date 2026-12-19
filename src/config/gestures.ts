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
  // After real loss, cancel or disarm, a still-held pose is blocked until the
  // hand relaxes (releaseDwellMs) or keeps holding it deliberately for this
  // long. This prevents stale replays without trapping a natural open hand in
  // an endless "relax first" state. The normal pose dwell follows.
  reentryDwellMs: 400,
  swipeMinMs: 150,
  swipeMaxMs: 350,
  swipeDistance: 0.15,
  swipeSpeed: 1,
  swipeCoherence: 0.8,
  // Two rapid steps still reject one-frame spikes and work at ~10–15 fps inference.
  swipeMotionSamples: 2,
  // Once a settled open palm starts moving, motion-blurred frames often lose
  // the Open_Palm label. Keep the trajectory while the hand stays non-fist,
  // non-pinch and at least weakly open.
  swipeLooseOpenScore: 0.3,
  swipeLooseFingers: 2,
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
