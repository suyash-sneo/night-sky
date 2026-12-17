# Interactive Cosmos

Interactive Cosmos is a fullscreen night sky for a browser and an existing HDMI projector. It combines real Milky Way photography with simulated stars and mouse-driven effects. The photo is the same for every viewer, and the generated stars have simulated positions.

Previews show the [resting night sky](docs/night-sky.jpg) and [interactive effects](docs/interaction-preview.jpg). Milky Way photography by **ESO/S. Brunier**.

## Run locally

Use Node.js 22.18 or newer in the 22.x series, or Node.js 24 or newer. From the repository root, run

```sh
npm ci
npm run dev
```

Open the local address Vite prints, normally `http://localhost:5173`. The browser needs WebGL 2 with graphics acceleration enabled. The app runs locally with its bundled image and dependencies.

To create and serve the production build, run

```sh
npm run build
npm run preview
```

## Controls

The settings panel has live sliders for travel speed, star density, star size, sky brightness, Milky Way intensity, and twinkling. Lower **Star size** for finer points or raise it for a mix with more large stars. At zero travel speed the camera stays still. At zero twinkling the stars hold their brightness. Use **Background** to choose **Dark dust**, the default with fewer photographed points and a dimmer Milky Way, or **Original** for the brighter ESO photo. The Milky Way slider adjusts either background. The app saves the background, sliders, and selected effect in local storage where available.

| Action | Input |
| --- | --- |
| Gravity | Select Gravity or press **1**, then hold and drag the left mouse button. Nearby stars pull inward and swirl. |
| Repulsion | Select Repulsion or press **2**, then hold and drag. A ripple pushes nearby stars outward. |
| Meteor | Select Meteor or press **3**, then click for one meteor or drag for a limited stream. |
| Nebula | Select Nebula or press **4**, then hold and drag to paint wisps that dissipate. |
| Change travel speed | Scroll over the sky or use the Travel speed slider. |
| Pause or resume | Click Pause/Resume or press **Space**. The view, twinkling, and effects freeze while paused. Settings still respond. |
| Hide or show settings | Click the eye button to hide, or press **H** to toggle. The cursor also hides. |
| Enter or exit fullscreen | Click Full screen or press **F**. **Escape** exits browser fullscreen. |
| Restore defaults | Click Reset or press **R**. This also resumes playback, resets the camera and generated stars, and clears active effects. |

Shortcuts leave a focused control’s normal keyboard behavior intact. Tab out of the controls or click the sky to use shortcuts again. Mouse effects start in the sky, release smoothly, and cancel when the window loses focus.

## Projection check

Connect the projector by HDMI and configure it as an extended Mac display. Move the browser window to that display, hide the controls with **H**, then enter fullscreen with **F**. Check dark areas, star clarity, and all four effects from the intended viewing distance. **H** restores the panel, and **Escape** exits fullscreen. If the site fullscreen action is blocked, use the browser’s fullscreen command. The HDMI projector was unavailable for this implementation check. Apparent black levels and usable coverage depend on the projector and room.

## How the scene works

- An ESO all-sky photograph wraps around a camera-centered sphere. The settings panel reports an image load failure and the generated stars remain visible. The bundled asset, license, and exact regeneration command are documented in [assets/ATTRIBUTION.md](assets/ATTRIBUTION.md).
- Up to 7,400 generated points share one geometry. Depth-dependent size, muted star colors, and per-star twinkling create the baseline. Each star varies at its own pace and phase, with brighter peaks to make the twinkle visible at the default setting. The camera drifts laterally while traveling forward. Stars fade near the ends of their depth range and hold fixed lateral anchors between recycles. The default seed is `starSeed` in `src/config/settings.ts`. Change that constant and reload to use a different seeded sky. For tests or custom engine entry points, `Stars.reset(seed)` takes an explicit integer.
- Star offsets are kept in bounded arrays, and spring damping restores their baseline positions. One 52-slot instanced batch draws the trails, clouds, and local glows. The effects leave the panoramic photo unchanged.
- The mouse adapter confines pointer presses to the canvas and reports position, velocity, active state, and a latched press flag. Coordinates run from 0 to 1 with the origin at the viewport’s upper-left and positive Y downward. A tap between frames survives for one sample. The renderer converts the normalized position into a perspective ray and intersects it with the star or effect depth plane. The selected effect remains an environment setting independent of the input provider.

The default controls use 15% travel speed, 65% star density, 50% star size, 75% brightness, 60% Milky Way intensity, and 20% twinkling. The drawing buffer caps device pixel ratio at 1.5 and total pixels near 2.5 million to limit GPU work on high-resolution displays. Dark dust uses a locally filtered version of the same ESO panorama. It suppresses small bright points from the photograph while retaining the Milky Way’s dust lanes.

## Verification

```sh
npm test
npm run typecheck
npm run build
```

Ten automated tests pass. They cover canvas-relative input, quick taps and cancellation, velocity limits, settings validation, background and star size persistence, resizing stars while paused, bounded forces and recovery, deterministic star reset, post-recycle travel, and particle pool expiry. Production compilation passes with Vite’s size advisory for the roughly 550 kB minified application bundle.

For the original release, before Dark dust and the updated twinkling, an Apple M3 Pro MacBook Pro (Mac15,6, 18 GB) running hardware-accelerated headless Chrome 159.0.8154.59 ran for 180.8 seconds at a 1920 × 1080 drawing buffer and device pixel ratio 1, in DOM fullscreen with controls hidden. During 121 drags across the four effects, 10,848 measured animation-frame intervals averaged 60.00 FPS, with a 16.7 ms 95th percentile and zero intervals above 33.5 ms. The browser reported zero errors during the run. This measures requestAnimationFrame cadence in the test browser. The final tap-location correction followed the benchmark and left the rendering code unchanged.

For a reproducible performance check, run the production preview in an accelerated browser, set the viewport to 1920 × 1080, and open the browser’s FPS meter or Performance panel. Leave the sky at defaults for a minute, then spend several minutes cycling through all four effects while checking frame rate and console messages. Record browser version, hardware, viewport dimensions, and device pixel ratio so the result can be compared on the projector’s display.
