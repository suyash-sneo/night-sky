import { gestureConfig as config } from '../config/gestures.ts'
import { HandGestureRecognizer, type HandGestureDiagnostics } from '../perception/gesture-recognizer.ts'
import type { TrackedHand } from '../perception/hand-tracker.ts'
import { CameraFrameTiming } from './frame-timing.ts'
import type { InputProvider, InteractionSample } from './pointer.ts'

export type { HandGestureDiagnostics } from '../perception/gesture-recognizer.ts'

export interface GestureInputDiagnostics {
  readonly armed: boolean
  readonly primaryHandId: string | null
  readonly active: boolean
  readonly hands: readonly HandGestureDiagnostics[]
  readonly consumptionP50Ms: number
  readonly consumptionP95Ms: number
  readonly staleFrames: number
  readonly meteorsEmitted: number
  readonly meteorsConsumed: number
}

interface BrushPair {
  ids: string
  initialDistance: number
  scale: number
  updatedAt: number
}

export class GestureInputProvider implements InputProvider {
  private armed = false
  private readonly frames = new CameraFrameTiming()
  private readonly recognizers = [new HandGestureRecognizer(), new HandGestureRecognizer()]
  private brush: BrushPair | null = null
  private consumed = 0

  get diagnostics(): GestureInputDiagnostics {
    const hands = this.recognizers.flatMap((recognizer) => recognizer.diagnostics ?? [])
    return { armed: this.armed, primaryHandId: hands[0]?.id ?? null, active: this.recognizers.some((recognizer) => recognizer.hasHold),
      hands, ...this.frames.diagnostics, meteorsConsumed: this.consumed,
      meteorsEmitted: this.recognizers.reduce((sum, recognizer) => sum + recognizer.meteorsEmitted, 0) }
  }

  setArmed(armed: boolean, nowMs: number) {
    if (armed === this.armed) return
    this.cancel(nowMs)
    this.armed = armed
  }

  cancel(nowMs: number) {
    this.frames.cancel(nowMs)
    for (const recognizer of this.recognizers) recognizer.cancel()
    this.brush = null
  }

  update(hands: readonly TrackedHand[], capturedAtMs: number) {
    if (!this.frames.accept(capturedAtMs) || !this.armed) return
    const remaining = new Map(hands.map((hand) => [hand.id, hand]))
    // Reserve known identities before assigning replacements, regardless of the
    // order of the detector results or which hand currently occupies a slot.
    const matches = this.recognizers.map((recognizer) => {
      const hand = remaining.get(recognizer.preferredId ?? '')
      if (hand) remaining.delete(hand.id)
      return hand
    })
    // A new track near a lost hand may be that same physical hand with a fresh
    // ID. Conservatively retain its release requirement in an unknown slot;
    // recognized, continuously tracked hands remain independent.
    const requirements = this.recognizers.flatMap((recognizer, index) => {
      const hand = matches[index]
      return !hand?.observed || hand.ambiguous || hand.reacquired ? recognizer.releaseRequirements : []
    })
    const replacements = [...remaining.values()].filter((hand) => hand.observed && !hand.ambiguous && hand.valid &&
      hand.capturedAtMs === capturedAtMs).sort((a, b) => a.id.localeCompare(b.id))
    for (const [index, recognizer] of this.recognizers.entries()) {
      let hand = matches[index]
      if (!hand && recognizer.canReplace(capturedAtMs)) {
        hand = replacements.shift()
        if (hand) recognizer.requireRelease(requirements)
      }
      recognizer.update(hand, capturedAtMs)
    }
    if (!this.recognizers.every((recognizer) => recognizer.observedNebula)) this.brush = null
  }

  sample(nowMs: number): readonly InteractionSample[] {
    const fresh = this.frames.consume(nowMs)
    if (!this.armed) return []
    const samples = this.recognizers.flatMap((recognizer) => recognizer.sample(nowMs, fresh))
    for (const sample of samples) if (sample.effect === 'meteor' && sample.pressed) this.consumed++
    if (samples.length !== 2 || !this.recognizers.every((recognizer) => recognizer.observedNebula) ||
      !samples.every((sample) => sample.effect === 'nebula' && sample.active)) {
      this.brush = null
      return samples
    }
    return this.scaleBrush(samples, nowMs)
  }

  private scaleBrush(samples: readonly InteractionSample[], nowMs: number) {
    const [first, second] = samples
    const ids = `${first.id},${second.id}`
    const distance = Math.hypot(first.position.x - second.position.x, first.position.y - second.position.y)
    if (!this.brush || this.brush.ids !== ids) {
      if (distance < config.brushMinSeparation) return samples.map((sample) => ({ ...sample, brushScale: 1 }))
      this.brush = { ids, initialDistance: distance, scale: 1, updatedAt: nowMs }
    }
    const target = Math.min(config.brushMaxScale, Math.max(config.brushMinScale, distance / this.brush.initialDistance))
    const blend = 1 - Math.exp(-Math.max(0, nowMs - this.brush.updatedAt) / config.brushSmoothingMs)
    this.brush.scale += (target - this.brush.scale) * blend
    this.brush.updatedAt = nowMs
    return samples.map((sample) => ({ ...sample, brushScale: this.brush!.scale }))
  }

  dispose() {
    this.armed = false
    this.cancel(Infinity)
  }
}
