export interface HandLandmark {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface HandClassification {
  readonly name: string
  readonly score: number
}

export interface HandDetection {
  readonly landmarks: readonly HandLandmark[]
  readonly handedness: HandClassification | null
  readonly gestures: readonly HandClassification[]
}

export type DetectorDelegate = 'CPU' | 'GPU'

export interface HandDetectionFrame {
  readonly hands: readonly HandDetection[]
  readonly capturedAtMs: number
  readonly completedAtMs: number
  readonly inferenceMs: number
  readonly width: number
  readonly height: number
}

export type CameraPhase = 'off' | 'starting' | 'tracking' | 'error'

export interface CameraStatus {
  readonly phase: CameraPhase
  readonly message: string | null
  readonly suspended: boolean
  readonly delegate: DetectorDelegate | null
}

export interface CameraStats {
  readonly width: number
  readonly height: number
  readonly cameraFps: number
  readonly inferenceFps: number
  readonly inferenceP50Ms: number
  readonly inferenceP95Ms: number
  readonly processingP50Ms: number
  readonly processingP95Ms: number
  readonly droppedFrames: number
}

export interface CameraSourceOptions {
  readonly onStatus?: (status: CameraStatus) => void
  readonly onFrame?: (frame: HandDetectionFrame) => void
}
