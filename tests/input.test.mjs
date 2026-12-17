import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PointerState, viewportPosition } from '../src/input/pointer.ts'

test('viewport coordinates account for offsets and clamp at the edges', () => {
  const rect = { left: 40, top: 100, width: 300, height: 160 }
  assert.deepEqual(viewportPosition(190, 140, rect), { x: .5, y: .25 })
  assert.deepEqual(viewportPosition(900, 70, rect), { x: 1, y: 0 })
})

test('quick taps survive one sample and canceled presses do not survive', () => {
  const pointer = new PointerState()
  pointer.press({ x: .2, y: .3 }, 1)
  pointer.release()
  pointer.move({ x: .6, y: .7 }, 9)
  const tap = pointer.sample(10)
  assert.equal(tap.active, false)
  assert.equal(tap.pressed, true)
  assert.deepEqual(tap.position, { x: .2, y: .3 })
  assert.equal(pointer.sample(11).pressed, false)
  pointer.press({ x: .2, y: .3 }, 12)
  pointer.cancel()
  assert.equal(pointer.sample(13).pressed, false)
})

test('velocity is bounded and clears with inactivity', () => {
  const pointer = new PointerState()
  pointer.move({ x: 0, y: 0 }, 10)
  pointer.move({ x: 1, y: 1 }, 20)
  const { velocity } = pointer.sample(21)
  assert.ok(velocity.x > 0 && velocity.x <= 4)
  assert.deepEqual(pointer.sample(200).velocity, { x: 0, y: 0 })
})
