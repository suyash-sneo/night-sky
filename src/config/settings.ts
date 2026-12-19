export const effects = ['gravity', 'repulsion', 'meteor', 'nebula'] as const
export type EffectType = typeof effects[number]

export const backgrounds = ['dark-dust', 'original'] as const
export type Background = typeof backgrounds[number]

export interface Settings {
  background: Background
  speed: number
  density: number
  starSize: number
  brightness: number
  milkyWay: number
  twinkle: number
  effect: EffectType
  effectIntensity: number
  effectRadius: number
  persistence: number
  idleMeteors: boolean
}

export const defaults: Readonly<Settings> = Object.freeze({
  background: 'dark-dust', speed: 0.15, density: 0.65, starSize: 0.50, brightness: 0.75, milkyWay: 0.60, twinkle: 0.20, effect: 'gravity',
  effectIntensity: 0.50, effectRadius: 0.50, persistence: 0.50, idleMeteors: false,
})

export const starSeed = 0x1b83cafe

export const sliderKeys = ['speed', 'density', 'starSize', 'brightness', 'milkyWay', 'twinkle'] as const
export type SliderKey = typeof sliderKeys[number]
export const effectSliderKeys = ['effectIntensity', 'effectRadius', 'persistence'] as const
export type EffectSliderKey = typeof effectSliderKeys[number]

const storageKey = 'interactive-cosmos:settings'
const settingsVersion = 1

export function validateSettings(value: unknown): Settings {
  const settings = { ...defaults }
  if (!value || typeof value !== 'object') return settings
  const record = value as Record<string, unknown>
  for (const key of [...sliderKeys, ...effectSliderKeys]) {
    const candidate = record[key]
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      settings[key] = Math.min(1, Math.max(0, candidate))
    }
  }
  const background = backgrounds.find((candidate) => candidate === record.background)
  if (background) settings.background = background
  const effect = effects.find((candidate) => candidate === record.effect)
  if (effect) settings.effect = effect
  if (typeof record.idleMeteors === 'boolean') settings.idleMeteors = record.idleMeteors
  return settings
}

export function loadSettings(storage: Storage) {
  try {
    const record = JSON.parse(storage.getItem(storageKey) ?? 'null')
    return record?.version === settingsVersion ? validateSettings(record.settings) : { ...defaults }
  } catch {
    return { ...defaults }
  }
}

export function saveSettings(storage: Storage, settings: Settings) {
  try {
    storage.setItem(storageKey, JSON.stringify({ version: settingsVersion, settings }))
  } catch {
    // Storage can be disabled or full. The current session still works.
  }
}
