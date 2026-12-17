import { defaults, loadSettings, saveSettings } from './config/settings.ts'
import { Cosmos } from './engine/cosmos.ts'
import { MouseInput } from './input/pointer.ts'
import { Controls } from './ui/controls.ts'
import './style.css'

const host = document.querySelector<HTMLElement>('#cosmos')!
let storage: Storage | undefined
try {
  storage = window.localStorage
} catch {
  // Private or restricted browser sessions can prevent access to local storage.
}
const initial = storage ? loadSettings(storage) : { ...defaults }
let cosmos: Cosmos | undefined
let mouse: MouseInput | undefined
let contextStatus = ''
let panoramaStatus = ''
const controls = new Controls(host, initial, {
  change(settings) {
    cosmos?.setSettings(settings)
    if (storage) saveSettings(storage, settings)
  },
  pause(paused) { cosmos?.setPaused(paused) },
  reset() { cosmos?.reset() },
  cancelInteraction() { mouse?.cancel() },
})

try {
  cosmos = new Cosmos(host, (message) => {
    contextStatus = message
    controls.showSkyStatus(contextStatus || panoramaStatus)
  }, (unavailable) => {
    panoramaStatus = unavailable ? 'Milky Way image unavailable. Showing simulated stars.' : ''
    controls.showSkyStatus(contextStatus || panoramaStatus)
  })
  mouse = new MouseInput(cosmos.canvas)
  cosmos.input = mouse
  cosmos.setSettings(initial)
} catch (error) {
  console.error(error)
  controls.showSkyStatus('This browser could not start WebGL. Enable graphics acceleration and reload.')
}

import.meta.hot?.dispose(() => {
  mouse?.dispose()
  controls.dispose()
  cosmos?.dispose()
})
