// German game texts (CLAUDE.md 2: game texts live in text files, code stays English).
import type { ActionError, ServerProblem } from '@ki-firma/shared/sim';

type Params = Record<string, string | number> | undefined;
const num = (v: unknown, digits = 0) =>
  typeof v === 'number'
    ? v.toLocaleString('de-DE', { maximumFractionDigits: digits })
    : String(v ?? '');

export const ACTION_ERROR: Record<ActionError, (p: Params) => string> = {
  unknown_company: () => 'Du bist gerade in keinem Spiel.',
  unknown_component: () => 'Dieses Bauteil gibt es nicht.',
  not_available: () => 'Dieses Bauteil ist noch nicht verfügbar.',
  out_of_stock: (p) => `Nicht genug auf Lager beim Händler (noch ${num(p?.stock)}).`,
  not_enough_money: (p) => `Nicht genug Geld: ${num(p?.cost, 2)} € nötig.`,
  unknown_item: () => 'Dieses Teil ist nicht mehr da.',
  not_a_chassis: () => 'Das ist kein Gehäuse.',
  unknown_rack: () => 'Dieses Rack gibt es nicht.',
  rack_full: (p) => `Im Rack ist nicht genug Platz (frei: ${num(p?.free)} HE).`,
  unknown_server: () => 'Diesen Server gibt es nicht mehr.',
  server_running: () => 'Schalte den Server zuerst aus.',
  server_not_empty: () => 'Baue zuerst alle Teile aus.',
  slot_full: (p) => `Alle passenden Plätze sind belegt (${num(p?.slots)}).`,
  cannot_install: () => 'Dieses Teil kann man nicht einbauen.',
  server_incomplete: (p) =>
    `Server startet nicht: ${SERVER_PROBLEM[(p?.problem as ServerProblem) ?? 'no_gpu']}.`,
  fuse_blown: (p) => `Die Sicherung ist durchgebrannt. Ersetze sie zuerst (${num(p?.cost)} €).`,
  fuse_ok: () => 'Die Sicherung ist in Ordnung.',
  unknown_site: () => 'Diesen Standort gibt es nicht.',
  site_too_hot: (p) => `Der Raum ist zu heiß (${num(p?.temperature)} °C). Lass ihn erst abkühlen.`,
  unknown_model: () => 'Dieses Modell ist nicht verfügbar.',
  model_too_big: (p) =>
    `Zu wenig Grafikspeicher: ${num(p?.need)} GB nötig, ${num(p?.have)} GB vorhanden.`,
};

export const SERVER_PROBLEM: Record<ServerProblem, string> = {
  no_gpu: 'keine Grafikkarte',
  no_cpu: 'kein Prozessor',
  no_ram: 'kein Arbeitsspeicher',
  no_storage: 'kein Speicher (SSD)',
  no_psu: 'kein Netzteil',
  psu_too_small: 'Netzteil zu schwach',
};

export const LIMIT_TEXT = {
  cpu_bottleneck: 'Prozessor bremst: zu wenig Kerne für die Grafikkarten',
  ram_too_small: 'Zu wenig Arbeitsspeicher für den Grafikspeicher',
} as const;

export const STATUS_TEXT = {
  off: 'aus',
  running: 'läuft',
  throttled: 'gedrosselt (zu warm)',
  overheated: 'überhitzt, abgeschaltet',
} as const;

export const COMPONENT_TYPE = {
  gpu: 'Grafikkarten',
  cpu: 'Prozessoren',
  ram: 'Arbeitsspeicher',
  storage: 'Speicher',
  psu: 'Netzteile',
  chassis: 'Gehäuse',
} as const;

export function logText(code: string, p: Params, componentName: (id: string) => string): string {
  switch (code) {
    case 'company_founded':
      return `${p?.name} ist gegründet. Viel Erfolg!`;
    case 'delivery_arrived':
      return `Lieferung angekommen: ${num(p?.count)}× ${componentName(String(p?.componentId))}`;
    case 'server_throttled':
      return `${p?.server} wird gedrosselt, der Raum ist zu warm.`;
    case 'fuse_blown':
      return `Die Sicherung ist durchgebrannt: ${num(p?.loadKw, 2)} kW bei Volllast, der Anschluss schafft ${num(p?.capacityKw, 1)} kW. Alle Server sind aus.`;
    case 'fuse_replaced':
      return `Neue Sicherung eingesetzt (${num(p?.cost)} €).`;
    case 'site_overheated':
      return `Überhitzung (${num(p?.temperature)} °C)! Alle Server wurden abgeschaltet.`;
    default:
      return code;
  }
}

export const LEFT_REASON: Record<string, string> = {
  restored:
    'Der Admin hat einen älteren Spielstand wiederhergestellt. Du kannst gleich weiterspielen.',
  deleted: 'Dieses Spiel wurde gelöscht.',
  replaced: 'Dieses Spiel wurde durch ein neues ersetzt.',
  world_crashed: 'Im Spiel ist ein Fehler aufgetreten. Der letzte Spielstand ist gesichert.',
  server_shutdown: 'Der Server wird neu gestartet. Dein Spielstand ist gesichert.',
};

export const eur = (v: number, digits = 0) =>
  v.toLocaleString('de-DE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
export const fmt = num;

/** "Tag 3, 14:00" from a tick (1 tick = 1 hour). */
export function gameTime(tick: number): string {
  return `Tag ${Math.floor(tick / 24) + 1}, ${String(tick % 24).padStart(2, '0')}:00`;
}
