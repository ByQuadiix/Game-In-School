import type { StaffRole } from '../config/schemas.ts';
import type { Catalog } from './catalog.ts';
import { HOURS_PER_DAY, type Company } from './types.ts';

export const staffCount = (c: Company, role: StaffRole) => c.staff[role] ?? 0;

const role = (cat: Catalog, id: StaffRole) => cat.config.staff.roles.find((r) => r.id === id);

/** Research points per hour from hired researchers. */
export function staffFp(c: Company, cat: Catalog): number {
  return staffCount(c, 'researcher') * (role(cat, 'researcher')?.fp_per_hour ?? 0);
}

/** Share of the normal repair time (technicians make repairs faster). */
export function repairShare(c: Company, cat: Catalog): number {
  const r = role(cat, 'technician');
  if (!r) return 1;
  return Math.max(
    r.min_repair_share ?? 0.25,
    1 / (1 + (r.repair_speed ?? 0) * staffCount(c, 'technician')),
  );
}

/** Multiplier for how fast customers switch (sales). */
export function salesShiftMul(c: Company, cat: Catalog): number {
  return 1 + (role(cat, 'sales')?.share_shift_bonus ?? 0) * staffCount(c, 'sales');
}

/** Extra target reputation from support staff. */
export function supportReputation(c: Company, cat: Catalog): number {
  const r = role(cat, 'support');
  if (!r) return 0;
  return Math.min(
    r.max_reputation_bonus ?? Infinity,
    (r.reputation_bonus ?? 0) * staffCount(c, 'support'),
  );
}

/** Monthly salaries of all staff. */
export function monthlySalaries(c: Company, cat: Catalog): number {
  return cat.config.staff.roles.reduce((a, r) => a + r.salary_per_month * staffCount(c, r.id), 0);
}

/** Hourly: pays salaries (monthly salary spread over the hours of a game month). */
export function paySalaries(c: Company, cat: Catalog): number {
  const perHour = monthlySalaries(c, cat) / (cat.config.economy.days_per_month * HOURS_PER_DAY);
  c.money -= perHour;
  c.today.salaries = (c.today.salaries ?? 0) + perHour;
  return perHour;
}
