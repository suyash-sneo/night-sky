import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { CameraSource } from '../src/perception/camera-source.ts'

class Track extends EventTarget {
  readyState = 'live'
  stops = 0

  stop() {
    this.readyState = 'ended'
    this.stops++
  }

  getSettings() {
    return { width: 640, height: 480, frameRate: 30 }
  }
}

class Video {
  srcObject = null
  readyState = 2
  videoWidth = 640
  videoHeight = 480
  currentTime = 0
  paused = true
  callbacks = new Map()
  nextFrameId = 1

  async play() {
    this.paused = false
  }

  pause() {
    this.paused = true
  }

  requestVideoFrameCallback(callback) {
    const id = this.nextFrameId++
    this.callbacks.set(id, callback)
    return id
  }

  cancelVideoFrameCallback(id) {
    this.callbacks.delete(id)
  }

  present(now, mediaTime, presentedFrames) {
    const entries = [...this.callbacks.entries()]
    assert.equal(entries.length, 1)
    const [id, callback] = entries[0]
    this.callbacks.delete(id)
    callback(now, { mediaTime, presentedFrames })
    return callback
  }
}

function fixture(t) {
  const video = new Video()
  const workers = []
  const bitmaps = []
  const track = new Track()
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  const frames = []
  const statuses = []
  const requests = []
  const devices = {
    async enumerateDevices() {
      return [
        { deviceId: 'phone', kind: 'videoinput', label: 'iPhone Camera' },
        { deviceId: 'facetime', kind: 'videoinput', label: 'FaceTime HD Camera' },
      ]
    },
    async getUserMedia(constraints) {
      requests.push(constraints)
      return stream
    },
  }
  class Worker {
    requests = []
    terminated = false

    constructor() {
      workers.push(this)
    }

    postMessage(data, transfers) {
      this.requests.push({ data, transfers })
    }

    reply(data) {
      this.onmessage({ data })
    }

    terminate() {
      this.terminated = true
    }
  }
  for (const [name, value] of Object.entries({
    document: { createElement: () => video, baseURI: 'http://localhost:5173/' },
    navigator: { mediaDevices: devices },
    Worker,
    createImageBitmap: async () => {
      const bitmap = { width: 640, height: 480, closed: false, close() { this.closed = true; } }
      bitmaps.push(bitmap)
      return bitmap
    },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete globalThis[name]
    })
  }
  const camera = new CameraSource({ onFrame: (frame) => frames.push(frame), onStatus: (status) => statuses.push(status) })
  t.after(() => camera.dispose())
  return { camera, video, track, stream, devices, requests, workers, frames, statuses, bitmaps }
}

async function startTracking(camera, workers, delegate) {
  const start = camera.start(delegate)
  await setImmediate()
  workers.at(-1).reply({ type: 'ready' })
  await start
}

const emptyResult = { type: 'result', hands: [], inferenceMs: 5 }

test('capture is opt-in, video-only and prefers a labeled FaceTime camera', async (t) => {
  const { camera, video, track, stream, requests, workers } = fixture(t)
  assert.equal(camera.status.phase, 'off')
  assert.deepEqual(requests, [])
  const start = camera.start()
  assert.equal(camera.status.phase, 'starting')
  await camera.start()
  await setImmediate()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].audio, false)
  assert.deepEqual(requests[0].video.deviceId, { ideal: 'facetime' })
  assert.equal(video.srcObject, stream)
  assert.equal(workers[0].requests[0].data.delegate, 'CPU')
  workers[0].reply({ type: 'ready' })
  await start
  assert.equal(camera.status.phase, 'tracking')
  assert.equal(camera.stats.width, 640)
  assert.equal(video.callbacks.size, 1)
  camera.stop()
  assert.equal(camera.status.phase, 'off')
  assert.equal(track.stops, 1)
  assert.equal(video.srcObject, null)
  assert.equal(video.paused, true)
  assert.equal(video.callbacks.size, 0)
  assert.equal(workers[0].terminated, true)
})

test('denied access reports an error without initializing the detector or reprompting', async (t) => {
  const { camera, devices, workers } = fixture(t)
  let attempts = 0
  devices.getUserMedia = async () => {
    attempts++
    throw new DOMException('denied', 'NotAllowedError')
  }
  await camera.start()
  assert.equal(camera.status.phase, 'error')
  assert.match(camera.status.message, /permission/)
  assert.equal(attempts, 1)
  assert.equal(workers.length, 0)
})

test('stop releases a stream granted by a canceled permission request', async (t) => {
  const { camera, devices, stream, track, video, workers } = fixture(t)
  const granted = Promise.withResolvers()
  devices.getUserMedia = () => granted.promise
  const start = camera.start()
  await setImmediate()
  camera.stop()
  granted.resolve(stream)
  await start
  assert.equal(track.stops, 1)
  assert.equal(camera.status.phase, 'off')
  assert.equal(video.srcObject, null)
  assert.equal(workers.length, 0)
})

test('restart waits for the canceled permission request before opening another stream', async (t) => {
  const { camera, devices, stream, track, workers } = fixture(t)
  const granted = Promise.withResolvers()
  const canceledTrack = new Track()
  const canceledStream = { getTracks: () => [canceledTrack] }
  const request = t.mock.fn(async () => stream)
  request.mock.mockImplementationOnce(() => granted.promise)
  devices.getUserMedia = request
  const first = camera.start()
  await setImmediate()
  camera.stop()
  const second = camera.start()
  await setImmediate()
  assert.equal(request.mock.callCount(), 1)
  granted.resolve(canceledStream)
  await first
  await setImmediate()
  assert.equal(request.mock.callCount(), 2)
  assert.equal(canceledTrack.stops, 1)
  assert.equal(track.stops, 0)
  workers[0].reply({ type: 'ready' })
  await second
  assert.equal(camera.status.phase, 'tracking')
})

test('stop during model initialization ignores a stale worker callback', async (t) => {
  const { camera, video, track, workers } = fixture(t)
  const start = camera.start()
  await setImmediate()
  const staleCallback = workers[0].onmessage
  camera.stop()
  staleCallback({ data: { type: 'ready' } })
  await start
  assert.equal(camera.status.phase, 'off')
  assert.equal(track.stops, 1)
  assert.equal(workers[0].terminated, true)
  assert.equal(video.callbacks.size, 0)
})

test('GPU initialization failure retries CPU once and model failure releases capture', async (t) => {
  const { camera, track, workers } = fixture(t)
  const start = camera.start('GPU')
  await setImmediate()
  assert.equal(workers[0].requests[0].data.delegate, 'GPU')
  workers[0].reply({ type: 'error', message: 'GPU unavailable' })
  await setImmediate()
  assert.equal(workers[0].terminated, true)
  assert.equal(workers[1].requests[0].data.delegate, 'CPU')
  workers[1].reply({ type: 'error', message: 'missing model' })
  await start
  assert.equal(camera.status.phase, 'error')
  assert.match(camera.status.message, /model/)
  assert.equal(workers.length, 2)
  assert.equal(workers[1].terminated, true)
  assert.equal(track.stops, 1)
})

test('a GPU inference failure restarts tracking in a new CPU worker', async (t) => {
  const { camera, track, video, workers } = fixture(t)
  await startTracking(camera, workers, 'GPU')
  video.present(performance.now(), 0, 1)
  await setImmediate()
  workers[0].reply({ type: 'error', message: 'GPU inference stopped' })
  await setImmediate()
  assert.equal(camera.status.phase, 'starting')
  assert.equal(track.stops, 0)
  assert.equal(workers[0].terminated, true)
  assert.equal(workers[1].requests[0].data.delegate, 'CPU')
  workers[1].reply({ type: 'ready' })
  await setImmediate()
  assert.equal(camera.status.phase, 'tracking')
  assert.equal(camera.status.delegate, 'CPU')
  assert.equal(video.callbacks.size, 1)
})

test('new frames do not queue behind inference and callbacks become stale on suspension', async (t) => {
  const { camera, video, frames, track, workers } = fixture(t)
  await startTracking(camera, workers)
  const worker = workers[0]
  const now = performance.now() - 150
  video.present(now, 0, 1)
  await setImmediate()
  assert.equal(worker.requests.length, 2)
  assert.equal(worker.requests[1].transfers[0], worker.requests[1].data.bitmap)
  video.present(now + 34, 0, 1)
  video.present(now + 68, 0.068, 3)
  assert.equal(worker.requests.length, 2)
  assert.equal(camera.stats.droppedFrames, 2)
  const staleCallback = [...video.callbacks.values()][0]
  camera.setSuspended(true)
  worker.reply(emptyResult)
  await setImmediate()
  assert.equal(frames.length, 0)
  assert.equal(track.stops, 0)
  assert.equal(video.callbacks.size, 0)
  camera.setSuspended(false)
  staleCallback(now + 102, { mediaTime: 0.102, presentedFrames: 4 })
  assert.equal(video.callbacks.size, 1)
  video.present(now + 136, 0.136, 5)
  await setImmediate()
  worker.reply(emptyResult)
  await setImmediate()
  assert.equal(frames.length, 1)
  assert.deepEqual(frames[0].hands, [])
  assert.equal(frames[0].capturedAtMs, now + 136)
  assert.equal(camera.stats.inferenceP50Ms, 5)
})

test('a bitmap resolving after stop is closed on the page', async (t) => {
  const { camera, video, frames, workers } = fixture(t)
  await startTracking(camera, workers)
  const capture = Promise.withResolvers()
  globalThis.createImageBitmap = () => capture.promise
  video.present(performance.now(), 0, 1)
  camera.dispose()
  const bitmap = { close: t.mock.fn() }
  capture.resolve(bitmap)
  await setImmediate()
  assert.equal(bitmap.close.mock.callCount(), 1)
  assert.equal(workers[0].requests.length, 1)
  assert.deepEqual(frames, [])
})

test('camera ended releases resources and reports a retryable error', async (t) => {
  const { camera, track, workers } = fixture(t)
  await startTracking(camera, workers)
  track.dispatchEvent(new Event('ended'))
  assert.equal(camera.status.phase, 'error')
  assert.match(camera.status.message, /disconnected/)
  assert.equal(workers[0].terminated, true)
  assert.equal(track.stops, 1)
})
