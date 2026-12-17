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

test('particle allocation remains bounded and emits deterministic quick taps', () => {
  const layer = new Phenomena()
  const camera = new Vector3()
  const tap = { active: false, pressed: true, velocity: { x: 0, y: 0 } }
  const pose = () => Array.from(layer.mesh.geometry.getAttribute('pose').array.slice(0, 4))
  const update = (effect, sample) => layer.update(1 / 120, camera, 1, effect, sample, 0, phenomenaDepth / 4)
  update('meteor', tap)
  const initial = pose()
  assert.equal(layer.mesh.geometry.instanceCount, 1)
  for (let i = 0; i < 1200; i++) update('nebula', tap)
  assert.ok(layer.mesh.geometry.instanceCount > 0 && layer.mesh.geometry.instanceCount <= 52)
  for (let i = 0; i < 500; i++) update('nebula')
  assert.equal(layer.mesh.geometry.instanceCount, 0)
  layer.reset()
  update('meteor', tap)
  assert.deepEqual(pose(), initial)
  layer.dispose()
})
