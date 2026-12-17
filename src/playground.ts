import * as THREE from 'three';

export type Mode = 'boxes' | 'clay' | 'pottery' | 'fluid';

export interface ContactHand {
  key: string;
  joints: THREE.Vector3[];
  pinching: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const PARTICLES = 180;
const PARTICLE_RADIUS = 0.105;
const POT_LEVELS = 24;
const POT_SEGMENTS = 32;

/** Small, stylized simulations. They use tracked landmarks, not a physical hand mesh. */
export class Playground {
  private group = new THREE.Group();
  private previous = new Map<string, THREE.Vector3[]>();
  private clay?: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial>;
  private pot?: THREE.Mesh<THREE.LatheGeometry, THREE.MeshStandardMaterial>;
  private radii: number[] = [];
  private fluid?: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private dummy = new THREE.Object3D();
  private mode: Mode = 'boxes';

  constructor(scene: THREE.Scene, private halfW: number, private floorY: number) {
    scene.add(this.group);
  }

  setMode(mode: Mode): void {
    this.mode = mode;
    this.reset();
  }

  reset(): void {
    this.group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
    this.group.clear();
    this.previous.clear();
    this.clay = undefined;
    this.pot = undefined;
    this.fluid = undefined;
    this.particles = [];
    if (this.mode === 'clay') this.makeClay();
    if (this.mode === 'pottery') this.makePottery();
    if (this.mode === 'fluid') this.makeFluid();
  }

  update(hands: ContactHand[], dt: number): void {
    if (this.mode === 'boxes') return;
    const delta = Math.min(dt, 1 / 30);
    if (this.clay) this.sculpt(hands, delta);
    if (this.pot) this.shapePot(hands, delta);
    if (this.fluid) this.simulateFluid(hands, delta);
    this.previous = new Map(hands.map((hand) => [hand.key, hand.joints.map((p) => p.clone())]));
  }

  private makeClay(): void {
    const geometry = new THREE.IcosahedronGeometry(1.3, 5);
    const material = new THREE.MeshStandardMaterial({ color: 0xe68c6a, roughness: 0.85, flatShading: true });
    this.clay = new THREE.Mesh(geometry, material);
    this.clay.position.set(0, -0.3, 0);
    this.clay.castShadow = true;
    this.group.add(this.clay);
  }

  private sculpt(hands: ContactHand[], dt: number): void {
    const clay = this.clay!;
    const positions = clay.geometry.getAttribute('position') as THREE.BufferAttribute;
    const point = new THREE.Vector3();
    const center = clay.position;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).add(center);
      for (const hand of hands) {
        for (const joint of hand.joints) {
          const dx = point.x - joint.x;
          const dy = point.y - joint.y;
          const dz = (point.z - joint.z) * 0.35;
          const distance = Math.hypot(dx, dy, dz);
          if (distance >= 0.32) continue;
          const local = point.clone().sub(center);
          const length = local.length();
          if (length < 0.45) continue;
          // Pinching pulls clay outward; an open hand presses it inward.
          const amount = (1 - distance / 0.32) * dt * (hand.pinching ? 0.45 : -0.55);
          local.multiplyScalar(Math.max(0.45, Math.min(1.8, length + amount)) / length);
          point.copy(local).add(center);
        }
      }
      positions.setXYZ(i, point.x - center.x, point.y - center.y, point.z - center.z);
    }
    positions.needsUpdate = true;
    clay.geometry.computeVertexNormals();
    clay.geometry.computeBoundingSphere();
  }

  private makePottery(): void {
    this.radii = Array.from({ length: POT_LEVELS }, (_, i) =>
      0.65 + 0.28 * Math.sin((i / (POT_LEVELS - 1)) * Math.PI),
    );
    const points = this.radii.map((r, i) => new THREE.Vector2(r, i * 2.4 / (POT_LEVELS - 1)));
    const geometry = new THREE.LatheGeometry(points, POT_SEGMENTS);
    const material = new THREE.MeshStandardMaterial({
      color: 0xc36d4f, roughness: 0.7, side: THREE.DoubleSide, flatShading: true,
    });
    this.pot = new THREE.Mesh(geometry, material);
    this.pot.position.y = this.floorY + 0.25;
    this.pot.castShadow = true;
    this.group.add(this.pot);
    const wheel = new THREE.Mesh(
      new THREE.CylinderGeometry(1.25, 1.4, 0.25, 32),
      new THREE.MeshStandardMaterial({ color: 0x6a7181, roughness: 0.55 }),
    );
    wheel.position.y = this.floorY + 0.125;
    this.group.add(wheel);
  }

  private shapePot(hands: ContactHand[], dt: number): void {
    const pot = this.pot!;
    pot.rotation.y += dt * 1.2;
    for (const hand of hands) {
      for (const id of [4, 8, 12, 16, 20]) {
        const joint = hand.joints[id];
        const level = Math.round((joint.y - pot.position.y) / 2.4 * (POT_LEVELS - 1));
        if (level < 0 || level >= POT_LEVELS) continue;
        const edge = Math.abs(joint.x);
        if (Math.abs(edge - this.radii[level]) > 0.35) continue;
        // Moving toward or away from the axis changes the vessel's radius.
        const target = THREE.MathUtils.clamp(edge, 0.3, 1.45);
        for (let offset = -2; offset <= 2; offset++) {
          const i = level + offset;
          if (i < 0 || i >= POT_LEVELS) continue;
          this.radii[i] += (target - this.radii[i]) * Math.min(1, dt * 4 * (1 - Math.abs(offset) / 3));
        }
      }
    }
    const positions = pot.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let segment = 0; segment <= POT_SEGMENTS; segment++) {
      const angle = segment / POT_SEGMENTS * Math.PI * 2;
      for (let level = 0; level < POT_LEVELS; level++) {
        const index = segment * POT_LEVELS + level;
        positions.setX(index, Math.sin(angle) * this.radii[level]);
        positions.setZ(index, Math.cos(angle) * this.radii[level]);
      }
    }
    positions.needsUpdate = true;
    pot.geometry.computeVertexNormals();
    pot.geometry.computeBoundingSphere();
  }

  private makeFluid(): void {
    this.fluid = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(PARTICLE_RADIUS, 1),
      new THREE.MeshStandardMaterial({ color: 0x55c9ef, roughness: 0.28, metalness: 0.15, flatShading: true }),
      PARTICLES,
    );
    this.fluid.frustumCulled = false;
    this.group.add(this.fluid);
    for (let i = 0; i < PARTICLES; i++) {
      this.particles.push({
        x: (i % 18 - 8.5) * PARTICLE_RADIUS * 1.9,
        y: this.floorY + 0.2 + Math.floor(i / 18) * PARTICLE_RADIUS * 1.9,
        vx: 0,
        vy: 0,
      });
    }
  }

  private simulateFluid(hands: ContactHand[], dt: number): void {
    const particles = this.particles;
    const radius = PARTICLE_RADIUS * 2;
    for (const p of particles) {
      p.vy -= 8 * dt;
      p.vx *= 0.992;
      p.vy *= 0.992;
      for (const hand of hands) {
        const previous = this.previous.get(hand.key);
        hand.joints.forEach((joint, i) => {
          const dx = p.x - joint.x;
          const dy = p.y - joint.y;
          const d = Math.hypot(dx, dy);
          if (d >= 0.26 || d < 0.001) return;
          const influence = (1 - d / 0.26) * dt * 32;
          const vx = previous ? THREE.MathUtils.clamp((joint.x - previous[i].x) / Math.max(dt, 0.001), -8, 8) : 0;
          const vy = previous ? THREE.MathUtils.clamp((joint.y - previous[i].y) / Math.max(dt, 0.001), -8, 8) : 0;
          p.vx += (dx / d * 2 + vx) * influence;
          p.vy += (dy / d * 2 + vy) * influence;
        });
      }
    }
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const a = particles[i];
        const b = particles[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        if (distance >= radius || distance < 0.0001) continue;
        const force = (radius - distance) * 24 * dt / distance;
        a.vx -= dx * force;
        a.vy -= dy * force;
        b.vx += dx * force;
        b.vy += dy * force;
      }
    }
    particles.forEach((p, i) => {
      p.x += THREE.MathUtils.clamp(p.vx, -8, 8) * dt;
      p.y += THREE.MathUtils.clamp(p.vy, -8, 8) * dt;
      const bound = this.halfW - 0.5;
      if (p.x < -bound || p.x > bound) {
        p.x = THREE.MathUtils.clamp(p.x, -bound, bound);
        p.vx *= -0.3;
      }
      if (p.y < this.floorY + PARTICLE_RADIUS) {
        p.y = this.floorY + PARTICLE_RADIUS;
        p.vy = Math.abs(p.vy) * 0.25;
        p.vx *= 0.97;
      }
      this.dummy.position.set(p.x, p.y, 0);
      this.dummy.updateMatrix();
      this.fluid!.setMatrixAt(i, this.dummy.matrix);
    });
    this.fluid!.instanceMatrix.needsUpdate = true;
  }
}
