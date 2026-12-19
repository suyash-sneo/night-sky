import type { DetectorDelegate, HandDetection } from './types.ts'

export interface DetectorSample {
  readonly hands: readonly HandDetection[]
  readonly inferenceMs: number
}

export type DetectorRequest =
  | { type: 'initialize'; delegate: DetectorDelegate; assetBase: string }
  | { type: 'detect'; bitmap: ImageBitmap; timestampMs: number }

export type DetectorResponse =
  | { type: 'ready' }
  | ({ type: 'result' } & DetectorSample)
  | { type: 'error'; message: string }
