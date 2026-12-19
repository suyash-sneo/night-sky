import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, ShaderMaterial, type Vector3 } from 'three'
import { seededRandom } from '../engine/random.ts'

// Sparse, very faint foreground motes. They sit closer than most stars and
// drift slowly on their own, so camera glide produces visible parallax without
// adding more star-like points or brightening the black background.
export const dustCount = 150
const near = 14
const far = 95
const range = far - near

const vertexShader = /* glsl */ `
  attribute vec3 look;
  uniform float pixelRatio;
  uniform float viewport;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    float depth = -view.z;
    gl_Position = projectionMatrix * view;
    float fade = smoothstep(14.0, 24.0, depth) * (1.0 - smoothstep(80.0, 95.0, depth));
    vAlpha = look.y * fade;
    vTint = mix(vec3(.62, .66, .80), vec3(.80, .72, .66), look.z);
    // World-size blobs: larger when near, bounded for very close motes.
    gl_PointSize = clamp(look.x * viewport / depth, 3.0, 90.0) * pixelRatio;
  }
`

const fragmentShader = /* glsl */ `
  uniform float brightness;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    float shape = exp(-d * 3.2) * (1.0 - smoothstep(.6, 1.0, d));
    gl_FragColor = vec4(vTint, shape * vAlpha * brightness);
    #include <colorspace_fragment>
  }
`

export class Dust {
  private readonly anchors = new Float32Array(dustCount * 3)
  private readonly drift = new Float32Array(dustCount * 2)
  private readonly coordinates = new Float32Array(dustCount * 3)
  private readonly looks = new Float32Array(dustCount * 3)
  private readonly geometry = new BufferGeometry()
  private readonly positions = new BufferAttribute(this.coordinates, 3).setUsage(DynamicDrawUsage)
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { pixelRatio: { value: 1 }, viewport: { value: 900 }, brightness: { value: 1 } },
    vertexShader,
    fragmentShader,
  })
  readonly points = new Points(this.geometry, this.material)

  constructor(seed = 0x2d05e1) {
    const random = seededRandom(seed)
    for (let i = 0; i < dustCount; i++) {
      const depth = near + random() * range
      this.anchors[i * 3] = (random() * 2 - 1) * 1.9 * depth
      this.anchors[i * 3 + 1] = (random() * 2 - 1) * 0.85 * depth
      this.anchors[i * 3 + 2] = depth
      const heading = random() * Math.PI * 2
      const speed = 0.04 + random() * 0.1
      this.drift[i * 2] = Math.cos(heading) * speed
      this.drift[i * 2 + 1] = Math.sin(heading) * speed
      // Size in world units, opacity (kept very low) and warm/cool tint.
      this.looks[i * 3] = 0.25 + random() * 0.7
      this.looks[i * 3 + 1] = 0.018 + random() ** 2 * 0.045
      this.looks[i * 3 + 2] = random()
    }
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('look', new BufferAttribute(this.looks, 3))
    this.points.frustumCulled = false
    this.points.renderOrder = 1
  }

  update(travel: number, camera: Vector3, time: number, brightness: number, amount: number) {
    const distance = (travel * 0.85) % range
    for (let i = 0; i < dustCount; i++) {
      const initial = this.anchors[i * 3 + 2]
      const depth = near + ((initial - near - distance + range) % range)
      // Wrap the camera-relative position off screen so motes never pile up,
      // while world-space placement keeps true parallax during camera glide.
      const spanX = 1.9 * depth, spanY = 0.85 * depth
      const wrap = (value: number, span: number) => ((value + span) % (2 * span) + 2 * span) % (2 * span) - span
      this.coordinates[i * 3] = wrap(this.anchors[i * 3] + this.drift[i * 2] * time - camera.x, spanX) + camera.x
      this.coordinates[i * 3 + 1] = wrap(this.anchors[i * 3 + 1] + this.drift[i * 2 + 1] * time - camera.y, spanY) + camera.y
      this.coordinates[i * 3 + 2] = camera.z - depth
    }
    this.positions.needsUpdate = true
    this.material.uniforms.brightness.value = brightness * amount
  }

  setViewport(height: number, pixelRatio: number, fov: number) {
    this.material.uniforms.pixelRatio.value = pixelRatio
    // Pixels per world unit at depth 1.
    this.material.uniforms.viewport.value = height / (2 * Math.tan(fov * Math.PI / 360))
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
