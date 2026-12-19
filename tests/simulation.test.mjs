import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { defaults, loadSettings, saveSettings, validateSettings } from '../src/config/settings.ts'
import { StarMotion } from '../src/effects/forces.ts'
import { Phenomena, phenomenaDepth } from '../src/effects/phenomena.ts'
import { Stars, nearDepth, farDepth } from '../src/scene/stars.ts'

test('restored settings validate ranges, types and schema version', () => {
  let record = '{bad json'
  const storage = { getItem: () => record, setItem: (_, value) => { record = value } }
  assert.deepEqual(loadSettings(storage), defaults)
  assert.deepEqual(validateSettings({ speed: -2, brightness: 4, density: NaN, milkyWay: '0.2', effect: 'unknown' }), {
    ...defaults, speed: 0, brightness: 1,
  })
  saveSettings(storage, { ...defaults, speed: .22, effect: 'nebula' })
  assert.deepEqual(loadSettings(storage), { ...defaults, speed: .22, effect: 'nebula' })
  record = JSON.stringify({ version: 2, settings: { speed: 1 } })
  assert.deepEqual(loadSettings(storage), defaults)
})

test('background selection persists and older settings adopt Dark dust', () => {
  let record = JSON.stringify({ version: 1, settings: { speed: .31, twinkle: .52 } })
  const storage = { getItem: () => record, setItem: (_, value) => { record = value } }
  assert.equal(defaults.background, 'dark-dust')
  assert.deepEqual(loadSettings(storage), { ...defaults, speed: .31, twinkle: .52 })
  assert.equal(validateSettings({ background: 'unknown' }).background, 'dark-dust')
  saveSettings(storage, { ...defaults, background: 'original' })
  assert.equal(loadSettings(storage).background, 'original')
})

test('star size defaults to the midpoint and persists within the slider range', () => {
  let record = JSON.stringify({ version: 1, settings: { density: .40 } })
  const storage = { getItem: () => record, setItem: (_, value) => { record = value } }
  assert.equal(defaults.starSize, .50)
  assert.equal(loadSettings(storage).starSize, .50)
  assert.equal(validateSettings({ starSize: -1 }).starSize, 0)
  assert.equal(validateSettings({ starSize: 2 }).starSize, 1)
  assert.equal(validateSettings({ starSize: '0.8' }).starSize, .50)
  saveSettings(storage, { ...defaults, starSize: .82 })
  assert.equal(loadSettings(storage).starSize, .82)
})

test('changing star size while paused preserves the seeded star field', () => {
  const stars = new Stars()
  const camera = new Vector3()
  const sample = () => {
    stars.update(0, camera, 0, .65, 0, 1, 0)
    return ['position', 'tint', 'profile'].map((key) => stars.points.geometry.getAttribute(key).array.slice())
  }
  const initial = sample()
  for (const size of [0, 1, defaults.starSize]) {
    stars.setSize(size)
    assert.equal(stars.points.material.uniforms.starSize.value, size)
    assert.deepEqual(sample(), initial)
  }
  stars.dispose()
})

test('star forces act in opposite directions, stay bounded and recover after release', () => {
  for (const effect of ['gravity', 'repulsion']) {
    const motion = new StarMotion(1)
    const force = { effect, slopeX: 0, slopeY: 0, intensity: 1 }
    for (let i = 0; i < 180; i++) {
      motion.step(0, 10, 0, 100, 1 / 60, force)
      assert.ok(Math.abs(motion.offsetX(0)) <= .321)
      assert.ok(Math.abs(motion.offsetY(0)) <= .321)
    }
    assert.ok(motion.offsetX(0) * (effect === 'gravity' ? -1 : 1) > 0)
    for (let i = 0; i < 180; i++) motion.step(0, 10, 0, 100, 1 / 60)
    assert.ok(Math.hypot(motion.offsetX(0), motion.offsetY(0)) < .001)
  }
})

test('star reset restores deterministic positions and recycled anchors stay fixed during travel', () => {
  const stars = new Stars()
  const camera = new Vector3()
  function sample(travel) {
    stars.update(travel, camera, 0, .65, 0, 1, 1 / 60)
    return Array.from(stars.points.geometry.getAttribute('position').array.slice(0, 3))
  }
  const initial = sample(0)
  const recycled = sample(farDepth - nearDepth + 1)
  const advanced = sample(farDepth - nearDepth + 2)
  assert.deepEqual(recycled.slice(0, 2), advanced.slice(0, 2))
  assert.ok(Math.abs(advanced[2] - recycled[2] - 1) < .001)
  stars.reset(5)
  assert.notDeepEqual(sample(0), initial)
  stars.reset()
  assert.deepEqual(sample(0), initial)
  stars.dispose()
})

const view = { aspect: 16 / 9, brightness: 1, intensity: .5, radius: .5, persistence: .5, idleMeteors: false }
const sample = (id, changes = {}) => ({ id, active: true, pressed: false, intensity: 1, position: { x: .5, y: .5 }, velocity: { x: 0, y: 0 }, ...changes })
const emitter = (effect, id, x = 0, y = 0, changes) => ({ effect, sample: sample(id, changes), x, y })
const instances = (layer) => {
  const count = layer.mesh.geometry.instanceCount
  const pose = layer.mesh.geometry.getAttribute('pose').array
  const style = layer.mesh.geometry.getAttribute('style').array
  return Array.from({ length: count }, (_, i) => ({ x: pose[i * 4], y: pose[i * 4 + 1], angle: pose[i * 4 + 2], kind: pose[i * 4 + 3],
    width: style[i * 4], alpha: style[i * 4 + 2] }))
}
const run = (layer, seconds, emitters = [], changes = {}) => {
  for (let t = 0; t < seconds; t += 1 / 60) layer.update(1 / 60, new Vector3(), emitters, { ...view, ...changes })
}

test('particle allocation remains bounded, drains completely and is deterministic after reset', () => {
  const layer = new Phenomena()
  const camera = new Vector3()
  const tap = (effect) => [emitter(effect, `tap-${effect}`, 0, phenomenaDepth / 4, { active: false, pressed: true })]
  layer.update(1 / 120, camera, tap('meteor'), view)
  const initial = instances(layer)
  assert.equal(layer.liveCount('meteor'), 1)
  assert.equal(layer.meteorsLaunched, 1)
  for (let i = 0; i < 1200; i++) layer.update(1 / 120, camera, tap('nebula'), view)
  assert.ok(layer.liveCount('puff') > 0 && layer.liveCount('puff') <= layer.poolCapacity('puff'))
  assert.ok(layer.mesh.geometry.instanceCount <= layer.maxInstances)
  run(layer, 6)
  assert.equal(layer.liveCount(), 0)
  assert.equal(layer.fieldCount, 0)
  assert.equal(layer.mesh.geometry.instanceCount, 0)
  layer.reset()
  layer.update(1 / 120, camera, tap('meteor'), view)
  assert.deepEqual(instances(layer), initial)
  layer.dispose()
})

test('two emitters keep independent fields and mixed effects regardless of order', () => {
  const forcesFor = (order) => {
    const layer = new Phenomena()
    const gravity = emitter('gravity', 'hand-1', -10, 0)
    const repulsion = emitter('repulsion', 'hand-2', 10, 0)
    run(layer, .5, order ? [gravity, repulsion] : [repulsion, gravity])
    const forces = layer.forces().map(({ effect, slopeX, intensity }) => ({ effect, slopeX, intensity: +intensity.toFixed(6) }))
    layer.dispose()
    return forces.sort((a, b) => a.slopeX - b.slopeX)
  }
  const forces = forcesFor(true)
  assert.deepEqual(forces.map(({ effect }) => effect), ['gravity', 'repulsion'])
  assert.ok(Math.abs(forces[0].slopeX + 10 / phenomenaDepth) < 1e-9 && forces[0].intensity > .9)
  assert.deepEqual(forcesFor(false), forces)
})

test('two nebula brushes respect scale and intensity, share a bounded pool and never drop meteor events', () => {
  const layer = new Phenomena()
  const left = emitter('nebula', 'hand-1', -10, 0, { intensity: .5, brushScale: .75 })
  const right = emitter('nebula', 'hand-2', 10, 0, { intensity: 1, brushScale: 1.4 })
  run(layer, .4, [left, right])
  const puffs = instances(layer).filter(({ kind }) => kind === 1)
  const side = (sign) => puffs.filter(({ x }) => Math.sign(x) === sign)
  const mean = (list, key) => list.reduce((sum, item) => sum + item[key], 0) / list.length
  assert.ok(side(-1).length > 0 && side(1).length > 0)
  assert.ok(mean(side(1), 'width') > mean(side(-1), 'width') * 1.4)
  assert.ok(mean(side(1), 'alpha') > mean(side(-1), 'alpha') * 1.4)
  // Paint until the puff pool is saturated by two moving brushes.
  for (let t = 0; t < 12 && layer.liveCount('puff') < layer.poolCapacity('puff'); t += 1 / 60) {
    const phase = t * 6
    layer.update(1 / 60, new Vector3(), [
      { ...left, x: -10 + 6 * Math.sin(phase), y: 4 * Math.cos(phase) }, { ...right, x: 10 + 6 * Math.cos(phase), y: 4 * Math.sin(phase) },
    ], { ...view, persistence: 1, intensity: 1 })
  }
  assert.equal(layer.liveCount('puff'), layer.poolCapacity('puff'))
  const meteor = (id, x, direction) => emitter('meteor', id, x, 0, { active: false, pressed: true, velocity: { x: direction, y: 0 } })
  layer.update(1 / 60, new Vector3(), [left, right, meteor('event-1', -10, 1), meteor('event-2', 10, -1)], view)
  const meteors = instances(layer).filter(({ kind }) => kind === 0)
  assert.equal(meteors.length, 2)
  assert.ok(meteors.some(({ angle }) => Math.abs(angle) < 1e-6))
  assert.ok(meteors.some(({ angle }) => Math.abs(Math.abs(angle) - Math.PI) < 1e-6))
  assert.ok(layer.mesh.geometry.instanceCount <= layer.maxInstances)
  layer.dispose()
})

test('fields attack within a few hundred ms, release promptly, and stay finite under stress', () => {
  const layer = new Phenomena()
  const hold = [emitter('gravity', 'mouse', 3, 2)]
  run(layer, .25, hold)
  assert.ok(layer.forces()[0].intensity > .85)
  run(layer, .5)
  assert.ok(layer.forces().every(({ intensity }) => intensity < .1))
  run(layer, 1.5)
  assert.equal(layer.forces().length, 0)
  // High intensity, two hands, rapid effect switching and pause frames.
  const effects = ['gravity', 'repulsion', 'nebula', 'meteor']
  for (let i = 0; i < 900; i++) {
    const a = effects[i % 4], b = effects[(i >> 3) % 4]
    const dt = i % 50 === 0 ? 0 : 1 / 60
    layer.update(dt, new Vector3(), [emitter(a, 'hand-1', Math.sin(i) * 15, Math.cos(i) * 9, { pressed: i % 7 === 0 }),
      emitter(b, 'hand-2', Math.cos(i) * 15, -5)], { ...view, intensity: 1, radius: 1, persistence: 1 })
    assert.ok(layer.fieldCount <= 6)
  }
  const pose = layer.mesh.geometry.getAttribute('pose').array
  const style = layer.mesh.geometry.getAttribute('style').array
  for (let i = 0; i < layer.mesh.geometry.instanceCount * 4; i++) assert.ok(Number.isFinite(pose[i]) && Number.isFinite(style[i]))
  assert.ok(layer.forces().length <= 2 && layer.forces().every(({ intensity }) => intensity <= 1.4))
  run(layer, 6)
  assert.equal(layer.liveCount(), 0)
  layer.dispose()
})

test('repulsion emits one shockwave per activation; paused frames change nothing', () => {
  const layer = new Phenomena()
  const hold = [emitter('repulsion', 'hand-1')]
  run(layer, .5, hold)
  assert.equal(layer.liveCount('shock'), 1)
  run(layer, 1.2, hold)
  assert.equal(layer.liveCount('shock'), 0)
  run(layer, 1.5)
  run(layer, .2, hold)
  assert.equal(layer.liveCount('shock'), 1)
  const before = instances(layer)
  for (let i = 0; i < 30; i++) layer.update(0, new Vector3(), hold, view)
  assert.deepEqual(instances(layer), before)
  layer.dispose()
})

test('meteors keep Phase 1 trigger semantics and idle meteors are opt-in', () => {
  const layer = new Phenomena()
  const held = (x, pressed = false) => [emitter('meteor', 'mouse', x, 0, { pressed, velocity: { x: 1, y: 0 } })]
  layer.update(1 / 60, new Vector3(), held(0, true), view)
  run(layer, 1, held(0))
  assert.equal(layer.meteorsLaunched, 1)
  let x = 0
  for (let t = 0; t < 1; t += 1 / 60) layer.update(1 / 60, new Vector3(), held(x += .4), view)
  assert.ok(layer.meteorsLaunched > 2 && layer.meteorsLaunched <= 8)
  layer.reset()
  const launched = layer.meteorsLaunched
  run(layer, 90)
  assert.equal(layer.idleMeteorsLaunched, 0)
  run(layer, 90, [], { idleMeteors: true })
  assert.ok(layer.idleMeteorsLaunched >= 2 && layer.idleMeteorsLaunched <= 8)
  // Autonomous meteors are never counted as input events.
  assert.equal(layer.meteorsLaunched, launched)
  layer.dispose()
})

test('nebula deposits by distance, not frame count, and a still brush accumulates slowly', () => {
  const count = (moving) => {
    const layer = new Phenomena()
    for (let t = 0, x = -12; t < 1; t += 1 / 60) {
      layer.update(1 / 60, new Vector3(), [emitter('nebula', 'mouse', moving ? (x += .4) : -12, 0)], view)
    }
    const puffs = layer.liveCount('puff')
    layer.dispose()
    return puffs
  }
  const still = count(false), moving = count(true)
  assert.ok(still < 15, `still brush ${still}`)
  assert.ok(moving > still * 4, `moving brush ${moving}`)
})

test('gravity clusters stars without collapse and recovers toward the current baseline', () => {
  const motion = new StarMotion(200)
  const base = Array.from({ length: 200 }, (_, i) => {
    const r = .3 * Math.sqrt((i + .5) / 200), a = i * 2.39996
    return [Math.cos(a) * r * 100, Math.sin(a) * r * 100]
  })
  const force = { effect: 'gravity', slopeX: 0, slopeY: 0, intensity: 1, radius: .28 }
  const radius = (i) => Math.hypot(base[i][0] / 100 + motion.offsetX(i), base[i][1] / 100 + motion.offsetY(i))
  for (let t = 0; t < 90; t++) base.forEach(([x, y], i) => motion.step(i, x, y, 100, 1 / 60, force))
  const inside = base.map((_, i) => radius(i)).filter((r) => r < .28)
  assert.ok(inside.filter((r) => r < .14).length > inside.length * .5)
  assert.ok(inside.filter((r) => r < .01).length < inside.length * .25)
  for (let t = 0; t < 180; t++) base.forEach(([x, y], i) => motion.step(i, x, y, 100, 1 / 60))
  assert.ok(base.every((_, i) => Math.hypot(motion.offsetX(i), motion.offsetY(i)) < .002))
})
