import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gestureConfig as config } from '../src/config/gestures.ts'
import { CameraInputProvider } from '../src/input/camera-provider.ts'
import { GestureInputProvider } from '../src/input/gesture-provider.ts'
import { InputRouter } from '../src/input/input-router.ts'
import { PointerState } from '../src/input/pointer.ts'
import { classifyHold } from '../src/perception/gesture-pose.ts'
import { HOLD_GRACE_MS } from '../src/perception/hand-tracker.ts'

function anchor(position, velocity = { x: 0, y: 0 }) {
  return { position, rawPosition: position, cameraPosition: position, velocity }
}

function hand(time, pose, position = { x: .3, y: .4 }, changes = {}) {
  const gestures = {
    neutral: [{ name: 'Thumb_Up', score: .9 }], fist: [{ name: 'Closed_Fist', score: .95 }],
    palm: [{ name: 'Open_Palm', score: .92 }], pinch: [{ name: 'None', score: .85 }],
  }[pose]
  return {
    id: 'hand-1', capturedAtMs: time, observed: true, ambiguous: false, reacquired: false, valid: true,
    palm: anchor(position), pinch: anchor({ x: position.x + .05, y: position.y - .07 }),
    pinchRatio: pose === 'fist' || pose === 'pinch' ? .15 : .9, scale: .15, gestures,
    landmarks: [], handedness: null, recentPalm: [], ...changes,
  }
}

function armedProvider() {
  const provider = new GestureInputProvider()
  provider.setArmed(true, 0)
  return provider
}

function observe(provider, time, pose, position, changes) {
  provider.update([hand(time, pose, position, changes)], time)
  return provider.sample(time + 1)
}

function hold(provider, pose, start, duration = 210, position, changes) {
  let samples
  for (let elapsed = 0; elapsed <= duration; elapsed += 30) samples = observe(provider, start + elapsed, pose, position, changes)
  return samples
}

function sweep(provider, start, origin, delta, steps = 6, consume = true) {
  const samples = []
  for (let index = 1; index <= steps; index++) {
    const time = start + index * 30
    const position = { x: origin.x + delta.x * index, y: origin.y + delta.y * index }
    provider.update([hand(time, 'palm', position)], time)
    if (consume) samples.push(...provider.sample(time + 1))
  }
  return samples
}

const meteors = (samples) => samples.filter(({ effect }) => effect === 'meteor')

test('first deliberate hold uses fresh dwell, correct anchors and a smooth bounded intensity ramp', () => {
  for (const [pose, effect] of [['fist', 'gravity'], ['palm', 'repulsion'], ['pinch', 'nebula']]) {
    const provider = armedProvider()
    const dwell = pose === 'pinch' ? config.pinchDwellMs : config.poseDwellMs
    for (let time = 1; time < dwell + 1; time += 30) assert.deepEqual(observe(provider, time, pose), [])
    const time = Math.ceil(dwell / 30) * 30 + 1
    const [sample] = observe(provider, time, pose)
    assert.equal(sample.effect, effect)
    assert.ok(sample.active && !sample.pressed && sample.intensity > 0 && sample.intensity < .5)
    assert.deepEqual(sample.position, pose === 'pinch' ? hand(time, pose).pinch.position : hand(time, pose).palm.position)
    assert.ok(provider.sample(time + 61)[0].intensity > sample.intensity)
    assert.ok(hold(provider, pose, time + 62)[0].intensity <= 1)
  }
})

test('fist classifier rejects touching fingertips and lower-confidence open palm needs extended fingers', () => {
  assert.equal(classifyHold(hand(1, 'fist')), 'gravity')
  assert.equal(classifyHold(hand(1, 'pinch', undefined, { gestures: [{ name: 'Closed_Fist', score: .65 }] })), null)
  const gesture = [{ name: 'Open_Palm', score: .6 }]
  assert.equal(classifyHold(hand(1, 'palm', undefined, { gestures: gesture })), null)
  const landmarks = Array.from({ length: 21 }, () => ({ x: .5, y: .7, z: 0 }))
  for (const [index, mcp] of [5, 9, 13, 17].entries()) {
    for (let offset = 0; offset < 4; offset++) landmarks[mcp + offset] = { x: .4 + index * .06, y: .55 - .06 * offset, z: 0 }
  }
  assert.equal(classifyHold(hand(1, 'palm', undefined, { gestures: gesture, landmarks })), 'repulsion')
  const provider = armedProvider()
  assert.equal(hold(provider, 'palm', 1, 210, undefined, { gestures: gesture, landmarks })[0].effect, 'repulsion')
})

test('confidence and pinch ratio hysteresis prevent flicker and new poses need fresh dwell', () => {
  const provider = armedProvider()
  assert.equal(hold(provider, 'fist', 1)[0].effect, 'gravity')
  assert.equal(observe(provider, 241, 'fist', undefined, { gestures: [{ name: 'Closed_Fist', score: .6 }] })[0].effect, 'gravity')
  assert.equal(observe(provider, 271, 'neutral')[0].effect, 'gravity')
  assert.equal(observe(provider, 301, 'fist')[0].effect, 'gravity')
  assert.equal(observe(provider, 331, 'pinch')[0].effect, 'gravity')
  observe(provider, 361, 'pinch')
  observe(provider, 391, 'pinch')
  assert.deepEqual(observe(provider, 421, 'pinch'), [])
  assert.equal(observe(provider, 451, 'pinch')[0].effect, 'nebula')
  assert.equal(observe(provider, 481, 'pinch', undefined, { pinchRatio: .39 })[0].effect, 'nebula')
  for (const time of [511, 541, 571]) assert.equal(observe(provider, time, 'neutral')[0].effect, 'nebula')
  assert.deepEqual(observe(provider, 601, 'neutral'), [])
})

test('pinches outside their mapped ROI cannot fall through to a palm force', () => {
  const provider = armedProvider()
  const changes = { pinch: anchor(null), gestures: [{ name: 'Open_Palm', score: .95 }] }
  assert.deepEqual(hold(provider, 'pinch', 1, 240, undefined, changes), [])
  assert.equal(hold(provider, 'pinch', 271)[0].effect, 'nebula')
  assert.deepEqual(observe(provider, 511, 'pinch', undefined, changes), [])
  assert.deepEqual(hold(provider, 'pinch', 541), [])
})

test('missing detections retain stationary grace only; long loss and ambiguous assignment require release', () => {
  const provider = armedProvider()
  const [first] = hold(provider, 'fist', 1)
  provider.update([], 241)
  const [grace] = provider.sample(242)
  assert.equal(grace.effect, 'gravity')
  assert.deepEqual(grace.position, first.position)
  assert.deepEqual(grace.velocity, { x: 0, y: 0 })
  assert.deepEqual(provider.sample(211 + HOLD_GRACE_MS), [])
  assert.deepEqual(hold(provider, 'fist', 361, 240, undefined, { id: 'hand-2' }), [])
  assert.equal(provider.diagnostics.hands[0].state, 'waiting-release')
  const changes = { id: 'hand-2' }
  hold(provider, 'neutral', 631, 120, undefined, changes)
  assert.equal(hold(provider, 'fist', 781, 210, undefined, changes)[0].effect, 'gravity')
  provider.update([hand(1021, 'fist', undefined, { ...changes, observed: false, ambiguous: true })], 1021)
  assert.deepEqual(provider.sample(1022), [])
  assert.deepEqual(hold(provider, 'fist', 1051, 210, undefined, changes), [])
})

test('cancel/disarm reject stale observations and keep previously held pose blocked; a new gesture can dwell', () => {
  const provider = armedProvider()
  assert.equal(hold(provider, 'fist', 1)[0].effect, 'gravity')
  provider.setArmed(false, 240)
  provider.setArmed(true, 241)
  provider.update([hand(230, 'neutral')], 230)
  assert.deepEqual(hold(provider, 'fist', 251), [])
  assert.equal(hold(provider, 'pinch', 491)[0].effect, 'nebula')
  provider.cancel(731)
  assert.deepEqual(provider.sample(732), [])
  assert.deepEqual(hold(provider, 'pinch', 741), [])
  provider.setArmed(false, 991)
  assert.deepEqual(hold(provider, 'palm', 1001), [])
})

test('coherent swipes emit exactly one event in horizontal, vertical and diagonal directions and suppress repulsion', () => {
  for (const delta of [{ x: .04, y: 0 }, { x: 0, y: -.04 }, { x: .04, y: .03 }]) {
    const provider = armedProvider()
    const origin = { x: .3, y: .5 }
    assert.equal(hold(provider, 'palm', 1, 210, origin)[0].effect, 'repulsion')
    const samples = sweep(provider, 211, origin, delta)
    assert.equal(samples.some(({ effect }) => effect === 'repulsion'), false)
    const [trigger] = meteors(samples)
    assert.equal(meteors(samples).length, 1)
    assert.ok(trigger.pressed && !trigger.active)
    const magnitude = Math.hypot(delta.x, delta.y)
    assert.ok(Math.abs(trigger.velocity.x - delta.x / magnitude) < 1e-8)
    assert.ok(Math.abs(trigger.velocity.y - delta.y / magnitude) < 1e-8)
    assert.deepEqual(provider.sample(393), [])
  }
})

test('fast appearance, one-frame position spikes, and incoherent zigzags cannot become swipes', () => {
  let provider = armedProvider()
  const origin = { x: .25, y: .4 }
  assert.equal(meteors(sweep(provider, 0, origin, { x: .04, y: 0 }, 10)).length, 0)
  provider = armedProvider()
  hold(provider, 'palm', 1, 210, origin)
  assert.equal(meteors(observe(provider, 241, 'palm', { x: .48, y: .4 })).length, 0)
  assert.equal(meteors(hold(provider, 'palm', 271, 210, { x: .48, y: .4 })).length, 0)
  provider = armedProvider()
  hold(provider, 'palm', 1, 210, origin)
  for (let index = 1; index <= 16; index++) {
    assert.equal(meteors(observe(provider, 211 + index * 30, 'palm', { x: .25 + (index % 2) * .09, y: .4 })).length, 0)
  }
})

test('swipe cooldown needs both elapsed time and settled open palm before another swipe', () => {
  const provider = armedProvider()
  const origin = { x: .3, y: .4 }
  hold(provider, 'palm', 1, 210, origin)
  assert.equal(meteors(sweep(provider, 211, origin, { x: .04, y: 0 })).length, 1)
  for (let index = 1; index <= 24; index++) {
    const position = { x: .54 + (index % 2) * .05, y: .4 }
    assert.equal(meteors(observe(provider, 391 + index * 30, 'palm', position)).length, 0)
  }
  hold(provider, 'palm', 1141, 150, { x: .54, y: .4 })
  const again = sweep(provider, 1291, { x: .54, y: .4 }, { x: -.04, y: 0 })
  assert.equal(meteors(again).length, 1)
  assert.ok(meteors(again)[0].velocity.x < -.99)
})

test('meteor events survive release between samples but cancel, missing data, and age prevent replay', () => {
  for (const scenario of ['release', 'missing', 'cancel', 'expired']) {
    const provider = armedProvider()
    const origin = { x: .3, y: .4 }
    hold(provider, 'palm', 1, 210, origin)
    sweep(provider, 211, origin, { x: .04, y: 0 }, 5, false)
    if (scenario === 'release') provider.update([hand(391, 'neutral')], 391)
    if (scenario === 'missing') provider.update([], 391)
    if (scenario === 'cancel') provider.cancel(391)
    const now = scenario === 'expired' ? 361 + HOLD_GRACE_MS : 392
    assert.equal(meteors(provider.sample(now)).length, scenario === 'release' ? 1 : 0)
    assert.equal(meteors(provider.sample(now + 1)).length, 0)
  }
})

test('router delegates automatic effects exclusively and cancels/disarms both camera sources on switch or failure', () => {
  const pointer = new PointerState()
  const mouse = { cancel: () => pointer.cancel(), sample: (now) => [pointer.sample(now)], dispose: () => pointer.cancel() }
  const manual = new CameraInputProvider()
  const gestures = new GestureInputProvider()
  const router = new InputRouter(mouse, manual, gestures)
  router.setMode('camera-gestures', 1)
  assert.equal(router.mode, 'mouse')
  router.setCameraReady(true, 2)
  gestures.setArmed(true, 3)
  hold(gestures, 'fist', 4)
  pointer.press({ x: .6, y: .7 }, 214)
  assert.equal(router.sample(215)[0].effect, 'gravity')
  router.setMode('camera-manual', 216)
  assert.equal(gestures.diagnostics.armed, false)
  assert.deepEqual(router.sample(217), [])
  manual.setArmed(true, 218)
  router.setCameraReady(false, 219)
  assert.equal(manual.diagnostics.armed, false)
  assert.equal(router.sample(220)[0].id, 'mouse')
  assert.equal(router.sample(221)[0].active, false)
})

function pair(provider, time, firstPose, secondPose, firstPosition = { x: .25, y: .4 }, secondPosition = { x: .65, y: .4 }, changes = {}) {
  const first = hand(time, firstPose, firstPosition, { id: 'hand-1', ...changes.first })
  const second = hand(time, secondPose, secondPosition, { id: 'hand-2', ...changes.second })
  provider.update(changes.reverse ? [second, first] : [first, second], time)
  return provider.sample(time + 1)
}

function pairedHold(provider, first, second, start, duration = 210, firstPosition, secondPosition, changes = {}) {
  let samples
  for (let elapsed = 0; elapsed <= duration; elapsed += 30) {
    samples = pair(provider, start + elapsed, first, second, firstPosition, secondPosition, { ...changes, reverse: elapsed % 60 !== 0 })
  }
  return samples
}

test('two hands have independent mixed or matching effects, stable identities and bounded intensity', () => {
  for (const [first, second, firstEffect, secondEffect] of [
    ['fist', 'pinch', 'gravity', 'nebula'], ['palm', 'fist', 'repulsion', 'gravity'],
    ['fist', 'fist', 'gravity', 'gravity'], ['palm', 'palm', 'repulsion', 'repulsion'], ['pinch', 'pinch', 'nebula', 'nebula'],
  ]) {
    const provider = armedProvider()
    const samples = pairedHold(provider, first, second, 1)
    assert.deepEqual(samples.map(({ id, effect }) => [id, effect]), [['hand-1', firstEffect], ['hand-2', secondEffect]])
    assert.equal(provider.diagnostics.hands.length, 2)
    assert.ok(samples.every((sample) => sample.active && sample.intensity >= 0 && sample.intensity <= 1))
    const moved = pair(provider, 241, first, second, { x: .258, y: .406 }, { x: .642, y: .394 }, { reverse: true })
    assert.deepEqual(moved.map(({ id, effect }) => [id, effect]), [['hand-1', firstEffect], ['hand-2', secondEffect]])
    assert.notDeepEqual(moved.map(({ position }) => position), samples.map(({ position }) => position))
    provider.update([hand(271, 'fist', undefined, { id: 'hand-2' }), hand(271, first), hand(271, 'fist', undefined, { id: 'hand-3' })], 271)
    assert.ok(provider.sample(272).length <= 2)
  }
})

test('loss of one hand leaves the other active; returning held pose waits for release even with a new track ID', () => {
  const provider = armedProvider()
  assert.equal(pairedHold(provider, 'fist', 'pinch', 1).length, 2)
  for (const time of [241, 271, 301, 331, 361, 391, 421, 451]) observe(provider, time, 'fist')
  assert.deepEqual(provider.sample(452).map(({ id, effect }) => [id, effect]), [['hand-1', 'gravity']])
  const secondary = { second: { id: 'hand-3' } }
  const held = pairedHold(provider, 'fist', 'pinch', 481, 210, undefined, undefined, secondary)
  assert.deepEqual(held.map(({ id, effect }) => [id, effect]), [['hand-1', 'gravity']])
  assert.equal(provider.diagnostics.hands.find(({ id }) => id === 'hand-3').state, 'waiting-release')
  pairedHold(provider, 'fist', 'neutral', 721, 120, undefined, undefined, secondary)
  assert.equal(pairedHold(provider, 'fist', 'pinch', 871, 210, undefined, undefined, secondary).length, 2)
})

test('ambiguous crossing interrupts both hands and neither held pose is replayed after reacquisition', () => {
  const provider = armedProvider()
  pairedHold(provider, 'fist', 'pinch', 1)
  const ambiguous = { observed: false, ambiguous: true }
  assert.deepEqual(pair(provider, 241, 'fist', 'pinch', undefined, undefined, { first: ambiguous, second: ambiguous }), [])
  assert.deepEqual(pair(provider, 271, 'fist', 'pinch', { x: .65, y: .4 }, { x: .25, y: .4 },
    { first: { reacquired: true }, second: { reacquired: true }, reverse: true }), [])
  assert.deepEqual(pairedHold(provider, 'fist', 'pinch', 301), [])
  pairedHold(provider, 'neutral', 'neutral', 541, 120)
  assert.equal(pairedHold(provider, 'fist', 'pinch', 691).length, 2)
})

test('cancel preserves known two-hand ownership and unknown replacements inherit both interrupted pose requirements', () => {
  for (const replaced of [false, true]) {
    const provider = armedProvider()
    pairedHold(provider, 'fist', 'pinch', 1)
    provider.cancel(241)
    const identities = replaced ? { first: { id: 'hand-4' }, second: { id: 'hand-3' } } : {}
    assert.deepEqual(pairedHold(provider, 'fist', 'pinch', 251, 210, undefined, undefined, identities), [])
    assert.ok(provider.diagnostics.hands.every(({ state }) => state === 'waiting-release'))
    pairedHold(provider, 'neutral', 'neutral', 491, 120, undefined, undefined, identities)
    assert.equal(pairedHold(provider, 'fist', 'pinch', 641, 210, undefined, undefined, identities).length, 2)
  }
})

test('a replacement track cannot bypass release by occupying a previously unused second slot', () => {
  const provider = armedProvider()
  hold(provider, 'fist', 1)
  const missing = { observed: false, valid: false, capturedAtMs: 211 }
  pair(provider, 241, 'fist', 'fist', undefined, undefined, { first: missing })
  for (const time of [271, 301, 331, 361, 391, 421, 451]) observe(provider, time, 'fist', undefined, { id: 'hand-2' })
  assert.deepEqual(provider.sample(452), [])
})

test('two simultaneous swipes emit independent unique events, with cooldown and consume-once semantics', () => {
  const provider = armedProvider()
  const left = { x: .2, y: .3 }, right = { x: .8, y: .65 }
  pairedHold(provider, 'palm', 'palm', 1, 210, left, right)
  const samples = []
  for (let index = 1; index <= 6; index++) {
    samples.push(...pair(provider, 211 + index * 30, 'palm', 'palm',
      { x: left.x + .04 * index, y: left.y }, { x: right.x - .04 * index, y: right.y }, { reverse: true }))
  }
  assert.equal(meteors(samples).length, 2)
  assert.equal(new Set(meteors(samples).map(({ id }) => id)).size, 2)
  assert.deepEqual(meteors(samples).map(({ velocity }) => velocity), [{ x: 1, y: 0 }, { x: -1, y: 0 }])
  assert.deepEqual(provider.sample(392), [])
  assert.deepEqual(provider.sample(393), [])
})

test('dual nebula brushes scale smoothly with separation, clamp, and reset on release or tracking loss', () => {
  const provider = armedProvider()
  let samples = pairedHold(provider, 'pinch', 'pinch', 1)
  assert.deepEqual(samples.map(({ brushScale }) => brushScale), [1, 1])
  samples = pair(provider, 241, 'pinch', 'pinch', { x: .05, y: .4 }, { x: .9, y: .4 })
  assert.ok(samples.every(({ brushScale }) => brushScale > 1 && brushScale < 1.4))
  samples = pairedHold(provider, 'pinch', 'pinch', 271, 600, { x: .05, y: .4 }, { x: .9, y: .4 })
  assert.ok(samples.every(({ brushScale }) => brushScale > 1.39 && brushScale <= 1.4))
  samples = pairedHold(provider, 'pinch', 'pinch', 901, 600, { x: .43, y: .4 }, { x: .47, y: .4 })
  assert.ok(samples.every(({ brushScale }) => brushScale >= .75 && brushScale < .76))
  samples = pairedHold(provider, 'pinch', 'neutral', 1531, 120)
  assert.equal(samples.length, 1)
  assert.equal(samples[0].brushScale, undefined)
  samples = pairedHold(provider, 'pinch', 'pinch', 1681, 150, { x: .1, y: .4 }, { x: .8, y: .4 })
  assert.ok(samples.every(({ brushScale }) => brushScale === 1))
  provider.update([hand(1861, 'pinch')], 1861)
  samples = provider.sample(1862)
  assert.ok(samples.every(({ brushScale }) => brushScale === undefined))
  samples = pair(provider, 1891, 'pinch', 'pinch', { x: .25, y: .4 }, { x: .65, y: .4 })
  assert.ok(samples.every(({ brushScale }) => brushScale === 1))
  provider.cancel(1921)
  assert.deepEqual(provider.sample(1922), [])

  const close = armedProvider()
  samples = pairedHold(close, 'pinch', 'pinch', 1, 210, { x: .4, y: .4 }, { x: .43, y: .4 })
  assert.deepEqual(samples.map(({ brushScale }) => brushScale), [1, 1])
  samples = pair(close, 241, 'pinch', 'pinch', { x: .25, y: .4 }, { x: .65, y: .4 })
  assert.deepEqual(samples.map(({ brushScale }) => brushScale), [1, 1])
})
