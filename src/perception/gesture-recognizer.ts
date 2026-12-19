import { gestureConfig as config } from '../config/gestures.ts'
import type { EffectType } from '../config/settings.ts'
import type { InteractionSample, Position } from '../input/pointer.ts'
import { classifyHold, looseOpenHand, topGesture, type HoldEffect } from './gesture-pose.ts'
import { SwipeRecognizer } from './gesture-swipe.ts'
import { HAND_LOSS_MS, HOLD_GRACE_MS, type TrackedHand } from './hand-tracker.ts'

export type GestureState = 'waiting-release' | 'neutral' | 'candidate' | 'active' | 'swiping' | 'cooldown' | 'missing'

/**
 * Why a hand is (not) producing an effect. Distinguishes detection, tracking,
 * mapping and state-machine causes so live trials can be diagnosed.
 */
export type GestureDetail =
  | 'ambiguous-track' | 'stale' | 'lost' | 'out-of-roi' | 'invalid-landmarks' | 'rearm-wait' | 'ambiguous-pose'
  | 'neutral' | 'candidate' | 'active' | 'releasing' | 'swiping' | 'cooldown'

export interface HandGestureDiagnostics {
  readonly id: string
  readonly state: GestureState
  readonly effect: EffectType | null
  readonly detail: GestureDetail
  readonly reason: string
  readonly lastObservedMs: number
  readonly rawGesture: string | null
  readonly rawScore: number
  readonly pose: EffectType | null
  readonly pinchRatio: number | null
  readonly inRoi: boolean
  readonly swipeSpeed: number
  readonly swipeDisplacement: number
  readonly meteorsEmitted: number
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
  private blockedSince: number | null = null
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
  private detail: GestureDetail = 'neutral'
  private reason = 'waiting for hand'
  private raw: { name: string, score: number } | null = null
  private pinchRatio: number | null = null
  private inRoi = false
  private emitted = 0

  get id() { return this.handId }
  get preferredId() { return this.handId ?? this.priorId }
  get hasHold() { return this.active !== null }
  get observedNebula() { return !this.missing && this.active?.effect === 'nebula' }
  /** One-shot meteor events created by this recognizer since construction. */
  get meteorsEmitted() { return this.emitted }

  get releaseRequirements(): readonly HoldEffect[] {
    const lastEffect = this.active?.effect ??
      (this.swiping || this.pending || (this.cooldown && this.lastPose === 'repulsion') ? 'repulsion' : null)
    return lastEffect ? [...new Set([...this.blocked, lastEffect])] : this.blocked
  }

  requireRelease(effects: readonly HoldEffect[]) {
    if (!effects.length) return
    this.blocked = [...new Set([...this.blocked, ...effects])]
    this.unblockSince = null
    this.blockedSince = null
  }

  get diagnostics(): HandGestureDiagnostics | null {
    if (!this.handId) return null
    const state: GestureState = this.missing ? 'missing' : this.blocked.length ? 'waiting-release' : this.swiping ? 'swiping' :
      this.active ? 'active' : this.candidate ? 'candidate' : this.cooldown ? 'cooldown' : 'neutral'
    const effect = this.blocked[0] ?? this.active?.effect ?? this.candidate?.effect ?? (this.swiping || this.cooldown ? 'meteor' : null)
    return {
      id: this.handId, state, effect, detail: this.detail, reason: this.reason, lastObservedMs: this.lastObserved,
      rawGesture: this.raw?.name ?? null, rawScore: this.raw?.score ?? 0, pose: this.lastPose, pinchRatio: this.pinchRatio,
      inRoi: this.inRoi, swipeSpeed: this.swipe.speed, swipeDisplacement: this.swipe.displacement, meteorsEmitted: this.emitted,
    }
  }

  canReplace(now: number) {
    return this.handId === null || now - this.lastObserved >= HAND_LOSS_MS
  }

  cancel() {
    this.interrupt('canceled')
    this.handId = null
    this.lastObserved = -Infinity
    this.missing = false
  }

  // A held pose must genuinely release (or be deliberately re-held) after a
  // lifecycle reset, sustained loss, ROI exit or ambiguous association. Keep
  // that requirement even across track IDs.
  private interrupt(reason: string) {
    if (this.active || this.pending || this.swiping) this.reason = reason
    this.requireRelease(this.releaseRequirements)
    this.unblockSince = this.releaseSince = this.blockedSince = null
    this.candidate = this.active = null
    this.pending = null
    this.lastPose = null
    this.swiping = this.cooldown = false
    this.swipe.reset()
  }

  update(hand: TrackedHand | undefined, now: number) {
    if (now - this.lastObserved >= HAND_LOSS_MS) this.interrupt('hand lost')
    if (hand && hand.id !== this.handId) {
      this.cancel()
      this.handId = hand.id
      this.priorId = hand.id
      this.reason = 'new track'
    }
    if (!hand || !hand.observed || hand.ambiguous || hand.capturedAtMs !== now) {
      this.missing = true
      this.detail = hand?.ambiguous ? 'ambiguous-track' : now - this.lastObserved >= HOLD_GRACE_MS ? 'lost' : 'stale'
      // A brief miss keeps an established hold (grace); swipes and pending
      // events never survive missing data.
      if (hand?.ambiguous) this.interrupt('ambiguous association')
      else if (this.swiping || this.pending) this.interrupt('swipe interrupted by dropout')
      this.candidate = null
      this.releaseSince = this.unblockSince = this.blockedSince = null
      this.swipe.clearMotion()
      return
    }

    this.lastObserved = now
    this.missing = false
    this.raw = topGesture(hand)
    this.pinchRatio = hand.pinchRatio
    this.inRoi = hand.palm.position !== null || hand.pinch.position !== null
    if (hand.reacquired) this.interrupt('reacquired after loss')
    if (!hand.valid || !Number.isFinite(hand.scale) || hand.scale < 0.025) {
      this.detail = this.inRoi ? 'invalid-landmarks' : 'out-of-roi'
      this.interrupt(this.inRoi ? 'invalid landmarks' : 'left interaction region')
      return
    }

    const blockedPose = this.blocked.find((effect) => classifyHold(hand, effect) === effect)
    const pose = classifyHold(hand, this.active?.effect ?? blockedPose ?? null)
    // Classify first and validate the appropriate anchor second. An out-of-ROI
    // pinch must not become a repulsion or gravity effect at the palm instead.
    if (pose && !anchorFor(hand, pose).position) {
      this.detail = 'out-of-roi'
      this.interrupt('gesture anchor outside region')
      return
    }
    if (this.active && !anchorFor(hand, this.active.effect).position) this.interrupt('anchor left region')

    if (this.blocked.length) {
      if (blockedPose) {
        this.unblockSince = null
        this.blockedSince ??= now
        if (now - this.blockedSince < config.reentryDwellMs) {
          this.candidate = null
          this.detail = 'rearm-wait'
          this.lastPose = pose
          return
        }
        // A deliberate, continuously tracked re-hold counts as a fresh gesture.
        this.blocked = []
        this.blockedSince = null
        this.reason = 're-entry hold accepted'
      } else {
        this.blockedSince = null
        this.unblockSince ??= now
        if (now - this.unblockSince >= config.releaseDwellMs) {
          this.blocked = []
          this.unblockSince = null
          this.reason = 'relaxed; ready'
        } else {
          this.detail = 'rearm-wait'
        }
      }
    }

    this.lastPose = pose
    const strictOpen = !this.blocked.length && pose === 'repulsion' && classifyHold(hand) === 'repulsion'
    const looseOpen = !this.blocked.length && !strictOpen && pose !== 'gravity' && pose !== 'nebula' && looseOpenHand(hand)
    const open = strictOpen || looseOpen ? hand.palm.rawPosition : null
    const motion = this.swipe.update(open, now, strictOpen)
    this.cooldown = motion.cooldown
    this.swiping = motion.rapid && open !== null
    if (motion.direction && open) {
      this.active = this.candidate = null
      this.releaseSince = null
      this.emitted++
      this.reason = 'swipe → meteor'
      this.detail = 'cooldown'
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
    const rapidPalm = (pose === 'repulsion' || (looseOpen && this.swipe.isReady)) &&
      (motion.rapid || Math.hypot(hand.palm.velocity.x, hand.palm.velocity.y) >= config.swipeRapidSpeed)
    if (rapidPalm && this.active?.effect === 'repulsion') {
      this.active = null
      this.reason = 'fast palm: repulsion suspended for swipe'
    }
    if (rapidPalm) this.swiping = true
    this.updateHold(hand, rapidPalm ? null : pose, now)
    if (!this.blocked.length) {
      this.detail = this.swiping ? 'swiping' : this.active ? (this.releaseSince !== null ? 'releasing' : 'active') :
        this.candidate ? 'candidate' : this.cooldown ? 'cooldown' : pose === null && this.ambiguousPose(hand) ? 'ambiguous-pose' : 'neutral'
    }
  }

  // Pose evidence exists but is borderline (e.g. half pinch, weak fist).
  private ambiguousPose(hand: TrackedHand) {
    const ratio = hand.pinchRatio
    return (ratio !== null && ratio > config.pinchEnterRatio && ratio < config.pinchReleaseRatio) ||
      hand.gestures.some(({ name, score }) => (name === 'Closed_Fist' || name === 'Open_Palm') && score >= 0.4 && score < config.poseConfidence)
  }

  private updateHold(hand: TrackedHand, pose: HoldEffect | null, now: number) {
    if (this.active) {
      if (pose === this.active.effect) {
        this.releaseSince = null
        this.candidate = null
      } else {
        this.releaseSince ??= now
        if (now - this.releaseSince >= config.releaseDwellMs) {
          this.reason = pose ? `switching to ${pose}` : `${this.active.effect} released`
          this.active = null
        }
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
    // A direct switch starts its own dwell immediately, overlapping the
    // previous hold's release dwell; the old hold always ends first.
    if (this.candidate?.effect !== pose) this.candidate = { effect: pose, since: now }
    const dwell = pose === 'nebula' ? config.pinchDwellMs : config.poseDwellMs
    const anchor = anchorFor(hand, pose)
    if (!this.blocked.length && !this.active && anchor.position && now - this.candidate.since >= dwell) {
      this.active = { effect: pose, since: now, position: anchor.position, velocity: boundedVelocity(anchor.velocity) }
      this.candidate = null
      this.releaseSince = null
      this.reason = `${pose} dwell complete`
    }
  }

  sample(now: number, freshFrame: boolean): readonly InteractionSample[] {
    const age = now - this.lastObserved
    if (age >= HOLD_GRACE_MS) {
      // Beyond the grace period nothing is emitted from frozen data.
      this.missing = true
      if (this.detail !== 'ambiguous-track') this.detail = age >= HAND_LOSS_MS ? 'lost' : 'stale'
    }
    if (age >= HAND_LOSS_MS) {
      this.interrupt('hand lost')
      this.handId = null
    }
    if (!this.handId || age < 0) return []
    const pending = this.pending
    this.pending = null
    if (pending && now - pending.timestampMs < HOLD_GRACE_MS) return [pending.sample]
    if (!this.active || age >= HOLD_GRACE_MS) return []
    const { effect, since, position, velocity } = this.active
    const intensity = 0.25 + 0.75 * Math.min(1, Math.max(0, now - since) / config.rampMs)
    return [{ id: this.handId, effect, position, velocity: freshFrame && !this.missing ? velocity : ZERO,
      intensity, active: true, pressed: false }]
  }
}
