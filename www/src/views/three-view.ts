import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { AGE_LINEAR } from "../palette";
import { agesView, cellsView, type Universe } from "../wasm";
import type { Insets, Shape, View } from "./view";

/** The universe always fills a cube of this many world units. */
const EXTENT = 10;
/** Fraction of the grid spacing a cell takes up, the rest is a gap. */
const CELL_FILL = 0.8;
const BACKGROUND = 0x080a14;
const DEFAULT_CAMERA = new THREE.Vector3(16.5, 11.5, 18.5);

const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Renders the whole universe in 3D with one instanced mesh, coloured by cell age. */
export class ThreeView implements View {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly bounds: THREE.LineSegments;
  private mesh: THREE.InstancedMesh | null = null;
  private universe: Universe | null = null;
  private shape: Shape = "cube";
  private visible = false;
  private inset: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  private spacing = 1;
  private cellScale = 1;
  /** Instance indexes of the cells born in the last update, for the pop-in animation. */
  private newborns: number[] = [];
  private lastUpdate = -Infinity;
  private popDuration = 200;
  private updateInterval = 1000;
  private animating = false;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Neutral tone mapping keeps the cell colours saturated, unlike ACES.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.3;
    pmrem.dispose();
    this.scene.fog = new THREE.FogExp2(BACKGROUND, 0.022);

    const key = new THREE.DirectionalLight(0xfff4ea, 1.6);
    key.position.set(12, 20, 8);
    const rim = new THREE.DirectionalLight(0x7aa2ff, 1.2);
    rim.position.set(-14, -6, -12);
    this.scene.add(key, rim, new THREE.HemisphereLight(0xc8d8ff, 0x2a1838, 0.9));

    const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(EXTENT, EXTENT, EXTENT));
    this.bounds = new THREE.LineSegments(
      boxEdges,
      new THREE.LineBasicMaterial({ color: 0x6d7cff, transparent: true, opacity: 0.35 }),
    );
    this.scene.add(this.bounds);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
    this.camera.position.copy(DEFAULT_CAMERA);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 70;
    this.controls.enablePan = false;

    new ResizeObserver(() => this.resize()).observe(container);
  }

  get autoRotate(): boolean {
    return this.controls.autoRotate;
  }

  set autoRotate(value: boolean) {
    this.controls.autoRotate = value;
  }

  set showBounds(value: boolean) {
    this.bounds.visible = value;
  }

  resetCamera(): void {
    this.camera.position.copy(DEFAULT_CAMERA);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  setInsets(inset: Insets): void {
    this.inset = inset;
    this.resize();
  }

  mount(universe: Universe, shape: Shape): void {
    this.universe = universe;
    this.shape = shape;
    this.visible = true;
    this.container.hidden = false;
    this.buildMesh();
    this.resize();
    this.update(false);
  }

  unmount(): void {
    this.visible = false;
    this.container.hidden = true;
    // The universe may be freed while hidden, so don't hold on to it.
    this.universe = null;
  }

  setShape(shape: Shape): void {
    this.shape = shape;
    if (this.universe !== null) {
      this.buildMesh();
      this.update(false);
    }
  }

  private geometry(size: number): THREE.BufferGeometry {
    if (this.shape === "sphere") {
      return new THREE.IcosahedronGeometry(0.5, size <= 16 ? 3 : size <= 32 ? 2 : 1);
    }
    return size <= 24 ? new RoundedBoxGeometry(1, 1, 1, 2, 0.14) : new THREE.BoxGeometry(1, 1, 1);
  }

  private buildMesh(): void {
    const universe = this.universe!;
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.mesh.dispose();
    }
    const size = universe.width();
    const capacity = universe.size();
    this.spacing = EXTENT / size;
    this.cellScale = this.spacing * CELL_FILL;

    const material = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.08 });
    const mesh = new THREE.InstancedMesh(this.geometry(size), material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    // Instances move around all the time, so a bounding sphere is pointless.
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.mesh = mesh;
    this.scene.add(mesh);
  }

  update(animate = true): void {
    const universe = this.universe;
    const mesh = this.mesh;
    if (universe === null || mesh === null || !this.visible) {
      return;
    }
    const now = performance.now();
    if (animate && Number.isFinite(this.lastUpdate)) {
      this.updateInterval = this.updateInterval * 0.7 + (now - this.lastUpdate) * 0.3;
    }
    this.lastUpdate = animate ? now : -Infinity;
    this.popDuration = Math.min(220, this.updateInterval * 0.8);

    const size = universe.width();
    const layerSize = size * size;
    const offset = -EXTENT / 2 + this.spacing / 2;
    const scale = this.cellScale;
    const cells = cellsView(universe);
    const ages = agesView(universe);
    const matrices = mesh.instanceMatrix.array as Float32Array;
    const colors = mesh.instanceColor!.array as Float32Array;
    this.newborns.length = 0;

    let instance = 0;
    for (let word = 0; word < cells.length; word++) {
      let bits = cells[word];
      while (bits !== 0) {
        const idx = word * 32 + (31 - Math.clz32(bits & -bits));
        bits &= bits - 1;
        const column = idx % size;
        const row = Math.floor(idx / size) % size;
        const layer = Math.floor(idx / layerSize);

        const m = instance * 16;
        matrices.fill(0, m, m + 16);
        matrices[m] = scale;
        matrices[m + 5] = scale;
        matrices[m + 10] = scale;
        matrices[m + 12] = offset + column * this.spacing;
        matrices[m + 13] = offset + layer * this.spacing;
        matrices[m + 14] = offset + row * this.spacing;
        matrices[m + 15] = 1;

        const age = ages[idx];
        colors[instance * 3] = AGE_LINEAR[age * 3];
        colors[instance * 3 + 1] = AGE_LINEAR[age * 3 + 1];
        colors[instance * 3 + 2] = AGE_LINEAR[age * 3 + 2];
        if (age === 1) {
          this.newborns.push(instance);
        }
        instance++;
      }
    }
    mesh.count = instance;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, instance * 16);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.clearUpdateRanges();
    mesh.instanceColor!.addUpdateRange(0, instance * 3);
    mesh.instanceColor!.needsUpdate = true;
    this.animating = animate && this.newborns.length > 0;
    if (this.animating) {
      this.animateNewborns(now);
    }
  }

  /** Lets newborn cells pop in, instead of appearing out of nowhere. */
  private animateNewborns(now: number): void {
    const mesh = this.mesh!;
    const t = Math.min(1, (now - this.lastUpdate) / this.popDuration);
    const scale = this.cellScale * (t >= 1 ? 1 : Math.max(0.05, easeOutBack(t)));
    const matrices = mesh.instanceMatrix.array as Float32Array;
    for (const instance of this.newborns) {
      const m = instance * 16;
      matrices[m] = scale;
      matrices[m + 5] = scale;
      matrices[m + 10] = scale;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (t >= 1) {
      this.animating = false;
    }
  }

  frame(now: number): void {
    if (!this.visible) {
      return;
    }
    if (this.animating) {
      this.animateNewborns(now);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) {
      return;
    }
    // Centre the universe in the space the overlays leave free, by rendering a
    // bigger virtual viewport and showing the right part of it.
    const { top, right, bottom, left } = this.inset;
    const freeWidth = Math.max(width - left - right, 1);
    const freeHeight = Math.max(height - top - bottom, 1);
    const fullWidth = freeWidth + 2 * Math.max(left, right);
    const fullHeight = freeHeight + 2 * Math.max(top, bottom);
    const offsetX = Math.max(left, right) - left;
    const offsetY = Math.max(top, bottom) - top;
    this.camera.aspect = fullWidth / fullHeight;
    const ratio = freeWidth / freeHeight;
    // In portrait the width is the limit, so widen the vertical field of view to match.
    const freeHalfTan = Math.tan(THREE.MathUtils.degToRad(18)) / Math.min(ratio, 1);
    const halfTan = freeHalfTan * (fullHeight / freeHeight);
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfTan));
    this.camera.setViewOffset(fullWidth, fullHeight, offsetX, offsetY, width, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }
}
