import { afterEach, describe, expect, it } from 'vitest';
import { GOOD_PW, makeTestContext, type TestCtx } from '../test-utils.ts';
import { lockDurationMs } from './lockout.ts';

let ctx: TestCtx;
afterEach(() => ctx?.cleanup());

describe('database', () => {
  it('runs migrations and uses WAL mode', () => {
    ctx = makeTestContext();
    expect(ctx.dbh.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    const tables = ctx.dbh.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'accounts',
        'sessions',
        'admins',
        'worlds',
        'world_saves',
        'audit_log',
      ]),
    );
  });
});

describe('lockout', () => {
  it('locks after 5 failures with doubling durations up to 30 min', () => {
    expect([4, 5, 6, 7, 9, 10, 20].map((n) => lockDurationMs(n) / 60_000)).toEqual([
      0, 1, 2, 4, 16, 30, 30,
    ]);
  });
});

describe('AccountService', () => {
  it('creates accounts with normalized names and enforces the password policy', async () => {
    ctx = makeTestContext();
    const acc = await ctx.accounts.create('Lukas', 'Lukas M.', GOOD_PW);
    expect(acc.username).toBe('lukas');
    expect(acc.mustChangePassword).toBe(true);
    await expect(ctx.accounts.create('LUKAS', 'x', GOOD_PW)).rejects.toMatchObject({
      code: 'username_taken',
    });
    await expect(ctx.accounts.create('anna', 'x', 'short')).rejects.toMatchObject({
      code: 'weak_password',
      problems: expect.arrayContaining(['Mindestens eine Ziffer']),
    });
  });

  it('locks temporarily after 5 wrong passwords and unlocks after the lock time', async () => {
    ctx = makeTestContext();
    await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    for (let i = 0; i < 5; i++) {
      await expect(ctx.accounts.authenticate('anna', 'wrong')).rejects.toMatchObject({
        code: 'invalid_credentials',
      });
    }
    // Even the right password is refused while locked.
    await expect(ctx.accounts.authenticate('anna', GOOD_PW)).rejects.toMatchObject({
      code: 'temporarily_locked',
    });
    ctx.advance(61_000);
    const acc = await ctx.accounts.authenticate('Anna', GOOD_PW);
    expect(acc.failedLogins).toBe(0);
    expect(acc.lastLoginAt).not.toBeNull();
  });

  it('refuses admin-locked accounts and unknown users', async () => {
    ctx = makeTestContext();
    const acc = await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    ctx.accounts.setLocked(acc.id, true);
    await expect(ctx.accounts.authenticate('anna', GOOD_PW)).rejects.toMatchObject({
      code: 'account_locked',
    });
    await expect(ctx.accounts.authenticate('nobody', GOOD_PW)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });

  it('changes and resets passwords', async () => {
    ctx = makeTestContext();
    const acc = await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    await expect(ctx.accounts.changePassword(acc.id, 'wrong', 'Neu-12345')).rejects.toMatchObject({
      code: 'wrong_password',
    });
    await ctx.accounts.changePassword(acc.id, GOOD_PW, 'Neu-12345');
    expect(ctx.accounts.byId(acc.id)!.mustChangePassword).toBe(false);
    await ctx.accounts.resetPassword(acc.id, 'Temp-9999');
    expect(ctx.accounts.byId(acc.id)!.mustChangePassword).toBe(true);
    await expect(ctx.accounts.authenticate('anna', 'Temp-9999')).resolves.toBeTruthy();
  });
});

describe('SessionStore', () => {
  it('expires sessions after 2 h idle and 12 h absolute', async () => {
    ctx = makeTestContext();
    const acc = await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    const s = ctx.playerSessions;

    const idle = s.create(acc.id, '1.2.3.4', 'test');
    ctx.advance(2 * 3600_000 + 1);
    expect(s.validate(idle)).toBeNull();

    const active = s.create(acc.id, null, null);
    for (let h = 0; h < 11; h++) {
      ctx.advance(3600_000);
      expect(s.validate(active)).not.toBeNull(); // activity keeps it alive ...
    }
    ctx.advance(3600_000 + 1);
    expect(s.validate(active)).toBeNull(); // ... but not beyond 12 h
  });

  it('stores only a hash of the token and ends all sessions of an owner', async () => {
    ctx = makeTestContext();
    const acc = await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    const a = ctx.playerSessions.create(acc.id, null, null);
    const b = ctx.playerSessions.create(acc.id, null, null);
    const ids = ctx.dbh.sqlite.prepare('SELECT id FROM sessions').all() as { id: string }[];
    expect(ids.map((r) => r.id)).not.toContain(a);
    expect(ctx.playerSessions.countActive(acc.id)).toBe(2);
    const keep = ctx.playerSessions.validate(a)!;
    expect(ctx.playerSessions.destroyAllFor(acc.id, keep.id)).toBe(1);
    expect(ctx.playerSessions.validate(a)).not.toBeNull();
    expect(ctx.playerSessions.validate(b)).toBeNull();
  });
});
