import type { Position } from '../input/pointer.ts'
import { defaultCameraMapping, mapCameraPosition, type CameraMapping } from './coordinate-mapper.ts'
import type { HandClassification, HandDetection, HandDetectionFrame } from './types.ts'

// A held effect continues (frozen, zero velocity) through dropouts shorter
// than HOLD_GRACE_MS. Sustained loss (HAND_LOSS_MS) cancels input and needs a
// fresh gesture. Identities are kept a little longer so a hand that returns to
// the same place keeps its label, but it is still treated as reacquired.
export const HOLD_GRACE_MS = 150
export const HAND_LOSS_MS = 220
export const TRACK_RETAIN_MS = 500
const REACQUISITION_MS = HAND_LOSS_MS
const ENTRY_INSET = 0.018
const MAX_VELOCITY = 6
const PALM_INDICES = [0, 5, 9, 13, 17] as const
const ZERO = { x: 0, y: 0 }

export interface TrackedAnchor {
  readonly cameraPosition: Position
  readonly position: Position | null
  readonly rawPosition: Position | null
  readonly velocity: Position
}

export interface TimedPosition {
  readonly position: Position
  readonly timestampMs: number
}

export interface TrackedHand extends HandDetection {
  readonly id: string
  readonly capturedAtMs: number
  readonly observed: boolean
  readonly ambiguous: boolean
  readonly reacquired: boolean
  readonly valid: boolean
  readonly palm: TrackedAnchor
  readonly pinch: TrackedAnchor
  readonly pinchRatio: number | null
  readonly scale: number
  readonly recentPalm: readonly TimedPosition[]
}

interface Observation {
  readonly detection: HandDetection
  readonly palm: Position
  readonly pinch: Position
  readonly pinchRatio: number | null
  readonly scale: number
}

interface Track {
  snapshot: TrackedHand
  associationVelocity: Position
  handedness: HandClassification | null
}

export interface TrackerDiagnostics {
  readonly frames: number
  readonly emptyFrames: number
  readonly invalidDetections: number
  readonly unmatchedDetections: number
  readonly ambiguousFrames: number
  readonly reacquisitions: number
  readonly newTracks: number
  readonly staleFrames: number
}

interface Assignment {
  readonly observations: (number | null)[]
  readonly matches: number
  readonly cost: number
}

const distance = (from: Position, to: Position, aspect: number) => Math.hypot((to.x - from.x) * aspect, to.y - from.y)
const mix = (from: Position, to: Position, blend: number): Position => ({
  x: from.x + (to.x - from.x) * blend,
  y: from.y + (to.y - from.y) * blend,
})
const speed = (from: Position, to: Position, seconds: number, maxSpeed: number): Position => {
  const x = (to.x - from.x) / seconds
  const y = (to.y - from.y) / seconds
  const length = Math.hypot(x, y)
  const factor = length > maxSpeed ? maxSpeed / length : 1
  return { x: x * factor, y: y * factor }
}

function observe(detection: HandDetection, aspect: number): Observation | null {
  const points = detection.landmarks
  if (points.length !== 21 || points.some(({ x, y, z }) => !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
    x < -0.2 || x > 1.2 || y < -0.2 || y > 1.2)) return null
  const scale = distance(points[0], points[9], aspect)
  if (scale < 0.025) return null
  const palm = PALM_INDICES.reduce((center, index) => ({
    x: center.x + points[index].x / PALM_INDICES.length,
    y: center.y + points[index].y / PALM_INDICES.length,
  }), { x: 0, y: 0 })
  const pinch = mix(points[4], points[8], 0.5)
  return { detection, palm, pinch, scale, pinchRatio: distance(points[4], points[8], aspect) / scale }
}

function reliableHandedness(handedness: HandClassification | null) {
  return handedness && handedness.score >= 0.75 ? handedness : null
}

function matchCost(track: Track, observation: Observation, gap: number, aspect: number) {
  const elapsed = Math.min(gap, 70) / 1000
  const palm = track.snapshot.palm.cameraPosition
  const predict = { x: palm.x + track.associationVelocity.x * elapsed, y: palm.y + track.associationVelocity.y * elapsed }
  const predictedDistance = distance(observation.palm, predict, aspect)
  const rawDistance = distance(observation.palm, palm, aspect)
  const radius = Math.min(0.30, Math.max(0.10, (track.snapshot.scale + observation.scale) * 0.75) + gap * 0.0005)
  if (predictedDistance > radius || rawDistance > radius + 0.09) return Infinity
  const observedHandedness = reliableHandedness(observation.detection.handedness)
  const priorHandedness = track.handedness
  const disagreement = observedHandedness && priorHandedness && observedHandedness.name !== priorHandedness.name
  const scaleDifference = Math.abs(track.snapshot.scale - observation.scale)
  return predictedDistance + rawDistance * 0.2 + scaleDifference * 0.25 + (disagreement ? 0.085 : 0)
}

// There are at most two hands. Evaluate complete assignments so crossing hands
// cannot both claim the same detection or depend on the detector's array order.
function assign(tracks: readonly Track[], observations: readonly Observation[], now: number, aspect: number) {
  const assignments: Assignment[] = []
  const visit = (matches: (number | null)[], count: number, cost: number) => {
    const track = tracks[matches.length]
    if (!track) {
      assignments.push({ observations: matches, matches: count, cost })
      return
    }
    visit([...matches, null], count, cost)
    for (const [index, observation] of observations.entries()) {
      if (matches.includes(index)) continue
      const match = matchCost(track, observation, now - track.snapshot.capturedAtMs, aspect)
      if (Number.isFinite(match)) visit([...matches, index], count + 1, cost + match)
    }
  }
  visit([], 0, 0)
  assignments.sort((first, second) => second.matches - first.matches || first.cost - second.cost)
  const best = assignments[0]
  const ambiguous = new Set<number>()
  const consumed = new Set<number>()
  for (const other of assignments.slice(1)) {
    if (other.matches !== best.matches || other.cost - best.cost >= 0.045) break
    other.observations.forEach((observation, index) => {
      if (observation === best.observations[index]) return
      ambiguous.add(index)
      if (observation !== null) consumed.add(observation)
    })
  }
  for (const observation of best.observations) if (observation !== null) consumed.add(observation)
  return { matches: best.observations, ambiguous, consumed }
}

export class HandTracker {
  private tracks: Track[] = []
  private latest: readonly TrackedHand[] = []
  private lastFrameMs = -Infinity
  private nextId = 1
  private aspect = 0
  private mapping: CameraMapping
  private counters = { frames: 0, emptyFrames: 0, invalidDetections: 0, unmatchedDetections: 0, ambiguousFrames: 0, reacquisitions: 0, newTracks: 0, staleFrames: 0 }

  /** Aggregated counters only; no landmark history is retained. */
  get diagnostics(): TrackerDiagnostics {
    return { ...this.counters }
  }

  constructor(mapping: CameraMapping = defaultCameraMapping) {
    this.mapping = mapping
  }

  setMapping(mapping: CameraMapping) {
    this.mapping = mapping
    this.reset()
  }

  reset() {
    this.tracks = []
    this.latest = []
    this.lastFrameMs = -Infinity
    this.aspect = 0
    for (const key of Object.keys(this.counters) as (keyof typeof this.counters)[]) this.counters[key] = 0
  }

  update(frame: HandDetectionFrame): readonly TrackedHand[] {
    const now = frame.capturedAtMs
    if (!Number.isFinite(now) || now <= this.lastFrameMs) {
      this.counters.staleFrames++
      return this.latest
    }
    const aspect = frame.width / frame.height
    const validSize = Number.isFinite(frame.width) && Number.isFinite(frame.height) && frame.width > 0 && frame.height > 0
    if (validSize && this.aspect && Math.abs(aspect - this.aspect) > 0.001) this.reset()
    this.lastFrameMs = now
    if (validSize) this.aspect = aspect
    this.tracks = this.tracks.filter(({ snapshot }) => now - snapshot.capturedAtMs < TRACK_RETAIN_MS)
    this.counters.frames++
    if (!frame.hands.length) this.counters.emptyFrames++
    const valid = validSize ? frame.hands.flatMap((hand) => observe(hand, this.aspect) ?? []) : []
    this.counters.invalidDetections += frame.hands.length - valid.length
    const observations = valid.slice(0, 2)
    observations.sort((first, second) => first.palm.x - second.palm.x)
    const { matches, ambiguous, consumed } = assign(this.tracks, observations, now, this.aspect)
    if (ambiguous.size) this.counters.ambiguousFrames++
    for (const [index, track] of this.tracks.entries()) {
      const observation = matches[index]
      if (observation === null || ambiguous.has(index)) {
        const uncertain = track.snapshot.ambiguous || ambiguous.has(index)
        track.snapshot = { ...track.snapshot, observed: false, valid: false, ambiguous: uncertain, reacquired: false }
        if (uncertain) track.associationVelocity = ZERO
      } else {
        this.updateTrack(track, observations[observation], now)
      }
    }
    for (const [index, observation] of observations.entries()) {
      if (consumed.has(index)) continue
      if (this.tracks.length < 2) {
        this.tracks.push(this.newTrack(observation, now))
        this.counters.newTracks++
      } else {
        this.counters.unmatchedDetections++
      }
    }
    this.latest = this.tracks.map(({ snapshot }) => snapshot)
    return this.latest
  }

  private newTrack(observation: Observation, now: number): Track {
    return {
      snapshot: this.snapshot(`hand-${this.nextId++}`, observation, now),
      associationVelocity: ZERO,
      handedness: reliableHandedness(observation.detection.handedness),
    }
  }

  private updateTrack(track: Track, observation: Observation, now: number) {
    const prior = track.snapshot
    const gap = now - prior.capturedAtMs
    const jumpAfterMiss = !prior.observed && distance(prior.palm.cameraPosition, observation.palm, this.aspect) > Math.max(0.065, prior.scale)
    const reacquired = gap >= REACQUISITION_MS || prior.ambiguous || jumpAfterMiss
    if (reacquired) this.counters.reacquisitions++
    track.associationVelocity = reacquired ? ZERO : mix(track.associationVelocity,
      speed(prior.palm.cameraPosition, observation.palm, gap / 1000, 3), 1 - Math.exp(-gap / 45))
    track.handedness ??= reliableHandedness(observation.detection.handedness)
    track.snapshot = this.snapshot(prior.id, observation, now, prior, reacquired)
  }

  private snapshot(id: string, ob: Observation, now: number, prior?: TrackedHand, reacquired = false): TrackedHand {
    const gap = prior && !reacquired ? now - prior.capturedAtMs : 0
    const palm = this.anchor(ob.palm, gap ? prior?.palm : undefined, gap)
    const pinch = this.anchor(ob.pinch, gap ? prior?.pinch : undefined, gap)
    const recentPalm = gap ? (prior?.recentPalm ?? []).filter((point) => now - point.timestampMs <= 350).slice(-15) : []
    if (palm.rawPosition) recentPalm.push({ position: palm.rawPosition, timestampMs: now })
    return {
      ...ob.detection,
      id, capturedAtMs: now, observed: true, ambiguous: false, reacquired, valid: Boolean(palm.position || pinch.position),
      palm, pinch, pinchRatio: ob.pinchRatio, scale: ob.scale, recentPalm: palm.rawPosition ? recentPalm : [],
    }
  }

  private anchor(cameraPosition: Position, prior: TrackedAnchor | undefined, gap: number): TrackedAnchor {
    const rawPosition = mapCameraPosition(cameraPosition, this.mapping, prior?.position ? 0 : ENTRY_INSET)
    if (!rawPosition || !prior?.position || !prior.rawPosition) return { cameraPosition, rawPosition, position: rawPosition, velocity: ZERO }
    return {
      cameraPosition,
      rawPosition,
      position: mix(prior.position, rawPosition, 1 - Math.exp(-gap / 42)),
      velocity: mix(prior.velocity, speed(prior.rawPosition, rawPosition, gap / 1000, MAX_VELOCITY), 1 - Math.exp(-gap / 55)),
    }
  }
}
