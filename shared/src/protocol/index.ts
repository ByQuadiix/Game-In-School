import { z } from 'zod';
import { Action, type ActionResult } from '../sim/actions.ts';
import type { PlayerView } from '../sim/view.ts';
import type { GameConfig } from '../config/schemas.ts';
import type { PatchOp } from './patch.ts';

export * from './patch.ts';

/** Bump when client and server can no longer talk to each other. */
export const PROTOCOL_VERSION = 2;
/** Hard limit for a single WebSocket message (CONCEPT 4.6). */
export const MAX_MESSAGE_BYTES = 16 * 1024;
/** Server pings every 25 s so proxy idle timeouts never fire (CONCEPT 4.4). */
export const HEARTBEAT_INTERVAL_MS = 25_000;
export const WS_PATH = '/ws';

/** Application close codes (4000-4999 are free for applications). */
export const CloseCode = {
  normal: 1000,
  serverShutdown: 1001,
  replaced: 4001, // same account connected from another device (CONCEPT 5.12)
  sessionInvalid: 4002, // not logged in, logged out or session expired
  accountLocked: 4003,
  protocolError: 4004,
  passwordChangeRequired: 4005,
} as const;
export type CloseCode = (typeof CloseCode)[keyof typeof CloseCode];

/** Close codes after which the client must NOT reconnect automatically. */
export const FINAL_CLOSE_CODES: readonly number[] = [
  CloseCode.replaced,
  CloseCode.sessionInvalid,
  CloseCode.accountLocked,
  CloseCode.passwordChangeRequired,
];

// ---- client -> server ----

export const Speed = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]);

export const ClientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), protocol: z.number().int() }).strict(),
  z.object({ t: z.literal('ping'), n: z.number().int().nonnegative() }).strict(),
  /** Enter the world in one of the account's slots. */
  z.object({ t: z.literal('join'), slot: z.number().int().min(1).max(10) }).strict(),
  z.object({ t: z.literal('leave') }).strict(),
  /** Player intention; answered with actionResult carrying the same id. */
  z.object({ t: z.literal('action'), id: z.number().int().nonnegative(), action: Action }).strict(),
  z.object({ t: z.literal('speed'), speed: Speed }).strict(),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

// ---- server -> client ----

export const AccountInfo = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
});
export type AccountInfo = z.infer<typeof AccountInfo>;

export const ServerMessage = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('welcome'),
    protocol: z.number().int(),
    account: AccountInfo,
    serverTime: z.number(),
  }),
  z.object({ t: z.literal('pong'), n: z.number().int(), serverTime: z.number() }),
  z.object({ t: z.literal('error'), code: z.string(), message: z.string() }),
  // The large payloads below are produced by our own server; the client does not
  // re-validate their inner structure.
  z.object({
    t: z.literal('joined'),
    worldId: z.string(),
    slot: z.number().int(),
    companyId: z.string(),
    speed: Speed,
    configHash: z.string(),
    config: z.custom<GameConfig>(),
    view: z.custom<PlayerView>(),
  }),
  z.object({ t: z.literal('view'), patch: z.custom<PatchOp[]>() }),
  z.object({ t: z.literal('speed'), speed: Speed }),
  z.object({
    t: z.literal('actionResult'),
    id: z.number().int(),
    result: z.custom<ActionResult>(),
  }),
  /** The player is no longer in a world (left, world stopped, restored by admin ...). */
  z.object({ t: z.literal('left'), reason: z.string() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

/** Parses raw WebSocket data; returns null for anything invalid (never throws). */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const res = ClientMessage.safeParse(data);
  return res.success ? res.data : null;
}

export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const res = ServerMessage.safeParse(data);
  return res.success ? res.data : null;
}
