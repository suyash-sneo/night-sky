import type { DetectorRequest, DetectorResponse, DetectorSample } from './detector-protocol.ts'
import type { DetectorDelegate } from './types.ts'

type Pending = {
  readonly resolve: (response: DetectorResponse) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export class HandDetector {
  private readonly worker: Worker
  private pending?: Pending
  private workerError?: Error
  private closed = false
  private firstFrame = true

  constructor() {
    this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = ({ data }: MessageEvent<DetectorResponse>) => {
      const pending = this.takePending()
      if (data.type === 'error') pending?.reject(new Error(data.message))
      else pending?.resolve(data)
    }
    this.worker.onerror = (event) => {
      this.workerError = new Error(event.message || 'The hand tracking worker stopped.')
      this.takePending()?.reject(this.workerError)
    }
    this.worker.onmessageerror = () => {
      this.takePending()?.reject(new Error('The hand tracking worker sent an unreadable result.'))
    }
  }

  async initialize(delegate: DetectorDelegate): Promise<void> {
    const base = new URL(import.meta.env?.BASE_URL ?? '/', document.baseURI)
    const assetBase = new URL('assets/mediapipe/', base).href
    const response = await this.send({ type: 'initialize', delegate, assetBase }, 20_000)
    if (response.type !== 'ready') throw new Error('The hand tracking worker did not initialize.')
  }

  // Takes ownership of the bitmap, including when posting it fails.
  async detect(bitmap: ImageBitmap, timestampMs: number): Promise<DetectorSample> {
    // GPU shader compilation can defer the first result on a cold browser cache.
    const timeoutMs = this.firstFrame ? 12_000 : 3_000
    this.firstFrame = false
    const response = await this.send({ type: 'detect', bitmap, timestampMs }, timeoutMs)
    if (response.type !== 'result') throw new Error('The hand tracking worker did not return a result.')
    return response
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    this.worker.onmessage = null
    this.worker.onerror = null
    this.worker.onmessageerror = null
    this.worker.terminate()
    this.takePending()?.reject(new Error('Hand tracking stopped.'))
  }

  private send(request: DetectorRequest, timeoutMs: number): Promise<DetectorResponse> {
    const bitmap = request.type === 'detect' ? request.bitmap : undefined
    return new Promise((resolve, reject) => {
      if (this.closed || this.pending || this.workerError) {
        bitmap?.close()
        reject(this.workerError ?? new Error('The hand tracking worker cannot accept this frame.'))
        return
      }
      const timer = setTimeout(() => {
        this.takePending()?.reject(new Error('The hand tracking worker timed out.'))
      }, timeoutMs)
      this.pending = { resolve, reject, timer }
      try {
        this.worker.postMessage(request, bitmap ? [bitmap] : [])
      } catch (error) {
        this.takePending()
        bitmap?.close()
        reject(error)
      }
    })
  }

  private takePending(): Pending | undefined {
    const pending = this.pending
    this.pending = undefined
    if (pending) clearTimeout(pending.timer)
    return pending
  }
}
