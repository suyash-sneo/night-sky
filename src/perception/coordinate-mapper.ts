import type { Position } from '../input/pointer.ts'

export interface CameraRegion extends Position {
  width: number
  height: number
}

export interface CameraMapping {
  readonly mirrorX: boolean
  readonly invertY: boolean
  readonly roi: Readonly<CameraRegion>
}

export const MIN_ROI_SIZE = 0.2
const storageKey = 'interactive-cosmos:camera-mapping'

export const defaultCameraMapping: CameraMapping = Object.freeze({
  mirrorX: true,
  invertY: false,
  roi: Object.freeze({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }),
})

const limit = (value: unknown, fallback: number, min: number, max: number) =>
  Math.min(max, Math.max(min, typeof value === 'number' && Number.isFinite(value) ? value : fallback))

export function validateCameraMapping(value: unknown): CameraMapping {
  if (!value || typeof value !== 'object') return defaultCameraMapping
  const record = value as Partial<CameraMapping>
  const roi = record.roi
  const x = limit(roi?.x, defaultCameraMapping.roi.x, 0, 1 - MIN_ROI_SIZE)
  const y = limit(roi?.y, defaultCameraMapping.roi.y, 0, 1 - MIN_ROI_SIZE)
  return {
    mirrorX: typeof record.mirrorX === 'boolean' ? record.mirrorX : defaultCameraMapping.mirrorX,
    invertY: typeof record.invertY === 'boolean' ? record.invertY : defaultCameraMapping.invertY,
    roi: {
      x, y,
      width: limit(roi?.width ?? defaultCameraMapping.roi.width, defaultCameraMapping.roi.width, MIN_ROI_SIZE, 1 - x),
      height: limit(roi?.height ?? defaultCameraMapping.roi.height, defaultCameraMapping.roi.height, MIN_ROI_SIZE, 1 - y),
    },
  }
}

export function loadCameraMapping(storage: Storage): CameraMapping {
  try {
    const record = JSON.parse(storage.getItem(storageKey) ?? 'null')
    return record?.version === 1 ? validateCameraMapping(record.mapping) : defaultCameraMapping
  } catch {
    return defaultCameraMapping
  }
}

export function saveCameraMapping(storage: Storage, mapping: CameraMapping) {
  try {
    storage.setItem(storageKey, JSON.stringify({ version: 1, mapping }))
  } catch {
    // Calibration still works for the current page when storage is unavailable.
  }
}

export function orientCameraPosition(point: Position, { mirrorX, invertY }: CameraMapping): Position {
  return { x: mirrorX ? 1 - point.x : point.x, y: invertY ? 1 - point.y : point.y }
}

// The ROI is in preview coordinates after orientation. Camera and viewport pixels
// are kept out of this transform so resizing either surface does not change it.
export function mapCameraPosition(point: Position, mapping: CameraMapping, entryInset = 0): Position | null {
  const preview = orientCameraPosition(point, mapping)
  const { roi } = mapping
  const x = (preview.x - roi.x) / roi.width
  const y = (preview.y - roi.y) / roi.height
  const edgeTolerance = 1e-10
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < entryInset - edgeTolerance || x > 1 - entryInset + edgeTolerance ||
    y < entryInset - edgeTolerance || y > 1 - entryInset + edgeTolerance) return null
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) }
}
