import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.ts';

export type ServerLook = 'off' | 'running' | 'throttled' | 'overheated' | 'down';

/** What the 3D garage shows; built from the player view. */
export interface GarageSnapshot {
  racks: {
    id: string;
    tile: [number, number];
    heightUnits: number;
    servers: { he: number; status: ServerLook }[];
  }[];
  upgrades: string[];
  /** 0..1, how fast the fans spin. */
  load: number;
}

/** Login backdrop: one rack, two running servers. */
export const DEMO_GARAGE: GarageSnapshot = {
  racks: [
    {
      id: 'demo',
      tile: [1, 1],
      heightUnits: 12,
      servers: [
        { he: 2, status: 'running' },
        { he: 2, status: 'running' },
      ],
    },
  ],
  upgrades: [],
  load: 0.6,
};

// Game scale (not real scale): one height unit = 10 cm so servers are readable in the
// small garage rack; tall racks (42 HE) are scaled down to about 2 m.
const HE_M = 0.1;
const MAX_RACK_BODY_M = 1.9;
const heScale = (heightUnits: number) => Math.min(HE_M, MAX_RACK_BODY_M / heightUnits);
const RACK_BASE = 0.15;
const RACK_W = 0.6;
const RACK_D = 1.0;
/** Initial instance capacities; they grow when a hall needs more (M5). */
const START_SERVERS = 96;
const START_FANS = 192;
const START_RACKS = 16;
/** Above this many fans they are not drawn (CPU budget on school PCs, CONCEPT 2.3). */
const MAX_ANIMATED_FANS = 300;

const LED_COLOR: Record<ServerLook, number> = {
  off: PALETTE.rackFront,
  running: PALETTE.ledOk,
  throttled: PALETTE.ledWarn,
  overheated: PALETTE.ledBad,
  down: PALETTE.ledBad,
};

/**
 * Racks with servers, status LEDs, fans and visible upgrades. Server fronts,
 * LEDs and fans are one InstancedMesh each (CONCEPT 2.3 rule 3).
 */
export class GarageObjects {
  readonly group = new Group();
  /** Meshes that react to clicks (rack bodies), userData.pick = { kind, id }. */
  readonly pickables: Object3D[] = [];
  private readonly racks = new Group();
  private fronts: InstancedMesh;
  private leds: InstancedMesh;
  private fans: InstancedMesh;
  /** Rack bodies and tops: one InstancedMesh each, also for big halls (M5). */
  private bodies: InstancedMesh;
  private tops: InstancedMesh;
  /** Rack id per body instance (picking). */
  private rackIds: string[] = [];
  private fanSpots: { pos: Vector3; phase: number; spinning: boolean }[] = [];
  private fanSpeed = 0;
  private signature = '';
  private readonly extras: Record<string, Object3D> = {};
  private readonly tmpM = new Matrix4();
  private readonly tmpQ = new Quaternion();
  private readonly zAxis = new Vector3(0, 0, 1);
  private readonly one = new Vector3(1, 1, 1);

  constructor(
    walls: { north: Mesh; west: Mesh },
    private readonly size: { width: number; depth: number },
  ) {
    this.group.add(this.racks);
    this.fronts = this.makeFronts(START_SERVERS);
    this.leds = this.makeLeds(START_SERVERS);
    this.fans = this.makeFans(START_FANS);
    this.bodies = this.makeRackMesh(PALETTE.rackBody, START_RACKS);
    this.tops = this.makeRackMesh(PALETTE.rackFront, START_RACKS);
    this.bodies.userData.rackIds = this.rackIds;
    this.pickables.push(this.bodies);
    this.buildExtras(walls);
  }

  private prepare(m: InstancedMesh, parent: Group): InstancedMesh {
    m.count = 0;
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.frustumCulled = false;
    parent.add(m);
    return m;
  }

  private makeFronts(n: number): InstancedMesh {
    return this.prepare(
      new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        new MeshLambertMaterial({ color: PALETTE.rackSlot }),
        n,
      ),
      this.group,
    );
  }

  private makeLeds(n: number): InstancedMesh {
    return this.prepare(
      new InstancedMesh(
        new BoxGeometry(0.035, 0.035, 0.012),
        new MeshBasicMaterial({ color: 0xffffff }),
        n,
      ),
      this.group,
    );
  }

  private makeFans(n: number): InstancedMesh {
    // Fan: a cross of two blades, so the rotation is visible.
    const blade = new BoxGeometry(0.11, 0.022, 0.008);
    const blade2 = blade.clone().rotateZ(Math.PI / 2);
    return this.prepare(
      new InstancedMesh(
        mergeGeometries([blade, blade2])!,
        new MeshLambertMaterial({ color: 0x1c1f26 }),
        n,
      ),
      this.group,
    );
  }

  private makeRackMesh(color: number, n: number): InstancedMesh {
    return this.prepare(
      new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ color }), n),
      this.racks,
    );
  }

  /** Replaces an InstancedMesh by a bigger one when the hall needs more instances. */
  private grow(m: InstancedMesh, need: number, make: (n: number) => InstancedMesh): InstancedMesh {
    if (need <= m.instanceMatrix.count) return m;
    m.parent?.remove(m);
    m.geometry.dispose();
    (m.material as MeshLambertMaterial).dispose();
    m.dispose();
    let n = m.instanceMatrix.count;
    while (n < need) n *= 2;
    return make(n);
  }

  /** Whether something moves (fans) and the scene needs continuous frames. */
  get animating(): boolean {
    return (
      this.fanSpeed > 0 &&
      this.fanSpots.length <= MAX_ANIMATED_FANS &&
      this.fanSpots.some((f) => f.spinning)
    );
  }

  /** Updates the objects; returns true when something visible changed. */
  sync(snap: GarageSnapshot): boolean {
    const signature = JSON.stringify(
      snap.racks.map((r) => [r.id, r.tile, r.heightUnits, r.servers.map((s) => s.he)]),
    );
    if (signature !== this.signature) {
      this.signature = signature;
      this.buildRacks(snap);
    }
    // LEDs and fans follow the status every update.
    let i = 0;
    let f = 0;
    const color = new Color();
    for (const rack of snap.racks) {
      for (const s of rack.servers) {
        this.leds.setColorAt(i, color.setHex(LED_COLOR[s.status]));
        const fansPerServer = s.he >= 4 ? 2 : 1;
        for (let k = 0; k < fansPerServer; k++) {
          const spot = this.fanSpots[f++];
          if (spot) spot.spinning = s.status === 'running' || s.status === 'throttled';
        }
        i++;
      }
    }
    if (this.leds.instanceColor) this.leds.instanceColor.needsUpdate = true;
    this.fanSpeed = 0.6 + snap.load * 2.2; // revolutions per second
    for (const [id, obj] of Object.entries(this.extras)) obj.visible = snap.upgrades.includes(id);
    return true;
  }

  /** Spins the fans (called at most 30 times per second). */
  animate(now: number): void {
    this.fanSpots.forEach((spot, i) => {
      const angle = spot.spinning
        ? ((now / 1000) * this.fanSpeed * Math.PI * 2 + spot.phase) % (Math.PI * 2)
        : spot.phase;
      this.tmpQ.setFromAxisAngle(this.zAxis, angle);
      this.tmpM.compose(spot.pos, this.tmpQ, this.one);
      this.fans.setMatrixAt(i, this.tmpM);
    });
    this.fans.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
  }

  private buildRacks(snap: GarageSnapshot): void {
    const servers = snap.racks.reduce((a, r) => a + r.servers.length, 0);
    const fans = snap.racks.reduce(
      (a, r) => a + r.servers.reduce((b, x) => b + (x.he >= 4 ? 2 : 1), 0),
      0,
    );
    this.fronts = this.grow(this.fronts, servers, (n) => this.makeFronts(n));
    this.leds = this.grow(this.leds, servers, (n) => this.makeLeds(n));
    this.fans = this.grow(this.fans, fans, (n) => this.makeFans(n));
    const oldBodies = this.bodies;
    this.bodies = this.grow(this.bodies, snap.racks.length, (n) =>
      this.makeRackMesh(PALETTE.rackBody, n),
    );
    this.tops = this.grow(this.tops, snap.racks.length, (n) =>
      this.makeRackMesh(PALETTE.rackFront, n),
    );
    if (this.bodies !== oldBodies) {
      this.pickables.splice(this.pickables.indexOf(oldBodies), 1, this.bodies);
    }
    this.rackIds.length = 0;
    this.bodies.userData.rackIds = this.rackIds;
    const m = new Matrix4();
    const q = new Quaternion();
    let i = 0;
    this.fanSpots = [];
    snap.racks.forEach((rack, r) => {
      const he = heScale(rack.heightUnits);
      const h = RACK_BASE + rack.heightUnits * he + 0.06;
      const cx = rack.tile[0] + 0.5;
      const cz = rack.tile[1] + 0.5;
      m.compose(new Vector3(cx, h / 2, cz), q, new Vector3(RACK_W, h, RACK_D));
      this.bodies.setMatrixAt(r, m);
      m.compose(new Vector3(cx, h + 0.015, cz), q, new Vector3(RACK_W + 0.02, 0.03, RACK_D + 0.02));
      this.tops.setMatrixAt(r, m);
      this.rackIds.push(rack.id);

      const front = cz + RACK_D / 2;
      let used = 0;
      for (const s of rack.servers) {
        const sh = s.he * he;
        const y = RACK_BASE + used * he + sh / 2;
        used += s.he;
        m.compose(
          new Vector3(cx, y, front + 0.012),
          new Quaternion(),
          new Vector3(0.52, sh - 0.014, 0.025),
        );
        this.fronts.setMatrixAt(i, m);
        m.compose(
          new Vector3(cx + 0.2, y + sh / 2 - 0.035, front + 0.03),
          new Quaternion(),
          this.one,
        );
        this.leds.setMatrixAt(i, m);
        const fansPerServer = s.he >= 4 ? 2 : 1;
        for (let k = 0; k < fansPerServer; k++) {
          const fy = fansPerServer === 1 ? y : y - sh / 4 + (k * sh) / 2;
          this.fanSpots.push({
            pos: new Vector3(cx - 0.14, fy, front + 0.03),
            phase: (i * 1.7 + k) % 6,
            spinning: false,
          });
        }
        i++;
      }
    });
    this.bodies.count = snap.racks.length;
    this.tops.count = snap.racks.length;
    this.bodies.instanceMatrix.needsUpdate = true;
    this.tops.instanceMatrix.needsUpdate = true;
    this.fronts.count = i;
    this.leds.count = i;
    // Big halls: no fans at all (tiny at that zoom, saves a lot of work on weak PCs).
    this.fans.count = this.fanSpots.length > MAX_ANIMATED_FANS ? 0 : this.fanSpots.length;
    this.fronts.instanceMatrix.needsUpdate = true;
    this.leds.instanceMatrix.needsUpdate = true;
    this.animate(0);
  }

  /** Visible garage upgrades: AC on the west wall, UPS on the floor, power socket on the north wall. */
  private buildExtras(walls: { north: Mesh; west: Mesh }): void {
    const { depth: D, width: W } = this.size;
    const wallH = 2.6;
    const T = 0.15;

    // Air conditioner (inside of the west wall).
    const ac = new Group();
    const acBody = new Mesh(
      new BoxGeometry(0.22, 0.32, 0.95),
      new MeshLambertMaterial({ color: 0xf1f2f4 }),
    );
    acBody.position.x = 0.11;
    const grill = new Mesh(
      new BoxGeometry(0.01, 0.06, 0.8),
      new MeshLambertMaterial({ color: 0x9aa0a8 }),
    );
    grill.position.set(0.225, -0.1, 0);
    ac.add(acBody, grill);
    ac.position.set(T / 2, 2.05 - wallH / 2, D - 1.6 - D / 2);
    walls.west.add(ac);
    this.extras.ac = ac;

    // UPS: a battery cabinet on the floor next to the first rack.
    const ups = new Group();
    const upsBody = new Mesh(
      new BoxGeometry(0.45, 0.65, 0.55),
      new MeshLambertMaterial({ color: 0x3b4150 }),
    );
    upsBody.position.y = 0.325;
    const upsLed = new Mesh(
      new BoxGeometry(0.06, 0.03, 0.01),
      new MeshBasicMaterial({ color: PALETTE.ledOk }),
    );
    upsLed.position.set(0.1, 0.55, 0.28);
    ups.add(upsBody, upsLed);
    ups.position.set(0.45, 0, 1.5);
    this.group.add(ups);
    this.extras.ups = ups;

    // High-voltage socket (8 kW) next to the fuse box.
    const cee = new Group();
    const ceeBody = new Mesh(
      new BoxGeometry(0.16, 0.2, 0.09),
      new MeshLambertMaterial({ color: 0xc8412f }),
    );
    ceeBody.position.z = 0.045;
    cee.add(ceeBody);
    cee.position.set(W - 2.3 - W / 2, 1.2 - wallH / 2, T / 2);
    walls.north.add(cee);
    this.extras.power_8kw = cee;

    for (const obj of Object.values(this.extras)) obj.visible = false;
  }
}
