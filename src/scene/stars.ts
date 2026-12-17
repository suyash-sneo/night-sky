import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, ShaderMaterial } from 'three'
import { seededRandom } from '../engine/random.ts'
import { StarMotion, type StarForce } from '../effects/forces.ts'
import type { Vector3 } from 'three'
import { starSeed } from '../config/settings.ts'

export const starCount = 7400
export const nearDepth = 15
export const farDepth = 220
const depthRange = farDepth - nearDepth
const recycleAnchorDepth = 150

const vertexShader = /* glsl */ `
  attribute vec3 tint;
  attribute vec3 profile;
  uniform float time;
  uniform float twinkle;
  uniform float pixelRatio;
  varying vec3 vTint;
  varying float vBrightness;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    float depth = -view.z;
    gl_Position = projectionMatrix * view;
    float depthFade = smoothstep(15.0, 28.0, depth) * (1.0 - smoothstep(198.0, 220.0, depth));
    float scintillation = 0.60 * sin(time * (0.65 + profile.z * 0.65) + profile.z * 39.0)
      + 0.40 * sin(time * (2.2 + profile.z) + profile.z * 97.0);
    vBrightness = profile.y * depthFade * (1.0 + twinkle * scintillation * 0.65);
    vTint = tint;
    gl_PointSize = clamp(profile.x * (0.77 + 19.0 / max(depth, 15.0)), 1.45, 6.5) * pixelRatio;
  }
`

const fragmentShader = /* glsl */ `
  uniform float brightness;
  varying vec3 vTint;
  varying float vBrightness;
  void main() {
    vec2 point = gl_PointCoord * 2.0 - 1.0;
    float radiusSquared = dot(point, point);
    float shape = exp(-5.8 * radiusSquared) * (1.0 - smoothstep(0.48, 1.0, radiusSquared));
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
  private readonly geometry = new BufferGeometry()
  private readonly positions = new BufferAttribute(this.coordinates, 3).setUsage(DynamicDrawUsage)
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, twinkle: { value: 0 }, brightness: { value: 1 }, pixelRatio: { value: 1 } },
    vertexShader,
    fragmentShader,
  })
  readonly points = new Points(this.geometry, this.material)

  constructor() {
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('tint', new BufferAttribute(this.tints, 3))
    this.geometry.setAttribute('profile', new BufferAttribute(this.profiles, 3))
    this.points.frustumCulled = false
    this.reset()
  }

  reset(seed = starSeed) {
    this.motion.reset()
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
      this.profiles[i] = 1.75 + prominence * 2.55
      this.profiles[i + 1] = 0.23 + prominence * 0.68
      this.profiles[i + 2] = random()
    }
    this.geometry.getAttribute('tint').needsUpdate = true
    this.geometry.getAttribute('profile').needsUpdate = true
  }

  update(travel: number, camera: Vector3, time: number, density: number, twinkle: number, brightness: number, dt: number, force?: StarForce) {
    const count = Math.round(starCount * density)
    const distance = travel % depthRange
    for (let star = 0; star < starCount; star++) {
      const i = star * 3
      if (star >= count) {
        this.motion.clear(star)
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
        this.motion.step(star, x - camera.x, y - camera.y, depth, dt, force)
      }
      this.coordinates[i] = x + this.motion.offsetX(star) * depth
      this.coordinates[i + 1] = y + this.motion.offsetY(star) * depth
      this.coordinates[i + 2] = camera.z - depth
    }
    this.geometry.setDrawRange(0, count)
    this.positions.needsUpdate = true
    this.material.uniforms.time.value = time
    this.material.uniforms.twinkle.value = twinkle
    this.material.uniforms.brightness.value = brightness
  }

  setPixelRatio(ratio: number) {
    this.material.uniforms.pixelRatio.value = ratio
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
