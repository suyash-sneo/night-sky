import type { CameraInputProvider } from './camera-provider.ts'
import type { GestureInputProvider } from './gesture-provider.ts'
import type { InputProvider } from './pointer.ts'

export type InputMode = 'mouse' | 'camera-manual' | 'camera-gestures'

type MouseProvider = InputProvider & { cancel(): void }

export class InputRouter implements InputProvider {
  private requestedMode: InputMode = 'mouse'
  private cameraReady = false
  private readonly mouse: MouseProvider
  private readonly camera: CameraInputProvider
  private readonly gestures: GestureInputProvider

  constructor(mouse: MouseProvider, camera: CameraInputProvider, gestures: GestureInputProvider) {
    this.mouse = mouse
    this.camera = camera
    this.gestures = gestures
  }

  get mode(): InputMode {
    return this.cameraReady ? this.requestedMode : 'mouse'
  }

  setMode(mode: InputMode, nowMs: number) {
    if (mode === this.requestedMode) return
    this.requestedMode = mode
    this.cancel(nowMs)
    this.camera.setArmed(false, nowMs)
    this.gestures.setArmed(false, nowMs)
  }

  setCameraReady(ready: boolean, nowMs: number) {
    if (ready === this.cameraReady) return
    this.cameraReady = ready
    this.cancel(nowMs)
    this.camera.setArmed(false, nowMs)
    this.gestures.setArmed(false, nowMs)
  }

  cancel(nowMs: number) {
    this.mouse.cancel()
    this.camera.cancel(nowMs)
    this.gestures.cancel(nowMs)
  }

  sample(nowMs: number) {
    if (this.mode === 'camera-manual') return this.camera.sample(nowMs)
    if (this.mode === 'camera-gestures') return this.gestures.sample(nowMs)
    return this.mouse.sample(nowMs)
  }

  dispose() {
    this.mouse.dispose()
    this.camera.dispose()
    this.gestures.dispose()
  }
}
