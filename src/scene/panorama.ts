import {
  BackSide, Mesh, ShaderMaterial, SphereGeometry, SRGBColorSpace, Texture, TextureLoader, Vector3,
} from 'three'
import { backgrounds, type Background } from '../config/settings.ts'

const imageFiles: Record<Background, string> = {
  'dark-dust': 'milky-way-dark-dust.jpg',
  original: 'milky-way.jpg',
}

const vertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D image;
  uniform float intensity;
  uniform float brightness;
  uniform bool darkDust;
  varying vec3 vDirection;
  void main() {
    vec3 d = normalize(vDirection);
    // Pitch and roll keep the galactic core just to the right of center.
    float x = 0.941 * d.x - 0.339 * d.y;
    float y = 0.339 * d.x + 0.941 * d.y;
    float yaw = atan(x, -d.z) - 0.17;
    float latitude = asin(clamp(y, -1.0, 1.0)) + 0.04;
    vec2 uv = vec2(fract(yaw / 6.2831853 + 0.5), clamp(latitude / 3.14159265 + 0.5, 0.0, 1.0));
    vec3 sky = texture2D(image, uv).rgb;
    if (darkDust) {
      sky = max(sky - vec3(0.0015), 0.0) * vec3(0.27, 0.32, 0.38);
    } else {
      sky = max(sky - vec3(0.00065), 0.0);
    }
    gl_FragColor = vec4(sky * intensity * brightness, 1.0);
    #include <colorspace_fragment>
  }
`

export class Panorama {
  private readonly geometry = new SphereGeometry(300, 48, 28)
  private readonly material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { image: { value: null as Texture | null }, intensity: { value: 1 }, brightness: { value: 1 }, darkDust: { value: true } },
    vertexShader,
    fragmentShader,
  })
  readonly mesh = new Mesh(this.geometry, this.material)
  private readonly textures = new Map<Background, Texture>()
  private readonly unavailable = new Set<Background>()
  private showingUnavailable = false
  private disposed = false

  constructor(private readonly onUnavailable: (unavailable: boolean) => void) {
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1
    const loader = new TextureLoader()
    for (const background of backgrounds) {
      loader.load(
        `${import.meta.env.BASE_URL}assets/${imageFiles[background]}`,
        (texture) => {
          if (this.disposed) {
            texture.dispose()
            return
          }
          texture.colorSpace = SRGBColorSpace
          this.textures.set(background, texture)
        },
        undefined,
        () => { if (!this.disposed) this.unavailable.add(background) },
      )
    }
  }

  update(position: Vector3, travel: number, intensity: number, brightness: number, background: Background) {
    const texture = this.textures.get(background)
    this.mesh.visible = Boolean(texture)
    this.material.uniforms.image.value = texture ?? null
    this.material.uniforms.darkDust.value = background === 'dark-dust'
    const unavailable = this.unavailable.has(background)
    if (unavailable !== this.showingUnavailable) {
      this.showingUnavailable = unavailable
      this.onUnavailable(unavailable)
    }
    this.mesh.position.copy(position)
    this.mesh.rotation.y = Math.sin(travel * 0.011) * 0.035
    this.material.uniforms.intensity.value = intensity * 2.05
    this.material.uniforms.brightness.value = brightness
  }

  dispose() {
    this.disposed = true
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
    this.material.dispose()
    this.geometry.dispose()
  }
}
