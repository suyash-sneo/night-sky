import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, ShaderMaterial } from 'three'
import { seededRandom } from '../engine/random.ts'
import { StarMotion, type StarForce } from '../effects/forces.ts'
import type { Vector3 } from 'three'
import { defaults, starSeed } from '../config/settings.ts'

export const starCount = 7400
export const nearDepth = 15
export const farDepth = 220
const depthRange = farDepth - nearDepth
const recycleAnchorDepth = 150

const vertexShader = /* glsl */ `
  attribute vec3 tint;
  attribute vec3 profile;
  attribute float excite;
  uniform float time;
  uniform float twinkle;
  uniform float starSize;
  uniform float pixelRatio;
  varying vec3 vTint;
  varying float vBrightness;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    float depth = -view.z;
    gl_Position = projectionMatrix * view;
    float depthFade = smoothstep(15.0, 28.0, depth) * (1.0 - smoothstep(198.0, 220.0, depth));
    float seed = profile.z;
    float scintillation = 0.55 * sin(time * (0.85 + seed * 1.30) + seed * 41.0)
      + 0.30 * sin(time * (2.10 + fract(seed * 17.0) * 1.95) + seed * 103.0)
      + 0.15 * sin(time * (3.50 + fract(seed * 29.0) * 1.50) + seed * 179.0);
    float strength = 1.0 - pow(1.0 - twinkle, 2.4);
    float shimmer = 1.0 + strength * (0.65 * scintillation + 0.25 * max(scintillation, 0.0));
    // Stars displaced by an interactive field glow a little brighter and larger.
    vBrightness = profile.y * depthFade * shimmer * (1.0 + 1.35 * excite);
    vTint = tint;
    float size = profile.x;
    float sizeBias = starSize - 0.5;
    float smaller = max(-2.0 * sizeBias, 0.0);
    if (sizeBias != 0.0) {
      // Remap the seeded size rank without touching the star's other properties.
      float prominence = clamp((profile.x - 2.05) / 1.55, 0.0, 1.0);
      float spread = mix(1.55, 0.70, smaller) + 6.0 * max(sizeBias, 0.0);
      size = mix(2.05, 1.75, smaller) + spread * pow(prominence, exp2(-2.3 * sizeBias));
    }
    float minSize = mix(2.4, 1.8, smaller);
    float maxSize = 4.5 + 8.0 * max(sizeBias, 0.0);
    gl_PointSize = clamp(size * (0.90 + 14.0 / max(depth, 15.0)), minSize, maxSize) * (1.0 + 0.45 * excite) * pixelRatio;
  }
`

const fragmentShader = /* glsl */ `
  uniform float brightness;
  varying vec3 vTint;
  varying float vBrightness;
  void main() {
    vec2 point = gl_PointCoord * 2.0 - 1.0;
    float radiusSquared = dot(point, point);
    float shape = exp(-1.4 * radiusSquared) * (1.0 - smoothstep(0.06, 0.78, radiusSquared));
    gl_FragColor = vec4(vTint, shape * vBrightness * brightness);
    #include <colorspace_fragment>
  }
`

export class Stars {
  private readonly motion = new StarMotion(starCount)
  private readonly coordinates = new Float32Array(starCount * 3)
  private readonly anchors = new Float32Array(starCount * 3)
  private readonly tints = new Float32Array(starCount * 3)
  private readonly profiles = new Float32Array(starCount * 3)
  private readonly excitement = new Float32Array(starCount)
  private readonly exciteAttribute = new BufferAttribute(this.excitement, 1).setUsage(DynamicDrawUsage)
  private readonly geometry = new BufferGeometry()
  private readonly positions = new BufferAttribute(this.coordinates, 3).setUsage(DynamicDrawUsage)
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      time: { value: 0 },
      twinkle: { value: 0 },
      starSize: { value: defaults.starSize },
      brightness: { value: 1 },
      pixelRatio: { value: 1 },
    },
    vertexShader,
    fragmentShader,
  })
  readonly points = new Points(this.geometry, this.material)

  constructor() {
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('tint', new BufferAttribute(this.tints, 3))
    this.geometry.setAttribute('profile', new BufferAttribute(this.profiles, 3))
    this.geometry.setAttribute('excite', this.exciteAttribute)
    this.points.frustumCulled = false
    this.reset()
  }

  reset(seed = starSeed) {
    this.motion.reset()
    this.excitement.fill(0)
    this.exciteAttribute.needsUpdate = true
    const random = seededRandom(seed)
    for (let i = 0; i < starCount * 3; i += 3) {
      const depth = nearDepth + random() * depthRange
      this.anchors[i] = (random() * 2 - 1) * 1.72 * depth
      this.anchors[i + 1] = (random() * 2 - 1) * 0.68 * depth
      this.anchors[i + 2] = depth
      const temperature = random()
      this.tints[i] = temperature < 0.18 ? 0.52 : 1.0
      this.tints[i + 1] = temperature < 0.18 ? 0.72 : temperature > 0.77 ? 0.73 : 0.92
      this.tints[i + 2] = temperature > 0.77 ? 0.46 : 1.0
      const prominence = random() ** 4.4
      this.profiles[i] = 2.05 + prominence * 1.55
      this.profiles[i + 1] = 0.34 + prominence * 0.53
      this.profiles[i + 2] = random()
    }
    this.geometry.getAttribute('tint').needsUpdate = true
    this.geometry.getAttribute('profile').needsUpdate = true
  }

  update(travel: number, camera: Vector3, time: number, density: number, twinkle: number, brightness: number, dt: number, force?: StarForce, secondaryForce?: StarForce) {
    const count = Math.round(starCount * density)
    const distance = travel % depthRange
    for (let star = 0; star < starCount; star++) {
      const i = star * 3
      if (star >= count) {
        this.motion.clear(star)
        this.excitement[star] = 0
        continue
      }
      const initialDepth = this.anchors[i + 2]
      const depth = nearDepth + ((initialDepth - nearDepth - distance + depthRange) % depthRange)
      // A recycled star keeps one fixed lateral anchor throughout the entire flight.
      const scale = travel >= initialDepth - nearDepth ? recycleAnchorDepth / initialDepth : 1
      const x = this.anchors[i] * scale
      const y = this.anchors[i + 1] * scale
      if (dt > 0) {
        if (depth > farDepth - 1) this.motion.clear(star)
        this.motion.step(star, x - camera.x, y - camera.y, depth, dt, force, secondaryForce)
      }
      this.coordinates[i] = x + this.motion.offsetX(star) * depth
      this.coordinates[i + 1] = y + this.motion.offsetY(star) * depth
      this.coordinates[i + 2] = camera.z - depth
      this.excitement[star] = this.motion.excite(star)
    }
    this.geometry.setDrawRange(0, count)
    this.positions.needsUpdate = true
    this.exciteAttribute.needsUpdate = true
    this.material.uniforms.time.value = time
    this.material.uniforms.twinkle.value = twinkle
    this.material.uniforms.brightness.value = brightness
  }

  setPixelRatio(ratio: number) {
    this.material.uniforms.pixelRatio.value = ratio
  }

  setSize(size: number) {
    this.material.uniforms.starSize.value = size
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
