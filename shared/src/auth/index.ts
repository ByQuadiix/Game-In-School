// Rules shared by server (enforcement) and UIs (instant feedback).

export const USERNAME_RE = /^[a-z0-9_-]{3,20}$/;

/** Usernames are case-insensitive: always store and compare the normalized form. */
export function normalizeUsername(name: string): string {
  return name.trim().toLowerCase();
}

export function isValidUsername(name: string): boolean {
  return USERNAME_RE.test(normalizeUsername(name));
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordProblem = 'too_short' | 'too_long' | 'no_digit' | 'no_special';

/** Policy (decided 2026-12-05): at least 8 chars, at least one digit and one special character. */
export function checkPasswordPolicy(password: string): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push('too_short');
  if (password.length > PASSWORD_MAX_LENGTH) problems.push('too_long');
  if (!/\d/.test(password)) problems.push('no_digit');
  if (!/[^\p{L}\p{N}]/u.test(password)) problems.push('no_special');
  return problems;
}

export const PASSWORD_PROBLEM_TEXT: Record<PasswordProblem, string> = {
  too_short: `Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`,
  too_long: `Höchstens ${PASSWORD_MAX_LENGTH} Zeichen`,
  no_digit: 'Mindestens eine Ziffer',
  no_special: 'Mindestens ein Sonderzeichen (z. B. ! ? # - _ .)',
};
