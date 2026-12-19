import {
  AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three'
import {
  effectConfig as config, effectIntensityScale, effectRadiusScale, nebulaLife, persistenceScale,
} from '../config/effects.ts'
import type { EffectType } from '../config/settings.ts'
import type { InteractionSample } from '../input/pointer.ts'
import { seededRandom } from '../engine/random.ts'
import type { StarForce } from './forces.ts'

export const phenomenaDepth = 38
const DEFAULT_FOV = 54

// Instance kinds understood by the shader.
const METEOR = 0, PUFF = 1, VORTEX = 2, RING = 3, SPARK = 4, GLOW = 5

const vertexShader = /* glsl */ `
  attribute vec4 pose;
  attribute vec4 style;
  attribute vec4 extra;
  varying vec2 local;
  varying vec4 vStyle;
  varying vec4 vExtra;
  varying float vKind;
  void main() {
    local = uv * 2.0 - 1.0;
    vStyle = style;
    vExtra = extra;
    vKind = pose.w;
    vec2 p = position.xy * style.xy;
    float c = cos(pose.z);
    float s = sin(pose.z);
    vec2 rotated = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pose.xy + rotated, -${phenomenaDepth.toFixed(1)}, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  varying vec2 local;
  varying vec4 vStyle;
  varying vec4 vExtra;
  varying float vKind;
  uniform float brightness;
  uniform float time;
  float sq(float x) { return x * x; }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
  }
  float fbm(vec2 p) { return noise(p) * .55 + noise(p * 2.03 + 7.1) * .3 + noise(p * 4.1 + 3.7) * .15; }
  // Cool astronomical palette: 0 blue-white, .33 blue, .66 violet, 1 cyan.
  vec3 palette(float h) {
    vec3 a = vec3(.78, .86, 1.);
    vec3 b = vec3(.30, .46, 1.);
    vec3 c = vec3(.60, .32, 1.);
    vec3 d = vec3(.30, .84, 1.);
    return h < .33 ? mix(a, b, h / .33) : h < .66 ? mix(b, c, (h - .33) / .33) : mix(c, d, (h - .66) / .34);
  }
  void main() {
    float kind = vKind;
    float alpha = vStyle.z;
    float seed = vStyle.w;
    float r = length(local);
    vec3 tint;
    if (kind < .5) {
      // Meteor: tapered trail ending in a compact head. extra = (trail, pad, head radius, progress)
      float trail = vExtra.x, pad = vExtra.y, headR = vExtra.z;
      float halfQuad = vStyle.x * .5;
      float x = local.x * halfQuad;
      float y = local.y * pad;
      float dh = x - (halfQuad - pad);
      float t = clamp(1. + dh / max(trail, .001), 0., 1.);
      float width = mix(.018, .12, pow(t, 1.3));
      float body = exp(-sq(y / width)) * pow(t, 1.9) * step(dh, 0.);
      float sheen = exp(-sq(y / (width * 3.2))) * pow(t, 3.) * .22 * step(dh, 0.);
      float d2 = dh * dh + y * y;
      float head = exp(-d2 / (headR * headR));
      float halo = exp(-d2 / sq(pad * .62)) * .2;
      alpha *= body * .85 + sheen + head * 1.25 + halo;
      tint = mix(vec3(.46, .66, 1.), vec3(.86, .93, 1.), clamp(pow(t, 4.) + head, 0., 1.));
      tint = mix(tint, vec3(1., .97, .9), head * .7);
    } else if (kind < 1.5) {
      // Nebula puff: domain-warped noise with soft edges. extra = (hue, layer, fresh, -)
      vec2 p = local * 1.45 + seed * 37.;
      vec2 warp = vec2(fbm(p * 1.2 + 1.7), fbm(p * 1.2 + 9.2));
      float n = fbm(p + warp * 1.6);
      float mask = smoothstep(1., .12, r);
      float layer = vExtra.y;
      float density;
      if (layer < .5) density = mask * mask * (.35 + .65 * n) * .55;
      else if (layer < 1.5) density = pow(n, 2.3) * mask * 2.1;
      else density = exp(-r * r * 4.5) * (.55 + .45 * n) * 1.15;
      alpha *= density;
      // Saturated violet/blue gas; only fresh cores lean slightly toward white.
      tint = palette(vExtra.x) * vec3(.92, .8, 1.);
      tint = mix(tint, vec3(.78, .84, 1.), clamp(vExtra.z * .18 + (layer > 1.5 ? .18 : 0.), 0., .4));
    } else if (kind < 2.5) {
      // Gravity vortex: rotating logarithmic spiral arms around a bright core.
      // extra = (phase, -, -, -); radius 1 corresponds to 1.15 × field radius.
      float rr = r * 1.15;
      float theta = atan(local.y, local.x);
      float arms = .5 + .5 * cos(2. * (theta + vExtra.x) - 5.2 * log(rr + .05));
      arms = pow(arms, 3.2);
      float grain = noise(vec2(theta * 4. + seed * 13., rr * 9. - vExtra.x * 2.));
      float disk = exp(-rr * 3.) * smoothstep(1.1, .25, rr);
      float core = exp(-rr * rr * 900.) * .95 + exp(-rr * 20.) * .22;
      alpha *= core + disk * (.06 + .94 * arms) * (.5 + .5 * grain) * .95;
      tint = mix(vec3(.34, .42, 1.), vec3(.55, .78, 1.), arms);
      tint = mix(tint, vec3(.86, .92, 1.), clamp(core * 1.4, 0., 1.));
    } else if (kind < 3.5) {
      // Repulsion wavefront with a turbulent rim and a soft inner wake.
      // extra = (phase, thickness, rim amplitude, -)
      // Sample noise on the unit circle so the rim has no seam at ±π.
      vec2 dir = r > 0.0001 ? local / r : vec2(1., 0.);
      float wobble = (noise(dir * 2.2 + vec2(seed * 31., vExtra.x)) - .5) * vExtra.z
        + (noise(dir * 6.1 + vec2(seed * 17., vExtra.x * 1.7)) - .5) * vExtra.z * .55;
      float d = r - (.8 + wobble);
      float front = exp(-sq(d / vExtra.y));
      float wake = d < 0. ? exp(d / (vExtra.y * 2.5)) * .1 : 0.;
      float spokes = .7 + .3 * noise(dir * 18. + vec2(seed * 5., vExtra.x * 3.));
      alpha *= (front * spokes + wake) * smoothstep(1., .92, r);
      tint = mix(vec3(.08, .36, 1.), vec3(.38, .82, 1.), front);
    } else if (kind < 4.5) {
      // Spark streak aligned with its velocity; bright leading point.
      float t = (local.x + 1.) * .5;
      float line = exp(-sq(local.y * 2.4)) * pow(t, 2.2);
      float head = exp(-(sq((local.x - .78) * vStyle.x / max(vStyle.y, .001)) + sq(local.y)) * 5.);
      alpha *= line * .7 + head;
      tint = mix(palette(vExtra.x), vec3(.95, .97, 1.), head * .5);
    } else {
      // Soft glow; twinkles gently when extra.y > 0.
      float twinkle = 1. - vExtra.y * (.5 + .5 * sin(time * (3. + seed * 5.) + seed * 40.));
      alpha *= exp(-r * r * vExtra.z) * twinkle * smoothstep(1., .7, r);
      tint = palette(vExtra.x);
    }
    gl_FragColor = vec4(tint, max(alpha, 0.) * brightness);
    #include <colorspace_fragment>
  }
`

type Behavior = 'meteor' | 'puff' | 'shock' | 'orbit' | 'outward' | 'ballistic' | 'sparkle'
type PoolName = 'meteor' | 'shock' | 'puff' | 'spark'

interface Particle {
  pool: PoolName
  index: number
  behavior: Behavior
  live: boolean
  age: number
  life: number
  x: number
  y: number
  vx: number
  vy: number
  size: number
  seed: number
  gain: number
  hue: number
  layer: number
  // Polar motion around an owning field (orbit/outward tracers and shocks).
  field: Field | null
  radius: number
  theta: number
  dRadius: number
  spin: number
  // Meteor trail length (world units) and speed.
  trail: number
  speed: number
  fragments: number
  idle: boolean
}

interface Field {
  key: string
  effect: EffectType
  x: number
  y: number
  vx: number
  vy: number
  level: number
  target: number
  hold: number
  gain: number
  brushScale: number
  painting: boolean
  seen: boolean
  fresh: boolean
  phase: number
  spawnCarry: number
  pulseClock: number
  fired: boolean
  lastX: number
  lastY: number
  carry: number
  still: number
  deposits: number
  cooldown: number
}

export interface EffectEmitter {
  effect: EffectType
  sample: InteractionSample
  x: number
  y: number
}

export interface EffectView {
  aspect: number
  brightness: number
  intensity: number
  radius: number
  persistence: number
  idleMeteors: boolean
  fov?: number
}

export const defaultEffectView: Readonly<EffectView> = Object.freeze({
  aspect: 1, brightness: 1, intensity: 0.5, radius: 0.5, persistence: 0.5, idleMeteors: false,
})

const MAX_FIELDS = 6
const unit = (value: number) => Math.min(1, Math.max(0, value))
const smoothstep = (a: number, b: number, x: number) => {
  const t = unit((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/**
 * Shared renderer for all interactive effects. Input sources only describe
 * where and how strongly an effect is requested; this class owns envelopes,
 * bounded particle pools and the forces applied to the foreground stars.
 */
export class Phenomena {
  private readonly pools: Record<PoolName, Particle[]>
  private readonly free: Record<PoolName, number[]>
  private readonly capacity: number
  private readonly geometry = new InstancedBufferGeometry()
  private readonly pose: InstancedBufferAttribute
  private readonly style: InstancedBufferAttribute
  private readonly extra: InstancedBufferAttribute
  private readonly material = new ShaderMaterial({
    vertexShader, fragmentShader, uniforms: { brightness: { value: 1 }, time: { value: 0 } },
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
  readonly mesh: Mesh
  private random = seededRandom(0x532caf)
  private readonly fields = new Map<string, Field>()
  private detachCount = 0
  private time = 0
  private idleTimer = 0
  private view: EffectView = { ...defaultEffectView }
  private short = 1
  private diagonal = 1
  /** Meteors started from input events (mouse, manual or gesture). */
  meteorsLaunched = 0
  idleMeteorsLaunched = 0

  constructor() {
    const sizes = config.pools
    this.pools = {
      meteor: this.makePool('meteor', sizes.meteor),
      shock: this.makePool('shock', sizes.shock),
      puff: this.makePool('puff', sizes.puff),
      spark: this.makePool('spark', sizes.spark),
    }
    this.free = { meteor: [], shock: [], puff: [], spark: [] }
    this.resetFree()
    // Pooled particles, one immediate quad per field and a head glow per meteor.
    this.capacity = sizes.meteor * 2 + sizes.shock + sizes.puff + sizes.spark + MAX_FIELDS * 2
    this.pose = new InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4).setUsage(DynamicDrawUsage)
    this.style = new InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4).setUsage(DynamicDrawUsage)
    this.extra = new InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4).setUsage(DynamicDrawUsage)
    const quad = new PlaneGeometry()
    this.geometry.setIndex(quad.index)
    this.geometry.setAttribute('position', quad.attributes.position)
    this.geometry.setAttribute('uv', quad.attributes.uv)
    this.geometry.setAttribute('pose', this.pose)
    this.geometry.setAttribute('style', this.style)
    this.geometry.setAttribute('extra', this.extra)
    this.geometry.instanceCount = 0
    this.mesh = new Mesh(this.geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
  }

  get maxInstances() { return this.capacity }
  get fieldCount() { return this.fields.size }

  liveCount(pool?: PoolName) {
    const names: PoolName[] = pool ? [pool] : ['meteor', 'shock', 'puff', 'spark']
    return names.reduce((sum, name) => sum + this.pools[name].length - this.free[name].length, 0)
  }

  poolCapacity(pool: PoolName) { return this.pools[pool].length }

  private makePool(pool: PoolName, size: number): Particle[] {
    return Array.from({ length: size }, (_, index) => ({
      pool, index, behavior: 'ballistic' as Behavior, live: false, age: 0, life: 0, x: 0, y: 0, vx: 0, vy: 0, size: 1, seed: 0,
      gain: 1, hue: 0, layer: 0, field: null, radius: 0, theta: 0, dRadius: 0, spin: 0, trail: 0, speed: 0, fragments: 0, idle: false,
    }))
  }

  private resetFree() {
    for (const name of Object.keys(this.pools) as PoolName[]) {
      for (const particle of this.pools[name]) {
        particle.live = false
        particle.field = null
      }
      this.free[name] = this.pools[name].map((_, index) => this.pools[name].length - 1 - index)
    }
  }

  reset() {
    this.resetFree()
    this.fields.clear()
    this.random = seededRandom(0x532caf)
    this.time = 0
    this.idleTimer = 0
    this.geometry.instanceCount = 0
  }

  /** The scene effect changed: let current fields fade instead of switching them. */
  switchEffect() {
    for (const field of [...this.fields.values()]) this.detach(field)
  }

  /** Forces for the foreground stars, strongest two first, in slope units. */
  forces(): StarForce[] {
    const forces: StarForce[] = []
    const strength = effectIntensityScale(this.view.intensity)
    for (const field of this.fields.values()) {
      if ((field.effect !== 'gravity' && field.effect !== 'repulsion') || field.level < 0.005) continue
      forces.push({
        effect: field.effect,
        slopeX: field.x / phenomenaDepth,
        slopeY: field.y / phenomenaDepth,
        intensity: field.level * field.gain * Math.min(1.4, strength),
        radius: this.fieldRadius(field.effect) / phenomenaDepth,
      })
    }
    return forces.sort((a, b) => b.intensity - a.intensity).slice(0, 2)
  }

  update(dt: number, camera: Vector3, emitters: readonly EffectEmitter[], view: Partial<EffectView> = {}) {
    this.view = { ...defaultEffectView, ...view }
    this.mesh.position.copy(camera)
    this.material.uniforms.brightness.value = this.view.brightness
    const halfHeight = Math.tan((this.view.fov ?? DEFAULT_FOV) * Math.PI / 360) * phenomenaDepth
    const aspect = Number.isFinite(this.view.aspect) && this.view.aspect > 0 ? this.view.aspect : 1
    this.short = 2 * halfHeight * Math.min(1, aspect)
    this.diagonal = 2 * halfHeight * Math.hypot(1, aspect)
    if (dt > 0) {
      this.time += dt
      this.material.uniforms.time.value = this.time
      for (const field of this.fields.values()) field.seen = false
      for (const emitter of emitters) this.accept(emitter, dt, aspect)
      for (const field of [...this.fields.values()]) this.stepField(field, dt)
      this.stepIdleMeteors(dt, halfHeight, aspect)
      this.stepParticles(dt)
    }
    this.write()
  }

  private fieldRadius(effect: EffectType) {
    const scale = effectRadiusScale(this.view.radius)
    if (effect === 'gravity') return config.gravity.radius * this.short * scale
    if (effect === 'repulsion') return config.repulsion.radius * this.short * scale
    return config.nebula.brushDiameter * this.short * scale
  }

  private detach(field: Field) {
    this.fields.delete(field.key)
    field.key = `${field.key}~${++this.detachCount}`
    field.target = 0
    field.hold = 0
    field.painting = false
    this.fields.set(field.key, field)
  }

  private accept({ effect, sample, x, y }: EffectEmitter, dt: number, aspect: number) {
    if (!sample || !(sample.active || sample.pressed) || !Number.isFinite(x) || !Number.isFinite(y)) return
    let field = this.fields.get(sample.id)
    if (field && field.effect !== effect) {
      this.detach(field)
      field = undefined
    }
    if (!field) {
      field = this.createField(sample.id, effect, x, y)
      if (!field) return
    } else if (dt > 0) {
      const blend = 1 - Math.exp(-dt / 0.05)
      field.vx += ((x - field.x) / dt - field.vx) * blend
      field.vy += ((y - field.y) / dt - field.vy) * blend
    }
    field.x = x
    field.y = y
    field.seen = true
    field.gain = Number.isFinite(sample.intensity) ? unit(sample.intensity) : 1
    field.brushScale = typeof sample.brushScale === 'number' && Number.isFinite(sample.brushScale)
      ? Math.min(1.4, Math.max(0.75, sample.brushScale)) : 1
    if (effect === 'meteor') {
      this.acceptMeteor(field, sample, aspect)
      return
    }
    field.painting = sample.active
    if (sample.active) {
      field.target = 1
      field.hold = 0
    } else if (sample.pressed) {
      field.target = 1
      field.hold = config.tapHoldSeconds
      if (effect === 'nebula') this.tapNebula(field)
    }
  }

  private createField(key: string, effect: EffectType, x: number, y: number): Field | undefined {
    if (this.fields.size >= MAX_FIELDS) {
      // Drop the faintest detached field; live sources are never evicted.
      let weakest: Field | undefined
      for (const candidate of this.fields.values()) {
        if (candidate.seen || candidate.target > 0) continue
        if (!weakest || candidate.level < weakest.level) weakest = candidate
      }
      if (!weakest) return undefined
      this.fields.delete(weakest.key)
    }
    const field: Field = {
      key, effect, x, y, vx: 0, vy: 0, level: 0, target: 0, hold: 0, gain: 1, brushScale: 1, painting: false, seen: true, fresh: true,
      phase: this.random() * Math.PI * 2, spawnCarry: 0, pulseClock: 0, fired: false, lastX: x, lastY: y, carry: 0, still: 0, deposits: 0,
      cooldown: 0,
    }
    this.fields.set(key, field)
    return field
  }

  private acceptMeteor(field: Field, sample: InteractionSample, aspect: number) {
    // Phase 1 semantics: a press launches immediately; a held drag launches
    // again after a short cooldown once the pointer has moved far enough.
    const moved = Math.hypot(field.x - field.lastX, field.y - field.lastY)
    const canEmit = sample.pressed || (sample.active && field.cooldown === 0)
    field.target = 0
    if (!canEmit || (!sample.pressed && moved <= config.meteor.dragDistance)) return
    const vx = sample.velocity.x * aspect
    const vy = -sample.velocity.y
    const seed = this.random()
    const angle = Math.hypot(vx, vy) > 0.06 ? Math.atan2(vy, vx) : -0.25 - seed * 0.75
    this.launchMeteor(field.x, field.y, angle, 1, false)
    field.cooldown = config.meteor.cooldown
    field.lastX = field.x
    field.lastY = field.y
  }

  private launchMeteor(x: number, y: number, angle: number, gain: number, idle: boolean) {
    // A deliberate meteor always gets a slot; reuse the oldest one if needed.
    const p = this.allocate('meteor', true)
    if (!p) return
    const persistence = persistenceScale(this.view.persistence)
    const dirX = Math.cos(angle), dirY = Math.sin(angle)
    p.behavior = 'meteor'
    p.idle = idle
    p.life = config.meteor.life * Math.sqrt(persistence) * (idle ? 1.15 : 1)
    p.trail = config.meteor.trail * this.diagonal * Math.sqrt(persistence) * (idle ? 0.7 : 1)
    p.speed = config.meteor.travel * this.diagonal / p.life * (idle ? 0.8 : 1)
    // Start just behind the input point so the head sweeps through it.
    p.x = x - dirX * this.diagonal * 0.06
    p.y = y - dirY * this.diagonal * 0.06
    p.vx = dirX * p.speed
    p.vy = dirY * p.speed
    p.gain = gain * Math.min(1.5, effectIntensityScale(this.view.intensity))
    p.fragments = idle ? 4 : config.meteor.fragments
    if (idle) this.idleMeteorsLaunched++
    else this.meteorsLaunched++
  }

  private stepIdleMeteors(dt: number, halfHeight: number, aspect: number) {
    if (!this.view.idleMeteors) {
      this.idleTimer = 0
      return
    }
    if (this.idleTimer <= 0) {
      const [min, max] = config.idleMeteor.interval
      this.idleTimer = min + (max - min) * this.random()
      return
    }
    this.idleTimer -= dt
    if (this.idleTimer > 0) return
    const x = (this.random() * 1.4 - 0.7) * halfHeight * aspect
    const y = (0.15 + this.random() * 0.75) * halfHeight
    const angle = -Math.PI / 2 + (this.random() - 0.5) * 2.1
    this.launchMeteor(x, y, angle, config.idleMeteor.gain, true)
  }

  private stepField(field: Field, dt: number) {
    if (!field.seen && field.effect !== 'meteor') {
      if (field.hold > 0) field.hold = Math.max(0, field.hold - dt)
      else field.target = 0
      field.painting = false
    }
    field.cooldown = Math.max(0, field.cooldown - dt)
    const tau = field.target > field.level ? config.attackTau : config.releaseTau
    field.level += (field.target - field.level) * (1 - Math.exp(-dt / tau))
    if (field.target === 0 && field.level < 0.002 && field.cooldown === 0 && !field.seen) {
      this.fields.delete(field.key)
      return
    }
    if (field.effect === 'gravity') this.stepGravity(field, dt)
    else if (field.effect === 'repulsion') this.stepRepulsion(field, dt)
    else if (field.effect === 'nebula') this.stepNebula(field, dt)
    field.fresh = false
  }

  private stepGravity(field: Field, dt: number) {
    const intensity = effectIntensityScale(this.view.intensity)
    // Clockwise like the star swirl; arms trail the differential rotation.
    field.phase += dt * (0.9 + 1.5 * field.level)
    field.spawnCarry += config.gravity.tracerRate * field.level * field.gain * Math.min(1.5, intensity) * dt
    const radius = this.fieldRadius('gravity')
    const [minLife, maxLife] = config.gravity.tracerLife
    const persistence = persistenceScale(this.view.persistence)
    while (field.spawnCarry >= 1) {
      field.spawnCarry -= 1
      const p = this.allocate('spark', false)
      if (!p) {
        field.spawnCarry = 0
        break
      }
      const u = 0.24 + 0.82 * Math.sqrt(this.random())
      const arm = this.random() < 0.5 ? 0 : Math.PI
      p.behavior = 'orbit'
      p.field = field
      p.radius = u * radius
      // Seed along the same logarithmic spiral the vortex shader draws.
      p.theta = -field.phase + arm + 2.6 * Math.log(u + 0.05) + (this.random() - 0.5) * 0.4
      p.spin = -config.gravity.angularSpeed * Math.pow(0.5 / (u + 0.12), 0.75) * (0.85 + 0.3 * this.random())
      p.dRadius = -config.gravity.inflow * radius * (0.35 + 0.65 * u)
      p.life = (minLife + (maxLife - minLife) * this.random()) * persistence
      p.gain = 0.35 + 0.5 * this.random()
      p.hue = 0.12 + this.random() * 0.6
      p.size = 0.08 + 0.07 * this.random()
      p.x = field.x + Math.cos(p.theta) * p.radius
      p.y = field.y + Math.sin(p.theta) * p.radius
    }
  }

  private stepRepulsion(field: Field, dt: number) {
    const radius = this.fieldRadius('repulsion')
    const intensity = Math.min(1.5, effectIntensityScale(this.view.intensity))
    if (!field.fired && field.target > 0 && field.level > 0.05) {
      // One prominent wavefront per activation.
      field.fired = true
      field.pulseClock = 0
      this.shock(field, radius, 1)
      for (let i = 0; i < config.repulsion.burst * Math.min(1.2, intensity); i++) this.outward(field, radius, 1.6)
    }
    if (field.fired && field.target === 0 && field.level < 0.03) field.fired = false
    if (!field.fired) return
    field.pulseClock += dt
    if (field.target > 0 && field.pulseClock >= config.repulsion.pulseSeconds) {
      field.pulseClock = 0
      this.shock(field, radius, 0.38)
    }
    field.phase += dt * 0.9
    field.spawnCarry += config.repulsion.tracerRate * field.level * field.gain * intensity * dt
    while (field.spawnCarry >= 1) {
      field.spawnCarry -= 1
      if (!this.outward(field, radius, 1)) {
        field.spawnCarry = 0
        break
      }
    }
  }

  private shock(field: Field, radius: number, strength: number) {
    const p = this.allocate('shock', true)
    if (!p) return
    p.behavior = 'shock'
    p.field = field
    p.x = field.x
    p.y = field.y
    p.radius = radius
    p.life = config.repulsion.shockSeconds * Math.sqrt(persistenceScale(this.view.persistence)) * (strength < 1 ? 1.2 : 1)
    p.gain = strength * field.gain * Math.min(1.5, effectIntensityScale(this.view.intensity))
  }

  private outward(field: Field, radius: number, speed: number) {
    const p = this.allocate('spark', false)
    if (!p) return false
    p.behavior = 'outward'
    p.field = field
    p.theta = this.random() * Math.PI * 2
    p.radius = radius * (0.04 + 0.42 * this.random())
    p.dRadius = radius * (1.1 + 1.3 * this.random()) * speed
    p.spin = (this.random() - 0.5) * 0.5
    p.life = (0.55 + 0.45 * this.random()) * persistenceScale(this.view.persistence)
    p.gain = 0.55 + 0.45 * this.random()
    p.hue = this.random() < 0.6 ? 0.95 + this.random() * 0.05 : 0.1 + this.random() * 0.3
    p.size = 0.08 + 0.07 * this.random()
    p.x = field.x + Math.cos(p.theta) * p.radius
    p.y = field.y + Math.sin(p.theta) * p.radius
    return true
  }

  private brushDiameter(field: Field) {
    return this.fieldRadius('nebula') * field.brushScale
  }

  private stepNebula(field: Field, dt: number) {
    if (!field.painting) {
      field.carry = 0
      field.still = 0
      field.lastX = field.x
      field.lastY = field.y
      return
    }
    const diameter = this.brushDiameter(field)
    if (field.fresh || field.deposits === 0) {
      this.deposit(field, field.x, field.y, 1)
      field.lastX = field.x
      field.lastY = field.y
      return
    }
    const dx = field.x - field.lastX
    const dy = field.y - field.lastY
    const distance = Math.hypot(dx, dy)
    if (distance > 0.45 * this.short) {
      // A tracking jump is not a stroke; restart the path instead of drawing a line.
      field.lastX = field.x
      field.lastY = field.y
      field.carry = 0
      return
    }
    const spacing = diameter * config.nebula.spacing
    if (distance < spacing * 0.15) {
      // Stationary: deposit slowly so the cloud thickens without piling up.
      field.still += dt
      if (field.still >= 1 / config.nebula.stationaryRate) {
        field.still = 0
        this.deposit(field, field.x, field.y, 0.55)
      }
      return
    }
    field.still = 0
    field.carry += distance
    let deposits = 0
    let travelled = 0
    const startX = field.lastX, startY = field.lastY
    while (field.carry >= spacing && deposits < config.nebula.maxDepositsPerFrame) {
      field.carry -= spacing
      travelled += spacing
      const t = Math.min(1, travelled / distance)
      this.deposit(field, startX + dx * t, startY + dy * t, 1)
      deposits++
    }
    if (deposits >= config.nebula.maxDepositsPerFrame) field.carry = 0
    field.lastX = field.x
    field.lastY = field.y
  }

  private tapNebula(field: Field) {
    const diameter = this.brushDiameter(field)
    this.deposit(field, field.x, field.y, 1)
    for (let i = 0; i < 2; i++) {
      this.deposit(field, field.x + (this.random() - 0.5) * diameter * 0.6, field.y + (this.random() - 0.5) * diameter * 0.6, 0.8)
    }
  }

  private deposit(field: Field, x: number, y: number, strength: number) {
    const diameter = this.brushDiameter(field)
    const life = nebulaLife(this.view.persistence)
    const intensity = Math.min(1.5, effectIntensityScale(this.view.intensity))
    const gain = field.gain * strength * intensity
    field.deposits++
    const puff = (layer: number, size: number, alpha: number, hue: number, spread: number) => {
      const p = this.allocate('puff', true)
      if (!p) return
      p.behavior = 'puff'
      p.layer = layer
      p.size = size
      p.gain = alpha * gain
      p.hue = hue
      p.life = life * (0.8 + 0.35 * this.random())
      p.x = x + (this.random() - 0.5) * diameter * spread
      p.y = y + (this.random() - 0.5) * diameter * spread
      const drift = 0.12 + 0.25 * this.random()
      const heading = this.random() * Math.PI * 2
      p.vx = Math.cos(heading) * drift + field.vx * 0.06
      p.vy = Math.sin(heading) * drift + field.vy * 0.06
      p.theta = this.random() * Math.PI * 2
      p.spin = (this.random() - 0.5) * 0.25
    }
    // Multi-layer brush: faint haze, fibrous violet/blue clouds and brighter cores.
    puff(1, diameter * (0.8 + 0.55 * this.random()), 0.24, 0.45 + 0.3 * this.random(), 0.45)
    if (this.random() < 0.55) puff(1, diameter * (0.6 + 0.4 * this.random()), 0.2, 0.33 + 0.55 * this.random(), 0.6)
    if (this.random() < 0.3) puff(2, diameter * (0.3 + 0.22 * this.random()), 0.11, 0.78 + 0.22 * this.random(), 0.3)
    if (field.deposits % 3 === 1) puff(0, diameter * (1.9 + 0.7 * this.random()), 0.1, 0.5 + 0.25 * this.random(), 0.35)
    // Embedded sparks.
    const sparkles = this.random() < 0.75 ? 1 + (this.random() < 0.35 ? 1 : 0) : 0
    for (let i = 0; i < sparkles; i++) {
      const p = this.allocate('spark', false)
      if (!p) break
      p.behavior = 'sparkle'
      p.x = x + (this.random() - 0.5) * diameter * 0.9
      p.y = y + (this.random() - 0.5) * diameter * 0.9
      const heading = this.random() * Math.PI * 2
      p.vx = Math.cos(heading) * 0.15
      p.vy = Math.sin(heading) * 0.15
      p.life = life * (0.45 + 0.4 * this.random())
      p.gain = (0.7 + 0.5 * this.random()) * Math.min(1.2, gain)
      p.size = 0.2 + 0.25 * this.random()
      p.hue = this.random() < 0.5 ? this.random() * 0.2 : 0.9 + this.random() * 0.1
    }
  }

  private allocate(pool: PoolName, recycle: boolean): Particle | undefined {
    const index = this.free[pool].pop()
    let p = index === undefined ? undefined : this.pools[pool][index]
    if (!p && recycle) {
      // Reuse the particle closest to the end of its life.
      for (const candidate of this.pools[pool]) {
        if (!p || candidate.age / candidate.life > p.age / p.life) p = candidate
      }
    }
    if (!p) return undefined
    p.live = true
    p.age = 0
    p.seed = this.random()
    p.field = null
    p.vx = p.vy = 0
    p.layer = 0
    p.spin = 0
    p.idle = false
    p.fragments = 0
    return p
  }

  private release(p: Particle) {
    p.live = false
    p.field = null
    this.free[p.pool].push(p.index)
  }

  private stepParticles(dt: number) {
    for (const name of ['meteor', 'shock', 'puff', 'spark'] as PoolName[]) {
      for (const p of this.pools[name]) {
        if (!p.live) continue
        p.age += dt
        if (p.age >= p.life || !Number.isFinite(p.x + p.y)) {
          this.release(p)
          continue
        }
        this.move(p, dt)
      }
    }
  }

  private move(p: Particle, dt: number) {
    switch (p.behavior) {
      case 'meteor': {
        p.x += p.vx * dt
        p.y += p.vy * dt
        // Shed a limited number of fragments over the first part of the flight.
        const due = Math.floor(Math.min(1, p.age / (p.life * 0.75)) * (p.fragments + 1))
        const shed = (p.idle ? 4 : config.meteor.fragments) - p.fragments
        if (due > shed && p.fragments > 0) {
          p.fragments--
          const f = this.allocate('spark', false)
          if (f) {
            const back = this.random() * 0.12 * p.trail
            const dirX = p.vx / p.speed, dirY = p.vy / p.speed
            f.behavior = 'ballistic'
            f.x = p.x - dirX * back
            f.y = p.y - dirY * back
            const forward = p.speed * (0.12 + 0.25 * this.random())
            const side = (this.random() - 0.5) * p.speed * 0.16
            f.vx = dirX * forward - dirY * side
            f.vy = dirY * forward + dirX * side
            f.life = 0.25 + 0.35 * this.random()
            f.gain = p.gain * (0.5 + 0.5 * this.random())
            f.hue = this.random() * 0.25
            f.size = 0.07 + 0.05 * this.random()
          }
        }
        break
      }
      case 'orbit': {
        const field = p.field
        if (!field) break
        p.radius = Math.max(0, p.radius + p.dRadius * dt)
        p.theta += p.spin * dt
        const x = field.x + Math.cos(p.theta) * p.radius
        const y = field.y + Math.sin(p.theta) * p.radius
        p.vx = (x - p.x) / dt
        p.vy = (y - p.y) / dt
        p.x = x
        p.y = y
        if (p.radius < 0.06 * this.fieldRadius('gravity')) p.life = Math.min(p.life, p.age + 0.12)
        break
      }
      case 'outward': {
        const field = p.field
        if (!field) break
        const radius = this.fieldRadius('repulsion')
        p.radius += p.dRadius * dt
        p.dRadius *= Math.exp(-dt * 1.6)
        p.theta += p.spin * dt
        const x = field.x + Math.cos(p.theta) * p.radius
        const y = field.y + Math.sin(p.theta) * p.radius
        p.vx = (x - p.x) / dt
        p.vy = (y - p.y) / dt
        p.x = x
        p.y = y
        if (p.radius > 1.25 * radius) p.life = Math.min(p.life, p.age + 0.1)
        break
      }
      case 'puff':
      case 'sparkle':
      case 'ballistic': {
        const drag = Math.exp(-dt * (p.behavior === 'ballistic' ? 2.5 : 0.35))
        p.vx *= drag
        p.vy *= drag
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.theta += p.spin * dt
        break
      }
      case 'shock':
        if (p.field) {
          p.x = p.field.x
          p.y = p.field.y
        }
        break
    }
  }

  private write() {
    let n = 0
    const pose = this.pose, style = this.style, extra = this.extra
    const put = (x: number, y: number, angle: number, kind: number, w: number, h: number, alpha: number, seed: number,
      e0 = 0, e1 = 0, e2 = 0, e3 = 0) => {
      if (n >= this.capacity || !(alpha > 0.0005)) return
      pose.setXYZW(n, x, y, angle, kind)
      style.setXYZW(n, w, h, alpha, seed)
      extra.setXYZW(n, e0, e1, e2, e3)
      n++
    }
    const intensity = Math.min(1.5, effectIntensityScale(this.view.intensity))
    for (const field of this.fields.values()) {
      const visible = field.level * field.gain * intensity
      if (field.effect === 'gravity') {
        const size = this.fieldRadius('gravity') * 2.3
        put(field.x, field.y, 0, VORTEX, size, size, Math.min(1.3, visible), (field.phase * 0.01) % 1, field.phase)
      } else if (field.effect === 'repulsion' && field.fired) {
        // Faint, constantly moving rim of the cleared region (not a static HUD circle).
        const radius = this.fieldRadius('repulsion') * (0.93 + 0.03 * Math.sin(this.time * 1.3))
        put(field.x, field.y, 0, RING, radius * 2 / 0.8, radius * 2 / 0.8, 0.13 * visible, 0.37, field.phase, 0.045, 0.07)
      }
    }
    for (const p of this.pools.meteor) {
      if (!p.live) continue
      const progress = p.age / p.life
      const grown = Math.min(p.trail, p.speed * p.age + 0.5)
      const length = grown * (1 - 0.55 * smoothstep(0.7, 1, progress))
      const fade = Math.min(1, p.age / 0.06) * (1 - smoothstep(0.72, 1, progress))
      const angle = Math.atan2(p.vy, p.vx)
      const pad = 0.95
      const dirX = Math.cos(angle), dirY = Math.sin(angle)
      const quad = length + pad * 2
      const centerX = p.x - dirX * (length / 2)
      const centerY = p.y - dirY * (length / 2)
      put(centerX, centerY, angle, METEOR, quad, pad * 2, p.gain * fade, p.seed, length, pad, 0.22, progress)
      put(p.x, p.y, 0, GLOW, 2.4, 2.4, 0.16 * p.gain * fade, p.seed, 0.1, 0, 3.2)
    }
    for (const p of this.pools.shock) {
      if (!p.live) continue
      const progress = p.age / p.life
      const eased = 1 - (1 - progress) ** 3
      const radius = p.radius * (0.16 + (config.repulsion.shockReach - 0.16) * eased)
      const size = radius * 2 / 0.8
      const alpha = p.gain * Math.min(1, p.age / 0.05) * (1 - progress) ** 1.4 * 0.6
      put(p.x, p.y, 0, RING, size, size, alpha, p.seed, this.time * 0.8 + p.seed * 10, 0.028 + 0.035 * progress, 0.08)
    }
    for (const p of this.pools.puff) {
      if (!p.live) continue
      const progress = p.age / p.life
      const fresh = Math.exp(-p.age / 0.45)
      const alpha = p.gain * Math.min(1, p.age / 0.18) * (1 + 0.55 * fresh) * (1 - progress) ** 1.25
      const size = p.size * (1 + 0.45 * progress)
      put(p.x, p.y, p.theta, PUFF, size, size, alpha, p.seed, p.hue, p.layer, fresh)
    }
    for (const p of this.pools.spark) {
      if (!p.live) continue
      const progress = p.age / p.life
      const fade = Math.min(1, p.age / 0.15) * (1 - smoothstep(0.65, 1, progress))
      if (p.behavior === 'sparkle') {
        put(p.x, p.y, 0, GLOW, p.size, p.size, p.gain * fade, p.seed, p.hue, 0.8, 9)
        continue
      }
      const fieldLevel = p.field ? Math.max(p.behavior === 'outward' ? 0.35 : 0, Math.sqrt(p.field.level)) : 1
      const speed = Math.hypot(p.vx, p.vy)
      const length = Math.min(2.2, Math.max(p.size * 1.5, speed * 0.09))
      put(p.x, p.y, Math.atan2(p.vy, p.vx), SPARK, length, p.size, p.gain * fade * fieldLevel * intensity, p.seed, p.hue)
    }
    this.geometry.instanceCount = n
    this.pose.needsUpdate = this.style.needsUpdate = this.extra.needsUpdate = n > 0
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
