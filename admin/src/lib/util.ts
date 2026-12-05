/** Random temporary password that satisfies the policy, e.g. "kwmpt-4821". */
export function generatePassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const rnd = crypto.getRandomValues(new Uint32Array(9));
  const part = Array.from(rnd.slice(0, 5), (n) => letters[n % letters.length]).join('');
  const digits = Array.from(rnd.slice(5), (n) => String(n % 10)).join('');
  return `${part}-${digits}`;
}

const dtf = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso: string | null) => (iso ? dtf.format(new Date(iso)) : '–');
