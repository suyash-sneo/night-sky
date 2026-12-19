import { HandDetector } from './hand-detector.ts'
import type { CameraSourceOptions, CameraStats, CameraStatus, DetectorDelegate } from './types.ts'

const MIN_INFERENCE_INTERVAL_MS = 1000 / 30
const STATS_WINDOW_MS = 2_000
const MAX_MEASUREMENTS = 120

interface CameraSession {
  stream?: MediaStream
  track?: MediaStreamTrack
  onEnded?: () => void
  detector?: HandDetector
  inferencePending: boolean
  lastMediaTime: number
  lastPresentedFrame: number | undefined
  lastInferenceAtMs: number
}

interface ScheduledFrame {
  readonly id: number
  readonly usesVideoCallback: boolean
}

interface Timing {
  readonly timestampMs: number
  readonly inferenceMs: number
  readonly processingMs: number
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

async function videoConstraints(devices: MediaDevices): Promise<MediaTrackConstraints> {
  const cameras = await devices.enumerateDevices().catch(() => [])
  const builtIn = cameras.find((device) => device.kind === 'videoinput' && /facetime|built[- ]in camera/i.test(device.label))
  return {
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 30, max: 30 },
    facingMode: { ideal: 'user' },
    ...(builtIn ? { deviceId: { ideal: builtIn.deviceId } } : {}),
  }
}

function mediaError(error: unknown): string {
  const name = error instanceof Error ? error.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Check this site’s camera permission and macOS Privacy & Security, then retry.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No usable camera was found. Check that your camera is connected, then retry.'
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera could not start. Close other apps using it and retry.'
    default:
      return 'The camera could not start. Check your browser and camera settings, then retry.'
  }
}

function pushRecent<T>(list: T[], item: T): void {
  list.push(item)
  if (list.length > MAX_MEASUREMENTS) list.shift()
}

function rate(timestamps: readonly number[]): number {
  if (timestamps.length < 2) return 0
  const elapsedMs = timestamps[timestamps.length - 1] - timestamps[0]
  return elapsedMs > 0 ? (timestamps.length - 1) * 1000 / elapsedMs : 0
}

function percentile(ascending: readonly number[], quantile: number): number {
  return ascending[Math.ceil(ascending.length * quantile) - 1] ?? 0
}

export class CameraSource {
  readonly video: HTMLVideoElement
  private readonly options: CameraSourceOptions
  private session?: CameraSession
  private pendingMedia?: Promise<MediaStream>
  private scheduled?: ScheduledFrame
  private suspended = false
  private disposed = false
  private frameGeneration = 0
  private cameraTimes: number[] = []
  private timings: Timing[] = []
  private droppedFrames = 0
  private currentStatus: CameraStatus = { phase: 'off', message: null, delegate: null, suspended: false }

  constructor(options: CameraSourceOptions = {}) {
    this.options = options
    this.video = document.createElement('video')
    this.video.muted = true
    this.video.playsInline = true
    this.video.disablePictureInPicture = true
  }

  get status(): CameraStatus {
    return this.currentStatus
  }

  get stats(): CameraStats {
    const cutoff = performance.now() - STATS_WINDOW_MS
    const timings = this.timings.filter(({ timestampMs }) => timestampMs >= cutoff)
    const inference = timings.map(({ inferenceMs }) => inferenceMs).sort((a, b) => a - b)
    const processing = timings.map(({ processingMs }) => processingMs).sort((a, b) => a - b)
    const settings = this.session?.track?.getSettings()
    return {
      width: this.video.videoWidth || settings?.width || 0,
      height: this.video.videoHeight || settings?.height || 0,
      cameraFps: rate(this.cameraTimes.filter((timestampMs) => timestampMs >= cutoff)),
      inferenceFps: rate(timings.map(({ timestampMs }) => timestampMs)),
      inferenceP50Ms: percentile(inference, 0.5),
      inferenceP95Ms: percentile(inference, 0.95),
      processingP50Ms: percentile(processing, 0.5),
      processingP95Ms: percentile(processing, 0.95),
      droppedFrames: this.droppedFrames,
    }
  }

  async start(delegate: DetectorDelegate = 'CPU'): Promise<void> {
    if (this.disposed || this.session) return
    const devices = navigator.mediaDevices
    if (!devices?.getUserMedia) {
      this.setStatus('error', 'Camera access requires localhost or HTTPS in a browser with camera support.')
      return
    }
    const session: CameraSession = {
      inferencePending: false,
      lastMediaTime: -Infinity,
      lastPresentedFrame: undefined,
      lastInferenceAtMs: -Infinity,
    }
    this.session = session
    this.cameraTimes = []
    this.timings = []
    this.droppedFrames = 0
    this.setStatus('starting')

    try {
      const constraints = await videoConstraints(devices)
      // A canceled browser permission prompt may still be open. Avoid a second concurrent request.
      await this.pendingMedia?.catch(() => {})
      if (this.session !== session) return
      const pending = devices.getUserMedia({ audio: false, video: constraints })
      this.pendingMedia = pending
      let stream: MediaStream
      try {
        stream = await pending
      } finally {
        if (this.pendingMedia === pending) this.pendingMedia = undefined
      }
      if (this.session !== session) {
        stopTracks(stream)
        return
      }
      session.stream = stream
      const track = stream.getVideoTracks()[0]
      if (!track || track.readyState === 'ended') {
        this.fail('The camera disconnected. Reconnect it and retry.')
        return
      }
      session.track = track
      session.onEnded = () => {
        if (this.session === session) this.fail('The camera disconnected or its permission was revoked. Check access, then retry.')
      }
      track.addEventListener('ended', session.onEnded)
      this.video.srcObject = stream
      await this.video.play()
    } catch (error) {
      if (this.session === session) this.fail(mediaError(error))
      return
    }

    if (this.session === session) await this.startDetector(session, delegate)
  }

  stop(): void {
    this.releaseSession()
    this.setStatus('off')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop()
  }

  setSuspended(suspended: boolean): void {
    if (this.disposed || this.suspended === suspended) return
    this.suspended = suspended
    if (suspended) {
      this.cancelScheduled()
      this.frameGeneration++
      if (this.session) this.session.lastPresentedFrame = undefined
      this.cameraTimes = []
      this.timings = []
    }
    const { phase, message, delegate } = this.currentStatus
    this.setStatus(phase, message, delegate)
    if (!suspended && this.session) this.scheduleFrame(this.session)
  }

  private async startDetector(session: CameraSession, delegate: DetectorDelegate, fellBack = false): Promise<void> {
    try {
      const detector = new HandDetector()
      session.detector = detector
      await detector.initialize(delegate)
    } catch {
      if (this.session !== session) return
      session.detector?.dispose()
      session.detector = undefined
      if (delegate === 'GPU') await this.startDetector(session, 'CPU', true)
      else this.fail('Hand tracking could not initialize. Reload the app to check the local model and tracking files, then retry.')
      return
    }
    if (this.session !== session) return
    this.setStatus('tracking', fellBack ? 'GPU hand tracking was unavailable. Using CPU.' : null, delegate)
    this.scheduleFrame(session)
  }

  private scheduleFrame(session: CameraSession): void {
    if (this.session !== session || this.suspended || !session.detector || this.currentStatus.phase !== 'tracking' || this.scheduled) return
    const callback = (now: number, metadata?: VideoFrameCallbackMetadata) => {
      if (this.scheduled !== scheduled) return
      this.scheduled = undefined
      this.scheduleFrame(session)
      this.handleFrame(session, now, metadata)
    }
    const usesVideoCallback = typeof this.video.requestVideoFrameCallback === 'function'
    const id = usesVideoCallback
      ? this.video.requestVideoFrameCallback(callback)
      : requestAnimationFrame(callback)
    const scheduled = { id, usesVideoCallback }
    this.scheduled = scheduled
  }

  private cancelScheduled(): void {
    if (!this.scheduled) return
    const { id, usesVideoCallback } = this.scheduled
    this.scheduled = undefined
    if (usesVideoCallback) this.video.cancelVideoFrameCallback(id)
    else cancelAnimationFrame(id)
  }

  private handleFrame(session: CameraSession, now: number, metadata?: VideoFrameCallbackMetadata): void {
    if (this.session !== session || this.suspended || this.video.readyState < 2) return
    const mediaTime = metadata?.mediaTime ?? this.video.currentTime
    if (!Number.isFinite(mediaTime) || mediaTime === session.lastMediaTime) return
    session.lastMediaTime = mediaTime
    pushRecent(this.cameraTimes, now)
    if (metadata) {
      if (session.lastPresentedFrame !== undefined) {
        this.droppedFrames += Math.max(0, metadata.presentedFrames - session.lastPresentedFrame - 1)
      }
      session.lastPresentedFrame = metadata.presentedFrames
    }
    // Leave a few ms for compositor jitter while limiting high frame-rate streams.
    if (session.inferencePending || now - session.lastInferenceAtMs < MIN_INFERENCE_INTERVAL_MS - 3) {
      this.droppedFrames++
      return
    }
    session.lastInferenceAtMs = now
    void this.infer(session, now, this.frameGeneration)
  }

  private async infer(session: CameraSession, capturedAtMs: number, generation: number): Promise<void> {
    const detector = session.detector
    if (!detector) return
    session.inferencePending = true
    try {
      const bitmap = await createImageBitmap(this.video).catch((error: unknown) => {
        if (this.session === session && generation === this.frameGeneration) throw error
      })
      if (!bitmap) return
      if (this.session !== session || generation !== this.frameGeneration) {
        bitmap.close()
        return
      }
      const { width, height } = bitmap
      const { hands, inferenceMs } = await detector.detect(bitmap, capturedAtMs)
      if (this.session !== session || generation !== this.frameGeneration) return
      const completedAtMs = performance.now()
      pushRecent(this.timings, { timestampMs: completedAtMs, inferenceMs, processingMs: Math.max(0, completedAtMs - capturedAtMs) })
      this.options.onFrame?.({ hands, capturedAtMs, completedAtMs, inferenceMs, width, height })
    } catch {
      if (this.session !== session) return
      if (this.currentStatus.delegate === 'GPU') {
        detector.dispose()
        session.detector = undefined
        this.cancelScheduled()
        this.setStatus('starting', 'GPU hand tracking stopped. Starting CPU tracking.')
        if (this.session === session) await this.startDetector(session, 'CPU', true)
      } else {
        this.fail('Hand tracking stopped. Check that your camera is available, then retry.')
      }
    } finally {
      session.inferencePending = false
    }
  }

  private releaseSession(): void {
    const session = this.session
    this.session = undefined
    this.frameGeneration++
    this.cancelScheduled()
    if (!session) return
    if (session.onEnded) session.track?.removeEventListener('ended', session.onEnded)
    if (session.stream) stopTracks(session.stream)
    session.detector?.dispose()
    this.video.pause()
    this.video.srcObject = null
    this.cameraTimes = []
    this.timings = []
  }

  private fail(message: string): void {
    this.releaseSession()
    this.setStatus('error', message)
  }

  private setStatus(phase: CameraStatus['phase'], message: string | null = null, delegate: DetectorDelegate | null = null): void {
    this.currentStatus = { phase, message, delegate, suspended: this.suspended }
    this.options.onStatus?.(this.currentStatus)
  }
}
