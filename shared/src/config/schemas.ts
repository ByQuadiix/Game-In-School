import { z } from 'zod';

// One Zod schema per YAML file in config/. Schemas are strict so that typos in
// keys are reported instead of silently ignored. M1 only has economy.yaml;
// the other files from CONCEPT 12 follow with the simulation (M2+).

export const EconomyConfig = z
  .object({
    /** Save slots per account (CONCEPT 5.12, assumption A4). */
    slots_per_account: z.number().int().min(1).max(10),
    /** Real-time milliseconds per tick at speed 1x (1 tick = 1 game hour). */
    tick_ms_at_1x: z.number().int().min(100).max(60_000),
  })
  .strict();
export type EconomyConfig = z.infer<typeof EconomyConfig>;

export const CONFIG_FILES = {
  economy: { file: 'economy.yaml', schema: EconomyConfig },
} as const;

export type ConfigName = keyof typeof CONFIG_FILES;
export type GameConfig = { [K in ConfigName]: z.infer<(typeof CONFIG_FILES)[K]['schema']> };
