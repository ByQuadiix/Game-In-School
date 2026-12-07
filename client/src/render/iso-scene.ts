import {
  BoxGeometry,
  IcosahedronGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  MeshLambertMaterial,
  OrthographicCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { DEMO_GARAGE, GarageObjects, type GarageSnapshot } from './garage.ts';
import { PALETTE } from './palette.ts';

export type Quality = 'low' | 'medium' | 'high';
/** Pixel ratio cap per quality level (CONCEPT 2.3 rules 6 and 8). */
const QUALITY_PIXEL_RATIO: Record<Quality, number> = { low: 1, medium: 1.25, high: 1.5 };

export interface Pick {
  kind: 'rack' | 'fusebox';
  id?: string;
}

/** Visible height of the view in metres per zoom step (CONCEPT 5.1: 3–4 steps). */
const ZOOM_STEPS = [16, 11, 7.5, 5];
const DEFAULT_ZOOM = 1;
/** Camera elevation above the floor plane, degrees. */
const ELEVATION_DEG = 35;
const ROTATE_MS = 220;

export interface SceneStats {
  drawCalls: number;
  triangles: number;
  frameMs: number;
}

export interface IsoSceneOptions {
  /** Garage size in tiles (1 tile = 1 m). */
  width: number;
  depth: number;
  interactive: boolean;
  /** Own garage (walls, fuse box), a rented cage in a colocation data centre, or an own hall. */
  variant?: 'garage' | 'colocation' | 'hall';
  /**
   * Moves the picture right by this fraction of the view width (login backdrop,
   * so the form does not cover the room). Applied only on wide screens.
   */
  shiftX?: number;
  onStats?: (stats: SceneStats) => void;
  /** Zoom level changed (e.g. by the mouse wheel). */
  onViewChange?: () => void;
  /** Click on a rack or the fuse box. */
  onPick?: (pick: Pick) => void;
  quality?: Quality;
}

/**
 * Isometric view of one site. Renders on demand only: a still picture costs no
 * GPU time (CONCEPT 2.3 rule 2). No shadows, Lambert materials, vertex colours.
 */
export class IsoScene {
  readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  private readonly target: Vector3;
  private readonly walls: Mesh[] = [];
  private rotationIndex = 0; // 0..3, 90° steps
  private azimuth = Math.PI / 4; // current (animated) azimuth
  private zoomIndex = DEFAULT_ZOOM;
  /** Zoom steps scaled to the room: big halls need a wider view (M5). */
  private zoomSteps: number[] = ZOOM_STEPS;
  private frameRequested = false;
  private anim: { from: number; to: number; start: number } | null = null;
  private readonly resizeObserver: ResizeObserver;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private drag: { x: number; y: number; target: Vector3 } | null = null;
  private fuseLed: Mesh | null = null;
  private garage!: GarageObjects;
  private hemi!: HemisphereLight;
  private animations = true;
  private quality: Quality;
  private readonly raycaster = new Raycaster();
  private smoke: Group | null = null;
  private smokeOn = false;
  private lastAnimFrame = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly opts: IsoSceneOptions,
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'default' });
    this.quality = opts.quality ?? 'medium';
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, QUALITY_PIXEL_RATIO[this.quality]),
    );
    this.renderer.setClearColor(PALETTE.sky);
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.target = new Vector3(opts.width / 2, 0.6, opts.depth / 2);
    const scale = Math.max(1, Math.max(opts.width, opts.depth) / 10);
    this.zoomSteps = ZOOM_STEPS.map((v) => Math.round(v * scale * 10) / 10);
    this.buildScene();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    if (opts.interactive) this.bindInput();
  }

  // ---- public controls ----

  rotate(direction: 1 | -1): void {
    this.rotationIndex = (this.rotationIndex + direction + 4) % 4;
    const to = Math.PI / 4 + this.rotationIndex * (Math.PI / 2);
    // Take the short way round.
    let from = this.azimuth;
    while (to - from > Math.PI) from += Math.PI * 2;
    while (from - to > Math.PI) from -= Math.PI * 2;
    if (this.reducedMotion.matches) {
      this.azimuth = to;
      this.anim = null;
    } else {
      this.anim = { from, to, start: performance.now() };
    }
    this.updateWalls();
    this.requestRender();
  }

  zoom(direction: 1 | -1): void {
    const next = Math.max(0, Math.min(this.zoomSteps.length - 1, this.zoomIndex + direction));
    if (next === this.zoomIndex) return;
    this.zoomIndex = next;
    this.updateProjection();
    this.requestRender();
    this.opts.onViewChange?.();
  }

  canZoom(direction: 1 | -1): boolean {
    const next = this.zoomIndex + direction;
    return next >= 0 && next < this.zoomSteps.length;
  }

  resetView(): void {
    this.target.set(this.opts.width / 2, 0.6, this.opts.depth / 2);
    this.zoomIndex = DEFAULT_ZOOM;
    this.updateProjection();
    this.requestRender();
  }

  /** Racks, servers, LEDs, fans and upgrades from the game state. */
  updateGarage(snap: GarageSnapshot): void {
    if (this.garage.sync(snap)) this.requestRender();
  }

  /** Warmer light when the room heats up (from throttle - 6 °C to critical). */
  setTemperature(celsius: number, throttleC: number, criticalC: number): void {
    const t = Math.max(0, Math.min(1, (celsius - (throttleC - 6)) / (criticalC - throttleC + 6)));
    const color = new Color(PALETTE.skyLight).lerp(new Color(PALETTE.heat), t);
    if (!color.equals(this.hemi.color)) {
      this.hemi.color.copy(color);
      this.requestRender();
    }
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY_PIXEL_RATIO[q]));
    this.resize();
  }

  /** Fans and smoke; off = still picture (and less GPU time). */
  setAnimations(on: boolean): void {
    this.animations = on;
    this.requestRender();
  }

  /** Moves the camera to the fuse box (CONCEPT 7.1: the camera jumps to the event). */
  focusFuseBox(): void {
    const box = this.scene.getObjectByName('fusebox');
    if (!box) return;
    // Make sure the wall with the box is visible from the camera.
    if (![0, 3].includes(this.rotationIndex)) {
      this.rotationIndex = 0;
      this.azimuth = Math.PI / 4;
      this.anim = null;
      this.updateWalls();
    }
    const p = new Vector3();
    box.getWorldPosition(p);
    this.target.set(p.x, 1.2, p.z + 1.5);
    this.zoomIndex = Math.max(this.zoomIndex, 2);
    this.updateProjection();
    this.opts.onViewChange?.();
    this.requestRender();
  }

  /** Blown fuse: the fuse box on the wall smokes and its LED blinks red. */
  setFuseBlown(blown: boolean): void {
    if (blown === this.smokeOn) return;
    this.smokeOn = blown;
    if (this.smoke) this.smoke.visible = blown;
    this.updateFuse(performance.now());
    this.requestRender();
  }

  requestRender(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame((t) => this.frame(t));
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.garage.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof Mesh || obj instanceof LineSegments) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- internals ----

  private frame(now: number): void {
    this.frameRequested = false;
    // Continuous animation (smoke, fans) is capped at 30 FPS (CONCEPT 2.3 rule 7).
    const still = this.reducedMotion.matches || !this.animations;
    const smoking = this.smokeOn && !still;
    const fans = this.garage.animating && !still;
    if (smoking || fans) {
      if (!this.anim && !this.drag && now - this.lastAnimFrame < 33) {
        this.requestRender();
        return;
      }
      this.lastAnimFrame = now;
      if (smoking) this.updateFuse(now);
      if (fans) this.garage.animate(now);
      this.requestRender();
    }
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.start) / ROTATE_MS);
      const eased = 1 - (1 - t) ** 3;
      this.azimuth = this.anim.from + (this.anim.to - this.anim.from) * eased;
      if (t >= 1) {
        this.azimuth = this.anim.to;
        this.anim = null;
      } else {
        this.requestRender();
      }
    }
    this.placeCamera();
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info.render;
    this.opts.onStats?.({
      drawCalls: info.calls,
      triangles: info.triangles,
      frameMs: performance.now() - t0,
    });
  }

  private placeCamera(): void {
    const elev = (ELEVATION_DEG * Math.PI) / 180;
    const dist = 60;
    this.camera.position.set(
      this.target.x + dist * Math.cos(elev) * Math.sin(this.azimuth),
      this.target.y + dist * Math.sin(elev),
      this.target.z + dist * Math.cos(elev) * Math.cos(this.azimuth),
    );
    this.camera.lookAt(this.target);
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.updateProjection();
    this.requestRender();
  }

  private updateProjection(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const viewH = this.zoomSteps[this.zoomIndex]!;
    const viewW = viewH * (w / h);
    const shift = w >= 900 ? (this.opts.shiftX ?? 0) * viewW : 0;
    this.camera.left = -viewW / 2 - shift;
    this.camera.right = viewW / 2 - shift;
    this.camera.top = viewH / 2;
    this.camera.bottom = -viewH / 2;
    this.camera.updateProjectionMatrix();
  }

  /** Hides the two walls between camera and room so the inside stays visible. */
  private updateWalls(): void {
    // Wall order: north (z=0), east (x=w), south (z=d), west (x=0).
    // rotationIndex 0 looks from +x/+z, so the south and east walls face the camera.
    const hidden: Record<number, number[]> = { 0: [1, 2], 1: [0, 1], 2: [0, 3], 3: [2, 3] };
    this.walls.forEach((wall, i) => {
      wall.visible = !hidden[this.rotationIndex]!.includes(i);
    });
  }

  private buildScene(): void {
    const { width: W, depth: D } = this.opts;

    this.hemi = new HemisphereLight(PALETTE.skyLight, PALETTE.groundLight, 2.2);
    this.scene.add(this.hemi);
    const sun = new DirectionalLight(0xffffff, 1.6);
    sun.position.set(-6, 12, 4);
    this.scene.add(sun);

    // Floor: all tiles merged into one mesh with a subtle checker (1 draw call).
    const pos: number[] = [];
    const col: number[] = [];
    const a = new Color(PALETTE.screedA);
    const b = new Color(PALETTE.screedB);
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        const c = (x + z) % 2 ? a : b;
        pos.push(x, 0, z, x, 0, z + 1, x + 1, 0, z + 1, x, 0, z, x + 1, 0, z + 1, x + 1, 0, z);
        for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b);
      }
    }
    const floorGeo = new BufferGeometry();
    floorGeo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    floorGeo.setAttribute('color', new Float32BufferAttribute(col, 3));
    floorGeo.computeVertexNormals();
    this.scene.add(new Mesh(floorGeo, new MeshLambertMaterial({ vertexColors: true })));

    // Tile grid (1 draw call).
    const lines: number[] = [];
    for (let x = 0; x <= W; x++) lines.push(x, 0.002, 0, x, 0.002, D);
    for (let z = 0; z <= D; z++) lines.push(0, 0.002, z, W, 0.002, z);
    const gridGeo = new BufferGeometry();
    gridGeo.setAttribute('position', new Float32BufferAttribute(lines, 3));
    this.scene.add(
      new LineSegments(
        gridGeo,
        new LineBasicMaterial({ color: PALETTE.gridLine, transparent: true, opacity: 0.35 }),
      ),
    );

    // Walls (shared material).
    const cage = this.opts.variant === 'colocation';
    const hall = this.opts.variant === 'hall';
    // Colocation: a low wire-mesh cage around the rented area instead of garage walls.
    // Own hall: high, light walls (M5).
    const wallMat = cage
      ? new MeshLambertMaterial({ color: PALETTE.cage, transparent: true, opacity: 0.55 })
      : new MeshLambertMaterial({ color: hall ? PALETTE.hallWall : PALETTE.wall });
    const H = cage ? 1.1 : hall ? 4.5 : 2.6;
    const T = cage ? 0.05 : hall ? 0.3 : 0.15;
    const specs: [number, number, number, number, number][] = [
      [W / 2, -T / 2, W + 2 * T, T, 0], // north
      [W + T / 2, D / 2, T, D, 0], // east
      [W / 2, D + T / 2, W + 2 * T, T, 0], // south
      [-T / 2, D / 2, T, D, 0], // west
    ];
    for (const [x, z, sx, sz] of specs) {
      const wall = new Mesh(new BoxGeometry(sx, H, sz), wallMat);
      wall.position.set(x, H / 2, z);
      this.walls.push(wall);
      this.scene.add(wall);
    }
    // Fuse box on the inside of the north wall; it hides together with the wall.
    if (!cage && !hall) this.walls[0]!.add(this.buildFuseBox(W - 1.5 - W / 2, 1.5 - H / 2, T / 2));
    this.updateWalls();

    this.garage = new GarageObjects(
      { north: this.walls[0]!, west: this.walls[3]! },
      { width: W, depth: D },
    );
    this.scene.add(this.garage.group);
    this.garage.sync(DEMO_GARAGE);
  }

  private pickOf(obj: Object3D | null, instanceId?: number): Pick | null {
    // Instanced rack bodies: the instance tells which rack (M5).
    const ids = obj?.userData.rackIds as string[] | undefined;
    if (ids && instanceId !== undefined && ids[instanceId])
      return { kind: 'rack', id: ids[instanceId] };
    for (let o = obj; o; o = o.parent) {
      if (o.userData.pick) return o.userData.pick as Pick;
      if (!o.visible) return null;
    }
    return null;
  }

  private buildFuseBox(x: number, y: number, z: number): Group {
    const box = new Group();
    box.name = 'fusebox';
    const body = new Mesh(
      new BoxGeometry(0.4, 0.5, 0.12),
      new MeshLambertMaterial({ color: PALETTE.fuseBox }),
    );
    body.position.z = 0.06;
    box.add(body);
    const door = new Mesh(
      new BoxGeometry(0.32, 0.36, 0.01),
      new MeshLambertMaterial({ color: PALETTE.fuseDoor }),
    );
    door.position.set(0, -0.03, 0.125);
    box.add(door);
    const led = new Mesh(
      new BoxGeometry(0.04, 0.04, 0.01),
      new MeshBasicMaterial({ color: PALETTE.ledOk }),
    );
    led.name = 'led_fuse';
    led.position.set(0.13, 0.2, 0.125);
    box.add(led);
    this.fuseLed = led;
    body.userData.pick = { kind: 'fusebox' };

    // Smoke: a few low-poly puffs rising from the top of the box.
    const smoke = new Group();
    smoke.name = 'smoke';
    const puffGeo = new IcosahedronGeometry(0.14, 0);
    for (let i = 0; i < 9; i++) {
      const puff = new Mesh(
        puffGeo,
        new MeshLambertMaterial({
          color: PALETTE.smoke,
          transparent: true,
          opacity: 0.6,
          depthWrite: false,
        }),
      );
      puff.userData.phase = i / 9;
      smoke.add(puff);
    }
    smoke.position.set(0, 0.28, 0.12);
    smoke.visible = false;
    box.add(smoke);
    this.smoke = smoke;

    box.position.set(x, y, z);
    return box;
  }

  /** Smoke rising and the fuse LED blinking (static when reduced motion is on). */
  private updateFuse(now: number): void {
    const still = this.reducedMotion.matches;
    if (this.fuseLed) {
      const blinkOn = still || Math.floor(now / 400) % 2 === 0;
      const color = this.smokeOn ? (blinkOn ? PALETTE.ledBad : PALETTE.rackSlot) : PALETTE.ledOk;
      (this.fuseLed.material as MeshBasicMaterial).color.setHex(color);
    }
    if (!this.smoke || !this.smokeOn) return;
    const CYCLE_MS = 2400;
    for (const puff of this.smoke.children as Mesh[]) {
      const t = still
        ? (puff.userData.phase as number)
        : (now / CYCLE_MS + (puff.userData.phase as number)) % 1;
      puff.position.set(
        Math.sin(t * 9 + (puff.userData.phase as number) * 20) * 0.12 * t,
        t * 1.2,
        t * 0.35,
      );
      puff.scale.setScalar(0.6 + t * 2.2);
      (puff.material as MeshLambertMaterial).opacity = 0.75 * (1 - t) ** 0.7;
    }
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
    let downAt: { x: number; y: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      el.setPointerCapture(e.pointerId);
      downAt = { x: e.clientX, y: e.clientY };
      this.drag = { x: e.clientX, y: e.clientY, target: this.target.clone() };
    });
    // A click (no drag) on a rack or the fuse box.
    el.addEventListener('pointerup', (e) => {
      if (
        !downAt ||
        Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5 ||
        !this.opts.onPick
      )
        return;
      downAt = null;
      const rect = el.getBoundingClientRect();
      const ndc = new Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(ndc, this.camera);
      const fuse = this.scene.getObjectByName('fusebox');
      const targets = [...this.garage.pickables, ...(fuse ? [fuse] : [])];
      const hit = this.raycaster
        .intersectObjects(targets, true)
        .find((h) => h.object.visible && this.pickOf(h.object, h.instanceId));
      const pick = hit && this.pickOf(hit.object, hit.instanceId);
      if (pick) this.opts.onPick(pick);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      // Convert screen pixels to metres on the floor plane.
      const mPerPx = this.zoomSteps[this.zoomIndex]! / (this.container.clientHeight || 1);
      const dx = (e.clientX - this.drag.x) * mPerPx;
      const dy = ((e.clientY - this.drag.y) * mPerPx) / Math.sin((ELEVATION_DEG * Math.PI) / 180);
      const right = new Vector3(Math.cos(this.azimuth), 0, -Math.sin(this.azimuth));
      const forward = new Vector3(-Math.sin(this.azimuth), 0, -Math.cos(this.azimuth));
      const next = this.drag.target
        .clone()
        .addScaledVector(right, -dx)
        .addScaledVector(forward, dy);
      next.x = Math.max(-2, Math.min(this.opts.width + 2, next.x));
      next.z = Math.max(-2, Math.min(this.opts.depth + 2, next.z));
      this.target.copy(next);
      this.requestRender();
    });
    const end = () => {
      this.drag = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
}

/** True when the browser offers WebGL2 (Three.js r163+ needs it). */
export function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
