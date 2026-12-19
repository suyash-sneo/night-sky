import type { EffectType } from '../config/settings.ts'

export interface Position {
  x: number
  y: number
}

export interface InteractionSample {
  id: string
  position: Position
  velocity: Position
  intensity: number
  active: boolean
  // A press is latched until the next sample, even if released between frames.
  pressed: boolean
  // Automatic gestures resolve their own effects. Mouse and manual mode use
  // the selected scene effect when this property is absent.
  effect?: EffectType
  brushScale?: number
}

export interface InputProvider {
  sample(nowMs: number): readonly InteractionSample[]
  dispose(): void
}

const unit = (value: number) => Math.min(1, Math.max(0, value))
const limit = (value: number) => Math.min(4, Math.max(-4, value))

// Viewport units, origin at the upper left, Y increasing downward.
export function viewportPosition(x: number, y: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): Position {
  return { x: unit((x - rect.left) / Math.max(1, rect.width)), y: unit((y - rect.top) / Math.max(1, rect.height)) }
}

export class PointerState {
  private lastMove = -Infinity
  private tap: Pick<InteractionSample, 'position' | 'velocity'> | undefined
  private readonly state: InteractionSample = {
    id: 'mouse', position: { x: 0.5, y: 0.5 }, velocity: { x: 0, y: 0 }, intensity: 1, active: false, pressed: false,
  }

  move(position: Position, now: number) {
    const seconds = (now - this.lastMove) / 1000
    const velocity = this.state.velocity
    if (seconds > 0 && seconds < 0.14) {
      const blend = 1 - Math.exp(-seconds * 35)
      velocity.x += (limit((position.x - this.state.position.x) / seconds) - velocity.x) * blend
      velocity.y += (limit((position.y - this.state.position.y) / seconds) - velocity.y) * blend
    } else if (seconds !== 0) {
      velocity.x = velocity.y = 0
    }
    this.state.position = position
    this.lastMove = now
  }

  press(position: Position, now: number) {
    this.move(position, now)
    this.state.active = this.state.pressed = true
    this.tap = { position, velocity: { ...this.state.velocity } }
  }

  release() {
    this.state.active = false
  }

  cancel() {
    this.state.active = this.state.pressed = false
    this.tap = undefined
    this.state.velocity.x = this.state.velocity.y = 0
    this.lastMove = -Infinity
  }

  sample(now: number): InteractionSample {
    if (now - this.lastMove >= 140) this.state.velocity.x = this.state.velocity.y = 0
    const motion = this.state.active ? this.state : this.tap ?? this.state
    const snapshot = { ...this.state, position: motion.position, velocity: { ...motion.velocity } }
    this.state.pressed = false
    this.tap = undefined
    return snapshot
  }
}

export class MouseInput implements InputProvider {
  private readonly pointer = new PointerState()
  private readonly abort = new AbortController()
  private captured: number | undefined
  private readonly snapshot: InteractionSample[] = []

  private readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const { signal } = this.abort
    const position = (event: PointerEvent) => viewportPosition(event.clientX, event.clientY, canvas.getBoundingClientRect())

    canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return
      if (this.captured !== undefined) {
        if (this.captured !== event.pointerId) return
        const underPointer = document.elementFromPoint(event.clientX, event.clientY)
        if (!(event.buttons & 1) || (underPointer && underPointer !== canvas)) {
          this.cancel()
          return
        }
      }
      this.pointer.move(position(event), event.timeStamp)
    }, { signal })
    canvas.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || this.captured !== undefined) return
      // Clear focus on a previously used setting. Canvas interaction enables shortcuts again.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      canvas.setPointerCapture(event.pointerId)
      this.captured = event.pointerId
      this.pointer.press(position(event), event.timeStamp)
    }, { signal })
    window.addEventListener('pointerup', (event) => {
      if (event.pointerId !== this.captured || event.button !== 0) return
      this.captured = undefined
      this.pointer.release()
    }, { signal })
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(type, (event) => {
        if (event.pointerId === this.captured) this.cancel()
      }, { signal })
    }
    window.addEventListener('blur', this.cancel, { signal })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.cancel()
    }, { signal })
  }

  cancel = () => {
    const captured = this.captured
    this.captured = undefined
    this.pointer.cancel()
    if (captured !== undefined && this.canvas.hasPointerCapture(captured)) this.canvas.releasePointerCapture(captured)
  }

  sample(nowMs: number) {
    this.snapshot[0] = this.pointer.sample(nowMs)
    return this.snapshot
  }

  dispose() {
    this.cancel()
    this.abort.abort()
  }
}
