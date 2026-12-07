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
  not_available: (p) =>
    p?.phase ? `Gibt es erst ab Phase ${p.phase}.` : 'Dieses Bauteil ist noch nicht verfügbar.',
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
  unknown_research: () => 'Diesen Forschungsknoten gibt es nicht.',
  research_done: () => 'Das ist schon erforscht.',
  research_already: () => 'Das wird schon erforscht oder steht in der Warteschlange.',
  research_locked: () => 'Dafür fehlt noch eine Voraussetzung.',
  not_enough_data: (p) =>
    `Zu wenig Trainingsdaten: ${num(p?.need)} nötig, ${num(p?.have)} vorhanden.`,
  no_event: () => 'Dieses Ereignis ist schon vorbei.',
  option_locked: () => 'Diese Möglichkeit hast du gerade nicht.',
  unknown_upgrade: () => 'Diesen Ausbau gibt es nicht.',
  upgrade_owned: () => 'Das ist schon gebaut oder in Arbeit.',
  upgrade_locked: () => 'Dafür fehlt noch eine Voraussetzung.',
  bankrupt: () => 'Deine Firma ist insolvent.',
  loan_limit: (p) => `So viel leiht dir die Bank nicht. Möglich sind noch ${num(p?.max)} €.`,
  no_debt: () => 'Du hast keine Schulden.',
  unknown_role: () => 'Diese Rolle gibt es nicht.',
  site_power_exceeded: (p) =>
    `Das Strombudget der gemieteten Racks reicht nicht: ${num(p?.needKw, 2)} kW nötig, ${num(p?.capacityKw, 1)} kW gemietet. Miete ein weiteres Rack.`,
  site_open: () => 'Mit diesem Anbieter hast du schon einen Vertrag.',
  not_colocation: () => 'Das geht nur bei Colocation-Anbietern.',
  max_racks: (p) => `Mehr als ${num(p?.max)} Racks vermietet dieser Anbieter nicht.`,
  rack_not_empty: () => 'Das Rack ist nicht leer. Ziehe die Server zuerst um.',
  site_not_empty: () => 'Der Standort ist nicht leer. Ziehe zuerst alle Server um.',
  last_site: () => 'Das ist dein letzter Standort.',
  unknown_blueprint: () => 'Diesen Bauplan gibt es nicht mehr.',
  too_many_blueprints: (p) => `Mehr als ${num(p?.max)} Baupläne gehen nicht. Lösche einen alten.`,
  too_many_orders: (p) => `Mehr als ${num(p?.max)} Bauaufträge gleichzeitig gehen nicht.`,
  no_technician: () => 'Für Bauaufträge brauchst du mindestens einen Techniker (Reiter Personal).',
  unknown_order: () => 'Diesen Bauauftrag gibt es nicht mehr.',
  unknown_model: () => 'Dieses Modell ist nicht verfügbar.',
  service_locked: () => 'Diesen Dienst kannst du noch nicht anbieten.',
  unknown_contract: () => 'Dieses Angebot gibt es nicht mehr.',
  site_not_ready: () => 'Das Rechenzentrum wird noch gebaut.',
  region_locked: (p) => `In diese Region kannst du erst ab Phase ${num(p?.phase)}.`,
  too_many_contracts: (p) => `Mehr als ${num(p?.max)} Verträge gleichzeitig gehen nicht.`,
  model_wrong_service: () => 'Dieses Modell kann diesen Dienst nicht.',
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
  down: 'defekt',
} as const;

export const COMPONENT_TYPE = {
  gpu: 'Grafikkarten',
  cpu: 'Prozessoren',
  ram: 'Arbeitsspeicher',
  storage: 'Speicher',
  psu: 'Netzteile',
  chassis: 'Gehäuse',
} as const;

export interface LogNames {
  component: (id: string) => string;
  event: (id: string) => string;
  option: (eventId: string, optionId: string) => string;
  research: (id: string) => string;
  upgrade: (id: string) => string;
  role: (id: string) => string;
  site: (id: string) => string;
  model: (id: string) => string;
}

export function logText(code: string, p: Params, names: LogNames): string {
  const componentName = names.component;
  switch (code) {
    case 'event_started':
      return `Ereignis: ${names.event(String(p?.eventId))}`;
    case 'event_resolved':
      return `${names.event(String(p?.eventId))}: ${names.option(String(p?.eventId), String(p?.optionId))}${p?.auto ? ' (automatisch)' : ''}`;
    case 'research_done':
      return `Forschung abgeschlossen: ${names.research(String(p?.nodeId))}`;
    case 'milestone_garage_full':
      return 'Meilenstein: Die Garage ist ausgereizt. Mehr geht hier nicht. Mit der Forschung „Colocation-Know-how“ mietest du Racks in einem Rechenzentrum.';
    case 'phase_reached':
      return `Neue Phase erreicht: ${PHASE_NAME[Number(p?.phase)] ?? p?.phase}. Neue Hardware und Möglichkeiten sind freigeschaltet.`;
    case 'money_negative':
      return `Dein Konto ist im Minus! Nach ${num(p?.days)} Tagen im Minus ist die Firma insolvent.`;
    case 'bankruptcy_warning':
      return `Achtung: Noch ${num(p?.days)} Tage bis zur Insolvenz. Spare Kosten oder nimm einen Kredit auf.`;
    case 'bankrupt':
      return 'Die Firma ist insolvent.';
    case 'bailout':
      return 'Ein Investor rettet die Firma und übernimmt 30 %. Dein Ruf leidet.';
    case 'staff_hired':
      return `${num(p?.count)} × ${names.role(String(p?.role))} eingestellt.`;
    case 'staff_fired':
      return `${num(p?.count)} × ${names.role(String(p?.role))} entlassen.`;
    case 'site_opened':
      return `Vertrag mit ${names.site(String(p?.siteType))} abgeschlossen (Einrichtung ${num(p?.cost)} €).`;
    case 'site_construction':
      return `Bau gestartet: ${names.site(String(p?.siteType))} (${num(p?.cost)} €, ${num(p?.days)} Tage).`;
    case 'site_built':
      return `${names.site(String(p?.siteType))} ist fertig gebaut.`;
    case 'site_closed':
      return `${names.site(String(p?.siteType))} gekündigt.`;
    case 'server_arrived':
      return `${p?.server} ist am neuen Platz angekommen.`;
    case 'build_ordered':
      return `Bauauftrag „${p?.name}“: ${num(p?.count)} Server bestellt (${num(p?.cost)} €).`;
    case 'build_server':
      return `Bauauftrag „${p?.name}“: ${p?.server} ist fertig.`;
    case 'build_server_off':
      return `Bauauftrag „${p?.name}“: ${p?.server} ist fertig, ließ sich aber nicht einschalten.`;
    case 'build_no_space':
      return `Bauauftrag „${p?.name}“ wartet: Am Standort ist kein Platz im Rack.`;
    case 'build_done':
      return `Bauauftrag „${p?.name}“ abgeschlossen: ${num(p?.count)} Server gebaut.`;
    case 'contract_offer':
      return `Neues Vertragsangebot von ${p?.customer} (Reiter Verträge).`;
    case 'contract_accepted':
      return `Vertrag mit ${p?.customer} abgeschlossen.`;
    case 'contract_breach':
      return `Vertrag mit ${p?.customer}: Zusage verfehlt (${num(p?.served, 1)} % bedient). Strafe ${num(p?.penalty)} €.`;
    case 'contract_ended':
      return `Vertrag mit ${p?.customer} ist ausgelaufen${Number(p?.breaches) ? '' : ', alles erfüllt'}.`;
    case 'contract_done':
      return `Training für ${p?.customer} fertig: ${num(p?.amount)} € bezahlt.`;
    case 'contract_failed':
      return `Training für ${p?.customer} nicht rechtzeitig fertig. Strafe ${num(p?.penalty)} €.`;
    case 'contract_cancelled':
      return `Vertrag mit ${p?.customer} gekündigt (${num(p?.fee)} €).`;
    case 'victory':
      return `Sieg: ${VICTORY_NAME[String(p?.kind)] ?? p?.kind}! Du kannst weiterspielen.`;
    case 'own_model_ready':
      return `Training fertig: ${p?.name} erreicht Qualität ${num(p?.quality)}. Wähle es im Reiter „Server“.`;
    case 'model_released':
      return `Neues Open-Weight-Modell: ${names.model(String(p?.modelId))}. Kunden erwarten jetzt mehr Qualität${Number(p?.phase) > 1 ? ` (nutzbar ab Phase ${p?.phase})` : ''}.`;
    case 'loan_taken':
      return `Kredit über ${num(p?.amount)} € aufgenommen.`;
    case 'upgrade_done':
      return `Ausbau fertig: ${names.upgrade(String(p?.upgradeId))}`;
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

/** Names for log entries from the world's config. */
export function logNames(cat: import('@ki-firma/shared/sim').Catalog): LogNames {
  const cfg = cat.config;
  const safe = (f: () => string | undefined, id: string) => {
    try {
      return f() ?? id;
    } catch {
      return id;
    }
  };
  return {
    component: (id) => safe(() => cat.component(id).name, id),
    event: (id) => cfg.events.events.find((e) => e.id === id)?.title.replace(/!$/, '') ?? id,
    option: (eid, oid) =>
      cfg.events.events.find((e) => e.id === eid)?.options.find((o) => o.id === oid)?.label ?? oid,
    research: (id) => {
      const n = cfg.research.nodes.find((x) => x.id === id);
      return n ? `${n.id} ${n.name}` : id;
    },
    upgrade: (id) =>
      cfg.sites.sites.flatMap((s) => s.upgrades).find((u) => u.id === id)?.name ?? id,
    role: (id) => cfg.staff.roles.find((r) => r.id === id)?.name ?? id,
    model: (id) => cat.model(id)?.name ?? id,
    site: (id) => cfg.sites.sites.find((x) => x.id === id)?.name ?? id,
  };
}

/** "Wusstest du?" tips (CONCEPT 5.1): real concepts behind the game, short and plain. */
export const TIPS: string[] = [
  'Ein Token ist ein Wortstück, etwa drei Viertel eines Wortes. Eine Million Token sind ungefähr 750.000 Wörter.',
  'Ein Sprachmodell muss komplett in den Grafikspeicher (VRAM) passen. Kiwi-8B braucht 10 GB, eine gebrauchte VX-8 hat 12 GB.',
  'Open-Weight-Modelle darf jeder herunterladen und betreiben. Deshalb kann die Konkurrenz dasselbe Modell anbieten wie du.',
  'PUE heißt Power Usage Effectiveness: Gesamtstrom geteilt durch den Strom der Server. Deine Garage hat 1,3, also kosten Lüfter und Kühlung 30 % extra.',
  'Batching rechnet mehrere Anfragen gleichzeitig. So ist die Grafikkarte besser ausgelastet und schafft mehr pro Stunde.',
  'Quantisierung speichert ein Modell mit weniger Bits, zum Beispiel 8 statt 16. Es braucht weniger Speicher und rechnet schneller, wird aber minimal ungenauer.',
  'Beim Fine-Tuning wird ein fertiges Modell mit eigenen Daten nachtrainiert. Das ist viel billiger, als ein Modell neu zu trainieren.',
  'Kunden merken, wenn deine Server überlastet sind: Anfragen bleiben liegen. Das senkt die Zuverlässigkeit und mit der Zeit deinen Ruf.',
  'Rechenzentren messen ihre Zuverlässigkeit in „Neunen“: 99,9 % Verfügbarkeit heißt höchstens etwa 9 Stunden Ausfall im Jahr.',
];

export const VICTORY_NAME: Record<string, string> = {
  market_leader: 'Marktführer',
  monopoly: 'Monopol',
  technology: 'Technologie',
  endless: 'Endlos',
};

export const PHASE_NAME: Record<number, string> = {
  1: 'Garage',
  2: 'Wachstum',
  3: 'Expansion',
  4: 'Late Game',
};
