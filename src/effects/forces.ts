import type { EffectType } from '../config/settings.ts'
import { effectConfig } from '../config/effects.ts'

export interface StarForce {
  effect: Extract<EffectType, 'gravity' | 'repulsion'>
  slopeX: number
  slopeY: number
  intensity: number
  // Influence radius in slope units (screen offset per unit depth).
  radius?: number
}

const DEFAULT_RADIUS = 0.32
const physics = effectConfig.stars

/**
 * Per-star offsets from the current baseline position, in slope units. The
 * baseline keeps moving with travel and twinkle; offsets always recover toward
 * the *current* baseline with a critically damped spring, so releasing a field
 * never snaps stars back to an old frame.
 */
export class StarMotion {
  private readonly state: Float32Array
  private readonly excitement: Float32Array

  constructor(count: number) {
    this.state = new Float32Array(count * 4)
    this.excitement = new Float32Array(count)
  }

  reset() {
    this.state.fill(0)
    this.excitement.fill(0)
  }

  clear(index: number) {
    this.state.fill(0, index * 4, index * 4 + 4)
    this.excitement[index] = 0
  }

  step(index: number, x: number, y: number, depth: number, dt: number, force?: StarForce, secondaryForce?: StarForce) {
    const i = index * 4
    let offsetX = this.state[i]
    let offsetY = this.state[i + 1]
    let vx = this.state[i + 2]
    let vy = this.state[i + 3]
    const px = x / depth + offsetX
    const py = y / depth + offsetY
    let ax = 0
    let ay = 0
    let spring = 1
    let extraDamping = 0
    // Both forces read the same pre-step position, independent of hand order.
    for (const current of [force, secondaryForce]) {
      if (!current || !(current.intensity > 0)) continue
      const radius = current.radius && current.radius > 0 ? current.radius : DEFAULT_RADIUS
      const dx = current.slopeX - px
      const dy = current.slopeY - py
      const distance = Math.hypot(dx, dy)
      if (distance >= radius) continue
      const u = distance / radius
      const falloff = (1 - u * u) ** 2 * Math.min(1.5, current.intensity)
      const nx = distance > 1e-6 ? dx / distance : 0
      const ny = distance > 1e-6 ? dy / distance : 0
      if (current.effect === 'gravity') {
        // Softened attraction: zero at the core, strongest at mid radius, zero
        // at the rim. With the relieved baseline spring, each star settles at
        // its own orbit radius, so the cluster stays a disk instead of a pixel.
        const core = Math.min(1, u / physics.gravitySoftening)
        const pull = physics.gravityPull * falloff * u * core * radius / DEFAULT_RADIUS
        const swirl = physics.gravitySwirl * falloff * Math.min(1, u / 0.25) * radius / DEFAULT_RADIUS
        ax += pull * nx - swirl * ny
        ay += pull * ny + swirl * nx
        // Extra damping near the core keeps orbits stable.
        extraDamping += 5 * falloff * (1 - u)
      } else {
        const push = physics.repulsionPush * falloff * radius / DEFAULT_RADIUS
        ax -= push * nx + 0.6 * falloff * ny
        ay -= push * ny - 0.6 * falloff * nx
      }
      spring *= 1 - physics.fieldSpringRelief * Math.min(1, falloff)
    }
    ax -= physics.spring * spring * offsetX
    ay -= physics.spring * spring * offsetY
    const damping = Math.exp(-(physics.damping + extraDamping) * dt)
    vx = (vx + ax * dt) * damping
    vy = (vy + ay * dt) * damping
    const speed = Math.hypot(vx, vy)
    if (speed > physics.maxSpeed) {
      vx *= physics.maxSpeed / speed
      vy *= physics.maxSpeed / speed
    }
    offsetX = Math.min(physics.maxOffset, Math.max(-physics.maxOffset, offsetX + vx * dt))
    offsetY = Math.min(physics.maxOffset, Math.max(-physics.maxOffset, offsetY + vy * dt))
    if (!Number.isFinite(offsetX + offsetY + vx + vy)) offsetX = offsetY = vx = vy = 0
    this.state[i] = offsetX
    this.state[i + 1] = offsetY
    this.state[i + 2] = vx
    this.state[i + 3] = vy
    // Moving stars brighten slightly so displacement reads at a distance.
    const target = Math.min(1, Math.hypot(vx, vy) * 2.2)
    this.excitement[index] += (target - this.excitement[index]) * (1 - Math.exp(-dt * 10))
  }

  offsetX(index: number) { return this.state[index * 4] }
  offsetY(index: number) { return this.state[index * 4 + 1] }
  speed(index: number) { return Math.hypot(this.state[index * 4 + 2], this.state[index * 4 + 3]) }
  excite(index: number) { return this.excitement[index] }
}
