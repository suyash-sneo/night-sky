import { HOLD_GRACE_MS } from '../perception/hand-tracker.ts'

const TIMING_WINDOW_MS = 2_000

/** Monotonic capture barrier and one measurement per fresh consumed frame. */
export class CameraFrameTiming {
  private lastFrameMs = -Infinity
  private canceledAtMs = -Infinity
  private lastConsumedMs = -Infinity
  private lastSampleMs = -Infinity
  private stale = 0
  private readonly timings: { time: number, latency: number }[] = []

  accept(capturedAtMs: number) {
    if (!Number.isFinite(capturedAtMs) || capturedAtMs <= this.canceledAtMs || capturedAtMs <= this.lastFrameMs ||
      this.lastSampleMs - capturedAtMs >= HOLD_GRACE_MS) {
      // Frames older than the grace period (or from before a cancel) never drive input.
      this.stale++
      return false
    }
    this.lastFrameMs = capturedAtMs
    return true
  }

  consume(nowMs: number) {
    this.lastSampleMs = Math.max(this.lastSampleMs, nowMs)
    const age = nowMs - this.lastFrameMs
    const fresh = this.lastFrameMs > Math.max(this.lastConsumedMs, this.canceledAtMs) && age >= 0 && age < HOLD_GRACE_MS
    if (fresh) {
      this.lastConsumedMs = this.lastFrameMs
      this.timings.push({ time: nowMs, latency: age })
      if (this.timings.length > 120) this.timings.shift()
    }
    return fresh
  }

  cancel(nowMs: number) {
    this.canceledAtMs = Math.max(this.canceledAtMs, nowMs)
    this.timings.length = 0
  }

  get diagnostics() {
    const timings = this.timings.filter(({ time }) => this.lastSampleMs - time <= TIMING_WINDOW_MS)
      .map(({ latency }) => latency).sort((a, b) => a - b)
    const percentile = (quantile: number) => timings[Math.ceil(timings.length * quantile) - 1] ?? 0
    return { consumptionP50Ms: percentile(0.5), consumptionP95Ms: percentile(0.95), staleFrames: this.stale }
  }
}
