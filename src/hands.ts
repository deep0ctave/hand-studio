import * as THREE from 'three';
import { OneEuro } from './oneEuro';
import type { HandColliders, Physics } from './physics';
import type { Stage } from './stage';
import type { RawHand } from './tracker';

/** MediaPipe hand skeleton. */
export const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const PALM_IDS = [0, 5, 9, 13, 17];
const THUMB_TIP = 4;
const INDEX_TIP = 8;

/** Tunables shared with the UI. `refPalm` is the wrist->middle-knuckle length (fraction of frame height) at z = 0. */
export const settings = { refPalm: 0.18 };

const PINCH_ON = 0.3;
const PINCH_OFF = 0.5;
const MISSED_FRAMES_BEFORE_HIDE = 6;
const JOINT_RADIUS = 0.15;
const PALM_RADIUS = 0.3;
const FINGER_TIPS = [8, 12, 16, 20];
const BONE_SAMPLES = 4;
const COLLIDER_RADII = [
  ...Array(21).fill(JOINT_RADIUS),
  ...Array(BONES.length * BONE_SAMPLES).fill(JOINT_RADIUS),
  ...Array(PALM_IDS.length + 1).fill(PALM_RADIUS * 0.75),
];

const COLORS: Record<string, number> = { Left: 0x4cc9f0, Right: 0xf72585 };
const PINCH_COLOR = 0xffb703;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

export interface Cursor {
  /** Index fingertip and pinch midpoint as 0..1 coordinates over the displayed (mirrored) stage. */
  tip: { x: number; y: number };
  pinch: { x: number; y: number };
}

class Rig {
  filters = Array.from({ length: 63 }, () => new OneEuro(1.2, 10, 1));
  zFilter = new OneEuro(1, 2, 1);
  target = Array.from({ length: 21 }, () => new THREE.Vector3());
  joints = Array.from({ length: 21 }, () => new THREE.Vector3());
  points = Array.from({ length: COLLIDER_RADII.length }, () => new THREE.Vector3());
  colliders: HandColliders;
  group = new THREE.Group();
  jointMeshes: THREE.Mesh[] = [];
  boneMeshes: THREE.Mesh[] = [];
  palm: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  halo: THREE.Mesh;
  materials: THREE.MeshStandardMaterial[] = [];
  pinching = false;
  pinchConsumed = false;
  pinchFinger = INDEX_TIP;
  active = false;
  fresh = true;
  missed = 0;
  palmSize = 0;
  cursor: Cursor = { tip: { x: 0, y: 0 }, pinch: { x: 0, y: 0 } };

  constructor(
    readonly key: string,
    color: number,
    physics: Physics,
  ) {
    this.colliders = physics.createHandColliders(COLLIDER_RADII);
    const material = () => {
      const m = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.15,
        roughness: 0.6,
        flatShading: true,
        side: THREE.DoubleSide,
      });
      this.materials.push(m);
      return m;
    };
    const jointMat = material();
    const boneMat = material();
    const palmMat = material();
    const sphere = new THREE.IcosahedronGeometry(1, 1);
    const cylinder = new THREE.CylinderGeometry(0.75, 1, 1, 6);
    for (let i = 0; i < 21; i++) {
      const m = new THREE.Mesh(sphere, jointMat);
      m.scale.setScalar(JOINT_RADIUS * (i % 4 === 0 && i > 0 ? 0.9 : 1));
      m.castShadow = true;
      this.jointMeshes.push(m);
      this.group.add(m);
    }
    for (let i = 0; i < BONES.length; i++) {
      const m = new THREE.Mesh(cylinder, boneMat);
      m.castShadow = true;
      this.boneMeshes.push(m);
      this.group.add(m);
    }
    const palmGeometry = new THREE.BufferGeometry();
    palmGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3));
    palmGeometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
    this.palm = new THREE.Mesh(palmGeometry, palmMat);
    this.palm.frustumCulled = false;
    this.palm.castShadow = true;
    this.group.add(this.palm);

    this.halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 12),
      new THREE.MeshBasicMaterial({ color: PINCH_COLOR, wireframe: true, transparent: true, opacity: 0.8 }),
    );
    this.halo.visible = false;
    this.group.add(this.halo);
    this.group.visible = false;
  }

  setPinchLook(pinching: boolean): void {
    const color = pinching ? PINCH_COLOR : (COLORS[this.key.replace(/\d+$/, '')] ?? 0x7bdff2);
    for (const m of this.materials) {
      m.color.setHex(color);
      m.emissive.setHex(color);
    }
    this.halo.visible = pinching;
  }
}

export interface HandsHooks {
  /** Called when a pinch starts. Return true to consume it (e.g. it clicked a UI button) instead of grabbing a box. */
  onPinchStart?: (cursor: Cursor) => boolean;
}

export class Hands {
  readonly rigs = new Map<string, Rig>();
  hooks: HandsHooks = {};

  constructor(
    private stage: Stage,
    private physics: Physics,
  ) {}

  get count(): number {
    let n = 0;
    for (const r of this.rigs.values()) if (r.active) n++;
    return n;
  }

  /** Sets the depth reference from the current hand size (user holds the hand where they want z = 0). */
  calibrate(): boolean {
    for (const rig of this.rigs.values()) {
      if (rig.active && rig.palmSize > 0) {
        settings.refPalm = rig.palmSize;
        return true;
      }
    }
    return false;
  }

  /**
   * @param raws    detections for this frame (only used if `isNewDetection`)
   * @param tSec    timestamp in seconds
   * @param dt      render frame delta in seconds
   */
  update(raws: RawHand[], isNewDetection: boolean, tSec: number, dt: number): void {
    if (isNewDetection) {
      const seen = new Set<string>();
      for (const raw of raws) {
        let key = raw.label;
        while (seen.has(key)) key += '2';
        seen.add(key);
        let rig = this.rigs.get(key);
        if (!rig) {
          rig = new Rig(key, COLORS[key.replace(/\d+$/, '')] ?? 0x7bdff2, this.physics);
          this.stage.scene.add(rig.group);
          this.rigs.set(key, rig);
        }
        rig.missed = 0;
        this.ingest(rig, raw, tSec);
      }
      for (const [key, rig] of this.rigs) {
        if (!seen.has(key) && rig.active && ++rig.missed > MISSED_FRAMES_BEFORE_HIDE) this.hide(rig);
      }
    }
    for (const rig of this.rigs.values()) if (rig.active) this.animate(rig, dt);
  }

  private hide(rig: Rig): void {
    this.physics.release(rig.key);
    rig.colliders.hide();
    rig.group.visible = false;
    rig.pinching = false;
    rig.pinchConsumed = false;
    rig.setPinchLook(false);
    rig.active = false;
    rig.fresh = true;
    rig.filters.forEach((_, i) => (rig.filters[i] = new OneEuro(1.2, 10, 1)));
    rig.zFilter = new OneEuro(1, 2, 1);
  }

  private ingest(rig: Rig, raw: RawHand, t: number): void {
    const a = this.stage.aspect;
    const f = rig.filters;
    const lm = raw.lm.map((p, i) => ({
      x: f[i * 3].filter(p.x, t),
      y: f[i * 3 + 1].filter(p.y, t),
      z: f[i * 3 + 2].filter(p.z, t),
    }));

    // Depth from apparent hand size: bigger on screen = closer to the camera.
    const palm = Math.hypot((lm[0].x - lm[9].x) * a, lm[0].y - lm[9].y);
    rig.palmSize = palm;
    const zBase = clamp(rig.zFilter.filter((palm / settings.refPalm - 1) * 2.5, t), -0.8, 0.8);
    const worldWidth = 2 * this.stage.halfW(0);
    for (let i = 0; i < 21; i++) {
      this.stage.unproject(lm[i].x, lm[i].y, zBase - lm[i].z * worldWidth * 0.8, rig.target[i]);
    }

    const palmLength = Math.max(rig.target[0].distanceTo(rig.target[9]), 0.001);
    const closestFinger = FINGER_TIPS.reduce((best, finger) =>
      rig.target[THUMB_TIP].distanceToSquared(rig.target[finger]) <
      rig.target[THUMB_TIP].distanceToSquared(rig.target[best]) ? finger : best,
    );
    if (!rig.pinching) rig.pinchFinger = closestFinger;
    const finger = rig.pinchFinger;
    rig.cursor = {
      tip: { x: 1 - lm[INDEX_TIP].x, y: lm[INDEX_TIP].y },
      pinch: {
        x: 1 - (lm[finger].x + lm[THUMB_TIP].x) / 2,
        y: (lm[finger].y + lm[THUMB_TIP].y) / 2,
      },
    };

    const ratio = rig.target[THUMB_TIP].distanceTo(rig.target[finger]) / palmLength;
    const pinching = rig.pinching ? ratio < PINCH_OFF : ratio < PINCH_ON;
    if (pinching && !rig.pinching) {
      const consumed = this.hooks.onPinchStart?.(rig.cursor) ?? false;
      rig.pinchConsumed = consumed;
      if (!consumed) {
        this.physics.grab(rig.key, pinchPoint(rig.target, finger, new THREE.Vector3()));
      }
    } else if (!pinching && rig.pinching) {
      this.physics.release(rig.key);
      rig.pinchConsumed = false;
    }
    rig.pinching = pinching;
    rig.setPinchLook(pinching);

    if (!rig.active) {
      rig.active = true;
      rig.group.visible = true;
    }
  }

  private animate(rig: Rig, dt: number): void {
    const k = rig.fresh ? 1 : 1 - Math.exp(-dt * 30);
    for (let i = 0; i < 21; i++) {
      rig.joints[i].lerp(rig.target[i], k);
      rig.jointMeshes[i].position.copy(rig.joints[i]);
    }

    const dir = new THREE.Vector3();
    BONES.forEach(([a, b], i) => {
      const m = rig.boneMeshes[i];
      const pa = rig.joints[a];
      const pb = rig.joints[b];
      dir.subVectors(pb, pa);
      const len = dir.length();
      m.position.addVectors(pa, pb).multiplyScalar(0.5);
      m.scale.set(JOINT_RADIUS * 1.1, len, JOINT_RADIUS * 1.1);
      if (len > 1e-6) m.quaternion.setFromUnitVectors(Y_AXIS, dir.divideScalar(len));
      for (let sample = 0; sample < BONE_SAMPLES; sample++) {
        rig.points[21 + i * BONE_SAMPLES + sample].lerpVectors(pa, pb, (sample + 1) / (BONE_SAMPLES + 1));
      }
    });
    for (let i = 0; i < 21; i++) rig.points[i].copy(rig.joints[i]);

    const palmCenter = rig.points[rig.points.length - 1].set(0, 0, 0);
    for (const id of PALM_IDS) palmCenter.add(rig.joints[id]);
    palmCenter.multiplyScalar(1 / PALM_IDS.length);
    PALM_IDS.forEach((id, i) => {
      rig.points[rig.points.length - 2 - i].lerpVectors(palmCenter, rig.joints[id], 0.55);
    });
    const palmPositions = rig.palm.geometry.getAttribute('position') as THREE.BufferAttribute;
    [0, 1, 5, 9, 13, 17].forEach((id, i) => {
      const p = rig.joints[id];
      palmPositions.setXYZ(i, p.x, p.y, p.z);
    });
    palmPositions.needsUpdate = true;
    rig.palm.geometry.computeVertexNormals();

    rig.colliders.set(rig.points);
    rig.fresh = false;

    if (rig.pinching) {
      const p = pinchPoint(rig.joints, rig.pinchFinger, new THREE.Vector3());
      rig.halo.position.copy(p);
      if (!rig.pinchConsumed && !this.physics.hasGrab(rig.key)) this.physics.grab(rig.key, p);
      this.physics.moveGrab(rig.key, p);
    }
  }
}

function pinchPoint(joints: THREE.Vector3[], finger: number, out: THREE.Vector3): THREE.Vector3 {
  return out.addVectors(joints[THUMB_TIP], joints[finger]).multiplyScalar(0.5);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
