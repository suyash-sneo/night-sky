import { gestureConfig as config } from '../config/gestures.ts'
import type { Position } from '../input/pointer.ts'
import type { TimedPosition } from './hand-tracker.ts'

export interface SwipeObservation {
  readonly rapid: boolean
  readonly direction: Position | null
  readonly cooldown: boolean
}

const distance = (a: Position, b: Position) => Math.hypot(b.x - a.x, b.y - a.y)

// Only current, confidently open-palm observations enter this trajectory. A
// neutral/changed pose or tracking loss empties it, including on arm/rearm.
export class SwipeRecognizer {
  private trajectory: TimedPosition[] = []
  private slowSince: number | null = null
  private ready = false
  private cooldownUntil = -Infinity
  /** Latest measurements for diagnostics (mapped viewport units). */
  speed = 0
  displacement = 0
  get isReady() { return this.ready }

  clearMotion() {
    this.trajectory = []
    this.speed = this.displacement = 0
    this.slowSince = null
    this.ready = false
  }

  reset() {
    this.clearMotion()
    this.cooldownUntil = -Infinity
  }

  // strict: a confidently classified open palm. Loose (motion-blurred) frames
  // may only continue a trajectory that a settled strict palm made ready.
  update(position: Position | null, now: number, strict = true): SwipeObservation {
    const cooldown = now < this.cooldownUntil
    if (position && !strict && !this.ready) position = null
    if (!position) {
      this.clearMotion()
      return { rapid: false, direction: null, cooldown }
    }

    const prior = this.trajectory.at(-1)
    const dt = prior ? (now - prior.timestampMs) / 1000 : 0
    const speed = prior && dt > 0 ? distance(prior.position, position) / dt : 0
    this.trajectory = this.trajectory.filter((point) => now - point.timestampMs <= config.swipeMaxMs).slice(-23)
    this.trajectory.push({ position, timestampMs: now })
    this.speed = speed
    this.displacement = distance(this.trajectory[0].position, position)
    if (speed <= config.swipeSlowSpeed && strict) {
      this.slowSince ??= now
      if (!cooldown && now - this.slowSince >= config.swipeReadyMs) this.ready = true
    } else if (speed > config.swipeSlowSpeed) {
      this.slowSince = null
    }

    const rapid = speed >= config.swipeRapidSpeed
    const direction = rapid && this.ready && !cooldown ? this.direction(position, now) : null
    if (!direction) return { rapid, direction: null, cooldown }

    this.cooldownUntil = now + config.swipeCooldownMs
    this.clearMotion()
    return { rapid: true, direction, cooldown: true }
  }

  private direction(end: Position, now: number): Position | null {
    // Work backward over the short path and test coherent displacement over
    // every eligible duration. A single very fast outlier is insufficient.
    let length = 0
    let movingSteps = 0
    for (let index = this.trajectory.length - 2; index >= 0; index--) {
      const start = this.trajectory[index]
      const next = this.trajectory[index + 1]
      const step = distance(start.position, next.position)
      length += step
      if (step / ((next.timestampMs - start.timestampMs) / 1000) >= config.swipeRapidSpeed) movingSteps++
      const elapsed = now - start.timestampMs
      if (elapsed < config.swipeMinMs) continue
      const x = end.x - start.position.x
      const y = end.y - start.position.y
      const displacement = Math.hypot(x, y)
      if (movingSteps >= config.swipeMotionSamples && displacement >= config.swipeDistance && displacement / (elapsed / 1000) >= config.swipeSpeed &&
        displacement / length >= config.swipeCoherence) return { x: x / displacement, y: y / displacement }
    }
    return null
  }
}
