# Milky Way photography

**ESO/S. Brunier** photographed the all-sky panorama used in Interactive Cosmos. The image is [The Milky Way panorama (eso0932a)](https://www.eso.org/public/images/eso0932a/), published by the European Southern Observatory on September 14, 2009. We downloaded ESO’s [6000 × 3000 large JPEG](https://cdn.eso.org/images/large/eso0932a.jpg) on December 16, 2026.

ESO links this image to its [usage terms](https://www.eso.org/public/outreach/copyright/), including credit and modification disclosures. The publicly distributed image carries the [Creative Commons Attribution 4.0 International license](https://creativecommons.org/licenses/by/4.0/). ESO reserves the unpublished 800-megapixel original.

The bundled copy is resized to 4096 × 2048 and recompressed with metadata removed. The renderer adjusts the orientation and brightness and overlays simulated stars and effects. The original attribution also appears in the settings panel.

To recreate the asset from the repository root with ImageMagick installed, run

```sh
curl -fsSL https://cdn.eso.org/images/large/eso0932a.jpg -o /tmp/cosmos-original.jpg
magick /tmp/cosmos-original.jpg -resize 4096x2048 -strip -sampling-factor 4:4:4 -quality 90 public/assets/milky-way.jpg
```

Bundled file SHA-256 is `0ca7547cdc6c9b3d616da1970659232da70dc62a2dcafcb7c921fd15ade095b9`.

## Dark dust

Dark dust is a modified version of the bundled ESO/S. Brunier image. A 5 × 5 median filter suppresses small bright points while retaining dark dust lanes. A Gaussian blur with a 0.6-pixel standard deviation softens residual speckling. The renderer uses a lower exposure, a slightly cooler balance, and a deeper black point for this variant.

```sh
magick public/assets/milky-way.jpg \
  -statistic Median 5x5 -virtual-pixel HorizontalTileEdge -blur 0x0.6 \
  -strip -sampling-factor 4:4:4 -quality 89 public/assets/milky-way-dark-dust.jpg
```

Bundled Dark dust file SHA-256 is `2184ac519b0d742486ea0b6fbcd982c53dd1b005b206411b76f371cb6e41a62c`.

## MediaPipe hand tracking

Google MediaPipe provides the Gesture Recognizer model (float16, version 1) and Tasks Vision SDK. The bundle contains a hand detector, a hand landmark model, and gesture classifiers. The model is distributed under Apache 2.0, and its original bytes are bundled in `public/assets/mediapipe/gesture_recognizer.task`. [Google's pinned download](https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task), [Gesture Recognizer documentation](https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer?tab=Web), [model license and matching checksum](https://huggingface.co/litert-community/MediaPipe-GestureRecognizer).

`@mediapipe/tasks-vision` 1.4.0 is pinned in `package.json` and locked with its npm registry integrity hash. Vite serves the SDK's unmodified module loader and WASM from the installed package in development and includes them with the SDK's Apache 2.0 `LICENSE` and `NOTICE` in production builds. The worker's fetch policy allows GET requests for the local model and WASM only, with redirects disabled. The SDK's performance and utilization logging transport is blocked by that policy. [SDK source and license](https://github.com/google-ai-edge/mediapipe), [versioned npm package](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/1.4.0).

| File | SHA-256 |
| --- | --- |
| `gesture_recognizer.task` | `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482` |
| `vision_wasm_module_internal.js` | `046d9379701c7dfe637daa64abfa9a7202b5600ce1ea59a8fed86a57bb7a35e7` |
| `vision_wasm_module_internal.wasm` | `14066d89e6339d0a5957754adb33f95e2e8b68a1276183d77dc7125e360cf48f` |
