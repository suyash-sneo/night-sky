import { Color, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { effectConfig } from '../config/effects.ts'
import { defaults, type Settings } from '../config/settings.ts'
import { Panorama } from '../scene/panorama.ts'
import type { InputProvider, Position } from '../input/pointer.ts'
import { Phenomena, phenomenaDepth, type EffectEmitter } from '../effects/phenomena.ts'
import { Dust } from '../scene/dust.ts'
import { Stars } from '../scene/stars.ts'

const FOV = 54
const MAX_EMITTERS = 4

export interface RenderStats {
  readonly fps: number
  readonly frameP50Ms: number
  readonly frameP95Ms: number
  readonly meteorsLaunched: number
  readonly idleMeteors: number
  readonly instances: number
}

export class Cosmos {
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 450)
  private readonly renderer = new WebGLRenderer({ alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false })
  private readonly panorama: Panorama
  private readonly stars = new Stars()
  private readonly dust = new Dust()
  private readonly phenomena = new Phenomena()
  private readonly observer: ResizeObserver
  private frame = 0
  private lastTime: number | undefined
  private elapsed = 0
  private glide = 0
  private travel = 0
  private contextLost = false
  private paused = false
  private readonly intervals: number[] = []
  input?: InputProvider
  private settings: Settings = { ...defaults }

  constructor(
    private readonly host: HTMLElement,
    private readonly onContextStatus: (status: string) => void,
    onPanoramaUnavailable: (unavailable: boolean) => void,
  ) {
    this.panorama = new Panorama(onPanoramaUnavailable)
    this.scene.background = new Color(0x030307)
    this.scene.add(this.panorama.mesh, this.dust.points, this.stars.points, this.phenomena.mesh)
    const canvas = this.renderer.domElement
    canvas.setAttribute('aria-hidden', 'true')
    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
    this.host.prepend(canvas)
    this.observer = new ResizeObserver(this.resize)
    this.observer.observe(this.host)
    this.resize()
    this.frame = requestAnimationFrame(this.tick)
  }

  get canvas() {
    return this.renderer.domElement
  }

  /** Bounded, aggregated render timing; no per-frame history leaves this class. */
  get stats(): RenderStats {
    const sorted = [...this.intervals].sort((a, b) => a - b)
    const percentile = (q: number) => sorted[Math.ceil(sorted.length * q) - 1] ?? 0
    const p50 = percentile(0.5)
    return {
      fps: p50 > 0 ? 1000 / p50 : 0,
      frameP50Ms: p50,
      frameP95Ms: percentile(0.95),
      meteorsLaunched: this.phenomena.meteorsLaunched,
      idleMeteors: this.phenomena.idleMeteorsLaunched,
      instances: this.phenomena.liveCount(),
    }
  }

  setSettings(settings: Settings) {
    if (settings.effect !== this.settings.effect) this.phenomena.switchEffect()
    this.stars.setSize(settings.starSize)
    this.settings = settings
  }

  setPaused(paused: boolean) {
    this.paused = paused
  }

  reset() {
    this.travel = 0
    this.elapsed = 0
    this.glide = 0
    this.stars.reset()
    this.phenomena.reset()
  }

  private resize = () => {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    const scale = Math.min(window.devicePixelRatio, 1.5, Math.sqrt(2_500_000 / (width * height)))
    this.renderer.setPixelRatio(scale)
    this.renderer.setSize(width, height, false)
    this.stars.setPixelRatio(scale)
    this.dust.setViewport(height, scale, FOV)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick)
    if (this.lastTime !== undefined) {
      this.intervals.push(now - this.lastTime)
      if (this.intervals.length > 180) this.intervals.shift()
    }
    const delta = this.lastTime === undefined ? 0 : Math.min(0.04, (now - this.lastTime) / 1000)
    this.lastTime = now
    const samples = this.input?.sample(now) ?? []
    if (this.contextLost) return
    if (!this.paused) {
      this.elapsed += delta
      // Slow time-based glide independent of travel speed, so near stars and
      // dust show parallax even when travel is slow. Never resets or jumps.
      this.glide += delta
      this.travel += delta * 15 * this.settings.speed ** 1.75
    }
    this.camera.position.set(
      Math.sin(this.travel * 0.045) * 6 + Math.sin(this.glide * 0.031) * 3.2 + Math.sin(this.glide * 0.011 + 1.3) * 2.4,
      Math.sin(this.travel * 0.032) * 3 + Math.sin(this.glide * 0.023 + 0.6) * 1.6,
      -this.travel % 1024,
    )
    const brightness = this.settings.brightness / defaults.brightness
    this.panorama.update(this.camera.position, this.travel, this.settings.milkyWay, brightness, this.settings.background)
    const dt = this.paused ? 0 : delta
    const emitters: EffectEmitter[] = samples.filter((sample) => sample.active || sample.pressed).slice(0, MAX_EMITTERS)
      .map((sample) => {
        const slope = this.viewportSlope(sample.position)
        return { effect: sample.effect ?? this.settings.effect, sample, x: slope.slopeX * phenomenaDepth, y: slope.slopeY * phenomenaDepth }
      })
    this.phenomena.update(dt, this.camera.position, emitters, {
      aspect: this.camera.aspect, brightness, fov: FOV, intensity: this.settings.effectIntensity,
      radius: this.settings.effectRadius, persistence: this.settings.persistence, idleMeteors: this.settings.idleMeteors,
    })
    const forces = dt > 0 ? this.phenomena.forces() : []
    // Two hands may both drive fields; bound their summed strength.
    const total = forces.reduce((sum, force) => sum + force.intensity, 0)
    if (total > effectConfig.stars.totalIntensity) {
      for (const force of forces) force.intensity *= effectConfig.stars.totalIntensity / total
    }
    this.dust.update(this.travel, this.camera.position, this.elapsed, brightness, 0.4 + 0.6 * this.settings.milkyWay)
    this.stars.update(this.travel, this.camera.position, this.elapsed, this.settings.density, this.settings.twinkle, brightness, dt, forces[0], forces[1])
    this.renderer.render(this.scene, this.camera)
  }

  // Ray slopes for a forward-facing perspective camera. Multiply by view depth
  // to intersect the ray with any camera-facing plane in the scene.
  private viewportSlope(position: Position) {
    const halfHeight = Math.tan(this.camera.fov * Math.PI / 360)
    return {
      slopeX: (position.x * 2 - 1) * halfHeight * this.camera.aspect,
      slopeY: (1 - position.y * 2) * halfHeight,
    }
  }

  private onContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
    this.onContextStatus('Graphics connection lost. The sky will resume when the browser restores it. Reload if it stays blank.')
  }

  private onContextRestored = () => {
    this.contextLost = false
    this.lastTime = undefined
    this.onContextStatus('')
    this.resize()
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.panorama.dispose()
    this.stars.dispose()
    this.dust.dispose()
    this.phenomena.dispose()
    this.renderer.dispose()
    this.canvas.remove()
  }
}
