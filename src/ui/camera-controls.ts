import type { Position } from '../input/pointer.ts'
import type { CameraInputDiagnostics } from '../input/camera-provider.ts'
import type { GestureInputDiagnostics } from '../input/gesture-provider.ts'
import type { InputMode } from '../input/input-router.ts'
import type { EffectType } from '../config/settings.ts'
import { gestureConfig } from '../config/gestures.ts'
import { manualPinch } from '../input/camera-provider.ts'
import type { RenderStats } from '../engine/cosmos.ts'
import { defaultCameraMapping, MIN_ROI_SIZE, validateCameraMapping, type CameraMapping, type CameraRegion } from '../perception/coordinate-mapper.ts'
import type { HandGestureDiagnostics } from '../perception/gesture-recognizer.ts'
import { HAND_LOSS_MS, HOLD_GRACE_MS, type TrackedHand, type TrackerDiagnostics } from '../perception/hand-tracker.ts'
import type { CameraStats, CameraStatus, HandDetectionFrame } from '../perception/types.ts'
import { TrackingPreview, trackingHandColor } from './tracking-preview.ts'

const regionLabels = { x: 'Left', y: 'Top', width: 'Width', height: 'Height' }
const regionFields = Object.keys(regionLabels) as (keyof CameraRegion)[]
const percent = (value: number) => Math.round(value * 100)
const coordinates = (point: Position | null) => point ? `${percent(point.x)}%, ${percent(point.y)}%` : 'outside region'
const effectLabel = (effect: EffectType) => effect[0].toUpperCase() + effect.slice(1)
const handLabel = (id: string) => id.replace('hand-', 'Hand ')
const poseLabel = (name: string) => name.replaceAll('_', ' ').toLowerCase()

export type CameraInteractionDiagnostics = CameraInputDiagnostics | GestureInputDiagnostics

const diagnosticLabels = ['Capture', 'Inference rate', 'Inference p50/p95', 'Processing p50/p95', 'Input p50/p95', 'Render',
  'Frames', 'Detection', 'Meteor events', 'Hands', 'Active gesture']

interface HandReading {
  id: string
  pose: string
}

const gestureStateLabels: Record<HandGestureDiagnostics['state'], string> = {
  'waiting-release': 'Relax or hold', neutral: 'Ready', candidate: 'Hold gesture',
  active: 'Active', swiping: 'Swiping', cooldown: 'Cooldown', missing: 'Hand lost',
}

function gestureState(hand: HandGestureDiagnostics): string {
  if (hand.state === 'active' && hand.effect) return effectLabel(hand.effect)
  if (hand.state === 'candidate' && hand.effect) return `Hold for ${effectLabel(hand.effect)}`
  if (hand.state === 'cooldown' && hand.effect === 'meteor') return 'Meteor launched'
  return gestureStateLabels[hand.state]
}

export class CameraControls {
  readonly element = document.createElement('section')
  private readonly cameraButton: HTMLButtonElement
  private readonly armButton: HTMLButtonElement
  private readonly armLabel: HTMLElement
  private readonly statusLabel: HTMLElement
  private readonly errorLabel: HTMLElement
  private readonly inspection: HTMLElement
  private readonly previewToggle: HTMLInputElement
  private readonly previewFrame: HTMLElement
  private readonly preview: TrackingPreview
  private readonly diagnostics: HTMLDetailsElement
  private readonly diagnosticValues: NodeListOf<HTMLElement>
  private readonly mirrorX: HTMLInputElement
  private readonly invertY: HTMLInputElement
  private readonly regionInputs: Record<keyof CameraRegion, HTMLInputElement>
  private readonly mappedPosition: HTMLElement
  private readonly gestureHands: HTMLElement
  private readonly trackLabels: HTMLElement
  private mapping: CameraMapping = defaultCameraMapping
  private status: CameraStatus = { phase: 'off', message: null, suspended: false, delegate: null }
  private mode: InputMode = 'mouse'
  private handReadings: HandReading[] = []
  private lastGestureReading = ''
  private visible = true
  private hands = 0
  private lastHandAt = -Infinity
  private lastFrameAt = -Infinity
  private previewExpired = false
  private lastReading = -Infinity
  private latestTracks: readonly TrackedHand[] = []
  private readonly thresholds: HTMLElement

  constructor(toggleCamera: () => void, toggleArm: () => void, initialMapping: CameraMapping, private readonly changeMapping: (mapping: CameraMapping) => void, signal: AbortSignal) {
    this.element.className = 'panel-section camera-controls'
    this.element.setAttribute('data-camera-controls', '')
    this.element.setAttribute('aria-label', 'Camera controls')
    this.element.innerHTML = `
      <div class="camera-actions">
        <span class="camera-status" data-status="camera" role="status"></span>
        <button type="button" data-action="camera" title="Toggle camera (C)"></button>
      </div>
      <p class="panel-status camera-error" hidden></p>
      <div class="camera-inspection">
        <div class="arm-actions">
          <span class="arm-status" id="camera-effect-status" data-status="arm" role="status">Preview only. Enable effects before pinching.</span>
          <button type="button" data-action="camera-arm" title="Enable or disable camera effects (G)" aria-describedby="camera-effect-status" aria-pressed="false" disabled>Enable effects (G)</button>
        </div>
        <label class="camera-option"><input type="checkbox" data-action="camera-preview" checked> Live preview</label>
        <div class="camera-preview" hidden><canvas width="640" height="480" data-camera-overlay aria-hidden="true"></canvas></div>
        <p class="camera-reading" data-camera-position hidden></p>
        <div class="camera-gesture-hands" data-camera-gesture-hands hidden></div>
        <details data-camera-calibration>
          <summary>Camera mapping</summary>
          <p class="camera-setup">Move your hand to each edge of the preview box to check your reach.</p>
          <div class="camera-orientation">
            <label class="camera-option"><input type="checkbox" data-action="mirror-x"> Mirror X</label>
            <label class="camera-option"><input type="checkbox" data-action="invert-y"> Invert Y</label>
          </div>
          <div class="camera-region">
            ${regionFields.map((key) => `<label>${regionLabels[key]} <span><input type="number" step="1" data-roi="${key}">%</span></label>`).join('')}
          </div>
          <button type="button" data-action="reset-mapping">Reset mapping</button>
        </details>
        <details data-camera-diagnostics>
          <summary>Diagnostics</summary>
          <dl class="camera-metrics">
            ${diagnosticLabels.map((label) => `<dt>${label}</dt><dd>—</dd>`).join('')}
          </dl>
          <p class="camera-reading camera-hand-detail" data-camera-tracks hidden></p>
          <p class="camera-reading camera-thresholds" data-camera-thresholds></p>
        </details>
      </div>`
    this.cameraButton = this.element.querySelector('[data-action=camera]')!
    this.armButton = this.element.querySelector('[data-action=camera-arm]')!
    this.armLabel = this.element.querySelector('[data-status=arm]')!
    this.statusLabel = this.element.querySelector('[data-status=camera]')!
    this.errorLabel = this.element.querySelector('.camera-error')!
    this.inspection = this.element.querySelector('.camera-inspection')!
    this.previewToggle = this.element.querySelector('[data-action=camera-preview]')!
    this.previewFrame = this.element.querySelector('.camera-preview')!
    this.preview = new TrackingPreview(this.element.querySelector('[data-camera-overlay]')!, this.previewFrame)
    this.diagnostics = this.element.querySelector('[data-camera-diagnostics]')!
    this.diagnosticValues = this.element.querySelectorAll('.camera-metrics dd')
    this.mirrorX = this.element.querySelector('[data-action=mirror-x]')!
    this.invertY = this.element.querySelector('[data-action=invert-y]')!
    this.regionInputs = {
      x: this.element.querySelector('[data-roi=x]')!,
      y: this.element.querySelector('[data-roi=y]')!,
      width: this.element.querySelector('[data-roi=width]')!,
      height: this.element.querySelector('[data-roi=height]')!,
    }
    this.mappedPosition = this.element.querySelector('[data-camera-position]')!
    this.gestureHands = this.element.querySelector('[data-camera-gesture-hands]')!
    this.trackLabels = this.element.querySelector('[data-camera-tracks]')!
    this.thresholds = this.element.querySelector('[data-camera-thresholds]')!
    this.cameraButton.addEventListener('click', toggleCamera, { signal })
    this.armButton.addEventListener('click', () => {
      this.armButton.focus()
      toggleArm()
    }, { signal })
    this.previewToggle.addEventListener('change', () => this.refreshVisibility(), { signal })
    this.diagnostics.addEventListener('toggle', () => { this.lastReading = -Infinity }, { signal })
    this.mirrorX.addEventListener('change', () => this.applyMapping({ ...this.mapping, mirrorX: this.mirrorX.checked }), { signal })
    this.invertY.addEventListener('change', () => this.applyMapping({ ...this.mapping, invertY: this.invertY.checked }), { signal })
    this.element.querySelector('[data-action=reset-mapping]')!.addEventListener('click', () => this.resetMapping(), { signal })
    for (const key of regionFields) {
      const input = this.regionInputs[key]
      input.addEventListener('change', () => {
        const min = Number(input.min)
        const max = Number(input.max)
        const number = input.valueAsNumber
        const value = Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) / 100 : this.mapping.roi[key]
        this.applyMapping({ ...this.mapping, roi: { ...this.mapping.roi, [key]: value } })
      }, { signal })
    }
    this.setMapping(initialMapping)
    this.showStatus(this.status)
  }

  resetMapping() {
    this.applyMapping(defaultCameraMapping)
  }

  private applyMapping(mapping: CameraMapping) {
    this.setMapping(mapping)
    this.changeMapping(mapping)
  }

  private setMapping(mapping: CameraMapping) {
    this.mapping = validateCameraMapping(mapping)
    this.mirrorX.checked = this.mapping.mirrorX
    this.invertY.checked = this.mapping.invertY
    const { roi } = this.mapping
    const maxima = { x: 1 - roi.width, y: 1 - roi.height, width: 1 - roi.x, height: 1 - roi.y }
    for (const key of regionFields) {
      const input = this.regionInputs[key]
      input.min = String(key === 'width' || key === 'height' ? percent(MIN_ROI_SIZE) : 0)
      input.max = String(percent(maxima[key]))
      input.value = String(percent(roi[key]))
    }
    this.preview.setMapping(this.mapping)
    this.clearTrackLabels()
  }

  mountVideo(video: HTMLVideoElement) {
    video.setAttribute('data-camera-video', '')
    video.setAttribute('aria-hidden', 'true')
    this.previewFrame.prepend(video)
  }

  setMode(mode: InputMode) {
    this.mode = mode
    this.lastReading = -Infinity
    this.clearTrackLabels()
    this.refreshVisibility()
  }

  setVisible(visible: boolean) {
    this.visible = visible
    this.refreshVisibility()
  }

  showStatus(status: CameraStatus) {
    this.status = status
    this.statusLabel.dataset.state = status.phase
    this.statusLabel.toggleAttribute('data-suspended', status.suspended)
    const action = {
      off: 'Start Camera', starting: 'Stop Camera', tracking: 'Stop Camera', error: 'Retry Camera',
    }[status.phase]
    if (this.cameraButton.textContent !== action) this.cameraButton.textContent = action
    const error = status.phase === 'error' ? status.message : null
    this.errorLabel.hidden = !error
    this.errorLabel.textContent = error
    if (status.phase !== 'tracking' || status.suspended) {
      this.hands = 0
      this.lastHandAt = this.lastFrameAt = -Infinity
      this.clearTrackLabels()
      this.preview.clear()
      for (const output of this.diagnosticValues) output.textContent = '—'
      this.lastReading = -Infinity
    }
    this.refreshTrackingState(performance.now())
    this.refreshVisibility()
  }

  draw(frame: HandDetectionFrame, tracks: readonly TrackedHand[], primaryHandId: string | null) {
    this.lastFrameAt = frame.capturedAtMs
    this.latestTracks = tracks
    this.previewExpired = false
    const observed = tracks.filter((hand) => hand.observed)
    this.hands = observed.length
    if (this.hands) this.lastHandAt = frame.capturedAtMs
    if (!this.visible || this.inspection.hidden) return
    if (!this.previewFrame.hidden) this.preview.draw(frame, observed)
    const primary = observed.find((hand) => hand.id === primaryHandId) ?? observed[0]
    this.mappedPosition.hidden = this.mode === 'camera-gestures' || this.previewFrame.hidden || !primary
    if (!this.mappedPosition.hidden && primary) {
      this.mappedPosition.textContent = `Palm ${coordinates(primary.palm.position)} · Pinch ${coordinates(primary.pinch.position)}`
    }
    if (this.mode === 'camera-gestures') {
      this.handReadings = tracks.map((hand) => {
        const pose = hand.gestures[0]
        const label = hand.ambiguous ? 'ambiguous' : !hand.observed ? 'missing' : pose && pose.name !== 'None'
          ? `${poseLabel(pose.name)} ${percent(pose.score)}%`
          : 'unclassified pose'
        return { id: hand.id, pose: label }
      })
    }
  }

  refreshTrackingState(now: number) {
    const tracking = this.status.phase === 'tracking' && !this.status.suspended
    const found = now - this.lastHandAt <= HAND_LOSS_MS
    const state = found ? 'found' : Number.isFinite(this.lastHandAt) ? 'lost' : 'searching'
    if (tracking && this.statusLabel.dataset.tracking !== state) this.statusLabel.dataset.tracking = state
    if (!tracking) delete this.statusLabel.dataset.tracking
    const statusText = {
      off: 'Camera off', starting: 'Starting camera…', error: 'Camera error',
      tracking: this.status.suspended ? 'Tracking paused' : found ? 'Tracking' : state === 'lost' ? 'Hands lost' : 'Looking for hands',
    }[this.status.phase]
    if (this.statusLabel.textContent !== statusText) this.statusLabel.textContent = statusText
    if (tracking && !this.previewExpired && now - this.lastFrameAt > HOLD_GRACE_MS) {
      this.previewExpired = true
      this.hands = 0
      this.clearTrackLabels()
      if (this.visible && !this.previewFrame.hidden) this.preview.drawRegion()
    }
  }

  private clearTrackLabels() {
    this.mappedPosition.hidden = true
    this.trackLabels.hidden = true
    this.handReadings = []
    this.gestureHands.replaceChildren()
    this.lastGestureReading = ''
  }

  private refreshGestureHands(diagnostics: GestureInputDiagnostics) {
    if (!this.visible || this.gestureHands.hidden) return
    const readings = [...this.handReadings]
    for (const hand of diagnostics.hands) {
      if (!readings.some((reading) => reading.id === hand.id)) readings.push({ id: hand.id, pose: 'missing' })
    }
    const rows = readings.map((reading) => {
      const hand = diagnostics.hands.find((candidate) => candidate.id === reading.id)
      const pinch = hand?.effect === 'nebula' && (hand.state === 'candidate' || hand.state === 'active')
      return {
        ...reading, pose: pinch ? 'pinch' : reading.pose,
        label: hand ? gestureState(hand) : diagnostics.armed ? 'Tracking' : 'Preview',
        state: hand?.state ?? 'preview', effect: hand?.effect ?? '',
      }
    })
    const signature = JSON.stringify(rows)
    if (signature === this.lastGestureReading) return
    this.lastGestureReading = signature
    if (!rows.length) {
      this.gestureHands.textContent = 'Show a hand inside the interaction region.'
      return
    }
    this.gestureHands.replaceChildren(...rows.map((row) => {
      const item = document.createElement('div')
      item.className = 'gesture-hand'
      item.setAttribute('data-gesture-hand', '')
      item.dataset.handId = row.id
      item.dataset.state = row.state
      item.dataset.effect = row.effect
      item.style.setProperty('--hand-color', trackingHandColor(row.id))
      const pose = document.createElement('span')
      pose.className = 'gesture-hand-pose'
      pose.textContent = `${handLabel(row.id)} · ${row.pose}`
      const state = document.createElement('strong')
      state.textContent = row.label
      item.append(pose, state)
      return item
    }))
  }

  private gestureArmState(diagnostics: GestureInputDiagnostics) {
    if (!diagnostics.armed) return { state: 'disarmed', label: 'Preview only. Enable effects to use gestures.' }
    const active = diagnostics.hands.filter((hand) => hand.state === 'active' && hand.effect)
    if (active.length) {
      const names = [...new Set(active.map((hand) => effectLabel(hand.effect!)))]
      return { state: 'active', label: `${names.join(' + ')} active. Relax hand to release.` }
    }
    const priority: HandGestureDiagnostics['state'][] = ['swiping', 'cooldown', 'candidate', 'waiting-release', 'neutral', 'missing']
    const state = priority.find((value) => diagnostics.hands.some((hand) => hand.state === value)) ?? 'missing'
    const messages = {
      swiping: 'Swipe in progress…',
      cooldown: 'Meteor launched. Slow down before another.',
      candidate: 'Hold the gesture briefly…',
      'waiting-release': 'Relax your hand, or keep holding steadily to re-arm.',
      neutral: 'Ready. Hold a gesture or swipe.',
      missing: diagnostics.hands.some((hand) => hand.state === 'missing') ? 'Hand lost. Return with a relaxed hand.' : 'Show a relaxed hand inside the region.',
      active: 'Gesture active.',
    }
    return { state, label: messages[state] }
  }

  refreshArm(available: boolean, diagnostics: CameraInteractionDiagnostics, paused: boolean, editing: boolean) {
    const automatic = 'hands' in diagnostics
    const previewOnly = 'Preview only. Enable effects before pinching.'
    const interaction = automatic ? this.gestureArmState(diagnostics) : {
      state: diagnostics.pinchState,
      label: {
        disarmed: previewOnly,
        'waiting-neutral': 'Open your thumb and index finger first.',
        neutral: 'Ready. Pinch thumb and index to activate.',
        candidate: 'Hold the pinch…',
        active: 'Active. Open thumb and index to release.',
        missing: 'Hand lost. Return with fingers apart.',
      }[diagnostics.pinchState],
    }
    const label = paused ? 'Paused. Resume to enable effects.' : !available ? 'Preview only. Effects unavailable.' :
      diagnostics.armed && editing ? automatic ? 'Editing settings. Relax your hand when finished.' : 'Editing settings. Open fingers when finished.' : interaction.label
    const action = diagnostics.armed ? 'Disable effects (G)' : 'Enable effects (G)'
    if (this.armButton.disabled === available) this.armButton.disabled = !available
    if (this.armButton.getAttribute('aria-pressed') !== String(diagnostics.armed)) this.armButton.setAttribute('aria-pressed', String(diagnostics.armed))
    if (this.armButton.textContent !== action) this.armButton.textContent = action
    if (this.armLabel.textContent !== label) this.armLabel.textContent = label
    if (this.armLabel.dataset.armState !== interaction.state) this.armLabel.dataset.armState = interaction.state
    if (automatic) this.refreshGestureHands(diagnostics)
  }

  refreshDiagnostics(now: number, readRender: () => RenderStats, readStats: () => CameraStats, diagnostics: CameraInteractionDiagnostics,
    effect: EffectType, tracker: TrackerDiagnostics) {
    if (!this.visible || this.inspection.hidden || this.status.suspended || !this.diagnostics.open || now - this.lastReading < 250) return
    this.lastReading = now
    const stats = readStats()
    const render = readRender()
    const fps = (value: number) => value > 0 ? value.toFixed(1) : '—'
    const timings = (median: number, tail: number) => tail > 0 ? `${median.toFixed(1)} / ${tail.toFixed(1)} ms` : '—'
    const automatic = 'hands' in diagnostics
    const active = automatic
      ? diagnostics.hands.filter((hand) => hand.state === 'active' || hand.state === 'cooldown').map(gestureState).join(', ') || 'None'
      : diagnostics.active ? `Pinch · ${effect}` : 'None'
    const readings = [
      stats.width ? `${stats.width} × ${stats.height} · ${fps(stats.cameraFps)} fps` : '—',
      `${fps(stats.inferenceFps)} fps${this.status.delegate ? ` · ${this.status.delegate}` : ''}`,
      timings(stats.inferenceP50Ms, stats.inferenceP95Ms), timings(stats.processingP50Ms, stats.processingP95Ms),
      timings(diagnostics.consumptionP50Ms, diagnostics.consumptionP95Ms),
      `${fps(render.fps)} · ${timings(render.frameP50Ms, render.frameP95Ms)}`,
      `${stats.droppedFrames} dropped · ${tracker.staleFrames + diagnostics.staleFrames} stale`,
      `${tracker.emptyFrames} none · ${tracker.invalidDetections} invalid · ${tracker.unmatchedDetections} unmatched · ` +
        `${tracker.ambiguousFrames} ambiguous · ${tracker.reacquisitions} reacquired`,
      automatic ? `${diagnostics.meteorsEmitted} emitted · ${diagnostics.meteorsConsumed} consumed · ${render.meteorsLaunched} drawn`
        : `${render.meteorsLaunched} drawn`,
      String(this.hands),
      active,
    ]
    this.diagnosticValues.forEach((output, index) => { output.textContent = readings[index] })
    this.trackLabels.textContent = this.handDetail(now, diagnostics)
    this.trackLabels.hidden = !this.trackLabels.textContent
    this.thresholds.textContent = automatic
      ? `Pose enter ${gestureConfig.poseConfidence} / hold ${gestureConfig.poseReleaseConfidence} · dwell ${gestureConfig.poseDwellMs} ms, ` +
        `release ${gestureConfig.releaseDwellMs} ms, re-entry ${gestureConfig.reentryDwellMs} ms · pinch ≤${gestureConfig.pinchEnterRatio} / ` +
        `≥${gestureConfig.pinchReleaseRatio} · swipe ≥${gestureConfig.swipeDistance} @ ≥${gestureConfig.swipeSpeed}/s, cooldown ` +
        `${gestureConfig.swipeCooldownMs} ms · grace ${HOLD_GRACE_MS} ms, loss ${HAND_LOSS_MS} ms`
      : `Pinch ≤${manualPinch.enterRatio} / ≥${manualPinch.releaseRatio} · dwell ${manualPinch.dwellMs} ms · grace ${HOLD_GRACE_MS} ms, loss ${HAND_LOSS_MS} ms`
  }

  // One compact line per hand; nothing here is stored beyond the latest frame.
  private handDetail(now: number, diagnostics: CameraInteractionDiagnostics) {
    if (!diagnostics.armed) return this.latestTracks.length ? 'Effects disarmed: hands are previewed only.' : ''
    if (!this.latestTracks.length) return now - this.lastFrameAt < HAND_LOSS_MS ? 'No detection in the latest frames.' : ''
    const gestures = 'hands' in diagnostics ? diagnostics.hands : []
    return this.latestTracks.map((hand) => {
      const recognized = gestures.find(({ id }) => id === hand.id)
      const age = Math.max(0, now - hand.capturedAtMs)
      const roi = hand.palm.position || hand.pinch.position ? 'in ROI' : 'out of ROI'
      const pose = [...hand.gestures].sort((a, b) => b.score - a.score)[0]
      const raw = pose ? `${pose.name} ${pose.score.toFixed(2)}` : 'no label'
      const ratio = hand.pinchRatio !== null && Number.isFinite(hand.pinchRatio) ? ` · pinch ${hand.pinchRatio.toFixed(2)}` : ''
      const track = hand.ambiguous ? 'ambiguous track' : !hand.observed ? (age >= HOLD_GRACE_MS ? 'lost' : 'stale') : `obs ${age.toFixed(0)} ms`
      const base = `${handLabel(hand.id)}${hand.handedness ? ` ${hand.handedness.name}` : ''} · ${track} · ${hand.valid ? roi : `invalid, ${roi}`} · ${raw}${ratio}`
      if (!recognized) {
        if ('pinchState' in diagnostics) return `${base} · ${hand.id === diagnostics.primaryHandId ? diagnostics.pinchState : 'secondary'}`
        return `${base} · unassigned`
      }
      const stable = recognized.pose ? ` → ${recognized.pose}` : ''
      const swipe = recognized.swipeSpeed > 0 ? ` · swipe ${recognized.swipeDisplacement.toFixed(2)} @ ${recognized.swipeSpeed.toFixed(2)}/s` : ''
      return `${base}${stable} · ${recognized.detail} (${recognized.reason})${swipe}`
    }).join('\n')
  }

  private refreshVisibility() {
    const tracking = this.status.phase === 'tracking'
    this.element.hidden = this.mode === 'mouse' && this.status.phase === 'off'
    this.inspection.hidden = this.mode === 'mouse' || !tracking
    this.gestureHands.hidden = this.inspection.hidden || this.mode !== 'camera-gestures' || this.status.suspended
    this.previewFrame.hidden = this.inspection.hidden || !this.previewToggle.checked || this.status.suspended
    if (!this.visible || this.previewFrame.hidden) {
      this.preview.clear()
      this.clearTrackLabels()
    }
  }
}
