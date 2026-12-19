import {
  AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three'
import type { EffectType } from '../config/settings.ts'
import type { InteractionSample } from '../input/pointer.ts'
import { seededRandom } from '../engine/random.ts'

const capacity = 52
const depth = 38
const vertexShader = /* glsl */ `
  attribute vec4 pose;
  attribute vec4 style;
  varying vec2 local;
  varying vec3 appearance;
  void main() {
    local = uv * 2.0 - 1.0;
    appearance = vec3(pose.w, style.z, style.w);
    vec2 p = position.xy * style.xy;
    float c = cos(pose.z);
    float s = sin(pose.z);
    vec2 rotated = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pose.xy + rotated, -38.0, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  varying vec2 local;
  varying vec3 appearance;
  uniform float brightness;
  float square(float x) { return x * x; }
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
      mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
  }
  void main() {
    float kind = appearance.x;
    float life = appearance.y;
    float seed = appearance.z;
    float r = length(local);
    float alpha = 0.0;
    vec3 tint;
    if (kind < .5) {
      float head = exp(-square((local.x - .64) * 13.) - square(local.y * 5.));
      float tail = exp(-square(local.y * (6. + 8. * (1. - local.x))));
      tail *= smoothstep(-1., .65, local.x) * (1. - smoothstep(.62, .86, local.x));
      alpha = (head + .72 * tail) * pow(life, 1.6);
      tint = mix(vec3(.48, .72, 1.), vec3(1., .94, .81), head);
    } else if (kind < 1.5) {
      vec2 p = local * vec2(3.3, 4.8) + seed * 21.0;
      float fibers = noise(p + vec2(noise(p * 1.4) * 1.8, 0.0)) * .65
        + noise(p * 2.7) * .25 + noise(p * 5.5) * .10;
      alpha = pow(fibers, 1.65) * pow(max(1. - r * r, 0.), 2.6) * life * .64;
      tint = mix(vec3(.10, .26, .95), vec3(.80, .19, .60), noise(p * .65));
    } else if (kind < 2.5) {
      alpha = exp(-r * 9.) * life * .30 + exp(-square((r - .48) * 9.)) * life * .054;
      tint = vec3(.46, .27, .92);
    } else {
      alpha = exp(-square((r - .83) * 23.)) * life * .105;
      tint = vec3(.13, .68, .94);
    }
    gl_FragColor = vec4(tint, alpha * brightness);
    #include <colorspace_fragment>
  }
`

type Kind = 'meteor' | 'nebula' | 'gravity' | 'repulsion'
const kinds: Record<Kind, number> = { meteor: 0, nebula: 1, gravity: 2, repulsion: 3 }

interface Particle {
  kind: Kind
  age: number
  duration: number
  x: number
  y: number
  angle: number
  seed: number
  gain: number
  scale: number
}

interface ParticleEmitter {
  effect: EffectType
  sample: InteractionSample
  x: number
  y: number
}

interface EmitterState {
  effect: EffectType
  cooldown: number
  lastX: number
  lastY: number
}

export class Phenomena {
  private readonly particles: Particle[] = Array.from({ length: capacity }, () => ({
    kind: 'meteor', age: 1, duration: 0, x: 0, y: 0, angle: 0, seed: 0, gain: 1, scale: 1,
  }))
  private readonly geometry = new InstancedBufferGeometry()
  private readonly pose = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
  private readonly style = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
  private readonly material = new ShaderMaterial({
    vertexShader, fragmentShader, uniforms: { brightness: { value: 1 } },
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
  readonly mesh = new Mesh(this.geometry, this.material)
  private random = seededRandom(0x532caf)
  private readonly emitters = new Map<string, EmitterState>()
  private secondaryFirst = false

  constructor() {
    const quad = new PlaneGeometry()
    this.geometry.setIndex(quad.index)
    this.geometry.setAttribute('position', quad.attributes.position)
    this.geometry.setAttribute('uv', quad.attributes.uv)
    this.geometry.setAttribute('pose', this.pose)
    this.geometry.setAttribute('style', this.style)
    this.geometry.instanceCount = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
  }

  reset() {
    for (const particle of this.particles) particle.duration = 0
    this.switchEffect()
    this.random = seededRandom(0x532caf)
  }

  switchEffect() {
    this.emitters.clear()
    this.secondaryFirst = false
  }

  update(dt: number, camera: Vector3, brightness: number, effect: EffectType, sample?: InteractionSample, x = 0, y = 0, aspect = 1, secondary?: ParticleEmitter) {
    this.mesh.position.copy(camera)
    this.material.uniforms.brightness.value = brightness
    for (const state of this.emitters.values()) state.cooldown = Math.max(0, state.cooldown - dt)
    if (dt > 0) {
      const primary = sample ? { effect, sample, x, y } : undefined
      if (primary && secondary) {
        // Keep both currently observed sources even when a third, older ID
        // remains from tracking loss or an input mode change.
        for (const id of this.emitters.keys()) {
          if (id !== primary.sample.id && id !== secondary.sample.id) this.emitters.delete(id)
        }
        // Alternate allocation priority when both hands are painting.
        if (this.secondaryFirst) {
          this.emit(secondary, aspect)
          this.emit(primary, aspect)
        } else {
          this.emit(primary, aspect)
          this.emit(secondary, aspect)
        }
        this.secondaryFirst = !this.secondaryFirst
      } else {
        this.secondaryFirst = false
        if (primary) this.emit(primary, aspect)
        else if (secondary) this.emit(secondary, aspect)
      }
    }

    let live = 0
    for (const p of this.particles) {
      if (p.age >= p.duration) continue
      p.age += dt
      if (p.age >= p.duration) continue
      const progress = p.age / p.duration
      const life = (1 - progress) * p.gain
      const speed = p.kind === 'meteor' ? 34 : p.kind === 'nebula' ? .82 : 0
      const px = p.x + Math.cos(p.angle) * p.age * speed
      const py = p.y + Math.sin(p.angle) * p.age * speed
      const fadeIn = Math.min(1, p.age / .24)
      if (p.kind === 'meteor') {
        this.style.setXYZW(live, 9 + progress * 7, 1.7, life, p.seed)
      } else if (p.kind === 'nebula') {
        this.style.setXYZW(live, (6 + progress * 4) * p.scale, (3.7 + progress * 2) * p.scale, fadeIn * life, p.seed)
      } else if (p.kind === 'gravity') {
        this.style.setXYZW(live, 8, 8, fadeIn * life, p.seed)
      } else {
        const size = 1 + progress * 15
        this.style.setXYZW(live, size, size, Math.min(1, p.age / .08) * life, p.seed)
      }
      this.pose.setXYZW(live, px, py, p.angle, kinds[p.kind])
      live++
    }
    this.geometry.instanceCount = live
    this.pose.needsUpdate = this.style.needsUpdate = live > 0
  }

  private emit({ effect, sample, x, y }: ParticleEmitter, aspect: number) {
    let state = this.emitters.get(sample.id)
    if (!state) {
      if (this.emitters.size >= 2) {
        // Retain the most recently sampled source through intermittent frames.
        this.emitters.delete(this.emitters.keys().next().value!)
      }
      state = { effect, cooldown: 0, lastX: 0, lastY: 0 }
    } else if (state.effect !== effect) {
      state.effect = effect
      state.cooldown = 0
    }
    this.emitters.delete(sample.id)
    this.emitters.set(sample.id, state)
    const moved = Math.hypot(x - state.lastX, y - state.lastY)
    const canEmit = sample.pressed || (sample.active && state.cooldown === 0)
    if (canEmit && (effect !== 'meteor' || sample.pressed || moved > .55)) {
      this.spawn(effect, sample, x, y, aspect, state)
    }
  }

  private spawn(kind: Kind, sample: InteractionSample, x: number, y: number, aspect: number, state: EmitterState) {
    let p = this.particles.find((particle) => particle.age >= particle.duration)
    // A deliberate meteor must have a slot even when two nebula brushes fill
    // the pool. Reuse the non-meteor particle closest to expiry.
    if (!p && kind === 'meteor' && sample.pressed) {
      p = this.particles.reduce<Particle | undefined>((next, particle) => {
        if (particle.kind === 'meteor') return next
        if (!next || particle.duration - particle.age < next.duration - next.age) return particle
        return next
      }, undefined)
    }
    if (!p) return
    state.cooldown = { meteor: .17, nebula: .105, gravity: .11, repulsion: .20 }[kind]
    state.lastX = x
    state.lastY = y
    p.kind = kind
    p.age = 0
    p.seed = this.random()
    p.gain = Number.isFinite(sample.intensity) ? Math.min(1, Math.max(0, sample.intensity)) : 1
    p.scale = kind === 'nebula' && typeof sample.brushScale === 'number' && Number.isFinite(sample.brushScale)
      ? Math.min(1.4, Math.max(.75, sample.brushScale)) : 1
    p.duration = { meteor: .72, nebula: 3.2, gravity: .41, repulsion: .65 }[kind]
    p.angle = p.seed * Math.PI * 2
    const vx = sample.velocity.x * aspect
    const vy = -sample.velocity.y
    if (kind === 'meteor') {
      p.angle = Math.hypot(vx, vy) > .06 ? Math.atan2(vy, vx) : -.25 - p.seed * .75
    }
    p.x = x - (kind === 'meteor' ? Math.cos(p.angle) * 2.9 : 0)
    p.y = y - (kind === 'meteor' ? Math.sin(p.angle) * 2.9 : 0)
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}

export const phenomenaDepth = depth
