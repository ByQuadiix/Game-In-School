import { CloseCode } from '@ki-firma/shared';
import type { WebSocket } from 'ws';

export interface Connection {
  socket: WebSocket;
  accountId: number;
  /** Hash of the session token, to close exactly this device on logout. */
  sessionId: string;
}

const REASON: Record<number, string> = {
  [CloseCode.replaced]: 'replaced by a newer connection',
  [CloseCode.sessionInvalid]: 'session ended',
  [CloseCode.accountLocked]: 'account locked',
  [CloseCode.passwordChangeRequired]: 'password change required',
  [CloseCode.serverShutdown]: 'server shutting down',
};

/**
 * Tracks the single live game connection per account. A newer connection of
 * the same account replaces the older one (CONCEPT 5.12).
 */
export class ConnectionHub {
  private readonly byAccount = new Map<number, Connection>();

  add(conn: Connection): void {
    const old = this.byAccount.get(conn.accountId);
    if (old && old.socket !== conn.socket) close(old, CloseCode.replaced);
    this.byAccount.set(conn.accountId, conn);
  }

  remove(conn: Connection): void {
    if (this.byAccount.get(conn.accountId)?.socket === conn.socket) {
      this.byAccount.delete(conn.accountId);
    }
  }

  isOnline(accountId: number): boolean {
    return this.byAccount.has(accountId);
  }

  get size(): number {
    return this.byAccount.size;
  }

  all(): Connection[] {
    return [...this.byAccount.values()];
  }

  disconnectAccount(accountId: number, code: number): void {
    const conn = this.byAccount.get(accountId);
    if (conn) {
      this.byAccount.delete(accountId);
      close(conn, code);
    }
  }

  disconnectSession(sessionId: string, code: number): void {
    for (const conn of this.byAccount.values()) {
      if (conn.sessionId === sessionId) this.disconnectAccount(conn.accountId, code);
    }
  }

  closeAll(code: number = CloseCode.serverShutdown): void {
    for (const conn of [...this.byAccount.values()]) this.disconnectAccount(conn.accountId, code);
  }
}

function close(conn: Connection, code: number): void {
  try {
    conn.socket.close(code, REASON[code] ?? '');
  } catch {
    conn.socket.terminate();
  }
}
