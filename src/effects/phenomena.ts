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
}

export class Phenomena {
  private readonly particles: Particle[] = Array.from({ length: capacity }, () => ({
    kind: 'meteor', age: 1, duration: 0, x: 0, y: 0, angle: 0, seed: 0,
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
  private cooldown = 0
  private lastX = 0
  private lastY = 0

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
    this.cooldown = 0
    this.random = seededRandom(0x532caf)
  }

  switchEffect() {
    this.cooldown = 0
  }

  update(dt: number, camera: Vector3, brightness: number, effect: EffectType, sample?: InteractionSample, x = 0, y = 0, aspect = 1) {
    this.mesh.position.copy(camera)
    this.material.uniforms.brightness.value = brightness
    this.cooldown = Math.max(0, this.cooldown - dt)
    if (dt > 0 && sample) {
      const moved = Math.hypot(x - this.lastX, y - this.lastY)
      const canEmit = sample.pressed || (sample.active && this.cooldown === 0)
      if (canEmit && (effect !== 'meteor' || sample.pressed || moved > .55)) {
        this.spawn(effect, sample, x, y, aspect)
      }
    }

    let live = 0
    for (const p of this.particles) {
      if (p.age >= p.duration) continue
      p.age += dt
      if (p.age >= p.duration) continue
      const progress = p.age / p.duration
      const life = 1 - progress
      const speed = p.kind === 'meteor' ? 34 : p.kind === 'nebula' ? .82 : 0
      const px = p.x + Math.cos(p.angle) * p.age * speed
      const py = p.y + Math.sin(p.angle) * p.age * speed
      const fadeIn = Math.min(1, p.age / .24)
      if (p.kind === 'meteor') {
        this.style.setXYZW(live, 9 + progress * 7, 1.7, life, p.seed)
      } else if (p.kind === 'nebula') {
        this.style.setXYZW(live, 6 + progress * 4, 3.7 + progress * 2, fadeIn * life, p.seed)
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

  private spawn(kind: Kind, sample: InteractionSample, x: number, y: number, aspect: number) {
    const p = this.particles.find((particle) => particle.age >= particle.duration)
    if (!p) return
    this.cooldown = { meteor: .17, nebula: .105, gravity: .11, repulsion: .20 }[kind]
    this.lastX = x
    this.lastY = y
    p.kind = kind
    p.age = 0
    p.seed = this.random()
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
