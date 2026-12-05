import { describe, expect, it } from 'vitest';
import { checkPasswordPolicy, isValidUsername, normalizeUsername } from './index.ts';

describe('password policy', () => {
  it('accepts a password with 8 chars, a digit and a special char', () => {
    expect(checkPasswordPolicy('abcdef1!')).toEqual([]);
  });
  it('reports every problem', () => {
    expect(checkPasswordPolicy('abc')).toEqual(['too_short', 'no_digit', 'no_special']);
  });
  it('treats spaces and umlauts correctly', () => {
    expect(checkPasswordPolicy('Häuser 12')).toEqual([]); // space counts as special
    expect(checkPasswordPolicy('Häuserab12')).toEqual(['no_special']); // umlaut is a letter
  });
});

describe('usernames', () => {
  it('normalizes case and whitespace', () => {
    expect(normalizeUsername('  Lukas_1 ')).toBe('lukas_1');
  });
  it('validates allowed characters and length', () => {
    expect(isValidUsername('Lukas_1')).toBe(true);
    expect(isValidUsername('ab')).toBe(false);
    expect(isValidUsername('mit leerzeichen')).toBe(false);
    expect(isValidUsername('a'.repeat(21))).toBe(false);
  });
});
