import './style.css';
import { Hands, settings, type Cursor } from './hands';
import { createMouseTracker } from './mouseTracker';
import { Physics } from './physics';
import { Playground, type Mode } from './playground';
import { Stage } from './stage';
import { createTracker, type RawHand, type Tracker } from './tracker';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const stageEl = $('stage');
const video = $<HTMLVideoElement>('cam');
const statusEl = $('status');
const overlay = $('overlay');
const startBtn = $<HTMLButtonElement>('start');
const mouseBtn = $<HTMLButtonElement>('mouse');
const msg = $('msg');

const stage = new Stage(stageEl);
let physics: Physics;
let hands: Hands;
let tracker: Tracker;
let playground: Playground;
let usingCamera = false;
let mode: Mode = 'boxes';

let lastRaws: RawHand[] | null = null;
let lastFrame = performance.now();
let fps = 0;
let flash = '';
let flashUntil = 0;
const hovered = new Set<Element>();

function say(text: string): void {
  flash = text;
  flashUntil = performance.now() + 1800;
}

const actions: Record<string, () => void> = {
  spawn: () => {
    if (mode === 'boxes') physics.spawnBox();
  },
  reset: () => {
    if (mode === 'boxes') physics.reset();
    else playground.reset();
  },
  calibrate: () => {
    if (hands.calibrate()) say(`depth calibrated (ref ${settings.refPalm.toFixed(3)})`);
    else say('show a hand to calibrate');
  },
  video: () => stageEl.classList.toggle('no-video'),
};

const modeHints: Record<Mode, string> = {
  boxes: 'Push boxes · Pinch thumb to any finger to grab · Pinch buttons to switch activities',
  clay: 'Press the clay with your fingers · Pinch while touching to pull it outward',
  pottery: 'Touch the sides of the spinning pot and move inward or outward to shape it',
  fluid: 'Sweep your fingers through the particles to stir and splash them',
};

function setMode(next: Mode): void {
  mode = next;
  physics.clear();
  playground.setMode(next);
  if (next === 'boxes') physics.reset();
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    const active = button.dataset.mode === next;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $<HTMLButtonElement>('spawn').hidden = next !== 'boxes';
  $('hint').textContent = modeHints[next];
}

function elementAt(c: { x: number; y: number }): HTMLElement | null {
  const r = stageEl.getBoundingClientRect();
  const el = document.elementFromPoint(r.left + c.x * r.width, r.top + r.height * c.y);
  return el?.closest<HTMLElement>('.btn') ?? null;
}

function updateHover(): void {
  const now = new Set<Element>();
  for (const rig of hands.rigs.values()) {
    if (!rig.active) continue;
    const el = elementAt(rig.cursor.tip);
    if (el) now.add(el);
  }
  for (const el of hovered) if (!now.has(el)) el.classList.remove('hand-hover');
  for (const el of now) el.classList.add('hand-hover');
  hovered.clear();
  now.forEach((el) => hovered.add(el));
}

function frame(now: number): void {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  fps = fps ? fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05 : 60;

  const raws = tracker.detect(usingCamera ? video : null, now);
  const isNew = raws !== lastRaws;
  lastRaws = raws;

  hands.update(raws, isNew, now / 1000, dt);
  playground.update(
    Array.from(hands.rigs.values())
      .filter((rig) => rig.active)
      .map((rig) => ({ key: rig.key, joints: rig.joints, pinching: rig.pinching })),
    dt,
  );
  physics.step(dt);
  if (usingCamera) updateHover();
  stage.render();

  statusEl.textContent =
    now < flashUntil
      ? flash
      : `${fps.toFixed(0)} fps · ${hands.count} hand${hands.count === 1 ? '' : 's'} · ${tracker.delegate}${usingCamera ? '' : ' · mouse demo'}`;
  requestAnimationFrame(frame);
}

async function begin(useCamera: boolean): Promise<void> {
  startBtn.disabled = mouseBtn.disabled = true;
  try {
    usingCamera = useCamera;
    if (useCamera) {
      msg.textContent = 'Requesting camera…';
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      await video.play();
      stage.setAspect(video.videoWidth / video.videoHeight);
    } else {
      stageEl.classList.add('no-video');
    }

    msg.textContent = useCamera ? 'Loading hand-tracking model…' : 'Starting…';
    physics = await Physics.create(stage.scene, {
      halfW: stage.halfW(0),
      halfH: stage.halfH(0),
      halfD: 0.9,
    });
    hands = new Hands(stage, physics);
    playground = new Playground(stage.scene, physics.bounds.halfW, physics.floorY);
    hands.hooks.onPinchStart = (cursor: Cursor) => {
      if (!usingCamera) return false; // in mouse mode the real click already pressed the button
      const el = elementAt(cursor.pinch);
      el?.click();
      return el !== null;
    };
    tracker = useCamera ? await createTracker() : createMouseTracker(stageEl, () => stage.aspect);

    setMode('boxes');
    if (import.meta.env.DEV) Object.assign(window, { hs: { physics, hands, stage, playground } });
    overlay.classList.add('hidden');
    requestAnimationFrame((t) => {
      lastFrame = t;
      frame(t);
    });
  } catch (err) {
    console.error(err);
    const denied = err instanceof DOMException && err.name === 'NotAllowedError';
    msg.textContent = denied
      ? 'Camera permission was denied. Allow it in the address bar, or try the mouse demo.'
      : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
    startBtn.disabled = mouseBtn.disabled = false;
  }
}

$('toolbar').addEventListener('click', (e) => {
  const action = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
  if (action) actions[action]?.();
});

$('modes').addEventListener('click', (e) => {
  const next = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')?.dataset.mode;
  if (next === 'boxes' || next === 'clay' || next === 'pottery' || next === 'fluid') setMode(next);
});

window.addEventListener('keydown', (e) => {
  if (!physics) return;
  const map: Record<string, string> = { s: 'spawn', r: 'reset', c: 'calibrate', v: 'video' };
  const action = map[e.key.toLowerCase()];
  if (action) actions[action]();
});

startBtn.addEventListener('click', () => begin(true));
mouseBtn.addEventListener('click', () => begin(false));
startBtn.disabled = mouseBtn.disabled = false;
msg.textContent = 'Tip: stand ~1 m from the camera so both hands are visible.';

if (new URLSearchParams(location.search).has('mouse')) begin(false);
