import type { ServerMessage } from '@ki-firma/shared';
import type { LoadedConfig } from '@ki-firma/shared/config';
import type { Action, Speed } from '@ki-firma/shared/sim';
import type { FastifyBaseLogger } from 'fastify';
import { AppError } from '../errors.ts';
import type { Connection } from '../ws/hub.ts';
import type { HostFactory, RunnerHost } from './host.ts';
import type { FromRunner, SaveKind } from './messages.ts';
import type { WorldStore } from './store.ts';

interface Member {
  conn: Connection;
  companyId: string;
  slot: number;
  /** Waiting for the first full view to send "joined". */
  joining: boolean;
}

interface ActiveWorld {
  id: string;
  host: RunnerHost;
  config: LoadedConfig;
  members: Map<Connection['socket'], Member>;
  speed: Speed;
  stopping: Promise<void> | null;
  resolveStopped: () => void;
  pendingActions: Map<number, { member: Member; clientId: number }>;
  pendingSaves: Map<number, (saveId: number) => void>;
}

export interface WorldManagerOptions {
  store: WorldStore;
  host: HostFactory;
  getConfig: () => LoadedConfig;
  log: FastifyBaseLogger;
  autosaveMs?: number;
  flushMs?: number;
}

const send = (conn: Connection, msg: ServerMessage) => {
  if (conn.socket.readyState === conn.socket.OPEN) conn.socket.send(JSON.stringify(msg));
};

/**
 * Starts a world when its first player joins and stops it (with a final save)
 * when nobody is left: offline means paused (CONCEPT 5.11).
 */
export class WorldManager {
  private readonly active = new Map<string, ActiveWorld>();
  private readonly byConn = new Map<Connection['socket'], ActiveWorld>();
  private reqSeq = 0;
  log: FastifyBaseLogger;

  constructor(private readonly opts: WorldManagerOptions) {
    this.log = opts.log;
  }

  isActive(worldId: string): boolean {
    return this.active.has(worldId);
  }

  activeCount(): number {
    return this.active.size;
  }

  async join(conn: Connection, slot: number): Promise<void> {
    const ref = this.opts.store.memberForSlot(conn.accountId, slot);
    if (!ref) throw new AppError(404, 'slot_empty', 'In diesem Slot gibt es kein Spiel.');
    await this.leave(conn, 'switched');

    let world = this.active.get(ref.worldId);
    if (world?.stopping) {
      await world.stopping;
      world = undefined;
    }
    world ??= this.start(ref.worldId);
    const member: Member = { conn, companyId: ref.companyId, slot, joining: true };
    world.members.set(conn.socket, member);
    this.byConn.set(conn.socket, world);
    world.host.send({ type: 'join', companyId: ref.companyId });
  }

  async leave(conn: Connection, reason = 'left'): Promise<void> {
    const world = this.byConn.get(conn.socket);
    if (!world) return;
    this.byConn.delete(conn.socket);
    const member = world.members.get(conn.socket);
    world.members.delete(conn.socket);
    if (member) {
      world.host.send({ type: 'leave', companyId: member.companyId });
      send(conn, { t: 'left', reason });
    }
    // Nobody left: pause by stopping the world (final save inside).
    if (world.members.size === 0) await this.stop(world.id);
  }

  /** Socket closed (logout, lock, other device, network). */
  connectionClosed(conn: Connection): void {
    void this.leave(conn, 'disconnected').catch((err) => this.log.error({ err }, 'leave failed'));
  }

  action(conn: Connection, clientId: number, action: Action): void {
    const world = this.byConn.get(conn.socket);
    const member = world?.members.get(conn.socket);
    if (!world || !member || world.stopping) {
      send(conn, {
        t: 'actionResult',
        id: clientId,
        result: { ok: false, code: 'unknown_company' },
      });
      return;
    }
    const reqId = ++this.reqSeq;
    world.pendingActions.set(reqId, { member, clientId });
    world.host.send({ type: 'action', reqId, companyId: member.companyId, action });
  }

  speed(conn: Connection, speed: Speed): void {
    const world = this.byConn.get(conn.socket);
    if (!world || world.stopping) return;
    // Private worlds: the player decides. Shared worlds (M7): minimum of all wishes.
    world.host.send({ type: 'speed', speed });
  }

  /** Admin test: start an event in a running world. */
  triggerEvent(worldId: string, eventId: string): boolean {
    const world = this.active.get(worldId);
    if (!world || world.stopping) return false;
    world.host.send({ type: 'triggerEvent', eventId });
    return true;
  }

  /** Saves a running world now; returns the new save id. */
  save(worldId: string, kind: SaveKind, note?: string): Promise<number> | null {
    const world = this.active.get(worldId);
    if (!world || world.stopping) return null;
    const reqId = ++this.reqSeq;
    return new Promise((resolve) => {
      world.pendingSaves.set(reqId, resolve);
      world.host.send({ type: 'save', kind, reqId, ...(note !== undefined && { note }) });
    });
  }

  /** Stops a world: members get "left", final save, worker ends. */
  async stop(worldId: string, reason = 'stopped'): Promise<void> {
    const world = this.active.get(worldId);
    if (!world) return;
    if (world.stopping) return world.stopping;
    for (const [socket, m] of world.members) {
      this.byConn.delete(socket);
      send(m.conn, { t: 'left', reason });
    }
    world.members.clear();
    world.stopping = new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        this.log.error({ worldId }, 'world did not stop in time, terminating');
        resolve();
      }, 10_000);
      world.resolveStopped = () => {
        clearTimeout(timeout);
        resolve();
      };
    }).then(async () => {
      this.active.delete(worldId);
      await world.host.terminate().catch(() => {});
      this.log.info({ worldId }, 'world stopped');
    });
    world.host.send({ type: 'stop' });
    return world.stopping;
  }

  async stopAll(reason = 'server_shutdown'): Promise<void> {
    await Promise.all([...this.active.keys()].map((id) => this.stop(id, reason)));
  }

  private start(worldId: string): ActiveWorld {
    const config = this.opts.getConfig();
    const state = this.opts.store.loadLatest(worldId);
    const host = this.opts.host({
      worldId,
      state,
      config: config.config,
      tickMs: config.config.economy.tick_ms_at_1x,
      autosaveMs: this.opts.autosaveMs ?? 60_000,
      flushMs: this.opts.flushMs ?? 250,
    });
    const world: ActiveWorld = {
      id: worldId,
      host,
      config,
      members: new Map(),
      speed: 0,
      stopping: null,
      resolveStopped: () => {},
      pendingActions: new Map(),
      pendingSaves: new Map(),
    };
    host.onMessage((msg) => this.onRunnerMessage(world, msg));
    host.onExit((err) => {
      if (err) this.log.error({ err, worldId }, 'world runner crashed');
      world.resolveStopped();
      if (!world.stopping) {
        // Crash: tell members, forget the world. The last save is still in the DB.
        for (const [socket, m] of world.members) {
          this.byConn.delete(socket);
          send(m.conn, { t: 'left', reason: 'world_crashed' });
        }
        this.active.delete(worldId);
      }
    });
    this.active.set(worldId, world);
    this.log.info({ worldId, tick: state.tick }, 'world started');
    return world;
  }

  private onRunnerMessage(world: ActiveWorld, msg: FromRunner): void {
    switch (msg.type) {
      case 'view':
        for (const m of world.members.values()) {
          if (m.companyId !== msg.companyId) continue;
          if (msg.full && m.joining) {
            m.joining = false;
            send(m.conn, {
              t: 'joined',
              worldId: world.id,
              slot: m.slot,
              companyId: m.companyId,
              speed: world.speed,
              configHash: world.config.hash,
              config: world.config.config,
              view: msg.full,
            });
          } else if (!m.joining && msg.patch) {
            send(m.conn, { t: 'view', patch: msg.patch });
          }
        }
        break;
      case 'actionResult': {
        const p = world.pendingActions.get(msg.reqId);
        world.pendingActions.delete(msg.reqId);
        if (p) send(p.member.conn, { t: 'actionResult', id: p.clientId, result: msg.result });
        break;
      }
      case 'speed':
        world.speed = msg.speed;
        for (const m of world.members.values()) send(m.conn, { t: 'speed', speed: msg.speed });
        break;
      case 'snapshot': {
        let saveId = -1;
        try {
          if (this.opts.store.exists(world.id)) {
            saveId = this.opts.store.writeSave(
              world.id,
              msg.kind,
              msg.tick,
              msg.schemaVersion,
              msg.data,
              msg.note,
            );
          }
        } catch (err) {
          this.log.error({ err, worldId: world.id }, 'saving world failed');
        }
        if (msg.reqId !== undefined) {
          world.pendingSaves.get(msg.reqId)?.(saveId);
          world.pendingSaves.delete(msg.reqId);
        }
        break;
      }
      case 'stopped':
        world.resolveStopped();
        break;
      case 'error':
        this.log.error({ worldId: world.id, message: msg.message }, 'world runner error');
        break;
    }
  }
}
