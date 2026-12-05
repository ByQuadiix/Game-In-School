import { hash, verify } from '@node-rs/argon2';

/** Algorithm.Argon2id (a const enum, which verbatimModuleSyntax cannot import). */
const ARGON2ID = 2;

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
  /** Burns the same time as a real check, so unknown usernames are not faster. */
  dummyVerify(password: string): Promise<void>;
}

export function createPasswordHasher(memoryKib: number, timeCost: number): PasswordHasher {
  const opts = { algorithm: ARGON2ID, memoryCost: memoryKib, timeCost, parallelism: 1 };
  let dummy: Promise<string> | null = null;
  return {
    hash: (password) => hash(password, opts),
    async verify(h, password) {
      try {
        return await verify(h, password);
      } catch {
        return false;
      }
    },
    async dummyVerify(password) {
      dummy ??= hash('dummy-password-for-timing-1!', opts);
      await verify(await dummy, password).catch(() => false);
    },
  };
}
