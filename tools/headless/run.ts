// Headless balancing runner (CONCEPT 8.5): simulates a world without client and
// without real time and prints one CSV line per game day.
//
//   npm run sim -- --days 180 --difficulty normal --price 0.6 --seed 1 [--out file.csv] [--config dir]
import { loadConfig } from '@ki-firma/shared/config';
import {
  createWorld,
  DEFAULT_DUMMY,
  dummyPlayerStep,
  tick,
  type WorldState,
} from '@ki-firma/shared/sim';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    days: { type: 'string', default: '180' },
    difficulty: { type: 'string', default: 'normal' },
    price: { type: 'string', default: String(DEFAULT_DUMMY.price) },
    seed: { type: 'string', default: '1' },
    reserve: { type: 'string', default: String(DEFAULT_DUMMY.reserve) },
    out: { type: 'string' },
    config: { type: 'string' },
    quiet: { type: 'boolean', default: false },
    bots: { type: 'string', default: '0' },
  },
});

const root = resolve(import.meta.dirname, '../..');
const { config, hash } = loadConfig(
  resolve(root, 'config'),
  args.config ? resolve(args.config) : undefined,
);
const days = Number(args.days);
const state: WorldState = createWorld(config, {
  seed: Number(args.seed),
  difficulty: args.difficulty!,
  companies: [
    { name: 'Dummy', controller: { kind: 'human', accountId: 0 } },
    ...Array.from({ length: Number(args.bots) }, (_, i) => {
      const p = config.bots.personalities[i % config.bots.personalities.length]!;
      return { name: p.name, controller: { kind: 'bot' as const, personality: p.id } };
    }),
  ],
});
const cid = Object.keys(state.companies)[0]!;
const c = state.companies[cid]!;
const opts = { ...DEFAULT_DUMMY, price: Number(args.price), reserve: Number(args.reserve) };
let fullDay: number | null = null;
const marks: Record<string, number> = {};
const mark = (k: string, cond: boolean) => {
  if (cond && marks[k] === undefined) marks[k] = Math.floor(state.tick / 24);
};
const VALUE_MARKS = [500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 25_000_000];

const t0 = performance.now();
for (let h = 0; h < days * 24; h++) {
  dummyPlayerStep(state, cid, config, opts);
  tick(state, config);
  if (fullDay === null && c.log.some((l) => l.code === 'milestone_garage_full'))
    fullDay = Math.floor(state.tick / 24);
  mark('phase2', c.phase >= 2);
  mark(
    'colocation',
    c.sites.some((st) => st.type !== 'garage'),
  );
  mark('own_model', Object.keys(c.ownModels).length > 0);
  mark('phase3', c.phase >= 3);
  mark(
    'hall',
    c.sites.some((st) => !!config.sites.sites.find((d) => d.id === st.type)?.build),
  );
  for (const v of VALUE_MARKS) mark(`value_${v}`, c.firmValue >= v);
}
const ms = performance.now() - t0;

const header =
  'day,money,revenue,power,rent,purchases,capacity_mtok_h,served_mtok,won_mtok,share_hobby,share_startup,reputation';
const lines = c.history.map((d) =>
  [
    d.day,
    d.money.toFixed(0),
    d.revenue.toFixed(1),
    d.powerCost.toFixed(1),
    d.rent.toFixed(1),
    d.purchases.toFixed(0),
    d.capacityMtokPerHour.toFixed(2),
    d.servedMtok.toFixed(1),
    d.wonMtok.toFixed(1),
    (d.shares['hobby/chat'] ?? 0).toFixed(3),
    (d.shares['startup/chat'] ?? 0).toFixed(3),
    d.reputation.toFixed(1),
  ].join(','),
);
const csv = [header, ...lines].join('\n') + '\n';
if (args.out) writeFileSync(args.out, csv);

// Summary for humans.
const firstPositive = c.history.findIndex(
  (d, i) => i > 0 && d.money >= c.history[0]!.money + c.history[0]!.purchases,
);
const rack = c.sites[0]!.racks[0]!;
const sum = (k: 'revenue' | 'powerCost' | 'rent' | 'purchases') =>
  c.history.reduce((a, d) => a + d[k], 0);
console.log(
  `config ${hash}, ${days} Tage, Schwierigkeit ${args.difficulty}, Preis ${opts.price} €/Mio. Token, Seed ${args.seed}`,
);
console.log(
  `Simulationszeit: ${ms.toFixed(0)} ms (${((days * 24) / (ms / 1000)).toFixed(0)} Ticks/s)`,
);
console.log(
  `Ende: Geld ${c.money.toFixed(0)} €, Server ${rack.servers.length} (${rack.servers.filter((s) => s.on).length} an), Ruf ${c.reputation.toFixed(1)}, Raum ${c.sites[0]!.temperatureC.toFixed(1)} °C, Last ${c.sites[0]!.loadKw.toFixed(2)} kW`,
);
console.log(
  `Summe: Umsatz ${sum('revenue').toFixed(0)} €, Strom ${sum('powerCost').toFixed(0)} €, Miete ${sum('rent').toFixed(0)} €, Einkäufe ${sum('purchases').toFixed(0)} €`,
);
console.log(
  `Marktanteil Ende: Hobby ${((c.shares['hobby/chat'] ?? 0) * 100).toFixed(1)} %, Startup ${((c.shares['startup/chat'] ?? 0) * 100).toFixed(1)} %, Auslastung ${(c.lastHour.utilization * 100).toFixed(0)} %, Zuverlässigkeit ${(c.reliability * 100).toFixed(1)} %`,
);
console.log(
  `Erster Tag mit mehr Geld als vor dem ersten Kauf: ${firstPositive < 0 ? 'nie' : `Tag ${c.history[firstPositive]!.day}`}`,
);
// Firmenwert (CONCEPT 5.8): money + hardware residual value + 3x annual profit.
// [Annahme] residual value = 50 % of what was spent on hardware and upgrades.
const last30 = c.history.slice(-30);
const yearlyProfit =
  (last30.reduce((a, d) => a + d.revenue - d.powerCost - d.rent, 0) / Math.max(1, last30.length)) *
  365;
const invested = c.history.reduce((a, d) => a + d.purchases + d.otherCosts, 0);
const firmValue = c.money + invested * 0.5 + 3 * yearlyProfit;
console.log(`Firmenwert: ${firmValue.toFixed(0)} € (Gewinn/Jahr ${yearlyProfit.toFixed(0)} €)`);
const rk = c.sites[0]!;
console.log(
  `Garage: Ausbau ${rk.upgrades.join(', ') || '–'}, Forschung ${c.research.completed.join(', ') || '–'}`,
);
console.log(
  `Garage ausgereizt: ${fullDay === null ? 'nicht erreicht' : `Tag ${fullDay} (${((fullDay * 24 * config.economy.tick_ms_at_1x) / 3_600_000).toFixed(2)} h Echtzeit bei 1×)`}`,
);
const hoursAt1x = (day: number | undefined) =>
  day === undefined
    ? 'nicht erreicht'
    : `Tag ${day} (${((day * 24 * config.economy.tick_ms_at_1x) / 3_600_000).toFixed(2)} h)`;
console.log(
  `Phase 2: ${hoursAt1x(marks.phase2)}, Rechenzentrum: ${hoursAt1x(marks.colocation)}, eigenes Modell: ${hoursAt1x(marks.own_model)}`,
);
console.log(`Phase 3: ${hoursAt1x(marks.phase3)}, eigene Halle: ${hoursAt1x(marks.hall)}`);
console.log(
  `Firmenwert ${VALUE_MARKS.map((v) => `${v / 1e6} Mio.: ${hoursAt1x(marks[`value_${v}`])}`).join(', ')}; Ende ${c.firmValue.toFixed(0)} €`,
);
const byService: Record<string, number> = {};
let contractRev = 0;
let penalties = 0;
let salaries = 0;
for (const d of c.history) {
  for (const [svc, v] of Object.entries(d.byService ?? {}))
    byService[svc] = (byService[svc] ?? 0) + v.revenue;
  contractRev += d.contractRevenue ?? 0;
  penalties += d.penalties ?? 0;
  salaries += d.salaries ?? 0;
}
console.log(
  `Umsatz je Dienst: ${Object.entries(byService)
    .map(([k, v]) => `${k} ${v.toFixed(0)} €`)
    .join(
      ', ',
    )}; Verträge ${contractRev.toFixed(0)} €, Strafen ${penalties.toFixed(0)} €, Gehälter ${salaries.toFixed(0)} €`,
);
console.log(
  `Spieler: Standorte ${c.sites.map((st) => `${st.type}(${st.racks.length})`).join(' ')}, Server ${c.sites.flatMap((st) => st.racks.flatMap((r) => r.servers)).length}, Personal ${JSON.stringify(c.staff)}, Modelle ${JSON.stringify(c.ownModels)}, Schulden ${c.loans.reduce((a, l) => a + l.principal, 0).toFixed(0)} €, Status ${c.status}`,
);
for (const b of Object.values(state.companies).filter((x) => x.controller.kind === 'bot')) {
  const bs = b.sites.flatMap((st) => st.racks.flatMap((r) => r.servers));
  console.log(
    `Bot ${b.name}: Geld ${b.money.toFixed(0)} €, Server ${bs.length} (${bs.filter((x) => x.on).length} an), Preis ${(b.prices.chat ?? 0).toFixed(2)} €, ` +
      `Anteil Hobby ${((b.shares['hobby/chat'] ?? 0) * 100).toFixed(1)} % / Startup ${((b.shares['startup/chat'] ?? 0) * 100).toFixed(1)} %, Ruf ${b.reputation.toFixed(0)}, ` +
      `Phase ${b.phase}, Standorte ${b.sites.map((st) => `${st.type}(${st.racks.length})`).join(' ')}, Personal ${JSON.stringify(b.staff)}, ` +
      `Ausbau ${b.sites[0]!.upgrades.join(', ') || '–'}, Forschung ${b.research.completed.join(', ') || '–'}`,
  );
}
if (!args.quiet) {
  console.log('\nTag  Geld    Umsatz/Tag  Kapazität  Hobby  Startup  Ruf');
  for (const d of c.history.filter((_, i) => i % 15 === 0 || i === c.history.length - 1)) {
    console.log(
      `${String(d.day).padStart(3)}  ${d.money.toFixed(0).padStart(6)}  ${d.revenue.toFixed(0).padStart(9)}  ${d.capacityMtokPerHour.toFixed(1).padStart(9)}  ${((d.shares['hobby/chat'] ?? 0) * 100).toFixed(1).padStart(5)}  ${((d.shares['startup/chat'] ?? 0) * 100).toFixed(1).padStart(6)}  ${d.reputation.toFixed(0).padStart(3)}`,
    );
  }
}
