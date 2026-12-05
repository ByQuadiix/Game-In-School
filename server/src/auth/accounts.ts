import {
  checkPasswordPolicy,
  isValidUsername,
  normalizeUsername,
  PASSWORD_PROBLEM_TEXT,
  type MeResponse,
} from '@ki-firma/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { accounts, admins } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { lockDurationMs } from './lockout.ts';
import type { PasswordHasher } from './password.ts';

export type Account = typeof accounts.$inferSelect;
export type Admin = typeof admins.$inferSelect;

export function assertPasswordPolicy(password: string): void {
  const problems = checkPasswordPolicy(password);
  if (problems.length) {
    throw new AppError(
      400,
      'weak_password',
      'Das Passwort erfüllt die Regeln nicht.',
      problems.map((p) => PASSWORD_PROBLEM_TEXT[p]),
    );
  }
}

export function assertUsername(username: string): string {
  const name = normalizeUsername(username);
  if (!isValidUsername(name)) {
    throw new AppError(
      400,
      'invalid_username',
      'Benutzername: 3–20 Zeichen, nur a–z, 0–9, _ und -.',
    );
  }
  return name;
}

export const toMe = (a: Account): MeResponse => ({
  id: a.id,
  username: a.username,
  displayName: a.displayName,
  mustChangePassword: a.mustChangePassword,
});

const INVALID = () =>
  new AppError(401, 'invalid_credentials', 'Benutzername oder Passwort falsch.');

/** Shared login checks for players and admins (lockout, timing, counters). */
async function checkCredentials<
  T extends { passwordHash: string; failedLogins: number; lockedUntil: number | null },
>(
  row: T | undefined,
  password: string,
  hasher: PasswordHasher,
  now: number,
  update: (
    patch: Partial<Pick<T, 'failedLogins' | 'lockedUntil'>> & { lastLoginAt?: number },
  ) => void,
): Promise<T> {
  if (!row) {
    await hasher.dummyVerify(password);
    throw INVALID();
  }
  if (row.lockedUntil && row.lockedUntil > now) {
    const minutes = Math.ceil((row.lockedUntil - now) / 60_000);
    throw new AppError(
      429,
      'temporarily_locked',
      `Zu viele Fehlversuche. Bitte in ${minutes} Minute${minutes === 1 ? '' : 'n'} erneut versuchen.`,
    );
  }
  if (!(await hasher.verify(row.passwordHash, password))) {
    const failures = row.failedLogins + 1;
    const lockMs = lockDurationMs(failures);
    update({ failedLogins: failures, lockedUntil: lockMs ? now + lockMs : null } as never);
    throw INVALID();
  }
  update({ failedLogins: 0, lockedUntil: null, lastLoginAt: now } as never);
  return row;
}

export class AccountService {
  constructor(
    private readonly db: Db,
    private readonly hasher: PasswordHasher,
    private readonly clock: () => number = Date.now,
  ) {}

  byId(id: number): Account | undefined {
    return this.db.select().from(accounts).where(eq(accounts.id, id)).get();
  }

  byUsername(username: string): Account | undefined {
    return this.db
      .select()
      .from(accounts)
      .where(eq(accounts.username, normalizeUsername(username)))
      .get();
  }

  list(): Account[] {
    return this.db.select().from(accounts).orderBy(accounts.username).all();
  }

  async create(username: string, displayName: string, password: string): Promise<Account> {
    const name = assertUsername(username);
    assertPasswordPolicy(password);
    if (this.byUsername(name))
      throw new AppError(409, 'username_taken', 'Benutzername ist vergeben.');
    return this.db
      .insert(accounts)
      .values({
        username: name,
        displayName: displayName.trim() || name,
        passwordHash: await this.hasher.hash(password),
        mustChangePassword: true,
        createdAt: this.clock(),
      })
      .returning()
      .get();
  }

  async authenticate(username: string, password: string): Promise<Account> {
    const now = this.clock();
    const row = this.byUsername(username);
    const acc = await checkCredentials(row, password, this.hasher, now, (patch) =>
      this.db.update(accounts).set(patch).where(eq(accounts.id, row!.id)).run(),
    );
    if (acc.isLocked) throw new AppError(403, 'account_locked', 'Dieser Account ist gesperrt.');
    return this.byId(acc.id)!;
  }

  async changePassword(id: number, current: string, next: string): Promise<void> {
    const acc = this.byId(id);
    if (!acc || !(await this.hasher.verify(acc.passwordHash, current))) {
      throw new AppError(400, 'wrong_password', 'Das aktuelle Passwort ist falsch.');
    }
    assertPasswordPolicy(next);
    if (current === next) {
      throw new AppError(
        400,
        'same_password',
        'Das neue Passwort muss sich vom alten unterscheiden.',
      );
    }
    this.db
      .update(accounts)
      .set({ passwordHash: await this.hasher.hash(next), mustChangePassword: false })
      .where(eq(accounts.id, id))
      .run();
  }

  /** Admin reset: temporary password, must be changed at next login, lockout cleared. */
  async resetPassword(id: number, password: string): Promise<void> {
    assertPasswordPolicy(password);
    this.require(id);
    this.db
      .update(accounts)
      .set({
        passwordHash: await this.hasher.hash(password),
        mustChangePassword: true,
        failedLogins: 0,
        lockedUntil: null,
      })
      .where(eq(accounts.id, id))
      .run();
  }

  setLocked(id: number, locked: boolean): void {
    this.require(id);
    this.db
      .update(accounts)
      .set({ isLocked: locked, ...(locked ? {} : { failedLogins: 0, lockedUntil: null }) })
      .where(eq(accounts.id, id))
      .run();
  }

  delete(id: number): Account {
    const acc = this.require(id);
    this.db.delete(accounts).where(eq(accounts.id, id)).run();
    return acc;
  }

  require(id: number): Account {
    const acc = this.byId(id);
    if (!acc) throw new AppError(404, 'not_found', 'Account nicht gefunden.');
    return acc;
  }
}

export class AdminService {
  constructor(
    private readonly db: Db,
    private readonly hasher: PasswordHasher,
    private readonly clock: () => number = Date.now,
  ) {}

  byId(id: number): Admin | undefined {
    return this.db.select().from(admins).where(eq(admins.id, id)).get();
  }

  byUsername(username: string): Admin | undefined {
    return this.db
      .select()
      .from(admins)
      .where(eq(admins.username, normalizeUsername(username)))
      .get();
  }

  list(): Admin[] {
    return this.db.select().from(admins).orderBy(admins.username).all();
  }

  async create(username: string, password: string): Promise<Admin> {
    const name = assertUsername(username);
    assertPasswordPolicy(password);
    if (this.byUsername(name))
      throw new AppError(409, 'username_taken', 'Admin existiert bereits.');
    return this.db
      .insert(admins)
      .values({
        username: name,
        passwordHash: await this.hasher.hash(password),
        createdAt: this.clock(),
      })
      .returning()
      .get();
  }

  async authenticate(username: string, password: string): Promise<Admin> {
    const row = this.byUsername(username);
    await checkCredentials(row, password, this.hasher, this.clock(), (patch) =>
      this.db.update(admins).set(patch).where(eq(admins.id, row!.id)).run(),
    );
    return this.byId(row!.id)!;
  }

  async setPassword(id: number, password: string): Promise<void> {
    assertPasswordPolicy(password);
    this.db
      .update(admins)
      .set({ passwordHash: await this.hasher.hash(password), failedLogins: 0, lockedUntil: null })
      .where(eq(admins.id, id))
      .run();
  }

  async changePassword(id: number, current: string, next: string): Promise<void> {
    const adm = this.byId(id);
    if (!adm || !(await this.hasher.verify(adm.passwordHash, current))) {
      throw new AppError(400, 'wrong_password', 'Das aktuelle Passwort ist falsch.');
    }
    await this.setPassword(id, next);
  }
}
