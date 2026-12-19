import type { Position } from '../input/pointer.ts'
import type { CameraInputDiagnostics } from '../input/camera-provider.ts'
import type { EffectType } from '../config/settings.ts'
import { defaultCameraMapping, MIN_ROI_SIZE, validateCameraMapping, type CameraMapping, type CameraRegion } from '../perception/coordinate-mapper.ts'
import { HAND_LOSS_MS, HOLD_GRACE_MS, type TrackedHand } from '../perception/hand-tracker.ts'
import type { CameraStats, CameraStatus, HandDetectionFrame } from '../perception/types.ts'
import { TrackingPreview } from './tracking-preview.ts'

const regionLabels = { x: 'Left', y: 'Top', width: 'Width', height: 'Height' }
const regionFields = Object.keys(regionLabels) as (keyof CameraRegion)[]
const percent = (value: number) => Math.round(value * 100)
const coordinates = (point: Position | null) => point ? `${percent(point.x)}%, ${percent(point.y)}%` : 'outside region'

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
  private readonly trackLabels: HTMLElement
  private mapping: CameraMapping = defaultCameraMapping
  private status: CameraStatus = { phase: 'off', message: null, suspended: false, delegate: null }
  private selected = false
  private visible = true
  private hands = 0
  private lastHandAt = -Infinity
  private lastFrameAt = -Infinity
  private previewExpired = false
  private lastReading = -Infinity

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
          <button type="button" data-action="camera-arm" title="Enable or disable pinch effects (G)" aria-describedby="camera-effect-status" aria-pressed="false" disabled>Enable effects (G)</button>
        </div>
        <label class="camera-option"><input type="checkbox" data-action="camera-preview" checked> Live preview</label>
        <div class="camera-preview" hidden><canvas width="640" height="480" data-camera-overlay aria-hidden="true"></canvas></div>
        <p class="camera-reading" data-camera-position hidden></p>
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
            ${['Capture', 'Inference rate', 'Inference p50/p95', 'Processing p50/p95', 'Input p50/p95', 'Render FPS', 'Dropped frames', 'Hands', 'Active gesture'].map((label) => `<dt>${label}</dt><dd>—</dd>`).join('')}
          </dl>
          <p class="camera-reading" data-camera-tracks hidden></p>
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
    this.trackLabels = this.element.querySelector('[data-camera-tracks]')!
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

  setSelected(selected: boolean) {
    this.selected = selected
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
    this.previewExpired = false
    const observed = tracks.filter((hand) => hand.observed)
    this.hands = observed.length
    if (this.hands) this.lastHandAt = frame.capturedAtMs
    if (!this.visible || this.inspection.hidden) return
    if (!this.previewFrame.hidden) this.preview.draw(frame, observed)
    const primary = observed.find((hand) => hand.id === primaryHandId) ?? observed[0]
    this.mappedPosition.hidden = this.previewFrame.hidden || !primary
    if (!this.mappedPosition.hidden && primary) {
      this.mappedPosition.textContent = `Palm ${coordinates(primary.palm.position)} · Pinch ${coordinates(primary.pinch.position)}`
    }
    this.trackLabels.hidden = !tracks.length
    if (this.diagnostics.open && tracks.length) {
      this.trackLabels.textContent = tracks.map((hand) => {
        const pose = hand.gestures[0]
        const label = hand.handedness?.name
        const state = hand.ambiguous ? 'ambiguous' : !hand.observed ? 'missing' : pose ? `${pose.name.replaceAll('_', ' ')} ${percent(pose.score)}%` : 'tracking'
        const ratio = hand.observed && hand.pinchRatio !== null ? ` · pinch ${hand.pinchRatio.toFixed(2)}` : ''
        return `${hand.id === primaryHandId ? 'Primary ' : ''}${hand.id}${label ? ` · ${label}` : ''} · ${state}${ratio}`
      }).join('\n')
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
  }

  refreshArm(available: boolean, manual: CameraInputDiagnostics, paused: boolean, editing: boolean) {
    const previewOnly = 'Preview only. Enable effects before pinching.'
    const label = paused ? 'Paused. Resume to enable effects.' : !available ? 'Preview only. Effects unavailable.' :
      !manual.armed ? previewOnly : editing ? 'Editing settings. Open fingers when finished.' : {
      disarmed: previewOnly,
      'waiting-neutral': 'Open your thumb and index finger first.',
      neutral: 'Ready. Pinch thumb and index to activate.',
      candidate: 'Hold the pinch…',
      active: 'Active. Open thumb and index to release.',
      missing: 'Hand lost. Return with fingers apart.',
    }[manual.pinchState]
    const action = manual.armed ? 'Disable effects (G)' : 'Enable effects (G)'
    if (this.armButton.disabled === available) this.armButton.disabled = !available
    if (this.armButton.getAttribute('aria-pressed') !== String(manual.armed)) this.armButton.setAttribute('aria-pressed', String(manual.armed))
    if (this.armButton.textContent !== action) this.armButton.textContent = action
    if (this.armLabel.textContent !== label) this.armLabel.textContent = label
    if (this.armLabel.dataset.armState !== manual.pinchState) this.armLabel.dataset.armState = manual.pinchState
  }

  refreshDiagnostics(now: number, renderFps: number, readStats: () => CameraStats, manual: CameraInputDiagnostics, effect: EffectType) {
    if (!this.visible || this.inspection.hidden || this.status.suspended || !this.diagnostics.open || now - this.lastReading < 250) return
    this.lastReading = now
    const stats = readStats()
    const fps = (value: number) => value > 0 ? value.toFixed(1) : '—'
    const timings = (median: number, tail: number) => tail > 0 ? `${median.toFixed(1)} / ${tail.toFixed(1)} ms` : '—'
    const readings = [
      stats.width ? `${stats.width} × ${stats.height} · ${fps(stats.cameraFps)} fps` : '—',
      `${fps(stats.inferenceFps)} fps${this.status.delegate ? ` · ${this.status.delegate}` : ''}`,
      timings(stats.inferenceP50Ms, stats.inferenceP95Ms), timings(stats.processingP50Ms, stats.processingP95Ms),
      timings(manual.consumptionP50Ms, manual.consumptionP95Ms),
      fps(renderFps), String(stats.droppedFrames), String(this.hands),
      manual.active ? `Pinch · ${effect}` : 'None',
    ]
    this.diagnosticValues.forEach((output, index) => { output.textContent = readings[index] })
  }

  private refreshVisibility() {
    const tracking = this.status.phase === 'tracking'
    this.element.hidden = !this.selected && this.status.phase === 'off'
    this.inspection.hidden = !this.selected || !tracking
    this.previewFrame.hidden = this.inspection.hidden || !this.previewToggle.checked || this.status.suspended
    if (!this.visible || this.previewFrame.hidden) {
      this.preview.clear()
      this.clearTrackLabels()
    }
  }
}
