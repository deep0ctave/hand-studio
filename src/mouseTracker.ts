import type { Landmark, RawHand, Tracker } from './tracker';

/**
 * Mouse-driven fake hand so the playground works (and can be tested) without a webcam.
 * Move the mouse to move the hand, hold the left button to pinch, wheel to move it closer/farther.
 */

// Open hand template (MediaPipe 21-point layout), in units of "palm length", wrist at origin, y up.
const TEMPLATE: [number, number][] = [
  [0, 0],
  [-0.45, 0.25], [-0.8, 0.5], [-1.05, 0.75], [-1.25, 0.95], // thumb
  [-0.38, 1.0], [-0.42, 1.55], [-0.44, 1.95], [-0.45, 2.3], // index
  [-0.1, 1.05], [-0.1, 1.65], [-0.1, 2.1], [-0.1, 2.5], // middle
  [0.2, 1.0], [0.24, 1.5], [0.26, 1.9], [0.28, 2.2], // ring
  [0.45, 0.9], [0.52, 1.3], [0.56, 1.6], [0.6, 1.85], // pinky
];

export function createMouseTracker(target: HTMLElement, aspect: () => number): Tracker {
  let mx = 0.5;
  let my = 0.55;
  let down = false;
  let scale = 0.18; // palm length (wrist -> middle MCP) in normalized image height
  let pinch = 0;

  // The mouse drives the pinch point (midpoint of thumb and index tips), like a cursor.
  const ANCHOR = { x: (TEMPLATE[4][0] + TEMPLATE[8][0]) / 2, y: (TEMPLATE[4][1] + TEMPLATE[8][1]) / 2 };

  window.addEventListener('pointermove', (e) => {
    const r = target.getBoundingClientRect();
    mx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    my = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  });
  target.addEventListener('pointerdown', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('button')) down = true;
  });
  window.addEventListener('pointerup', () => (down = false));
  target.addEventListener(
    'wheel',
    (e) => {
      scale = Math.min(0.3, Math.max(0.04, scale * (e.deltaY < 0 ? 1.06 : 0.94)));
      e.preventDefault();
    },
    { passive: false },
  );

  return {
    delegate: 'CPU',
    detect() {
      pinch += ((down ? 1 : 0) - pinch) * 0.35;
      const a = aspect();
      // Template is wrist-at-origin; shift so the mouse sits at the pinch point.
      const lm: Landmark[] = TEMPLATE.map(([tx, ty]) => ({
        x: 1 - (mx + ((tx - ANCHOR.x) * scale) / a), // raw frames are unmirrored; the stage mirrors them back
        y: my - (ty - ANCHOR.y) * scale,
        z: 0,
      }));
      const mid = {
        x: (lm[4].x + lm[8].x) / 2,
        y: (lm[4].y + lm[8].y) / 2,
      };
      // Pinch: bring the thumb tip to the index tip.
      for (const [i, w] of [[4, 1], [3, 0.7], [8, 1], [7, 0.4]] as const) {
        lm[i].x += (mid.x - lm[i].x) * pinch * w;
        lm[i].y += (mid.y - lm[i].y) * pinch * w;
      }
      const hand: RawHand = { label: 'Right', score: 1, lm };
      return [hand];
    },
  };
}
