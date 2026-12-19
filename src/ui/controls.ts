import {
  backgrounds, defaults, effects, effectSliderKeys, sliderKeys, type Background, type EffectSliderKey, type EffectType,
  type Settings, type SliderKey,
} from '../config/settings.ts'
import type { InputMode } from '../input/input-router.ts'
import type { CameraMapping } from '../perception/coordinate-mapper.ts'
import { CameraControls, type CameraInteractionDiagnostics } from './camera-controls.ts'

const icon = (body: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const icons = {
  orbit: icon('<ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-34 12 12)"/><circle cx="12" cy="12" r="2"/><path d="M19 4h4m-2-2v4"/>'),
  eye: icon('<path d="M2 12s3.6-5 10-5 10 5 10 5-3.6 5-10 5-10-5-10-5Z"/><circle cx="12" cy="12" r="2.1"/><path d="m3 21 18-18"/>'),
  gravity: icon('<circle cx="12" cy="12" r="2"/><path d="M4 4l4 4M4 8V4h4m12 0-4 4m0-4h4v4M4 20l4-4m0 4H4v-4m16 4-4-4m4 0v4h-4"/>'),
  repulsion: icon('<circle cx="12" cy="12" r="2"/><path d="m8 8-4-4m4 0H4v4m12 0 4-4m0 4V4h-4M8 16l-4 4m0-4v4h4m8-4 4 4m-4 0h4v-4"/>'),
  meteor: icon('<path d="m3 5 12 12M8 3l8 8M3 11l7 7"/><path d="m16 12 1.5 3.5L21 17l-3.5 1.5L16 22l-1.5-3.5L11 17l3.5-1.5Z"/>'),
  nebula: icon('<path d="M4 15c-2-3 2-6 5-5-1-3 4-6 7-4 2 1 2 3 1 4 4-1 6 2 4 5-1 2-5 3-8 2-2 3-7 1-9-2Z"/><path d="M9 14c2-2 5-2 7-1"/>'),
  pause: icon('<path d="M9 5v14m6-14v14" stroke-width="2"/>'),
  play: icon('<path d="m9 5 11 7-11 7Z"/>'),
  fullscreen: icon('<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>'),
  window: icon('<path d="M8 4v4H4m12-4v4h4M4 16h4v4m12-4h-4v4"/>'),
  reset: icon('<path d="M4 11a8 8 0 1 1 2 6m-2-6V5m0 6h6"/>'),
  arrow: icon('<path d="M7 17 17 7M9 7h8v8"/>'),
  fist: icon('<path d="M4 11V8a2 2 0 0 1 4 0V6a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v6c0 4-3 6-7 6H9c-3 0-5-2-5-5l-2-3a2 2 0 0 1 3-2l3 2h4"/><path d="M8 8v2m4-3v4m4-2v5"/>'),
  palm: icon('<path d="M8 21c-2-2-4-4-6-7a1.8 1.8 0 0 1 2.6-2.4L7 14V6a1.5 1.5 0 0 1 3 0v6-9a1.5 1.5 0 0 1 3 0v9-8a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8c0 3-2 5-3 6Z"/>'),
  pinch: icon('<path d="M9 21c-2-2-3-5-3-8l1-7a1.5 1.5 0 0 1 3 .5L10 11l3-3a2 2 0 0 1 3 2.5l-3 4h2l4-7a1.5 1.5 0 0 1 2.5 1.5L19 17l-4 4Z"/><path d="m6 13-2-2a2 2 0 0 0-3 2l5 5m6-5 4-8a1.5 1.5 0 0 1 2.6 1.4L15 13"/>'),
  swipe: icon('<path d="M7 20c-1-2-3-4-3-7V7a1.1 1.1 0 0 1 2.2 0v5-8a1.1 1.1 0 0 1 2.2 0v8-9a1.1 1.1 0 0 1 2.2 0v9-6a1.1 1.1 0 0 1 2.2 0v10l2-3a1.4 1.4 0 0 1 2.4 1.4l-3 6H7Z"/><path d="M17 6h6m-2-2 2 2-2 2M17 10h4"/>'),
}

type AnySlider = SliderKey | EffectSliderKey
const sliderLabels: Record<AnySlider, string> = {
  speed: 'Travel speed', density: 'Star density', starSize: 'Star size', brightness: 'Sky brightness', milkyWay: 'Milky Way', twinkle: 'Twinkling',
  effectIntensity: 'Effect intensity', effectRadius: 'Effect radius', persistence: 'Trail persistence',
}
const slider = (key: AnySlider) => `
  <div class="slider-control">
    <label for="setting-${key}">${sliderLabels[key]}</label>
    <output for="setting-${key}"></output>
    <input id="setting-${key}" type="range" min="0" max="100" step="1">
  </div>`
const backgroundLabels: Record<Background, string> = { 'dark-dust': 'Dark dust', original: 'Original' }
const effectLabels: Record<EffectType, string> = {
  gravity: 'Gravity', repulsion: 'Repulsion', meteor: 'Meteor', nebula: 'Nebula',
}
const inputLabels: Record<InputMode, string> = { mouse: 'Mouse', 'camera-manual': 'Camera Manual', 'camera-gestures': 'Camera Gestures' }
const gestureReference = [
  { effect: 'gravity', gesture: 'Hold fist', icon: icons.fist },
  { effect: 'repulsion', gesture: 'Hold open palm', icon: icons.palm },
  { effect: 'nebula', gesture: 'Pinch thumb & index', icon: icons.pinch },
  { effect: 'meteor', gesture: 'Quick palm swipe', icon: icons.swipe },
] as const

interface ControlActions {
  change(settings: Settings): void
  pause(paused: boolean): void
  reset(): void
  cancelInteraction(): void
  setEditing(editing: boolean): void
  selectInput(mode: InputMode): void
  toggleCamera(): void
  toggleArm(): void
  changeMapping(mapping: CameraMapping): void
}

export class Controls {
  private settings: Settings
  private paused = false
  private hidden = false
  private pointerFocus = false
  private readonly controlPointers = new Set<number>()
  private editing = false
  private readonly abort = new AbortController()
  private readonly panel = document.createElement('aside')
  private readonly sliders = new Map<AnySlider, HTMLInputElement>()
  private readonly outputs = new Map<AnySlider, HTMLOutputElement>()
  private readonly idleMeteors: HTMLInputElement
  private readonly radios = new Map<EffectType, HTMLInputElement>()
  private readonly backgroundSelect: HTMLSelectElement
  private readonly pauseButton: HTMLButtonElement
  private readonly fullscreenButton: HTMLButtonElement
  private readonly skyStatus: HTMLElement
  private readonly displayStatus: HTMLElement
  private readonly environment: HTMLDetailsElement
  private readonly interactionHint: HTMLElement
  private readonly effectControls: HTMLElement
  private readonly gestureControls: HTMLElement
  private readonly gestureCards: NodeListOf<HTMLElement>
  readonly camera: CameraControls
  inputMode: InputMode = 'mouse'

  constructor(private readonly host: HTMLElement, initial: Settings, mapping: CameraMapping, private readonly actions: ControlActions) {
    this.settings = { ...initial }
    this.panel.className = 'control-panel'
    this.panel.setAttribute('aria-labelledby', 'cosmos-title')
    this.panel.innerHTML = `
      <header class="panel-heading">
        <span class="identity-icon">${icons.orbit}</span>
        <h1 id="cosmos-title">Interactive Cosmos</h1>
        <button type="button" class="hide-button" aria-label="Hide controls (H)" title="Hide controls (H)">${icons.eye}</button>
      </header>

      <fieldset class="input-controls">
        <legend>Input source</legend>
        <div class="source-grid">
          ${Object.entries(inputLabels).map(([mode, label]) => `
            <label class="effect-option">
              <input type="radio" name="input-source" value="${mode}" ${mode === 'mouse' ? 'checked' : ''}>
              <span class="effect-face"><span>${label.replace('Camera ', 'Camera<br>')}</span></span>
            </label>`).join('')}
        </div>
      </fieldset>

      <details class="panel-section environment-controls" open>
        <summary>Environment</summary>
        <div class="background-control">
          <label for="setting-background">Background</label>
          <select id="setting-background">
            ${backgrounds.map((background) => `<option value="${background}">${backgroundLabels[background]}</option>`).join('')}
          </select>
        </div>
        ${sliderKeys.map(slider).join('')}
      </details>

      <details class="panel-section effect-tuning">
        <summary>Effects</summary>
        ${effectSliderKeys.map(slider).join('')}
        <div class="effect-tuning-row">
          <label class="camera-option"><input type="checkbox" data-setting="idle-meteors"> Idle meteors</label>
          <button type="button" data-action="reset-effects" title="Restore effect defaults">Defaults</button>
        </div>
      </details>

      <fieldset class="effect-controls">
        <legend>Interaction</legend>
        <div class="effect-grid">
          ${effects.map((effect, index) => `
            <label class="effect-option">
              <input type="radio" name="effect" value="${effect}">
              <span class="effect-face" title="${effectLabels[effect]} (${index + 1})">
                ${icons[effect]}<span>${effectLabels[effect]}</span>
              </span>
            </label>`).join('')}
        </div>
        <p class="interaction-hint">Click or drag in the sky</p>
      </fieldset>

      <fieldset class="gesture-controls" data-gesture-reference hidden>
        <legend>Gesture controls</legend>
        <div class="gesture-grid">
          ${gestureReference.map(({ effect, gesture, icon }) => `
            <div class="gesture-card" data-gesture-effect="${effect}">
              ${icon}
              <div><strong>${effectLabels[effect]}</strong><span>${gesture}</span></div>
            </div>`).join('')}
        </div>
        <p class="interaction-hint">Effects follow gestures. Relax hand to release.</p>
      </fieldset>

      <footer class="panel-section">
        <div class="panel-actions">
          <button type="button" data-action="pause" title="Pause (Space)"></button>
          <button type="button" data-action="fullscreen" title="Fullscreen (F)"></button>
          <button type="button" data-action="reset" title="Reset (R)">${icons.reset}<span>Reset</span></button>
        </div>
        <div class="panel-meta">
          <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">ESO/S. Brunier ${icons.arrow}</a>
          <span><kbd>H</kbd> to hide</span>
        </div>
        <p class="panel-status" role="status" data-status="sky" hidden></p>
        <p class="panel-status" role="status" data-status="display" hidden></p>
      </footer>`
    this.backgroundSelect = this.panel.querySelector<HTMLSelectElement>('#setting-background')!
    this.pauseButton = this.panel.querySelector<HTMLButtonElement>('[data-action=pause]')!
    this.fullscreenButton = this.panel.querySelector<HTMLButtonElement>('[data-action=fullscreen]')!
    this.skyStatus = this.panel.querySelector<HTMLElement>('[data-status=sky]')!
    this.displayStatus = this.panel.querySelector<HTMLElement>('[data-status=display]')!
    this.environment = this.panel.querySelector('.environment-controls')!
    this.effectControls = this.panel.querySelector('.effect-controls')!
    this.interactionHint = this.effectControls.querySelector('.interaction-hint')!
    this.gestureControls = this.panel.querySelector('[data-gesture-reference]')!
    this.gestureCards = this.gestureControls.querySelectorAll('[data-gesture-effect]')
    this.idleMeteors = this.panel.querySelector<HTMLInputElement>('[data-setting=idle-meteors]')!

    const { signal } = this.abort
    const inputControls = this.panel.querySelector('.input-controls')!
    this.camera = new CameraControls(this.actions.toggleCamera, this.actions.toggleArm, mapping, this.actions.changeMapping, signal)
    inputControls.after(this.camera.element)
    for (const input of inputControls.querySelectorAll<HTMLInputElement>('[name=input-source]')) {
      input.addEventListener('change', () => this.selectInput(input.value as InputMode), { signal })
    }
    this.backgroundSelect.addEventListener('change', () => {
      const background = backgrounds.find((option) => option === this.backgroundSelect.value)
      if (!background) return
      this.settings = { ...this.settings, background }
      this.actions.change(this.settings)
    }, { signal })
    for (const key of [...sliderKeys, ...effectSliderKeys]) {
      const input = this.panel.querySelector<HTMLInputElement>(`#setting-${key}`)!
      this.sliders.set(key, input)
      this.outputs.set(key, this.panel.querySelector<HTMLOutputElement>(`output[for="setting-${key}"]`)!)
      input.addEventListener('input', () => {
        this.settings = { ...this.settings, [key]: input.valueAsNumber / 100 }
        this.refreshSlider(key)
        this.actions.change(this.settings)
      }, { signal })
    }
    this.idleMeteors.addEventListener('change', () => {
      this.settings = { ...this.settings, idleMeteors: this.idleMeteors.checked }
      this.actions.change(this.settings)
    }, { signal })
    this.panel.querySelector('[data-action=reset-effects]')!.addEventListener('click', () => {
      this.settings = {
        ...this.settings, effectIntensity: defaults.effectIntensity, effectRadius: defaults.effectRadius,
        persistence: defaults.persistence, idleMeteors: defaults.idleMeteors,
      }
      this.refreshSettings()
      this.actions.change(this.settings)
    }, { signal })
    for (const effect of effects) {
      const input = this.panel.querySelector<HTMLInputElement>(`[name=effect][value=${effect}]`)!
      this.radios.set(effect, input)
      input.addEventListener('change', () => this.setEffect(effect), { signal })
    }
    this.panel.querySelector('.hide-button')!.addEventListener('click', this.toggleVisibility, { signal })
    this.panel.querySelector('[data-action=reset]')!.addEventListener('click', this.reset, { signal })
    this.pauseButton.addEventListener('click', this.togglePaused, { signal })
    this.fullscreenButton.addEventListener('click', this.toggleFullscreen, { signal })
    this.host.addEventListener('wheel', this.onWheel, { signal, passive: false })
    document.addEventListener('pointerdown', (event) => {
      this.pointerFocus = event.target instanceof Node && this.panel.contains(event.target)
      if (this.pointerFocus) this.controlPointers.add(event.pointerId)
      this.syncEditing()
    }, { signal, capture: true })
    for (const type of ['pointerup', 'pointercancel'] as const) {
      document.addEventListener(type, (event) => {
        this.controlPointers.delete(event.pointerId)
        this.syncEditing()
      }, { signal, capture: true })
    }
    document.addEventListener('focusin', this.syncEditing, { signal })
    document.addEventListener('focusout', () => queueMicrotask(this.syncEditing), { signal })
    window.addEventListener('blur', () => {
      this.controlPointers.clear()
      this.syncEditing()
    }, { signal })
    this.panel.addEventListener('keydown', (event) => {
      if (!this.pointerFocus || !event.target || !(event.target instanceof Element)) return
      if (event.target.matches('input[type=range]') && /^(Arrow|Page|Home|End)/.test(event.key)) {
        this.pointerFocus = false
        this.syncEditing()
      }
    }, { signal })
    document.addEventListener('keydown', this.onKey, { signal })
    document.addEventListener('fullscreenchange', () => {
      this.actions.cancelInteraction()
      this.refreshFullscreen()
    }, { signal })

    this.refreshSettings()
    this.refreshPause()
    this.refreshFullscreen()
    this.host.append(this.panel)
  }

  selectInput(mode: InputMode) {
    if (this.inputMode === mode) return
    this.inputMode = mode
    const input = this.panel.querySelector<HTMLInputElement>(`[name=input-source][value=${mode}]`)!
    input.checked = true
    const useCamera = mode !== 'mouse'
    const useGestures = mode === 'camera-gestures'
    this.panel.classList.toggle('camera-input', useCamera)
    this.panel.classList.toggle('gesture-input', useGestures)
    this.environment.open = !useCamera
    this.interactionHint.textContent = useCamera ? 'Choose an effect with 1–4.' : 'Click or drag in the sky'
    this.effectControls.hidden = useGestures
    this.gestureControls.hidden = !useGestures
    this.camera.setMode(mode)
    this.actions.selectInput(mode)
  }

  refreshArm(available: boolean, diagnostics: CameraInteractionDiagnostics, paused: boolean, editing: boolean) {
    this.camera.refreshArm(available, diagnostics, paused, editing)
    if (this.inputMode !== 'camera-gestures' || !('hands' in diagnostics)) return
    const active = diagnostics.hands.filter((hand) => hand.state === 'active' || hand.state === 'cooldown')
    this.gestureCards.forEach((card) => {
      card.toggleAttribute('data-active', active.some((hand) => hand.effect === card.dataset.gestureEffect))
    })
  }

  showSkyStatus(message: string) {
    this.skyStatus.textContent = message
    this.skyStatus.hidden = !message
  }

  private showDisplayStatus(message: string) {
    this.displayStatus.textContent = message
    this.displayStatus.hidden = !message
  }

  private refreshSlider(key: AnySlider) {
    const percent = Math.round(this.settings[key] * 100)
    const slider = this.sliders.get(key)!
    slider.value = String(percent)
    slider.style.setProperty('--range-value', `${percent}%`)
    this.outputs.get(key)!.value = `${percent}%`
  }

  private refreshSettings() {
    this.backgroundSelect.value = this.settings.background
    ;[...sliderKeys, ...effectSliderKeys].forEach((key) => this.refreshSlider(key))
    this.idleMeteors.checked = this.settings.idleMeteors
    this.radios.get(this.settings.effect)!.checked = true
  }

  private setEffect(effect: EffectType) {
    if (this.settings.effect === effect) return
    this.actions.cancelInteraction()
    this.settings = { ...this.settings, effect }
    this.radios.get(effect)!.checked = true
    this.actions.change(this.settings)
  }

  private toggleVisibility = () => {
    this.hidden = !this.hidden
    if (this.hidden && this.panel.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur()
    }
    this.panel.hidden = this.hidden
    if (this.hidden) this.controlPointers.clear()
    this.syncEditing()
    this.camera.setVisible(!this.hidden)
    this.host.classList.toggle('projection-mode', this.hidden)
  }

  private syncEditing = () => {
    const focused = document.activeElement
    const editingField = this.panel.contains(focused) && (
      focused?.matches('select, input[type=number], textarea, [contenteditable]') ||
      (!this.pointerFocus && focused?.matches('input[type=range]'))
    )
    const editing = !this.hidden && Boolean(this.controlPointers.size || editingField)
    if (editing === this.editing) return
    this.editing = editing
    this.actions.setEditing(editing)
  }

  private refreshPause() {
    this.pauseButton.innerHTML = this.paused ? `${icons.play}<span>Resume</span>` : `${icons.pause}<span>Pause</span>`
    this.pauseButton.title = this.paused ? 'Resume (Space)' : 'Pause (Space)'
  }

  private togglePaused = () => {
    this.paused = !this.paused
    this.actions.cancelInteraction()
    this.actions.pause(this.paused)
    this.refreshPause()
  }

  private refreshFullscreen = () => {
    const active = Boolean(document.fullscreenElement)
    const label = active ? 'Exit full screen' : 'Full screen'
    this.fullscreenButton.innerHTML = `${active ? icons.window : icons.fullscreen}<span>${label}</span>`
    this.fullscreenButton.title = `${label} (F)`
  }

  private toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen()
      } else {
        this.showDisplayStatus('Fullscreen is unavailable here. Use the browser’s fullscreen command.')
        return
      }
      this.showDisplayStatus('')
    } catch {
      this.showDisplayStatus('Fullscreen was blocked. Use the browser’s fullscreen command.')
    }
  }

  private reset = () => {
    this.settings = { ...defaults }
    this.paused = false
    this.actions.cancelInteraction()
    this.actions.change(this.settings)
    this.actions.pause(false)
    this.actions.reset()
    this.camera.resetMapping()
    this.refreshSettings()
    this.refreshPause()
  }

  private onWheel = (event: WheelEvent) => {
    if (!(event.target instanceof HTMLCanvasElement) || event.target.parentElement !== this.host || !event.deltaY || event.ctrlKey) return
    event.preventDefault()
    const speed = Math.round(this.settings.speed * 100) - Math.sign(event.deltaY) * 2
    this.settings = { ...this.settings, speed: Math.min(1, Math.max(0, speed / 100)) }
    this.refreshSlider('speed')
    this.actions.change(this.settings)
  }

  private onKey = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      this.pointerFocus = false
      this.syncEditing()
    }
    if (event.key === 'Escape') {
      this.actions.cancelInteraction()
      return
    }
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.target instanceof Element) {
      if (event.target.closest('select, textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range])')) return
      if (!this.pointerFocus && event.target.closest('input, button, a, summary') && event.key.toLowerCase() !== 'g') return
    }
    const key = event.key.toLowerCase()
    if (key === ' ') this.togglePaused()
    else if (key === 'h') this.toggleVisibility()
    else if (key === 'f') void this.toggleFullscreen()
    else if (key === 'r') this.reset()
    else if (key === 'c') this.actions.toggleCamera()
    else if (key === 'g' && this.inputMode !== 'mouse') this.actions.toggleArm()
    else if (/^[1-4]$/.test(key) && this.inputMode !== 'camera-gestures') this.setEffect(effects[Number(key) - 1])
    else return
    event.preventDefault()
  }

  dispose() {
    this.abort.abort()
    this.panel.remove()
    this.host.classList.remove('projection-mode')
  }
}
