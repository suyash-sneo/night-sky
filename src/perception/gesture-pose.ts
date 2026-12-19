import { gestureConfig as config } from '../config/gestures.ts'
import type { EffectType } from '../config/settings.ts'
import type { TrackedHand } from './hand-tracker.ts'
import type { HandLandmark } from './types.ts'

export type HoldEffect = Exclude<EffectType, 'meteor'>

function score(hand: TrackedHand, name: string) {
  return hand.gestures.find((gesture) => gesture.name === name && Number.isFinite(gesture.score))?.score ?? 0
}

function extendedFinger(points: readonly HandLandmark[], mcpIndex: number) {
  const wrist = points[0], mcp = points[mcpIndex], pip = points[mcpIndex + 1], tip = points[mcpIndex + 3]
  if (!wrist || !mcp || !pip || !tip) return false
  const ax = pip.x - mcp.x, ay = pip.y - mcp.y
  const bx = tip.x - pip.x, by = tip.y - pip.y
  const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by)
  // A straight finger and a fingertip farther from the wrist than its middle
  // joint help distinguish a moderately scored open palm from curled fingers.
  return lengths > 0 && (ax * bx + ay * by) / lengths >= 0.45 &&
    Math.hypot(tip.x - wrist.x, tip.y - wrist.y) > Math.hypot(pip.x - wrist.x, pip.y - wrist.y) * 1.09
}

export function extendedFingers(hand: TrackedHand) {
  return [5, 9, 13, 17].filter((index) => extendedFinger(hand.landmarks, index)).length
}

/** Highest-scoring raw model label, for diagnostics. */
export function topGesture(hand: TrackedHand) {
  let best: { name: string, score: number } | null = null
  for (const gesture of hand.gestures) {
    if (Number.isFinite(gesture.score) && (!best || gesture.score > best.score)) best = gesture
  }
  return best
}

/**
 * A weaker open-hand test used only to continue a swipe that started from a
 * settled, confidently open palm. It never starts a hold or a swipe by itself.
 */
export function looseOpenHand(hand: TrackedHand) {
  const ratio = hand.pinchRatio
  if (ratio === null || !Number.isFinite(ratio) || ratio < config.pinchReleaseRatio) return false
  if (score(hand, 'Closed_Fist') >= config.fistPinchConfidence * 0.8) return false
  return score(hand, 'Open_Palm') >= config.swipeLooseOpenScore || extendedFingers(hand) >= config.swipeLooseFingers ||
    (topGesture(hand)?.name ?? 'None') === 'None'
}

function openPalm(hand: TrackedHand, held: boolean) {
  const confidence = score(hand, 'Open_Palm')
  if (confidence >= (held ? config.poseReleaseConfidence : config.poseConfidence)) return true
  return confidence >= (held ? config.openPalmGeometryRelease : config.openPalmGeometryConfidence) &&
    extendedFingers(hand) >= 3
}

export function classifyHold(hand: TrackedHand, held: HoldEffect | null = null): HoldEffect | null {
  const ratio = hand.pinchRatio
  if (ratio === null || !Number.isFinite(ratio) || ratio < 0 || !Number.isFinite(hand.scale) || hand.scale < 0.025) return null
  const fist = score(hand, 'Closed_Fist')
  const isPinch = held === 'nebula' ? ratio < config.pinchReleaseRatio : ratio <= config.pinchEnterRatio
  if (isPinch && fist < config.fistPinchConfidence) return 'nebula'
  if (fist >= (held === 'gravity' ? config.poseReleaseConfidence : config.poseConfidence)) return 'gravity'
  // A borderline pinch or suspected fist should not fall through to open palm.
  if (ratio < config.pinchReleaseRatio || fist >= config.fistPinchConfidence) return null
  return openPalm(hand, held === 'repulsion') ? 'repulsion' : null
}
