import type { Category, GestureRecognizer as MediaPipeRecognizer } from '@mediapipe/tasks-vision'
import type { DetectorRequest, DetectorResponse } from './detector-protocol.ts'
import type { HandClassification } from './types.ts'

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<DetectorRequest>) => void) | null
  postMessage(message: DetectorResponse): void
  fetch: typeof fetch
  location: Location
}
let recognizer: MediaPipeRecognizer | undefined

function classification(category: Category): HandClassification {
  return { name: category.categoryName, score: category.score }
}

async function initialize(request: Extract<DetectorRequest, { type: 'initialize' }>): Promise<void> {
  const assets = new URL(request.assetBase)
  if (assets.origin !== worker.location.origin || !['http:', 'https:'].includes(assets.protocol)) {
    throw new Error('Tracking assets must use the application origin.')
  }
  const model = new URL('gesture_recognizer.task', assets).href
  const wasmBinary = new URL('vision_wasm_module_internal.wasm', assets).href
  const allowedAssets = new Set([model, wasmBinary])
  const originalFetch = worker.fetch.bind(worker)
  // The SDK's metrics transport also uses fetch. Allow only direct reads of the local model and WASM.
  worker.fetch = async (input, init) => {
    const resource = new Request(input, init)
    if (resource.method !== 'GET' || !allowedAssets.has(resource.url)) {
      throw new TypeError('Tracking worker blocked an unapproved network request.')
    }
    return originalFetch(resource, { redirect: 'error' })
  }
  const { FilesetResolver, GestureRecognizer } = await import('@mediapipe/tasks-vision')
  const vision = await FilesetResolver.forVisionTasks(assets.href.slice(0, -1), true)
  recognizer = await GestureRecognizer.createFromOptions(vision, {
    baseOptions: { modelAssetPath: model, delegate: request.delegate },
    runningMode: 'VIDEO',
    numHands: 2,
  })
}

worker.onmessage = async ({ data }) => {
  try {
    if (data.type === 'initialize') {
      await initialize(data)
      worker.postMessage({ type: 'ready' })
      return
    }
    try {
      if (!recognizer) throw new Error('The hand recognizer is unavailable.')
      const startedAt = performance.now()
      const result = recognizer.recognizeForVideo(data.bitmap, data.timestampMs)
      worker.postMessage({
        type: 'result',
        inferenceMs: performance.now() - startedAt,
        hands: result.landmarks.map((landmarks, index) => ({
          landmarks: landmarks.map(({ x, y, z }) => ({ x, y, z })),
          handedness: result.handedness[index]?.[0] ? classification(result.handedness[index][0]) : null,
          gestures: result.gestures[index]?.map(classification) ?? [],
        })),
      })
    } finally {
      data.bitmap.close()
    }
  } catch (error) {
    worker.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
