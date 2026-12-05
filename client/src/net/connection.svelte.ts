import {
  CloseCode,
  FINAL_CLOSE_CODES,
  parseServerMessage,
  PROTOCOL_VERSION,
  WS_PATH,
  type ClientMessage,
  type ServerMessage,
} from '@ki-firma/shared';

export type ConnectionStatus = 'connecting' | 'online' | 'reconnecting' | 'closed';

/** Activity ping: only sent when the player did something, so idle sessions expire (2 h). */
const ACTIVITY_PING_MS = 60_000;
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 15000];

/**
 * Game connection with automatic reconnect (exponential backoff with jitter).
 * Final close codes (logged out, locked, replaced) stop reconnecting and are
 * reported through onFinalClose.
 */
export class GameConnection {
  status = $state<ConnectionStatus>('connecting');
  /** Round trip of the last activity ping in ms. */
  latencyMs = $state<number | null>(null);
  attempt = $state(0);

  private ws: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private active = false;
  private pingSentAt = new Map<number, number>();
  private pingSeq = 0;
  private stopped = false;

  constructor(
    private readonly handlers: {
      onMessage?: (msg: ServerMessage) => void;
      onFinalClose: (code: number) => void;
    },
  ) {}

  start(): void {
    this.stopped = false;
    window.addEventListener('pointerdown', this.markActive, { passive: true });
    window.addEventListener('keydown', this.markActive, { passive: true });
    window.addEventListener('wheel', this.markActive, { passive: true });
    window.addEventListener('online', this.reconnectNow);
    this.pingTimer = setInterval(() => this.activityPing(), ACTIVITY_PING_MS);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    window.removeEventListener('pointerdown', this.markActive);
    window.removeEventListener('keydown', this.markActive);
    window.removeEventListener('wheel', this.markActive);
    window.removeEventListener('online', this.reconnectNow);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close(CloseCode.normal);
    this.ws = null;
    this.status = 'closed';
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private markActive = () => {
    this.active = true;
  };

  private reconnectNow = () => {
    if (this.status === 'reconnecting') {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.connect();
    }
  };

  private activityPing(): void {
    if (!this.active) return;
    this.active = false;
    const n = ++this.pingSeq;
    this.pingSentAt.set(n, performance.now());
    this.send({ t: 'ping', n });
  }

  private connect(): void {
    if (this.stopped) return;
    const url = new URL(WS_PATH, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.send({ t: 'hello', protocol: PROTOCOL_VERSION });
    };
    ws.onmessage = (ev) => {
      const msg = parseServerMessage(String(ev.data));
      if (!msg) return;
      if (msg.t === 'welcome') {
        this.status = 'online';
        this.attempt = 0;
        // Measure latency right away.
        this.active = true;
        this.activityPing();
      } else if (msg.t === 'pong') {
        const sent = this.pingSentAt.get(msg.n);
        if (sent !== undefined) {
          this.latencyMs = Math.round(performance.now() - sent);
          this.pingSentAt.delete(msg.n);
        }
      }
      this.handlers.onMessage?.(msg);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws || this.stopped) return;
      this.ws = null;
      if (FINAL_CLOSE_CODES.includes(ev.code)) {
        this.status = 'closed';
        this.stop();
        this.handlers.onFinalClose(ev.code);
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.status = 'reconnecting';
    const base = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]!;
    this.attempt++;
    const delay = base * (0.75 + Math.random() * 0.5);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }
}
