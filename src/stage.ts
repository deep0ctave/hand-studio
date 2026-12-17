import * as THREE from 'three';

export const CAMERA_Z = 8;
const FOV_DEG = 50;
const TAN = Math.tan((FOV_DEG * Math.PI) / 360);

/** Three.js scene whose canvas is laid exactly over the (mirrored) webcam video. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  aspect = 16 / 9;

  constructor(readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.id = 'gl';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(FOV_DEG, this.aspect, 0.1, 100);
    this.camera.position.set(0, 0, CAMERA_Z);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-3, 9, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  setAspect(aspect: number): void {
    this.aspect = aspect;
    this.container.style.setProperty('--aspect', String(aspect));
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  halfH(z: number): number {
    return (CAMERA_Z - z) * TAN;
  }

  halfW(z: number): number {
    return this.halfH(z) * this.aspect;
  }

  /**
   * Image coordinate (u, v in 0..1, unmirrored frame) -> world point at depth z.
   * Projecting the result back lands on the same screen pixel for any z, so the 3D hand
   * stays registered with the video while its depth changes.
   */
  unproject(u: number, v: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const h = this.halfH(z);
    return out.set((1 - 2 * u) * h * this.aspect, (1 - 2 * v) * h, z);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
