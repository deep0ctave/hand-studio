import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

// Rapier packs collision groups as (memberships << 16) | filter.
const GROUP_WORLD = (0x0001 << 16) | 0xffff;
const GROUP_HAND = (0x0002 << 16) | 0x0001; // hands only touch boxes, never each other
const GROUP_HELD = (0x0001 << 16) | 0x0001; // a held box passes through the hand holding it

const PALETTE = [0xff6b6b, 0xffd166, 0x06d6a0, 0x4cc9f0, 0xb388ff, 0xf78fb3];
const MAX_BOXES = 40;
const HOLD_GAIN = 18;
const HOLD_MAX_SPEED = 30;

export interface Bounds {
  halfW: number;
  halfH: number;
  halfD: number;
}

interface PhysBox {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
  half: number;
  heldBy: string | null;
}

export class HandColliders {
  private fresh = true;
  constructor(private bodies: RAPIER.RigidBody[]) {}

  set(points: THREE.Vector3[]): void {
    if (this.fresh) {
      this.bodies.forEach((b, i) => {
        b.setEnabled(true);
        b.setTranslation(points[i], true);
      });
      this.fresh = false;
    }
    this.bodies.forEach((b, i) => b.setNextKinematicTranslation(points[i]));
  }

  hide(): void {
    this.bodies.forEach((b) => b.setEnabled(false));
    this.fresh = true;
  }
}

export class Physics {
  private boxes: PhysBox[] = [];

  /** Positions of all boxes (debug/testing helper). */
  get boxPositions(): { x: number; y: number; z: number }[] {
    return this.boxes.map((b) => b.body.translation());
  }
  get heldCount(): number {
    return this.grabs.size;
  }
  private grabs = new Map<string, { box: PhysBox; target: THREE.Vector3 }>();
  private geometry = new THREE.BoxGeometry(1, 1, 1);
  private edges = new THREE.EdgesGeometry(this.geometry);

  private constructor(
    private world: RAPIER.World,
    private scene: THREE.Scene,
    readonly bounds: Bounds,
    readonly floorY: number,
  ) {}

  static async create(scene: THREE.Scene, bounds: Bounds): Promise<Physics> {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -12, z: 0 });
    const floorY = -bounds.halfH * 0.8;
    const physics = new Physics(world, scene, bounds, floorY);
    physics.buildWalls();
    return physics;
  }

  private buildWalls(): void {
    const { halfW, halfD } = this.bounds;
    const t = 1; // wall half-thickness
    const walls: [number, number, number, number, number, number][] = [
      [halfW + t, t, halfD + t, 0, this.floorY - t, 0], // floor
      [t, 20, halfD + t, -halfW - t + 0.4, 0, 0], // left
      [t, 20, halfD + t, halfW + t - 0.4, 0, 0], // right
      [halfW + t, 20, t, 0, 0, -halfD - t], // back
      [halfW + t, 20, t, 0, 0, halfD + t], // front
    ];
    for (const [hx, hy, hz, x, y, z] of walls) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setCollisionGroups(GROUP_WORLD),
      );
    }

    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.ShadowMaterial({ opacity: 0.35 }),
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = this.floorY;
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);
  }

  createHandColliders(radii: number[]): HandColliders {
    const bodies = radii.map((r) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, 0),
      );
      this.world.createCollider(RAPIER.ColliderDesc.ball(r).setCollisionGroups(GROUP_HAND), body);
      body.setEnabled(false);
      return body;
    });
    return new HandColliders(bodies);
  }

  spawnBox(x?: number, y?: number, z?: number, size = 0.5 + Math.random() * 0.4): void {
    if (this.boxes.length >= MAX_BOXES) this.removeBox(this.boxes[0]);
    const { halfW, halfH, halfD } = this.bounds;
    const half = size / 2;
    const px = x ?? (Math.random() * 2 - 1) * halfW * 0.7;
    const py = y ?? halfH * 0.9;
    const pz = z ?? (Math.random() * 2 - 1) * halfD * 0.4;

    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(px, py, pz)
        .setRotation({ x: 0, y: 0, z: 0, w: 1 })
        .setLinearDamping(0.15)
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half, half, half)
        .setDensity(1)
        .setFriction(0.7)
        .setRestitution(0.25)
        .setCollisionGroups(GROUP_WORLD),
      body,
    );

    const color = new THREE.Color(PALETTE[Math.floor(Math.random() * PALETTE.length)]);
    const mesh = new THREE.Mesh(
      this.geometry,
      new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.05 }),
    );
    mesh.scale.setScalar(size);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(
      new THREE.LineSegments(this.edges, new THREE.LineBasicMaterial({ color: 0xffffff, opacity: 0.5, transparent: true })),
    );
    this.scene.add(mesh);
    this.boxes.push({ body, collider, mesh, half, heldBy: null });
  }

  /** Clears everything and builds a small pyramid plus a few loose boxes. */
  reset(): void {
    this.clear();
    const size = 0.7;
    const baseY = this.floorY + size / 2 + 0.01;
    const cx = this.bounds.halfW * 0.35;
    for (let row = 0; row < 3; row++) {
      const n = 3 - row;
      for (let i = 0; i < n; i++) {
        this.spawnBox(cx + (i - (n - 1) / 2) * (size + 0.02), baseY + row * (size + 0.01), 0, size);
      }
    }
    for (let i = 0; i < 4; i++) this.spawnBox();
  }

  clear(): void {
    for (const box of [...this.boxes]) this.removeBox(box);
  }

  private removeBox(box: PhysBox): void {
    for (const [key, g] of this.grabs) if (g.box === box) this.grabs.delete(key);
    this.world.removeRigidBody(box.body);
    this.scene.remove(box.mesh);
    (box.mesh.material as THREE.Material).dispose();
    this.boxes = this.boxes.filter((b) => b !== box);
  }

  /** Grabs the nearest free box around `point`. Returns false if nothing is in reach. */
  grab(key: string, point: THREE.Vector3): boolean {
    let best: PhysBox | null = null;
    let bestDist = Infinity;
    for (const box of this.boxes) {
      if (box.heldBy) continue;
      const t = box.body.translation();
      // Depth from a webcam is a rough guess, so be more forgiving along z than along x/y.
      const d = Math.hypot(t.x - point.x, t.y - point.y, (t.z - point.z) * 0.35) - box.half * 1.7;
      if (d < 0.35 && d < bestDist) {
        best = box;
        bestDist = d;
      }
    }
    if (!best) return false;
    best.heldBy = key;
    best.collider.setCollisionGroups(GROUP_HELD);
    this.grabs.set(key, { box: best, target: point.clone() });
    return true;
  }

  moveGrab(key: string, point: THREE.Vector3): void {
    this.grabs.get(key)?.target.copy(point);
  }

  hasGrab(key: string): boolean {
    return this.grabs.has(key);
  }

  /** Releases the held box; it keeps its velocity, so moving the hand throws it. */
  release(key: string): void {
    const g = this.grabs.get(key);
    if (!g) return;
    g.box.heldBy = null;
    g.box.collider.setCollisionGroups(GROUP_WORLD);
    this.grabs.delete(key);
  }

  step(dt: number): void {
    for (const { box, target } of this.grabs.values()) {
      const p = box.body.translation();
      const v = new THREE.Vector3(target.x - p.x, target.y - p.y, target.z - p.z).multiplyScalar(HOLD_GAIN);
      if (v.length() > HOLD_MAX_SPEED) v.setLength(HOLD_MAX_SPEED);
      box.body.setLinvel(v, true);
      const w = box.body.angvel();
      box.body.setAngvel({ x: w.x * 0.9, y: w.y * 0.9, z: w.z * 0.9 }, true);
    }
    this.world.timestep = Math.min(Math.max(dt, 1 / 120), 1 / 30);
    this.world.step();
    for (const { body, mesh } of this.boxes) {
      const t = body.translation();
      const r = body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }
}
