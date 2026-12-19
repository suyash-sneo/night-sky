# Interactive Cosmos

Interactive Cosmos is a fullscreen night sky for a browser and an existing HDMI projector. It combines real Milky Way photography with simulated stars. Use the mouse or an optional webcam to move the stars and paint effects. Every page load starts in Mouse mode with the webcam off.

Previews show the [resting night sky](docs/night-sky.jpg) and [interactive effects](docs/interaction-preview.jpg). Milky Way photography by **ESO/S. Brunier**.

## Run locally

Use Node.js 22.18 or newer in the 22.x series, or Node.js 24 or newer. From the repository root, run

```sh
npm ci
npm run dev
```

Open the local address Vite prints, normally `http://localhost:5173`, in Chrome with graphics acceleration and WebGL 2 enabled. Camera access requires localhost, a loopback address such as `127.0.0.1`, or HTTPS. The model is bundled with the repository. Vite serves the WebAssembly files from the pinned npm package and copies them into the production build. No separate model download or internet connection is needed after installation.

To create and serve the production build, run

```sh
npm run build
npm run preview
```

## Try Camera Gestures

Select **Camera Gestures**, click **Start Camera** and allow video access. Check that the preview follows your hand. Click **Enable effects (G)** or press **G**. Start with relaxed fingers inside the marked area, then try one gesture at a time.

| Gesture | What happens | How to finish |
| --- | --- | --- |
| Close your fist and hold briefly | Gravity gathers nearby stars around your palm. Move the fist to move the cluster. | Relax your hand. |
| Spread your fingers and hold your palm toward the camera | Repulsion pushes nearby stars away. Move slowly to sweep across the sky. | Relax your fingers. |
| Touch your thumb and index fingertips | Nebula paints clouds along the path of your fingertips. | Separate the fingertips. |
| Show an open palm, then sweep quickly in one direction | A single meteor launches along the swipe. Try a horizontal or diagonal motion. | Slow down before the next swipe. |

Try a fist with one hand and a pinch with the other. Each hand controls its own effect. You can also make two gravity centers or [paint two clouds at once](docs/camera-gestures.png). Start two pinches, then bring them closer or move them apart to change the size of the new wisps. Release either pinch to return the other brush to normal size.

The open palm is an active gesture. Keep your fingers relaxed or move your hands out of the box for an undisturbed sky. **G** disables interaction while keeping the preview available. **C** stops capture. **H** hides the entire panel and cursor, and **F** toggles fullscreen.

After a real loss of tracking (more than about 220 ms), a cancel or a disarm, the pose you were holding is blocked so it cannot replay at a stale position. Relax your hand briefly, or simply keep holding the gesture steadily for about half a second and it re-arms as a fresh gesture. A single missed camera frame no longer interrupts a hold. If a gesture stops after switching windows, enable effects again. Check the status beside the hand in the panel. The percentage describes the model's pose prediction. It does not measure whether your hand is being tracked accurately. Pinch and swipe are inferred from the fingertip gap and palm motion, respectively.

Use **Mouse** or **Camera Manual** to choose a specific effect with **1–4**. Camera Gestures ignores these keys. Switching between the camera modes keeps the same stream and turns effects off until you enable them again.

## Try Camera Manual

The [Camera Manual preview](docs/camera-manual.png) and [Camera Gestures preview](docs/camera-gestures.png) show Nebula responding to a simulated camera. The previews use scaled and mirrored copies of [OK Sign](https://commons.wikimedia.org/wiki/File:OK_Sign.jpg) by Steven H. Keys and [Keys Photography](http://www.keysphotography.com), with hand landmarks overlaid, under [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/). Milky Way photography by ESO/S. Brunier.

1. In ordinary indoor light, face the open laptop and select **Camera Manual**. Click **Start Camera** and allow video access in Chrome. The app requests no microphone access.
2. Move an open hand left, right, up and down in **Live preview**. The marked rectangle maps to the whole sky. Adjust the rectangle for a comfortable reach. **Mirror X** is on by default, so your hand moves like a reflection. Use **Invert Y** for an upside-down vertical axis.
3. Click **Enable effects (G)** or press **G**. While the panel says **Preview only**, the camera tracks your hand and the sky stays calm.
4. Try **Nebula** first with **4**. Separate your thumb and index finger until the panel says **Ready**. Bring their tips together, hold briefly and move your hand to paint a cloud. Separate your fingers to release. With two hands in view, only one controls the selected effect.
5. Press **G** to disable effects, or **C** to stop the camera. Switching to **Mouse** can leave capture running. Use **Stop Camera** before leaving the app idle or going to sleep.

Video and landmarks stay in memory on this device. The app saves only sky preferences and the interaction area and orientation. The camera and arm state always start off. See [model and runtime provenance](assets/ATTRIBUTION.md#mediapipe-hand-tracking) for asset sources, checksums and the worker's network restrictions.

### Camera troubleshooting

- **The preview follows my hand but nothing happens**. Click **Enable effects (G)** if you see **Preview only**. Switching windows, pausing and resetting turn effects off. Once enabled, relax your fingers in the marked rectangle before trying another gesture. If hands overlap and the tracker loses their identities, separate them and relax both hands in view.
- **The panel keeps saying "Relax or hold"**. That hand lost tracking or was canceled while holding a pose. Relax your fingers for a moment, or keep holding the same pose steadily for about half a second. Open **Diagnostics** to see the reason line for each hand.
- **"Hand lost" while the hand is clearly in the preview**. Open **Diagnostics**. If the skeleton is missing in the preview and **Detection** counts `none`, the model did not detect the hand (often an edge-on palm, motion blur or low light). If the hand line says `out of ROI`, move it inside the dashed box. `ambiguous track` means two hands overlapped. `stale` or `lost` with a low **Inference rate** means frames are arriving late; close other GPU-heavy apps or screen recorders.
- **Meteor won't launch**. In Camera Gestures, hold an open palm still for a moment, then sweep quickly across about 15% of the box. A blurred mid-swipe frame no longer cancels the swipe. The diagnostics hand line shows the swipe displacement and speed against the thresholds below it. In Camera Manual, select Meteor and pinch. Release and pinch again to launch another.
- **Permission denied**. In Chrome, open site settings beside the address bar and allow Camera for the exact address you opened. In macOS, open System Settings → Privacy & Security → Camera and enable Chrome. Reopen Chrome if prompted and retry.
- **Wrong camera or camera busy**. Select the built-in FaceTime camera in Chrome's camera settings, close other apps using it and try again. Chrome may withhold device names until permission is granted.
- **Tracking lost or jittery**. Face a soft light, keep your wrist and fingertips visible and separate overlapping hands. A smaller interaction area requires less reach but magnifies small movements. The RGB camera needs light and may struggle in a dark bedroom.
- **Tracking files unavailable**. Run `npm ci` and restart Vite. For a deployed production build, serve the entire `dist` directory, including `assets/mediapipe`. A camera error leaves the mouse available.

## Controls

The settings panel has live sliders for travel speed, star density, star size, sky brightness, Milky Way intensity, and twinkling. Lower **Star size** for finer points or raise it for a mix with more large stars. At zero travel speed the camera stays still. At zero twinkling the stars hold their brightness. Use **Background** to choose **Dark dust**, the default with fewer photographed points and a dimmer Milky Way, or **Original** for the brighter ESO photo. The Milky Way slider adjusts either background. The app saves the background, sliders, and selected effect in local storage where available.

The **Effects** section tunes every input mode at once without changing gesture thresholds: **Effect intensity** (visibility and force strength), **Effect radius** (vortex, shockwave and brush size; 50% means a gravity radius of 27% and a repulsion radius of 30% of the shorter screen side, and a nebula brush of 12%), and **Trail persistence** (nebula lifetime from 2 to 5 s, plus slightly longer tracers and meteors). **Idle meteors** adds a rare autonomous meteor every 14–38 s. It is off by default and should stay off during gesture trials so automatic meteors are never mistaken for recognized swipes. **Defaults** restores these four values; **Reset** restores everything and never enables the camera or effects.

| Action | Input |
| --- | --- |
| Gravity | Select Gravity or press **1**, then hold and drag the left mouse button. A small spiral vortex forms; nearby stars orbit and cluster around a bright core and drift back over ~1.5 s after release. |
| Repulsion | Select Repulsion or press **2**, then hold and drag. A soft blue wavefront expands once and the stars clear out of the area while you hold. |
| Meteor | Select Meteor or press **3**, then click for one meteor or drag for a limited stream. The meteor follows the direction you were moving. |
| Nebula | Select Nebula or press **4**, then hold and drag to paint layered violet and blue gas with embedded sparks. Fresh gas is brightest; older gas drifts and fades. |
| Start or stop capture | **C** starts the selected camera mode or stops the current stream. From Mouse it starts Camera Manual. Starting the camera leaves effects disarmed. |
| Enable or disable effects | **G** in either camera mode toggles interaction while tracking. Relax your hand before beginning another gesture. |
| Change travel speed | Scroll over the sky or use the Travel speed slider. |
| Pause or resume | Click Pause/Resume or press **Space**. The view, twinkling, and effects freeze while paused. Settings still respond. |
| Hide or show settings | Click the eye button to hide, or press **H** to toggle. The cursor also hides. |
| Enter or exit fullscreen | Click Full screen or press **F**. **Escape** exits browser fullscreen. |
| Restore defaults | Click Reset or press **R**. This resumes playback, restores the default viewpoint, star field and hand mapping, disarms interaction and clears effects. |

Shortcuts leave a focused control’s normal keyboard behavior intact. Tab out of the controls or click the sky to use shortcuts again. Mouse effects start in the sky, release smoothly, and cancel when the window loses focus.

## Projection check

Connect the projector by HDMI and configure it as an extended Mac display. Keep the laptop open with its camera facing you. Move the browser window to the projector display, hide the controls with **H**, then enter fullscreen with **F**. Check dark areas, star clarity, and all four effects from the intended viewing distance. **H** restores the panel, and **Escape** exits fullscreen. If the site fullscreen action is blocked, use the browser’s fullscreen command. The HDMI projector was unavailable for this implementation check. The camera rectangle only maps hand motion to the viewport. Apparent black levels, coverage and projected geometry depend on the projector and room.

## How the scene works

- An ESO all-sky photograph wraps around a camera-centered sphere. The settings panel reports an image load failure and the generated stars remain visible. The bundled asset, license, and exact regeneration command are documented in [assets/ATTRIBUTION.md](assets/ATTRIBUTION.md).
- Up to 7,400 generated points share one geometry. Depth-dependent size, muted star colors, and per-star twinkling create the baseline. Each star varies at its own pace and phase, with brighter peaks to make the twinkle visible at the default setting. The camera drifts laterally while traveling forward. Stars fade near the ends of their depth range and hold fixed lateral anchors between recycles. The default seed is `starSeed` in `src/config/settings.ts`. Change that constant and reload to use a different seeded sky. For tests or custom engine entry points, `Stars.reset(seed)` takes an explicit integer.
- Star offsets are kept in bounded arrays. Gravity applies a softened inward pull (zero at the core, so stars orbit instead of collapsing into one pixel) plus a bounded swirl; repulsion applies a smooth radial push. Inside an active field the baseline spring is partly relieved. Outside it, a critically damped spring returns each star toward its *current* baseline in about 1.5 s with no overshoot. Displaced stars glow slightly brighter so motion reads at a distance.
- `src/effects/phenomena.ts` is the single renderer for all effects, whatever the input. Each source becomes a field with a smooth envelope (about 0.25 s attack, 0.16 s release for forces), and bounded pools hold meteors (12), shockwaves (10), nebula puffs (620) and sparks/tracers (1,150) in one instanced draw. Deliberate meteors and nebula puffs recycle their oldest particle when a pool is full; decorative tracers are dropped instead. The effects leave the panoramic photo unchanged.
- `src/scene/dust.ts` adds 150 very faint, slowly drifting motes in the near field. A slow time-based camera glide (independent of travel speed) gives near stars and dust gentle parallax against the distant photograph.
- `src/config/effects.ts` documents every visual tuning value in one place.
- The mouse adapter confines pointer presses to the canvas and reports position, velocity, active state, and a latched press flag. Coordinates run from 0 to 1 with the origin at the viewport’s upper-left and positive Y downward. A tap between frames survives for one sample. The renderer converts the normalized position into a perspective ray and intersects it with the star or effect depth plane. The selected effect remains an environment setting independent of the input provider.

The default controls use 15% travel speed, 65% star density, 50% star size, 75% brightness, 60% Milky Way intensity, and 20% twinkling. The drawing buffer caps device pixel ratio at 1.5 and total pixels near 2.5 million to limit GPU work on high-resolution displays. Dark dust uses a locally filtered version of the same ESO panorama. It suppresses small bright points from the photograph while retaining the Milky Way’s dust lanes.

### How hand tracking works

- `src/perception/camera-source.ts` owns one video stream. It prefers 640 × 480 at 30 fps and uses the actual frame dimensions. It skips frames while inference is busy. Stopping closes the tracks, detaches the video and terminates the worker, including during startup.
- `hand-detector.ts` and `detector.worker.ts` run a single MediaPipe Gesture Recognizer in VIDEO mode for up to two hands. The detector runs separately from the Three.js animation loop. The app processes landmark positions in 2D.
- `hand-tracker.ts` associates hands by palm proximity and motion, using reliable handedness as a secondary cue. It smooths each palm and thumb–index midpoint separately. `coordinate-mapper.ts` applies orientation once and maps a rectangle covering the central 80% of each axis onto the full viewport. The camera preview uses the same transform. Stable IDs last only within a session.
- `src/input/camera-provider.ts` uses the first eligible hand until tracking is lost. Gravity and Repulsion follow the palm. Meteor and Nebula follow the fingertip midpoint. The `manualPinch` thresholds compare the thumb–index gap with wrist-to-middle-knuckle length in image space. A ratio of 0.40 or above opens the fingers. A ratio of 0.25 or below for 80 ms starts a pinch. A closed-fist score of at least 0.60 vetoes activation. A hold continues, frozen in place, for up to 150 ms of missing evidence. At 220 ms the input is canceled and a fresh gesture is required. Track identities are retained for 500 ms so a returning hand keeps its label, but it is still treated as reacquired. Release and pinch again after loss, switching effects or editing controls.
- `src/input/input-router.ts` passes samples from one provider into the existing effect engine. In Camera Manual with Meteor selected, a stationary pinch launches a single meteor. To prevent fingertip jitter from launching another, the manual provider requires at least 0.025 viewport units of movement at a speed of at least 0.08 viewport units per second for follow-up samples. The existing meteor cooldown still applies. Pause, reset and focus loss disable camera effects. Focus loss and switching tabs suspend inference but may leave the camera indicator on. Use **Stop Camera** to release the device.
- `src/ui/camera-controls.ts` and `tracking-preview.ts` handle setup, overlays and diagnostics. At 30 fps the camera can produce more frames than the detector can consume. A skipped frame is preferable to a growing delay. Processing time starts at the browser's video callback, so it excludes sensor and display delays.

### Automatic gesture tuning

`src/config/gestures.ts` holds the thresholds. The values are starting points for an indoor webcam. Model scores vary with lighting, orientation and distance.

| Setting | Default | Purpose |
| --- | --- | --- |
| Static pose entry and release | 170 ms and 85 ms | Require a deliberate pose and tolerate a brief confidence dip. |
| Fist and open-palm entry | 0.70 | Use the model's pose score. For an open palm, scores down to 0.55 also qualify when at least three fingers appear extended. |
| Pinch | 0.25 to enter, 0.40 to release, 100 ms dwell | Use the same size-normalized fingertip gap as manual input. A probable fist takes precedence over touching fingertips. |
| Swipe | 150–350 ms, at least 15% displacement and 1 viewport unit/s | Measure the open palm's path in mapped coordinates. A straight swipe must cover at least 80% of its path length as net displacement. |
| Swipe recovery | 600 ms | Let the palm settle or relax before swiping again. |
| Swipe continuation | 2 rapid steps; Open_Palm ≥ 0.30 or 2 extended fingers | A swipe must start from a settled, confident open palm, but motion-blurred frames may continue it. Two rapid steps still reject a one-frame position spike. |
| Dropout grace and loss | 150 ms and 220 ms | Brief misses keep a hold; sustained loss cancels and needs a fresh gesture. Nothing is emitted from frames older than the grace period. |
| Re-entry | relax 85 ms, or a steady 400 ms re-hold | After real loss, cancel or disarm, the previously held pose is blocked until the hand relaxes or deliberately keeps holding it. The normal pose dwell then follows. |
| Two-pinch brush size | 75–140% | Scale new wisps relative to the initial separation, with 100 ms smoothing. Start measuring once the pinches are at least 0.06 viewport units apart. |

`src/perception/gesture-pose.ts` interprets a single observation. `gesture-swipe.ts` checks the short motion history and `gesture-recognizer.ts` handles holds, releases and one-shot events. Each hand can have one pending meteor. It is consumed once and expires after 150 ms. Both camera modes use `src/input/frame-timing.ts` to reject older frames and measure input delay.

`src/input/gesture-provider.ts` matches up to two hands by their temporary tracking IDs. Its samples carry an effect and optional brush scale alongside normalized position and velocity. Camera images and landmarks stay outside the scene code. Each hand has an independent emission timer. Gravity and Repulsion act on the same star positions before each simulation step, with their combined intensity capped at 1.6. Both hands share the renderer's bounded pools. A deliberate meteor can replace the oldest meteor if its pool is full.

## Verification

```sh
npm test
npm run typecheck
npm run build
```

The automated tests use simulated camera sessions and timestamped landmarks. They cover start and stop races, permission and model failure, frame scheduling, hand association, crossing, brief occlusion, calibration, velocity bounds, mouse input, settings, recovery, seeded stars and particle limits. They never require webcam access. Vite reports a size advisory for the main bundle. MediaPipe loads separately on camera startup.

## Phase 3.5 refinement

Phase 3.5 refines the existing app; it adds no new gestures, models, hardware or services. Baseline observations come from the December 19 screen recording; after-change results come from automated tests and from mouse input in Chrome on the development MacBook (Apple M3 Pro). No live webcam trials or projector checks were run for this phase (see **Not yet tested** below).

### What changed and why

- **"Relax your hand first" loop (observed for ~12 s at 0:17–0:29 in the recording).** The recognizer interrupted a hold whenever 130 ms passed without an observation, and the tracker marked a hand as *reacquired* after a 110 ms gap. At ~7–15 inference frames per second (likely while screen recording), a single late frame did both, and each interrupt added a "must release" block. Because an open palm is both the natural relaxed hand and the repulsion pose, a hand could stay blocked indefinitely. *Fix:* time-based grace (150 ms) and loss (220 ms) thresholds, reacquisition only after real loss, and a block that also lifts after a deliberate 400 ms re-hold. A regression test reproduces the original failure at ~7 fps and fails on the previous code.
- **"Hand lost" while the hand is visible (0:20, 0:27).** In the sampled frame no skeleton is drawn, so the detector itself missed the hand (an edge-on palm). This is a detection limit, not a bug in the state machine. It is now distinguishable in Diagnostics, and its consequence is smaller: short misses no longer reset holds.
- **Meteor not demonstrated.** Swipes required every frame to be a confident Open_Palm; motion blur during a fast swipe often lowers that label, which cleared the trajectory. Swipes now start from a settled confident palm and tolerate weaker open-hand frames. Stationary palms still never launch (tested over 3 s with jitter).
- **Weak effects.** All four effects were rebuilt in the shared renderer, using mouse input and the concept frames as a visual A/B. See the screenshots below.

### Before and after (mouse input, sky only, 1600 × 900)

| Effect | Before | After |
| --- | --- | --- |
| Gravity (held 1.8 s) | [before](docs/phase-3.5/before-gravity.jpg) | [after](docs/phase-3.5/after-gravity.jpg) |
| Repulsion (0.4 s after press) | [before](docs/phase-3.5/before-repulsion.jpg) | [after](docs/phase-3.5/after-repulsion-shock.jpg), [held 1.6 s](docs/phase-3.5/after-repulsion-held.jpg) |
| Nebula (1.2 s stroke) | [before](docs/phase-3.5/before-nebula.jpg) | [after](docs/phase-3.5/after-nebula.jpg) |
| Meteor | [before](docs/phase-3.5/before-meteor.jpg) | [after](docs/phase-3.5/after-meteor.jpg) |
| Idle | — | [after](docs/phase-3.5/after-idle.jpg) |

### Diagnostics

With a camera running, open **Diagnostics** in the panel. It is hidden with the rest of the panel by **H**, so nothing appears in projection mode. Values are aggregated in memory; no video, images or landmark trajectories are recorded or exported, and nothing is logged per frame.

- **Inference rate**, **Inference** and **Processing p50/p95**, **Input p50/p95** (frame age when consumed), **Render** (fps and frame-interval p50/p95).
- **Frames**: frames dropped while inference was busy, and stale frames rejected (out of order, older than the grace period or from before a cancel).
- **Detection**: frames with no hand, invalid landmark sets, detections that could not get a track, ambiguous associations and reacquisitions.
- **Meteor events**: swipes emitted, events consumed and meteors drawn. Emitted and consumed should always match; a one-shot is never consumed twice.
- One line per hand: track ID and handedness, observation age, ROI inclusion, raw model label and score, stabilized pose, pinch ratio, state (`neutral`, `candidate`, `active`, `releasing`, `swiping`, `cooldown`, `rearm-wait`, `ambiguous-pose`, `out-of-roi`, `invalid-landmarks`, `stale`, `lost`, `ambiguous-track`), the reason for the last transition, and live swipe displacement and speed. The current thresholds are listed below.

### Measured results

| Check | Result |
| --- | --- |
| Automated tests | 70 passing (60 before), including new regressions for low frame rate, short dropout vs. loss, re-entry, direct switching, motion-blurred swipes, stationary palms, consume-once counters, 30 s disarmed, two-hand force bounds, pause, stress and pool drain |
| Render, mouse input, headless Chrome on M3 Pro (Metal), 1600 × 900 | idle 59.9 fps (p50 16.7 ms, p95 16.7 ms); gravity held 59.9 fps (p95 16.7 ms); continuous nebula painting 59.9 fps (p95 16.7 ms) |
| Production build | passes |

### Not yet tested (please run)

The webcam, the projector and real fullscreen were **not** tested in this phase. The trial matrix from the brief should be run on the MacBook in the same lighting and posture as the recording: 10 attempts each of fist, palm, pinch and swipe; 10 hold/release cycles; 30 s neutral while armed; 30 s visible while disarmed (Idle meteors off); 5 brief occlusions and 5 ROI exits; 5 two-hand combinations; mode switches; a 3-minute fullscreen session; and the projector checklist. Record the Diagnostics numbers (inference rate, p50/p95, dropped and stale frames, Detection counters) before and after.

### Known limitations and trade-offs

- An open palm remains both the repulsion gesture and a common resting hand. Relax with slightly curled fingers, or move the hand out of the box, for a calm sky.
- A deliberate 400 ms re-hold re-arms a blocked pose. This trades a little protection against replay for no longer getting stuck; it still never replays a stale position.
- The ROI maps a 4:3 camera rectangle onto a wide viewport, so horizontal hand motion is magnified more than vertical.
- Additive effects on a bright Milky Way region look stronger than on black sky. Tune **Effect intensity** on the projector before raising sky brightness.
- Detector sensitivity (MediaPipe detection/presence thresholds) was left at the model defaults because it could not be measured live.

### Phase 3 checks

All 60 automated tests passed, including pose transitions, swipe cooldown, one-shot delivery, cancellation, hand replacement, simultaneous effects and brush scaling. Type checking and the production build passed.

In the final production preview, five-second samples at 1080p in Chrome 159.0.8154.108 measured 59.96 FPS with the camera off, 59.78 FPS tracking one simulated hand and 59.77 FPS tracking two. The app requested video only, loaded the model and WebAssembly locally, and stopped the simulated video tracks and worker on shutdown.

Browser checks ran the actual GPU detector on a simulated 640 × 480 stream in hardware-accelerated Chrome at 1920 × 1080 on the M3 Pro described below. They used [a fist](https://storage.googleapis.com/mediapipe-assets/fist.jpg), a crop from [two hands](https://storage.googleapis.com/mediapipe-assets/right_hands.jpg), [thumbs up](https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg) for a neutral pose and the OK Sign image credited above. Each hold followed the moving hand and released. Horizontal and diagonal one-hand swipes each launched one meteor in the mapped direction. The checks also covered switching modes without restarting capture, hidden controls, fullscreen, pause, reset, loss, denial and disconnect.

| Active effects | Duration | Render FPS | Inferences/s | Inference p50 / p95 (ms) | Video callback to result p50 / p95 (ms) | Skipped camera frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One hand, Nebula | 2 s | 59.43 | 29.47 | 11.7 / 16.8 | 13.0 / 19.1 | 2 |
| Two hands, Gravity and Nebula | 60 s | 59.98 | 18.23 | 42.6 / 45.9 | 45.0 / 48.6 | 724 |
| Two hands, separate latency check | 8 s | 59.86 | 28.99 | 17.7 / 24.0 | 18.8 / 26.1 | 11 |

During the minute with two hands, the detector reported both hands on all 1,094 processed frames. The app skipped camera frames while inference was busy. No render interval exceeded 33 ms. Separate checks covered matching and mixed effects, independent releases, expanding two brushes and simultaneous vertical swipes. Simulated changes to detection order preserved each hand's effect, and deliberately ambiguous overlapping landmarks canceled both.

Across 357 active one-hand observations, video callback to effect consumption took 18.5 ms at the median and 52.2 ms at p95. In the separate two-hand latency check, 234 observations measured 34.1 ms and 35.9 ms respectively. These timings exclude the deliberate hold interval, sensor exposure and display delay. Input stopped about 126 ms after the test hand disappeared. These repeatable image sequences cannot establish real-world gesture accuracy.

In some test sequences the detector missed a pinch with a cropped wrist when the photo changed abruptly. Showing both palms first improved detection. A short paired horizontal swipe near the edges missed a launch. A longer sweep with both palms centered launched one meteor per hand, with no repeats during cooldown. Keep wrists in view, allow a moment for both palms to register and leave room to complete the swipe inside the box.

### Phase 2 measurements

Tests used an Apple M3 Pro MacBook Pro (Mac15,6), macOS 26.6.2, hardware-accelerated headless Chrome 159.0.8154.59, 1920 × 1080 fullscreen, DPR 1, controls hidden. Before adding camera support, the current sky averaged 59.97 FPS over 25.6 seconds with 17 mouse drags. The tracking comparison below ran the production build at the mapping checkpoint for eight seconds per case. Chrome fed a simulated 640 × 480 stream at about 30 fps to the real float16 v1 MediaPipe model using the public [one-hand](https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg) and [two-hand](https://storage.googleapis.com/mediapipe-assets/right_hands.jpg) test images.

| Delegate | Hands | Render FPS | Inferences/s | Inference p50 / p95 (ms) | Video callback to result p50 / p95 (ms) | Skipped frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPU | 1 | 59.86 | 21.62 | 32.5 / 38.5 | 33.9 / 40.2 | 70 |
| GPU | 1 | 59.87 | 29.25 | 18.1 / 20.3 | 20.1 / 22.2 | 8 |
| CPU | 2 | 59.82 | 28.85 | 28.8 / 31.4 | 29.9 / 32.4 | 12 |
| GPU | 2 | 59.87 | 29.62 | 20.2 / 25.7 | 22.4 / 27.5 | 5 |

GPU tracking is the default because it produced results sooner while maintaining render cadence. Startup may take several seconds while shaders compile. If GPU tracking fails the app retries once on CPU. A separate 70-second production run at the capture checkpoint with two simulated hands on CPU measured 59.98 render FPS and 29.23 inferences/s. Browser request monitoring saw only local reads. Shutdown ended the simulated track and terminated the worker.

With Camera Manual integrated, a Chrome test moved and alternated the public thumb-up and OK Sign images. All four effects activated, moved and released. Across 268 active observations, video callback to first effect consumption measured 18.4 ms median and 52.7 ms p95, excluding the intentional pinch dwell. Input ended about 131 ms after replacing the hand with a blank image. A two-second active Nebula sample averaged 59.45 render FPS and 29.48 inferences/s. Browser checks also covered permission denial, unanswered prompts, model failures, disconnect, retry, stopping during initialization, editing controls, fullscreen, blur and switching to Mouse. These results measure the browser pipeline with simulated video. They cannot establish live gesture success rates, dim-room performance or camera-to-photon latency.

### Live checks

Manual pinch control was confirmed in a user test with the MacBook camera. Automatic gestures still need a physical camera test in ordinary indoor light. The HDMI projector check also remains open.

1. Start the camera and check that the preview shows the laptop's view. Verify left, right, top and bottom reach. Briefly show a second hand and cross hands, watching for jumps.
2. In Camera Gestures, check for zero effects during ordinary movement with **Preview only**. Press **G**, observe relaxed hands for a minute and count any unintended activations. Try ten repetitions of each gesture in the table above. Aim for eight successes per ten, counting a swipe only if it produces one meteor in the expected direction. In Camera Manual, check each selected effect with a pinch.
3. Try a fist and a pinch together, then two pinches. Spread them apart and release one at a time. Cross your hands and separate them again. If tracking is uncertain, effects should stop without jumping across the sky.
4. Hold a pinch, move the active point outside the rectangle or hide your hand for half a second, then return still pinching. The effect should stop and wait for release and a new pinch. Repeat after pausing or switching apps and explicitly rearm.
5. Hide controls and run fullscreen for several minutes. Check responsiveness and star clarity. Switch back to Mouse and confirm a drag works. Stop the camera and check that the indicator goes out when no other app or tab is using it.

### Phase 1 reference

For the original release, before Dark dust and the updated twinkling, an Apple M3 Pro MacBook Pro (Mac15,6, 18 GB) running hardware-accelerated headless Chrome 159.0.8154.59 ran for 180.8 seconds at a 1920 × 1080 drawing buffer and device pixel ratio 1, in DOM fullscreen with controls hidden. During 121 drags across the four effects, 10,848 measured animation-frame intervals averaged 60.00 FPS, with a 16.7 ms 95th percentile and zero intervals above 33.5 ms. The browser reported zero errors during the run. This measures requestAnimationFrame cadence in the test browser. The final tap-location correction followed the benchmark and left the rendering code unchanged.

For a reproducible performance check, run the production preview in an accelerated browser, set the viewport to 1920 × 1080, and open the browser’s FPS meter or Performance panel. Leave the sky at defaults for a minute, then spend several minutes cycling through all four effects while checking frame rate and console messages. Record browser version, hardware, viewport dimensions, and device pixel ratio so the result can be compared on the projector’s display.
