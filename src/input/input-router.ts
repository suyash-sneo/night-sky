import type { CameraInputProvider } from './camera-provider.ts'
import type { InputProvider } from './pointer.ts'

export type InputMode = 'mouse' | 'camera-manual'

type MouseProvider = InputProvider & { cancel(): void }

export class InputRouter implements InputProvider {
  private requestedMode: InputMode = 'mouse'
  private cameraReady = false
  private readonly mouse: MouseProvider
  private readonly camera: CameraInputProvider

  constructor(mouse: MouseProvider, camera: CameraInputProvider) {
    this.mouse = mouse
    this.camera = camera
  }

  get mode(): InputMode {
    return this.cameraReady ? this.requestedMode : 'mouse'
  }

  setMode(mode: InputMode, nowMs: number) {
    if (mode === this.requestedMode) return
    this.requestedMode = mode
    this.cancel(nowMs)
    this.camera.setArmed(false, nowMs)
  }

  setCameraReady(ready: boolean, nowMs: number) {
    if (ready === this.cameraReady) return
    this.cameraReady = ready
    this.cancel(nowMs)
    this.camera.setArmed(false, nowMs)
  }

  cancel(nowMs: number) {
    this.mouse.cancel()
    this.camera.cancel(nowMs)
  }

  sample(nowMs: number) {
    return this.mode === 'camera-manual' ? this.camera.sample(nowMs) : this.mouse.sample(nowMs)
  }

  dispose() {
    this.mouse.dispose()
    this.camera.dispose()
  }
}
