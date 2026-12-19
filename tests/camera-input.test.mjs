import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CameraInputProvider } from '../src/input/camera-provider.ts'
import { GestureInputProvider } from '../src/input/gesture-provider.ts'
import { InputRouter } from '../src/input/input-router.ts'
import { PointerState } from '../src/input/pointer.ts'
import { HandTracker, HOLD_GRACE_MS } from '../src/perception/hand-tracker.ts'

function anchor(x, y) {
  const position = { x, y }
  return { cameraPosition: position, rawPosition: position, position, velocity: { x: 9, y: -9 } }
}

function hand(capturedAtMs, pinchRatio, changes = {}) {
  return {
    id: 'hand-1', capturedAtMs, pinchRatio, observed: true, ambiguous: false, reacquired: false, valid: true,
    palm: anchor(.3, .4), pinch: anchor(.4, .2), scale: .1, recentPalm: [], landmarks: [], gestures: [], handedness: null,
    ...changes,
  }
}

function pose(provider, time, ratio, changes) {
  provider.update([hand(time, ratio, changes)], time)
}

function begin(provider, start = 1) {
  pose(provider, start, .5)
  for (const time of [start + 33, start + 66, start + 100, start + 133]) pose(provider, time, .15)
  return start + 133
}

function armedProvider(effect = 'gravity') {
  const provider = new CameraInputProvider()
  provider.setEffect(effect, 0)
  provider.setArmed(true, 0)
  return provider
}

test('manual pinch requires a neutral observation, enter dwell, and release hysteresis', () => {
  const provider = armedProvider()
  for (const time of [1, 34, 67, 101]) pose(provider, time, .1)
  assert.deepEqual(provider.sample(102), [])
  assert.equal(provider.diagnostics.pinchState, 'waiting-neutral')
  pose(provider, 134, .45)
  assert.equal(provider.diagnostics.pinchState, 'neutral')
  pose(provider, 167, .25)
  pose(provider, 200, .25)
  assert.deepEqual(provider.sample(201), [])
  assert.equal(provider.diagnostics.pinchState, 'candidate')
  pose(provider, 234, .25)
  pose(provider, 250, .25)
  const [start] = provider.sample(252)
  assert.ok(start.active && start.pressed)
  assert.equal(provider.sample(253)[0].pressed, false)
  pose(provider, 283, .39)
  assert.ok(provider.sample(285)[0].active)
  pose(provider, 316, .4)
  assert.deepEqual(provider.sample(318), [])
  assert.equal(provider.diagnostics.pinchState, 'neutral')
})

test('all manual effects share pinch activation and select the appropriate mapped anchor', () => {
  for (const effect of ['gravity', 'repulsion', 'nebula', 'meteor']) {
    const provider = armedProvider(effect)
    const time = begin(provider)
    const [sample] = provider.sample(time + 10)
    const trackingAnchor = ['gravity', 'repulsion'].includes(effect) ? hand(time, .15).palm : hand(time, .15).pinch
    assert.ok(sample.active && sample.pressed)
    assert.deepEqual(sample.position, trackingAnchor.position)
    assert.ok(Math.hypot(sample.velocity.x, sample.velocity.y) <= 4)
    provider.setEffect(effect === 'gravity' ? 'nebula' : 'gravity', time + 12)
    pose(provider, time + 33, .1)
    pose(provider, time + 66, .1)
    pose(provider, time + 100, .1)
    assert.deepEqual(provider.sample(time + 101), [])
  }
})

test('manual pinch uses tracked image-aspect-correct landmarks and mirrored viewport anchors', () => {
  const tracker = new HandTracker()
  const provider = armedProvider('nebula')
  let tracked
  for (const [time, ratio] of [[1, .5], [34, .2], [67, .2], [101, .2], [134, .2]]) {
    const landmarks = Array.from({ length: 21 }, () => ({ x: .58, y: .55, z: 0 }))
    for (const index of [5, 9, 13, 17]) landmarks[index] = { x: .58, y: .44, z: 0 }
    const offset = ratio * .11 / (2 * 640 / 480)
    landmarks[4] = { x: .64 - offset, y: .36, z: 0 }
    landmarks[8] = { x: .64 + offset, y: .36, z: 0 }
    tracked = tracker.update({ hands: [{ landmarks, handedness: null, gestures: [] }], capturedAtMs: time, completedAtMs: time + 10, inferenceMs: 4, width: 640, height: 480 })
    provider.update(tracked, time)
  }
  const [sample] = provider.sample(145)
  assert.ok(sample.active && sample.pressed)
  assert.deepEqual(sample.position, tracked[0].pinch.position)
  assert.ok(sample.position.x < .5 && sample.position.y < .5)
})

test('fists and leaving the selected anchor ROI clear active input and require a new pinch', () => {
  const provider = armedProvider('gravity')
  const start = begin(provider)
  assert.equal(provider.sample(start + 1)[0].pressed, true)
  pose(provider, start + 33, .1, { gestures: [{ name: 'Closed_Fist', score: .9 }] })
  assert.deepEqual(provider.sample(start + 34), [])
  for (const time of [start + 66, start + 100, start + 133, start + 166]) pose(provider, time, .1)
  assert.deepEqual(provider.sample(start + 167), [])
  const second = begin(provider, start + 180)
  assert.ok(provider.sample(second + 1)[0].pressed)
  pose(provider, second + 33, .1, { palm: { ...anchor(.3, .4), position: null } })
  assert.deepEqual(provider.sample(second + 34), [])
  for (const time of [second + 66, second + 100, second + 133, second + 166]) pose(provider, time, .1)
  assert.deepEqual(provider.sample(second + 167), [])
})

test('the stable primary hand owns input despite detection order and secondary pinches', () => {
  const provider = armedProvider()
  provider.update([hand(1, .5), hand(1, .5, { id: 'hand-2' })], 1)
  for (const time of [34, 67, 101, 134]) {
    provider.update([hand(time, .1, { id: 'hand-2' }), hand(time, .5)], time)
    assert.deepEqual(provider.sample(time + 1), [])
  }
  assert.equal(provider.diagnostics.primaryHandId, 'hand-1')
  const now = begin(provider, 150)
  assert.equal(provider.sample(now + 1)[0].id, 'hand-1')
  provider.update([hand(now + 33, .1, { ambiguous: true, observed: false }), hand(now + 33, .1, { id: 'hand-2' })], now + 33)
  assert.deepEqual(provider.sample(now + 34), [])
  assert.equal(provider.diagnostics.primaryHandId, 'hand-1')
  provider.update([hand(now + 240, .1, { id: 'hand-2' })], now + 240)
  assert.equal(provider.diagnostics.primaryHandId, 'hand-2')
  assert.deepEqual(provider.sample(now + 241), [])
})

test('short misses hold continuous effects at a stationary anchor and long loss requires a new gesture', () => {
  const provider = armedProvider('repulsion')
  const start = begin(provider)
  const [first] = provider.sample(start + 1)
  provider.update([hand(start, .1, { observed: false, valid: false })], start + 33)
  const [held] = provider.sample(start + 40)
  assert.ok(held.active)
  assert.equal(held.pressed, false)
  assert.deepEqual(held.position, first.position)
  assert.deepEqual(held.velocity, { x: 0, y: 0 })
  pose(provider, start + 66, .1)
  assert.ok(provider.sample(start + 67)[0].active)
  assert.deepEqual(provider.sample(start + 66 + HOLD_GRACE_MS), [])
  const returnAt = start + 66 + HOLD_GRACE_MS + 1
  for (const time of [returnAt, returnAt + 33, returnAt + 66, returnAt + 100]) pose(provider, time, .1)
  assert.deepEqual(provider.sample(returnAt + 101), [])
  assert.equal(provider.diagnostics.active, false)
})

test('meteor presses are consume-once and no held emission is sampled from missing or repeated frames', () => {
  const provider = armedProvider('meteor')
  const start = begin(provider)
  const [first] = provider.sample(start + 1)
  assert.ok(first.active && first.pressed)
  assert.deepEqual(provider.sample(start + 2), [])
  pose(provider, start + 33, .1, { pinch: anchor(.44, .2) })
  const [movement] = provider.sample(start + 34)
  assert.ok(movement.active && !movement.pressed)
  assert.deepEqual(provider.sample(start + 35), [])
  provider.update([], start + 66)
  assert.deepEqual(provider.sample(start + 67), [])
  pose(provider, start + 99, .1, { pinch: anchor(.48, .2) })
  const [restored] = provider.sample(start + 100)
  assert.ok(restored.active && !restored.pressed)
  provider.update([], start + 132)
  assert.deepEqual(provider.sample(start + 133), [])
})

test('stationary pinches launch one meteor despite filtered fingertip settling and jitter', () => {
  const provider = armedProvider('meteor')
  const start = begin(provider)
  const [first] = provider.sample(start + 1)
  assert.ok(first.active && first.pressed)

  for (const [elapsed, displacement, speed] of [[33, .006, .19], [66, .009, .12], [99, .011, .08],
    [132, .012, .05], [165, .0125, .027], [198, .011, .025], [231, .012, .02]]) {
    pose(provider, start + elapsed, .1, { pinch: { ...anchor(.4 - displacement, .2), velocity: { x: -speed, y: 0 } } })
    assert.deepEqual(provider.sample(start + elapsed + 1), [])
    assert.equal(provider.diagnostics.active, true)
  }

  // Both substantial displacement and fresh velocity are needed, with the
  // movement deadband renewed after every eligible held sample.
  pose(provider, start + 264, .1, { pinch: { ...anchor(.36, .2), velocity: { x: -.027, y: 0 } } })
  assert.deepEqual(provider.sample(start + 265), [])
  pose(provider, start + 297, .1, { pinch: { ...anchor(.34, .2), velocity: { x: -.3, y: 0 } } })
  const [moving] = provider.sample(start + 298)
  assert.ok(moving.active && !moving.pressed)
  pose(provider, start + 330, .1, { pinch: { ...anchor(.33, .2), velocity: { x: -.12, y: 0 } } })
  assert.deepEqual(provider.sample(start + 331), [])
  pose(provider, start + 363, .1, { pinch: { ...anchor(.30, .2), velocity: { x: -.3, y: 0 } } })
  assert.ok(provider.sample(start + 364)[0].active)
})

test('press is latched across a release between render frames but is discarded on loss or expiry', () => {
  const provider = armedProvider('meteor')
  let start = begin(provider)
  pose(provider, start + 20, .6)
  const [tap] = provider.sample(start + 21)
  assert.equal(tap.active, false)
  assert.equal(tap.pressed, true)
  assert.deepEqual(provider.sample(start + 22), [])
  start = begin(provider, start + 40)
  provider.update([], start + 20)
  assert.deepEqual(provider.sample(start + 21), [])
  provider.cancel(start + 22)
  start = begin(provider, start + 40)
  for (const time of [start + 33, start + 66, start + 99, start + 132]) pose(provider, time, .6)
  // An unconsumed press expires once it is older than the dropout grace.
  assert.deepEqual(provider.sample(start + HOLD_GRACE_MS), [])
})

test('cancel, disarm and reacquisition discard presses and stale captured frames', () => {
  const provider = armedProvider()
  const start = begin(provider)
  provider.cancel(start + 1)
  assert.equal(provider.diagnostics.armed, true)
  provider.update([hand(start, .5)], start)
  for (const time of [start + 2, start + 35, start + 68, start + 102]) pose(provider, time, .1)
  assert.deepEqual(provider.sample(start + 103), [])
  provider.setArmed(false, start + 104)
  provider.setArmed(true, start + 105)
  const next = begin(provider, start + 106)
  assert.ok(provider.sample(next + 1)[0].pressed)
  pose(provider, next + 33, .1, { reacquired: true })
  assert.deepEqual(provider.sample(next + 34), [])
  pose(provider, next + 66, .1)
  pose(provider, next + 100, .1)
  pose(provider, next + 133, .1)
  assert.deepEqual(provider.sample(next + 134), [])
})

test('camera frame consumption timing measures fresh frames once and omits expired observations', () => {
  const provider = armedProvider()
  pose(provider, 1, .5)
  provider.sample(11)
  provider.sample(12)
  pose(provider, 34, .5)
  provider.sample(64)
  provider.sample(65)
  pose(provider, 67, .5)
  provider.sample(67 + HOLD_GRACE_MS)
  assert.equal(provider.diagnostics.consumptionP50Ms, 10)
  assert.equal(provider.diagnostics.consumptionP95Ms, 30)
  provider.sample(2100)
  assert.equal(provider.diagnostics.consumptionP95Ms, 0)
})

test('input router cancels both sources on mode or readiness changes and uses mouse fallback', () => {
  const pointer = new PointerState()
  const mouse = { cancel: () => pointer.cancel(), sample: (now) => [pointer.sample(now)], dispose: () => pointer.cancel() }
  const camera = new CameraInputProvider()
  const gestures = new GestureInputProvider()
  const router = new InputRouter(mouse, camera, gestures)
  pointer.press({ x: .5, y: .5 }, 1)
  assert.equal(router.sample(2)[0].id, 'mouse')
  router.setMode('camera-manual', 3)
  assert.equal(router.mode, 'mouse')
  assert.equal(router.sample(4)[0].active, false)
  pointer.press({ x: .5, y: .5 }, 5)
  router.setCameraReady(true, 6)
  assert.equal(router.mode, 'camera-manual')
  assert.deepEqual(router.sample(7), [])
  camera.setArmed(true, 7)
  const start = begin(camera, 8)
  pointer.press({ x: .8, y: .8 }, start)
  assert.equal(router.sample(start + 1)[0].id, 'hand-1')
  router.setCameraReady(false, start + 2)
  assert.equal(camera.diagnostics.armed, false)
  assert.equal(router.mode, 'mouse')
  const [fallback] = router.sample(start + 3)
  assert.equal(fallback.id, 'mouse')
  assert.equal(fallback.active, false)
  assert.equal(fallback.pressed, false)
  router.setCameraReady(true, start + 4)
  router.setMode('mouse', start + 5)
  assert.equal(router.mode, 'mouse')
  router.dispose()
})
