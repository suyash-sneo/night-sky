import type { Position } from '../input/pointer.ts'
import { defaultCameraMapping, orientCameraPosition, type CameraMapping } from '../perception/coordinate-mapper.ts'
import type { TrackedHand } from '../perception/hand-tracker.ts'
import type { HandDetectionFrame } from '../perception/types.ts'

const handConnections = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15],
  [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
] as const
const handColors = ['#c4abff', '#84e5dd'] as const
export function trackingHandColor(id: string) {
  return handColors[(Number(id.slice(5)) - 1) % handColors.length] ?? handColors[0]
}

export class TrackingPreview {
  private readonly context: CanvasRenderingContext2D | null
  private mapping = defaultCameraMapping

  constructor(private readonly canvas: HTMLCanvasElement, private readonly frame: HTMLElement) {
    this.context = canvas.getContext('2d')
  }

  clear() {
    this.context?.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  setMapping(mapping: CameraMapping) {
    this.mapping = mapping
    this.frame.style.setProperty('--camera-mirror', mapping.mirrorX ? '-1' : '1')
    this.frame.style.setProperty('--camera-invert', mapping.invertY ? '-1' : '1')
    this.drawRegion()
  }

  drawRegion() {
    this.clear()
    const ctx = this.context
    if (!ctx) return
    const { width, height } = this.canvas
    const { roi } = this.mapping
    const scale = width / 640
    ctx.lineWidth = 2.5 * scale
    ctx.strokeStyle = '#d4c9ff'
    ctx.setLineDash([9 * scale, 6 * scale])
    ctx.shadowColor = '#090a12'
    ctx.shadowBlur = 4 * scale
    ctx.strokeRect(roi.x * width, roi.y * height, roi.width * width, roi.height * height)
    ctx.setLineDash([])
    ctx.shadowBlur = 0
  }

  draw(frame: HandDetectionFrame, hands: readonly TrackedHand[]) {
    const { width, height } = frame
    const ctx = this.context
    if (!ctx || width < 1 || height < 1) return
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      this.frame.style.setProperty('--camera-aspect', String(width / height))
    }
    this.drawRegion()
    const pixel = (point: Position) => {
      const oriented = orientCameraPosition(point, this.mapping)
      return { x: oriented.x * width, y: oriented.y * height }
    }
    const scale = width / 640

    for (const hand of hands) {
      if (!hand.observed) continue
      const landmarks = hand.landmarks.map(pixel)
      const color = trackingHandColor(hand.id)
      ctx.lineCap = 'round'
      ctx.lineWidth = 5 * scale
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.beginPath()
      for (const [from, to] of handConnections) {
        ctx.moveTo(landmarks[from].x, landmarks[from].y)
        ctx.lineTo(landmarks[to].x, landmarks[to].y)
      }
      ctx.strokeStyle = '#090a12ac'
      ctx.stroke()
      ctx.lineWidth = 2.8 * scale
      ctx.strokeStyle = color
      ctx.stroke()
      for (const point of landmarks) {
        ctx.beginPath()
        ctx.arc(point.x, point.y, 3.5 * scale, 0, 2 * Math.PI)
        ctx.fill()
      }
      const palm = pixel(hand.palm.cameraPosition)
      const pinch = pixel(hand.pinch.cameraPosition)
      ctx.strokeStyle = '#fff'
      ctx.shadowColor = '#090a12'
      ctx.shadowBlur = 4 * scale
      ctx.beginPath()
      ctx.arc(palm.x, palm.y, 10 * scale, 0, 2 * Math.PI)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(pinch.x, pinch.y, 6 * scale, 0, 2 * Math.PI)
      ctx.stroke()
      ctx.shadowBlur = 0
    }
  }
}
