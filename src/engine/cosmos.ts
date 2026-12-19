import { Color, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { defaults, type Settings } from '../config/settings.ts'
import { Panorama } from '../scene/panorama.ts'
import type { InputProvider, Position } from '../input/pointer.ts'
import { Phenomena, phenomenaDepth } from '../effects/phenomena.ts'
import type { StarForce } from '../effects/forces.ts'
import { Stars } from '../scene/stars.ts'

export class Cosmos {
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(54, 1, 0.1, 450)
  private readonly renderer = new WebGLRenderer({ alpha: false, powerPreference: 'high-performance' })
  private readonly panorama: Panorama
  private readonly stars = new Stars()
  private readonly phenomena = new Phenomena()
  private readonly observer: ResizeObserver
  private frame = 0
  private lastTime: number | undefined
  private elapsed = 0
  private travel = 0
  private contextLost = false
  private paused = false
  input?: InputProvider
  private settings: Settings = { ...defaults }

  constructor(
    private readonly host: HTMLElement,
    private readonly onContextStatus: (status: string) => void,
    onPanoramaUnavailable: (unavailable: boolean) => void,
  ) {
    this.panorama = new Panorama(onPanoramaUnavailable)
    this.scene.background = new Color(0x030307)
    this.scene.add(this.panorama.mesh, this.stars.points, this.phenomena.mesh)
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
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick)
    const delta = this.lastTime === undefined ? 0 : Math.min(0.04, (now - this.lastTime) / 1000)
    this.lastTime = now
    const samples = this.input?.sample(now) ?? []
    if (this.contextLost) return
    if (!this.paused) {
      this.elapsed += delta
      this.travel += delta * 15 * this.settings.speed ** 1.75
    }
    this.camera.position.set(
      Math.sin(this.travel * 0.045) * 6,
      Math.sin(this.travel * 0.032) * 3,
      -this.travel % 1024,
    )
    const brightness = this.settings.brightness / defaults.brightness
    this.panorama.update(this.camera.position, this.travel, this.settings.milkyWay, brightness, this.settings.background)
    const dt = this.paused ? 0 : delta
    const forces: StarForce[] = []
    const emitters = samples.filter((sample) => sample.active || sample.pressed).slice(0, 2).map((sample) => {
      const effect = sample.effect ?? this.settings.effect
      const slope = this.viewportSlope(sample.position)
      if (dt > 0 && (effect === 'gravity' || effect === 'repulsion')) {
        forces.push({ effect, ...slope, intensity: sample.intensity })
      }
      return { effect, sample, x: slope.slopeX * phenomenaDepth, y: slope.slopeY * phenomenaDepth }
    })
    const totalIntensity = forces.reduce((sum, force) => sum + force.intensity, 0)
    if (totalIntensity > 1.6) {
      for (const force of forces) force.intensity *= 1.6 / totalIntensity
    }
    this.stars.update(this.travel, this.camera.position, this.elapsed, this.settings.density, this.settings.twinkle, brightness, dt, forces[0], forces[1])
    const [primary, secondary] = emitters
    this.phenomena.update(dt, this.camera.position, brightness, primary?.effect ?? this.settings.effect,
      primary?.sample, primary?.x, primary?.y, this.camera.aspect, secondary)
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
    this.phenomena.dispose()
    this.renderer.dispose()
    this.canvas.remove()
  }
}
