import type { EffectType } from '../config/settings.ts'

export interface StarForce {
  effect: Extract<EffectType, 'gravity' | 'repulsion'>
  slopeX: number
  slopeY: number
  intensity: number
}

export class StarMotion {
  private readonly state: Float32Array

  constructor(count: number) {
    this.state = new Float32Array(count * 4)
  }

  reset() {
    this.state.fill(0)
  }

  clear(index: number) {
    this.state.fill(0, index * 4, index * 4 + 4)
  }

  step(index: number, x: number, y: number, depth: number, dt: number, force?: StarForce, secondaryForce?: StarForce) {
    const i = index * 4
    let offsetX = this.state[i]
    let offsetY = this.state[i + 1]
    let vx = this.state[i + 2]
    let vy = this.state[i + 3]
    let ax = -20 * offsetX
    let ay = -20 * offsetY
    // Both forces use the same pre-step position, independent of hand order.
    let current = force ?? secondaryForce
    if (!force) secondaryForce = undefined
    while (current) {
      const dx = current.slopeX - (x / depth + offsetX)
      const dy = current.slopeY - (y / depth + offsetY)
      const radius = Math.hypot(dx, dy)
      if (radius < 0.32) {
        const falloff = (1 - radius / 0.32) ** 1.45 * current.intensity
        const pull = (current.effect === 'gravity' ? 58 : -82) * falloff
        const swirl = (current.effect === 'gravity' ? 32 : 5) * falloff
        ax += pull * dx - swirl * dy
        ay += pull * dy + swirl * dx
      }
      current = secondaryForce
      secondaryForce = undefined
    }
    const damping = Math.exp(-5.2 * dt)
    vx = Math.min(1, Math.max(-1, (vx + ax * dt) * damping))
    vy = Math.min(1, Math.max(-1, (vy + ay * dt) * damping))
    offsetX = Math.min(.32, Math.max(-.32, offsetX + vx * dt))
    offsetY = Math.min(.32, Math.max(-.32, offsetY + vy * dt))
    this.state[i] = offsetX
    this.state[i + 1] = offsetY
    this.state[i + 2] = vx
    this.state[i + 3] = vy
  }

  offsetX(index: number) { return this.state[index * 4] }
  offsetY(index: number) { return this.state[index * 4 + 1] }
}
