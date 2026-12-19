import { defaults, loadSettings, saveSettings } from './config/settings.ts'
import { Cosmos } from './engine/cosmos.ts'
import { CameraInputProvider } from './input/camera-provider.ts'
import { GestureInputProvider } from './input/gesture-provider.ts'
import { InputRouter } from './input/input-router.ts'
import { MouseInput } from './input/pointer.ts'
import { CameraSource } from './perception/camera-source.ts'
import { defaultCameraMapping, loadCameraMapping, saveCameraMapping } from './perception/coordinate-mapper.ts'
import { HandTracker } from './perception/hand-tracker.ts'
import { Controls } from './ui/controls.ts'
import './style.css'

const host = document.querySelector<HTMLElement>('#cosmos')!
let storage: Storage | undefined
try {
  storage = window.localStorage
} catch {
  // Private or restricted browser sessions can prevent access to local storage.
}
const initial = storage ? loadSettings(storage) : { ...defaults }
const initialMapping = storage ? loadCameraMapping(storage) : defaultCameraMapping
const tracker = new HandTracker(initialMapping)
const manual = new CameraInputProvider()
const gestures = new GestureInputProvider()
manual.setEffect(initial.effect, performance.now())
let cosmos: Cosmos | undefined
let router: InputRouter | undefined
let paused = false
let editing = false
let selectedEffect = initial.effect
let contextStatus = ''
let panoramaStatus = ''
let renderFps = 0
let frames = 0
let lastReading: number | undefined
function cancelInteraction() {
  router?.cancel(performance.now())
}

function disarm() {
  cancelInteraction()
  manual.setArmed(false, performance.now())
  gestures.setArmed(false, performance.now())
}

function selectedCameraInput() {
  return controls.inputMode === 'camera-gestures' ? gestures : manual
}

function cancelCameraInput() {
  const now = performance.now()
  manual.cancel(now)
  gestures.cancel(now)
}

function cameraReady() {
  return Boolean(router && router.mode !== 'mouse' && !paused && !contextStatus)
}

function refreshArm() {
  controls.refreshArm(cameraReady(), selectedCameraInput().diagnostics, paused, editing)
}

const controls = new Controls(host, initial, initialMapping, {
  change(settings) {
    cancelCameraInput()
    selectedEffect = settings.effect
    manual.setEffect(settings.effect, performance.now())
    cosmos?.setSettings(settings)
    if (storage) saveSettings(storage, settings)
  },
  pause(value) {
    paused = value
    disarm()
    cosmos?.setPaused(value)
    refreshArm()
  },
  reset() {
    disarm()
    cosmos?.reset()
  },
  cancelInteraction,
  selectInput(mode) {
    router?.setMode(mode, performance.now())
    refreshArm()
  },
  setEditing(value) {
    editing = value
    cancelCameraInput()
    refreshArm()
  },
  changeMapping(mapping) {
    cancelInteraction()
    tracker.setMapping(mapping)
    if (storage) saveCameraMapping(storage, mapping)
  },
  toggleArm() {
    if (!cameraReady() || editing) return
    const provider = selectedCameraInput()
    provider.setArmed(!provider.diagnostics.armed, performance.now())
    refreshArm()
  },
  toggleCamera() {
    if (camera.status.phase === 'starting' || camera.status.phase === 'tracking') {
      camera.stop()
    } else {
      if (controls.inputMode === 'mouse') controls.selectInput('camera-manual')
      void camera.start('GPU')
    }
  },
})
const camera = new CameraSource({
  onStatus(status) {
    const ready = status.phase === 'tracking' && !status.suspended
    if (!ready) tracker.reset()
    router?.setCameraReady(ready, performance.now())
    controls.camera.showStatus(status)
    if (status.phase === 'error' || status.phase === 'off') controls.selectInput('mouse')
    refreshArm()
  },
  onFrame(frame) {
    const hands = tracker.update(frame)
    const provider = selectedCameraInput()
    if (!editing && cameraReady()) {
      provider.update(hands, frame.capturedAtMs)
    }
    controls.camera.draw(frame, hands, provider.diagnostics.primaryHandId)
  },
})
const cameraStats = () => camera.stats
controls.camera.mountVideo(camera.video)

const lifecycle = new AbortController()
const { signal } = lifecycle
let windowBlurred = false
const syncCameraSuspension = () => {
  const suspended = windowBlurred || document.hidden
  if (suspended) disarm()
  camera.setSuspended(suspended)
}
window.addEventListener('blur', () => {
  windowBlurred = true
  syncCameraSuspension()
}, { signal })
window.addEventListener('focus', () => {
  windowBlurred = false
  syncCameraSuspension()
}, { signal })
document.addEventListener('visibilitychange', syncCameraSuspension, { signal })
window.addEventListener('pagehide', () => {
  disarm()
  camera.stop()
}, { signal })
window.addEventListener('pageshow', syncCameraSuspension, { signal })
syncCameraSuspension()

try {
  cosmos = new Cosmos(host, (message) => {
    contextStatus = message
    if (message) disarm()
    controls.showSkyStatus(contextStatus || panoramaStatus)
    refreshArm()
  }, (unavailable) => {
    panoramaStatus = unavailable ? 'Milky Way image unavailable. Showing simulated stars.' : ''
    controls.showSkyStatus(contextStatus || panoramaStatus)
  })
  router = new InputRouter(new MouseInput(cosmos.canvas), manual, gestures)
  cosmos.input = {
    sample(now) {
      lastReading ??= now
      frames++
      if (now - lastReading >= 500) {
        renderFps = frames * 1000 / (now - lastReading)
        frames = 0
        lastReading = now
      }
      const samples = router?.sample(now) ?? []
      controls.camera.refreshTrackingState(now)
      const diagnostics = selectedCameraInput().diagnostics
      controls.refreshArm(cameraReady(), diagnostics, paused, editing)
      controls.camera.refreshDiagnostics(now, contextStatus ? 0 : renderFps, cameraStats, diagnostics, selectedEffect)
      return paused || contextStatus || (editing && router?.mode !== 'mouse') ? [] : samples
    },
    dispose() { router?.dispose() },
  }
  cosmos.setSettings(initial)
} catch (error) {
  console.error(error)
  controls.showSkyStatus('This browser could not start WebGL. Enable graphics acceleration and reload.')
}

import.meta.hot?.dispose(() => {
  lifecycle.abort()
  camera.dispose()
  cosmos?.input?.dispose()
  controls.dispose()
  cosmos?.dispose()
})
