import { gestureConfig as config } from '../config/gestures.ts'
import type { EffectType } from '../config/settings.ts'
import type { InteractionSample, Position } from '../input/pointer.ts'
import { classifyHold, type HoldEffect } from './gesture-pose.ts'
import { SwipeRecognizer } from './gesture-swipe.ts'
import { HAND_LOSS_MS, HOLD_GRACE_MS, type TrackedHand } from './hand-tracker.ts'

export type GestureState = 'waiting-release' | 'neutral' | 'candidate' | 'active' | 'swiping' | 'cooldown' | 'missing'

export interface HandGestureDiagnostics {
  readonly id: string
  readonly state: GestureState
  readonly effect: EffectType | null
}

interface Candidate {
  effect: HoldEffect
  since: number
}

interface ActiveHold extends Candidate {
  position: Position
  velocity: Position
}

const ZERO: Position = { x: 0, y: 0 }
const anchorFor = (hand: TrackedHand, effect: HoldEffect) => effect === 'nebula' ? hand.pinch : hand.palm

function boundedVelocity({ x, y }: Position): Position {
  const speed = Math.hypot(x, y)
  if (!Number.isFinite(speed)) return ZERO
  const scale = speed > 4 ? 4 / speed : 1
  return { x: x * scale, y: y * scale }
}

/** One temporal gesture state machine, owned by one hand at a time. */
export class HandGestureRecognizer {
  private handId: string | null = null
  private priorId: string | null = null
  private blocked: HoldEffect[] = []
  private unblockSince: number | null = null
  private candidate: Candidate | null = null
  private active: ActiveHold | null = null
  private releaseSince: number | null = null
  private lastPose: HoldEffect | null = null
  private lastObserved = -Infinity
  private missing = false
  private swiping = false
  private cooldown = false
  private readonly swipe = new SwipeRecognizer()
  private pending: { sample: InteractionSample, timestampMs: number } | null = null

  get id() { return this.handId }
  get preferredId() { return this.handId ?? this.priorId }
  get hasHold() { return this.active !== null }
  get observedNebula() { return !this.missing && this.active?.effect === 'nebula' }

  get releaseRequirements(): readonly HoldEffect[] {
    const lastEffect = this.active?.effect ??
      (this.swiping || this.pending || (this.cooldown && this.lastPose === 'repulsion') ? 'repulsion' : null)
    return lastEffect ? [...new Set([...this.blocked, lastEffect])] : this.blocked
  }

  requireRelease(effects: readonly HoldEffect[]) {
    if (!effects.length) return
    this.blocked = [...new Set([...this.blocked, ...effects])]
    this.unblockSince = null
  }

  get diagnostics(): HandGestureDiagnostics | null {
    if (!this.handId) return null
    const state: GestureState = this.missing ? 'missing' : this.blocked.length ? 'waiting-release' : this.swiping ? 'swiping' :
      this.active ? 'active' : this.candidate ? 'candidate' : this.cooldown ? 'cooldown' : 'neutral'
    const effect = this.blocked[0] ?? this.active?.effect ?? this.candidate?.effect ?? (this.swiping || this.cooldown ? 'meteor' : null)
    return { id: this.handId, state, effect }
  }

  canReplace(now: number) {
    return this.handId === null || now - this.lastObserved >= HAND_LOSS_MS
  }

  cancel() {
    this.interrupt()
    this.handId = null
    this.lastObserved = -Infinity
    this.missing = false
  }

  // A held pose must genuinely release after a lifecycle reset, long loss, ROI
  // exit or ambiguous association. Keep that requirement even across track IDs.
  private interrupt() {
    this.requireRelease(this.releaseRequirements)
    this.unblockSince = this.releaseSince = null
    this.candidate = this.active = null
    this.pending = null
    this.lastPose = null
    this.swiping = this.cooldown = false
    this.swipe.reset()
  }

  update(hand: TrackedHand | undefined, now: number) {
    if (now - this.lastObserved >= HOLD_GRACE_MS) this.interrupt()
    if (hand && hand.id !== this.handId) {
      this.cancel()
      this.handId = hand.id
      this.priorId = hand.id
    }
    if (!hand || !hand.observed || hand.ambiguous || hand.capturedAtMs !== now) {
      this.missing = true
      if (hand?.ambiguous || this.swiping || this.pending) this.interrupt()
      this.candidate = null
      this.releaseSince = this.unblockSince = null
      this.swipe.clearMotion()
      return
    }

    this.lastObserved = now
    this.missing = false
    if (hand.reacquired) this.interrupt()
    if (!hand.valid || !Number.isFinite(hand.scale) || hand.scale < 0.025) {
      this.interrupt()
      return
    }

    const blockedPose = this.blocked.find((effect) => classifyHold(hand, effect) === effect)
    const pose = classifyHold(hand, this.active?.effect ?? blockedPose ?? null)
    // Classify first and validate the appropriate anchor second. An out-of-ROI
    // pinch must not become a repulsion or gravity effect at the palm instead.
    if (pose && !anchorFor(hand, pose).position) {
      this.interrupt()
      return
    }
    if (this.active && !anchorFor(hand, this.active.effect).position) this.interrupt()

    if (this.blocked.length) {
      if (blockedPose) {
        this.candidate = null
        this.unblockSince = null
        return
      }
      this.unblockSince ??= now
      if (now - this.unblockSince >= config.releaseDwellMs) {
        this.blocked = []
        this.unblockSince = null
      }
    }

    this.lastPose = pose
    const open = !this.blocked.length && pose === 'repulsion' && classifyHold(hand) === 'repulsion' ? hand.palm.rawPosition : null
    const motion = this.swipe.update(open, now)
    this.cooldown = motion.cooldown
    this.swiping = motion.rapid
    if (motion.direction && open) {
      this.active = this.candidate = null
      this.releaseSince = null
      this.pending = {
        timestampMs: now,
        sample: { id: `${hand.id}-meteor-${now}`, effect: 'meteor', position: open, velocity: motion.direction,
          active: false, pressed: true, intensity: 1 },
      }
      return
    }

    // Remove the existing repulsion field as soon as motion is rapid, while a
    // full coherent trajectory is being collected. Let settled hands activate
    // after the regular dwell instead of switching effects during fast motion.
    const rapidPalm = pose === 'repulsion' && (motion.rapid || Math.hypot(hand.palm.velocity.x, hand.palm.velocity.y) >= config.swipeRapidSpeed)
    if (rapidPalm && this.active?.effect === 'repulsion') this.active = null
    if (rapidPalm) this.swiping = true
    this.updateHold(hand, rapidPalm ? null : pose, now)
  }

  private updateHold(hand: TrackedHand, pose: HoldEffect | null, now: number) {
    if (this.active) {
      if (pose === this.active.effect) {
        this.releaseSince = null
        this.candidate = null
      } else {
        this.releaseSince ??= now
        if (now - this.releaseSince >= config.releaseDwellMs) this.active = null
      }
      if (this.active) {
        const anchor = anchorFor(hand, this.active.effect)
        if (anchor.position) this.active = { ...this.active, position: anchor.position, velocity: boundedVelocity(anchor.velocity) }
        if (pose === this.active.effect) return
      }
    }

    if (!pose) {
      this.candidate = null
      return
    }
    if (this.candidate?.effect !== pose) this.candidate = { effect: pose, since: now }
    const dwell = pose === 'nebula' ? config.pinchDwellMs : config.poseDwellMs
    const anchor = anchorFor(hand, pose)
    if (!this.blocked.length && !this.active && anchor.position && now - this.candidate.since >= dwell) {
      this.active = { effect: pose, since: now, position: anchor.position, velocity: boundedVelocity(anchor.velocity) }
      this.candidate = null
      this.releaseSince = null
    }
  }

  sample(now: number, freshFrame: boolean): readonly InteractionSample[] {
    const age = now - this.lastObserved
    if (age >= HOLD_GRACE_MS) {
      this.interrupt()
      this.missing = true
    }
    if (age >= HAND_LOSS_MS) this.handId = null
    if (!this.handId || age < 0) return []
    const pending = this.pending
    this.pending = null
    if (pending && now - pending.timestampMs < HOLD_GRACE_MS) return [pending.sample]
    if (!this.active) return []
    const { effect, since, position, velocity } = this.active
    const intensity = 0.25 + 0.75 * Math.min(1, Math.max(0, now - since) / config.rampMs)
    return [{ id: this.handId, effect, position, velocity: freshFrame && !this.missing ? velocity : ZERO,
      intensity, active: true, pressed: false }]
  }
}
