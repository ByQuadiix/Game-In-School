import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from './auth/index.ts';

// HTTP request bodies, shared by server (validation) and UIs (types).
// Policy checks (length, digit, special char) happen in the handlers so that
// the UI gets a precise list of problems instead of a generic schema error.

const password = z.string().min(1).max(PASSWORD_MAX_LENGTH);
const username = z.string().min(1).max(64);

export const LoginRequest = z.object({ username, password }).strict();
export type LoginRequest = z.infer<typeof LoginRequest>;

export const ChangePasswordRequest = z
  .object({ currentPassword: password, newPassword: password })
  .strict();
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

export const MeResponse = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
  mustChangePassword: z.boolean(),
});
export type MeResponse = z.infer<typeof MeResponse>;

// ---- admin ----

export const CreateAccountRequest = z
  .object({
    username,
    displayName: z.string().trim().min(1).max(40),
    password,
  })
  .strict();
export type CreateAccountRequest = z.infer<typeof CreateAccountRequest>;

export const ResetPasswordRequest = z.object({ password }).strict();
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequest>;

export const SetLockedRequest = z.object({ locked: z.boolean() }).strict();
export type SetLockedRequest = z.infer<typeof SetLockedRequest>;

export interface AdminAccountRow {
  id: number;
  username: string;
  displayName: string;
  mustChangePassword: boolean;
  isLocked: boolean;
  lockedUntil: string | null;
  failedLogins: number;
  createdAt: string;
  lastLoginAt: string | null;
  activeSessions: number;
  online: boolean;
}

export interface AdminWorldRow {
  id: string;
  name: string;
  mode: string;
  difficulty: string;
  status: string;
  ownerUsername: string | null;
  gameTick: number;
  saves: number;
  updatedAt: string;
  /** Currently running (someone is playing). */
  active: boolean;
  /** Created with a different balancing config than the current one. */
  configOutdated: boolean;
}

export interface AdminSaveRow {
  id: number;
  kind: 'autosave' | 'manual' | 'admin';
  gameTick: number;
  schemaVersion: number;
  createdAt: string;
  note: string | null;
}

export const SnapshotRequest = z.object({ note: z.string().trim().max(200).optional() }).strict();
export const RestoreRequest = z.object({ saveId: z.number().int().positive() }).strict();

// ---- slots (player) ----

export interface SlotsResponse {
  slotsPerAccount: number;
  difficulties: { id: string; name: string; description: string }[];
  defaultDifficulty: string;
  /** Bots per new world (M4: 1-3, default 2). */
  bots: { min: number; max: number; default: number };
  slots: {
    slot: number;
    world: null | {
      id: string;
      companyName: string;
      difficulty: string;
      mode: string;
      gameTick: number;
      updatedAt: string;
    };
  }[];
}

export const COMPANY_NAME_MIN = 2;
export const COMPANY_NAME_MAX = 30;

export const NewGameRequest = z
  .object({
    companyName: z.string().trim().min(COMPANY_NAME_MIN).max(COMPANY_NAME_MAX),
    difficulty: z.string().min(1).max(30),
    /** Number of bots; the server checks it against bots.yaml (min/max). */
    botCount: z.number().int().min(0).max(5).optional(),
    /** Victory conditions (M6); default: endless. */
    victory: z
      .array(z.enum(['market_leader', 'monopoly', 'technology', 'endless']))
      .min(1)
      .max(4)
      .optional(),
    /** Required when the slot is taken: the current company name, typed by the player. */
    replaceConfirm: z.string().max(60).optional(),
  })
  .strict();
export type NewGameRequest = z.infer<typeof NewGameRequest>;

export const DeleteGameRequest = z.object({ confirm: z.string().max(60) }).strict();

export interface AuditRow {
  id: number;
  at: string;
  actorType: string;
  actorName: string | null;
  action: string;
  target: string | null;
  ip: string | null;
  detail: string | null;
}

/** Error body of every non-2xx JSON response. */
export interface ApiError {
  error: string; // machine-readable code
  message: string; // German, shown to the user
  problems?: string[]; // e.g. password policy violations
}
