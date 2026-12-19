import { defaults, type EffectType } from '../config/settings.ts'
import { HAND_LOSS_MS, HOLD_GRACE_MS, type TrackedHand } from '../perception/hand-tracker.ts'
import type { InputProvider, InteractionSample, Position } from './pointer.ts'

export const manualPinch = Object.freeze({ enterRatio: 0.25, releaseRatio: 0.40, dwellMs: 80, fistConfidence: 0.60 })
const ZERO: Position = { x: 0, y: 0 }
const MAX_VELOCITY = 4
const METEOR_MOVE_DISTANCE = 0.025
const METEOR_MOVE_SPEED = 0.08
const TIMING_WINDOW_MS = 2_000

export type PinchState = 'disarmed' | 'waiting-neutral' | 'neutral' | 'candidate' | 'active' | 'missing'

export interface CameraInputDiagnostics {
  readonly armed: boolean
  readonly primaryHandId: string | null
  readonly active: boolean
  readonly pinchState: PinchState
  readonly consumptionP50Ms: number
  readonly consumptionP95Ms: number
}

function anchorFor(hand: TrackedHand, effect: EffectType) {
  return effect === 'gravity' || effect === 'repulsion' ? hand.palm : hand.pinch
}

function boundedVelocity({ x, y }: Position): Position {
  const speed = Math.hypot(x, y)
  if (!Number.isFinite(speed)) return ZERO
  const scale = speed > MAX_VELOCITY ? MAX_VELOCITY / speed : 1
  return { x: x * scale, y: y * scale }
}

export class CameraInputProvider implements InputProvider {
  private armed = false
  private effect: EffectType = defaults.effect
  private primaryHandId: string | null = null
  private sawNeutral = false
  private candidateSince: number | null = null
  private missing = false
  private current: InteractionSample | null = null
  private press: { sample: InteractionSample, timestampMs: number } | null = null
  private lastMeteorPosition: Position | null = null
  private lastObservationMs = -Infinity
  private lastFrameMs = -Infinity
  private canceledAtMs = -Infinity
  private lastConsumedMs = -Infinity
  private lastSampleMs = -Infinity
  private readonly timings: { time: number, latency: number }[] = []

  get diagnostics(): CameraInputDiagnostics {
    const pinchState: PinchState = !this.armed ? 'disarmed' : this.missing ? 'missing' : this.current ? 'active' :
      this.candidateSince !== null ? 'candidate' : this.sawNeutral ? 'neutral' : 'waiting-neutral'
    const timings = this.timings.filter(({ time }) => this.lastSampleMs - time <= TIMING_WINDOW_MS)
      .map(({ latency }) => latency).sort((a, b) => a - b)
    const percentile = (quantile: number) => timings[Math.ceil(timings.length * quantile) - 1] ?? 0
    return {
      armed: this.armed, primaryHandId: this.primaryHandId, active: this.current !== null, pinchState,
      consumptionP50Ms: percentile(0.5), consumptionP95Ms: percentile(0.95),
    }
  }

  setArmed(armed: boolean, nowMs: number) {
    if (armed === this.armed) return
    this.cancel(nowMs)
    this.armed = armed
  }

  setEffect(effect: EffectType, nowMs: number) {
    if (effect === this.effect) return
    this.effect = effect
    this.cancel(nowMs)
  }

  cancel(nowMs: number) {
    this.canceledAtMs = Math.max(this.canceledAtMs, nowMs)
    this.lastObservationMs = -Infinity
    this.primaryHandId = null
    this.missing = false
    this.clearGesture()
    this.timings.length = 0
  }

  private clearGesture() {
    this.sawNeutral = false
    this.candidateSince = null
    this.current = null
    this.press = null
    this.lastMeteorPosition = null
  }

  update(hands: readonly TrackedHand[], capturedAtMs: number) {
    if (!Number.isFinite(capturedAtMs) || capturedAtMs <= this.canceledAtMs || capturedAtMs <= this.lastFrameMs ||
      this.lastSampleMs - capturedAtMs >= HOLD_GRACE_MS) return
    this.lastFrameMs = capturedAtMs
    if (!this.armed) return

    const gap = capturedAtMs - this.lastObservationMs
    if (gap >= HOLD_GRACE_MS) this.clearGesture()
    let hand = hands.find((candidate) => candidate.id === this.primaryHandId)
    if (!hand && gap >= HAND_LOSS_MS) {
      this.primaryHandId = null
      this.clearGesture()
    }
    if (!this.primaryHandId) {
      hand = hands.find((candidate) => candidate.observed && !candidate.ambiguous && candidate.valid &&
        candidate.capturedAtMs === capturedAtMs && anchorFor(candidate, this.effect).position !== null)
      this.primaryHandId = hand?.id ?? null
    }

    if (!hand || !hand.observed || hand.ambiguous || hand.capturedAtMs !== capturedAtMs) {
      this.missing = true
      this.press = null
      if (hand?.ambiguous || !this.current) this.clearGesture()
      return
    }

    this.missing = false
    this.lastObservationMs = capturedAtMs
    if (hand.reacquired) this.clearGesture()
    const { position, velocity } = anchorFor(hand, this.effect)
    const ratio = hand.pinchRatio
    const fist = hand.gestures.some(({ name, score }) => name === 'Closed_Fist' && score >= manualPinch.fistConfidence)
    if (!hand.valid || !position || ratio === null || !Number.isFinite(ratio) || ratio < 0 || fist) {
      this.clearGesture()
      return
    }

    if (ratio >= manualPinch.releaseRatio) {
      this.sawNeutral = true
      this.candidateSince = null
      this.current = null
      this.lastMeteorPosition = null
      return
    }

    const interaction: InteractionSample = {
      id: hand.id, position, velocity: boundedVelocity(velocity), intensity: 1, active: true, pressed: false,
    }
    if (this.current) {
      this.current = interaction
    } else if (this.sawNeutral && ratio <= manualPinch.enterRatio) {
      this.candidateSince ??= capturedAtMs
      if (capturedAtMs - this.candidateSince >= manualPinch.dwellMs) {
        this.current = interaction
        this.press = { sample: interaction, timestampMs: capturedAtMs }
        if (this.effect === 'meteor') this.lastMeteorPosition = interaction.position
        this.candidateSince = null
      }
    } else {
      this.candidateSince = null
    }
  }

  private deliberateMeteorMotion({ position, velocity }: InteractionSample) {
    const prior = this.lastMeteorPosition
    return prior !== null && Math.hypot(position.x - prior.x, position.y - prior.y) >= METEOR_MOVE_DISTANCE &&
      Math.hypot(velocity.x, velocity.y) >= METEOR_MOVE_SPEED
  }

  sample(nowMs: number): readonly InteractionSample[] {
    this.lastSampleMs = Math.max(this.lastSampleMs, nowMs)
    const frameAge = nowMs - this.lastFrameMs
    const freshFrame = this.lastFrameMs > Math.max(this.lastConsumedMs, this.canceledAtMs) && frameAge >= 0 && frameAge < HOLD_GRACE_MS
    if (freshFrame) {
      this.lastConsumedMs = this.lastFrameMs
      this.timings.push({ time: nowMs, latency: frameAge })
      if (this.timings.length > 120) this.timings.shift()
    }
    const age = nowMs - this.lastObservationMs
    if (age >= HOLD_GRACE_MS && Number.isFinite(this.lastObservationMs)) {
      this.clearGesture()
      this.missing = this.armed
    }
    if (age >= HAND_LOSS_MS) this.primaryHandId = null
    if (!this.armed || age < 0) return []

    const press = this.press && nowMs - this.press.timestampMs < HOLD_GRACE_MS ? this.press.sample : null
    this.press = null
    // Follow-up meteors require fresh, deliberate hand motion. Pinch settling
    // and stationary fingertip jitter can otherwise pass the renderer's smaller
    // mouse movement threshold, even when the hand is holding the gesture still.
    if (this.current && (this.effect !== 'meteor' ||
      (freshFrame && !this.missing && (press || this.deliberateMeteorMotion(this.current))))) {
      if (this.effect === 'meteor') this.lastMeteorPosition = this.current.position
      return [{ ...this.current, velocity: freshFrame && !this.missing ? this.current.velocity : ZERO, pressed: press !== null }]
    }
    if (press) return [{ ...press, active: false, pressed: true }]
    return []
  }

  dispose() {
    this.setArmed(false, this.lastSampleMs)
    this.cancel(Infinity)
  }
}
