export const effects = ['gravity', 'repulsion', 'meteor', 'nebula'] as const
export type EffectType = typeof effects[number]

export interface Settings {
  speed: number
  density: number
  brightness: number
  milkyWay: number
  twinkle: number
  effect: EffectType
}

export const defaults: Readonly<Settings> = Object.freeze({
  speed: 0.15, density: 0.65, brightness: 0.75, milkyWay: 0.60, twinkle: 0.20, effect: 'gravity',
})

export const starSeed = 0x1b83cafe

export const sliderKeys = ['speed', 'density', 'brightness', 'milkyWay', 'twinkle'] as const
export type SliderKey = typeof sliderKeys[number]

const storageKey = 'interactive-cosmos:settings'
const settingsVersion = 1

export function validateSettings(value: unknown): Settings {
  const settings = { ...defaults }
  if (!value || typeof value !== 'object') return settings
  const record = value as Record<string, unknown>
  for (const key of sliderKeys) {
    const candidate = record[key]
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      settings[key] = Math.min(1, Math.max(0, candidate))
    }
  }
  const effect = effects.find((candidate) => candidate === record.effect)
  if (effect) settings.effect = effect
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
