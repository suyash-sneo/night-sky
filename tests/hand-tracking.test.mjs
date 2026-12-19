import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultCameraMapping, mapCameraPosition, loadCameraMapping, saveCameraMapping, validateCameraMapping } from '../src/perception/coordinate-mapper.ts'
import { HAND_LOSS_MS, HandTracker, TRACK_RETAIN_MS } from '../src/perception/hand-tracker.ts'

function hand(x, y = 0.54, handedness = null) {
  const landmarks = Array.from({ length: 21 }, () => ({ x, y, z: 0 }))
  landmarks[4] = { x: x - 0.01, y: y - 0.14, z: 0 }
  landmarks[8] = { x: x + 0.01, y: y - 0.14, z: 0 }
  for (const index of [5, 9, 13, 17]) landmarks[index] = { x, y: y - 0.11, z: 0 }
  return { landmarks, handedness, gestures: [{ name: 'Open_Palm', score: 0.92 }] }
}

function frame(capturedAtMs, hands, width = 640, height = 480) {
  return { capturedAtMs, completedAtMs: capturedAtMs + 4, inferenceMs: 2, hands, width, height }
}

test('mapping mirrors and inverts once, uses oriented ROI, and rejects points beyond it', () => {
  const mapping = { mirrorX: true, invertY: true, roi: { x: 0.25, y: 0.125, width: 0.5, height: 0.75 } }
  assert.deepEqual(mapCameraPosition({ x: 0.75, y: 0.875 }, mapping), { x: 0, y: 0 })
  assert.deepEqual(mapCameraPosition({ x: 0.25, y: 0.125 }, mapping), { x: 1, y: 1 })
  assert.deepEqual(mapCameraPosition({ x: 0.75, y: 0.875 }, { ...mapping, mirrorX: false, invertY: false }), { x: 1, y: 1 })
  assert.equal(mapCameraPosition({ x: 0.76, y: 0.875 }, mapping), null)
  assert.equal(mapCameraPosition({ x: 0.5, y: NaN }, mapping), null)
})

test('camera settings validate limits, persist calibration, and fall back for inaccessible storage', () => {
  const invalid = validateCameraMapping({ mirrorX: false, invertY: 'true', roi: { x: 0.75, y: -2, width: NaN, height: 10 } })
  assert.deepEqual(invalid, { mirrorX: false, invertY: false, roi: { x: 0.75, y: 0, width: 0.25, height: 1 } })
  const memory = new Map()
  const storage = { getItem: (key) => memory.get(key), setItem: (key, value) => memory.set(key, value) }
  saveCameraMapping(storage, invalid)
  assert.deepEqual(loadCameraMapping(storage), invalid)
  assert.deepEqual(loadCameraMapping({ getItem() { throw new Error('restricted') } }), defaultCameraMapping)
})

test('stable IDs survive detector reordering and carry gesture scores and aspect-correct pinch ratios', () => {
  const tracker = new HandTracker()
  const first = tracker.update(frame(10, [hand(0.25), hand(0.7)]))
  const next = tracker.update(frame(44, [hand(0.69), hand(0.28)]))
  assert.deepEqual(next.map(({id}) => id), first.map(({id}) => id))
  assert.equal(next[0].landmarks[0].x, 0.28)
  assert.equal(next[1].landmarks[0].x, 0.69)
  assert.deepEqual(next[0].gestures, [{ name: 'Open_Palm', score: 0.92 }])
  assert.ok(Math.abs(next[0].pinchRatio - (0.02 * 640 / 480 / 0.11)) < 1e-12)
  assert.ok(next[0].palm.velocity.x < 0)
  assert.ok(next[0].pinch.velocity.x < 0)
  assert.ok(next[0].palm.position.x > next[0].palm.rawPosition.x)
})

test('ambiguous crossing cancels observations until there is a reliable association again', () => {
  const tracker = new HandTracker()
  const first = tracker.update(frame(0, [hand(0.4), hand(0.6)]))
  const crossing = tracker.update(frame(40, [hand(0.501), hand(0.499)]))
  assert.deepEqual(crossing.map(({id}) => id), first.map(({id}) => id))
  assert.ok(crossing.every((track) => track.ambiguous && !track.observed && !track.valid))
  const separated = tracker.update(frame(75, [hand(0.62), hand(0.38)]))
  assert.deepEqual(separated.map(({id}) => id), first.map(({id}) => id))
  assert.ok(separated.every((track) => track.observed && track.reacquired))
  assert.ok(separated.every((track) => track.recentPalm.length === 1 && track.palm.velocity.x === 0))
})

test('short misses preserve identity, meaningful gaps reset history, and stale or invalid data cannot reactivate a track', () => {
  const tracker = new HandTracker()
  const first = tracker.update(frame(0, [hand(0.5)]))[0]
  const missing = tracker.update(frame(35, []))[0]
  assert.equal(missing.capturedAtMs, 0)
  assert.equal(missing.observed, false)
  assert.equal(missing.valid, false)
  const short = tracker.update(frame(70, [hand(0.52)]))[0]
  assert.equal(short.id, first.id)
  assert.equal(short.reacquired, false)
  const invalid = hand(0.52)
  invalid.landmarks[8].x = Infinity
  assert.equal(tracker.update(frame(90, [invalid]))[0].observed, false)
  assert.equal(tracker.update(frame(100, [hand(0.52)], 0))[0].observed, false)
  // One or two missed inferences at ~10–15 fps are a dropout, not a new acquisition.
  const dropout = tracker.update(frame(70 + 140, [hand(0.53)]))[0]
  assert.equal(dropout.id, first.id)
  assert.equal(dropout.reacquired, false)
  tracker.update(frame(230, []))
  const long = tracker.update(frame(210 + HAND_LOSS_MS, [hand(0.55)]))[0]
  assert.equal(long.id, first.id)
  assert.equal(long.reacquired, true)
  assert.deepEqual(long.palm.velocity, { x: 0, y: 0 })
  assert.equal(long.recentPalm.length, 1)
  assert.equal(tracker.update(frame(200, []))[0], long)
  const lastSeen = 210 + HAND_LOSS_MS
  assert.deepEqual(tracker.update(frame(lastSeen + TRACK_RETAIN_MS, [])), [])
  assert.notEqual(tracker.update(frame(lastSeen + TRACK_RETAIN_MS + 1, [hand(0.55)]))[0].id, first.id)
  const counters = tracker.diagnostics
  assert.equal(counters.invalidDetections, 2) // bad landmark + unusable frame size
  assert.equal(counters.reacquisitions, 1)
  assert.ok(counters.staleFrames >= 1 && counters.emptyFrames >= 2)
})

test('ROI exit clears mapped anchors without pinning, and re-entry has an inner margin', () => {
  const tracker = new HandTracker()
  const nearEdge = tracker.update(frame(0, [hand(0.87)]))[0]
  assert.ok(nearEdge.palm.position)
  const outside = tracker.update(frame(35, [hand(0.91)]))[0]
  assert.equal(outside.palm.position, null)
  assert.equal(outside.pinch.position, null)
  assert.equal(outside.valid, false)
  assert.deepEqual(outside.recentPalm, [])
  assert.equal(tracker.update(frame(70, [hand(0.895)]))[0].palm.position, null)
  assert.ok(tracker.update(frame(105, [hand(0.875)]))[0].palm.position)
})

test('trajectory and velocity stay bounded, and mirror changes discard prior motion', () => {
  const tracker = new HandTracker()
  let tracked
  for (let index = 0; index < 80; index++) {
    tracked = tracker.update(frame(index * 12, [hand(0.5 + 0.035 * Math.sin(index))]))[0]
    assert.ok(Math.hypot(tracked.palm.velocity.x, tracked.palm.velocity.y) <= 6)
    assert.ok(tracked.recentPalm.length <= 16)
    assert.ok(tracked.recentPalm.every((point) => tracked.capturedAtMs - point.timestampMs <= 350))
  }
  tracker.setMapping({ ...defaultCameraMapping, mirrorX: false })
  const next = tracker.update(frame(980, [hand(0.55)]))[0]
  assert.notEqual(next.id, tracked.id)
  assert.deepEqual(next.palm.velocity, { x: 0, y: 0 })
  assert.ok(next.palm.position.x > 0.5)
})
