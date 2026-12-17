# Hand Studio

Realtime webcam hand tracking for a browser-based physics and creative playground.
Processing runs client-side: no backend, and the app does not upload your video.

- **Tracking:** [MediaPipe HandLandmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) (WASM + WebGL), 2 hands, 21 landmarks each
- **Physics:** [Rapier](https://rapier.rs) (WASM), with sampled kinematic colliders along the fingers and palm
- **Rendering:** [Three.js](https://threejs.org), with a stylized low-poly hand overlay
- **Build:** Vite + TypeScript, static output (deploys to GitHub Pages)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

Click **Start camera**. No webcam? Click **Try with mouse** (or open `/?mouse`): the mouse drives a virtual
hand. Move to push, hold the button to pinch, and use the wheel to move it closer or farther.

## Controls

| Gesture / key | Action |
| --- | --- |
| Move a hand through boxes | Push them (hand colliders are kinematic) |
| **Pinch** thumb + any fingertip near a box | Grab it, carry it, and release while moving to throw |
| Pinch over a button | Press it (the index fingertip hovers; the pinch midpoint clicks) |
| `S` / `R` / `C` / `V` | Spawn box / reset / calibrate depth / toggle video |

Select an activity using the buttons:

- **Boxes:** push, grab and throw.
- **Clay:** touch to press the surface in; pinch while touching to pull it outward.
- **Pottery:** touch near either side of the spinning pot and move inward or outward to shape that height.
- **Fluid:** sweep fingers through the particles to stir and splash them.

Reset restores the current activity. Clay and pottery are simplified mesh deformations, and fluid is a
stylized 2D particle simulation, not a realistic material or fluid solver.

## How it works

1. **Detect:** MediaPipe returns normalized landmarks per frame. Each is smoothed with a
   [One Euro filter](https://gery.casiez.net/1euro/) (steady when still, responsive when fast).
2. **Depth:** a webcam has no real depth, so each hand's z is estimated from its apparent size
   (wrist to middle knuckle). Larger on screen means closer. Per-joint relative depth comes from MediaPipe's z.
   Landmarks are un-projected through the same camera used to render, so the 3D hand always stays
   pixel-aligned with the video whatever z is.
3. **Physics:** the smoothed joints drive kinematic Rapier bodies. Rapier derives their velocity, so fast
   swipes hit harder.
4. **Pinch:** the thumb-to-nearest-fingertip distance relative to hand size, with hysteresis
   (on < 0.30, off > 0.50). The selected finger stays locked until release.
   A grabbed box is steered toward the pinch point by velocity, so it keeps its momentum when released.
   While held it ignores collisions with both hands.

Hand contact is an approximation, not full surface collision: boxes use sampled spheres along the
tracked hand, while the creative modes react to landmarks in an approximate interaction plane.
Depth estimates can drift or become inaccurate, particularly when hands overlap or turn sideways.

### Tuning

- **Depth feels off?** Hold your hand where you want the interaction plane to be (roughly the depth of the
  boxes) and press **C**. This sets the reference hand size.
- Pinch thresholds, collider sizes and filter parameters are constants at the top of
  [`src/hands.ts`](src/hands.ts).
- Hand tracking quality depends on lighting. Keep your hands in frame and about 0.5–1.5 m from the camera.

## Project layout

```
src/
  main.ts          app wiring, UI, render loop
  tracker.ts       MediaPipe HandLandmarker wrapper
  mouseTracker.ts  mouse-driven fake hand (no-webcam fallback and test harness)
  hands.ts         filtering, depth, hand mesh, pinch logic, UI hover/click
  physics.ts       Rapier world, boxes, hand colliders, grab/throw
  playground.ts    clay, pottery and particle playgrounds
  stage.ts         Three.js scene and image-to-world projection
  oneEuro.ts       One Euro filter
```

## Deploy to GitHub Pages

The included workflow ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) can build and publish
the app manually. It does not deploy on push. Before using it, check your repository visibility and GitHub
plan: GitHub Pages from a private repository requires an eligible plan, and a published Pages site may be
public even when its source repository is private. To deploy deliberately, go to **Settings → Pages →
Source: GitHub Actions**, then run the workflow from the **Actions** tab. Camera access requires `https://`
or `localhost`.

## Notes

- The hand-tracking WASM runtime and model are fetched at runtime from jsDelivr and Google Storage.
- Possible next step: a "high-fidelity" mode that streams frames to a local
  [WiLoR](https://github.com/rolpotamias/WiLoR) backend and renders a true MANO hand mesh. That needs a GPU
  and the MANO model files (non-commercial license), so it isn't part of the static demo.

## Credits

MediaPipe (Apache-2.0), Rapier (Apache-2.0), Three.js (MIT). Code in this repo is MIT licensed.
