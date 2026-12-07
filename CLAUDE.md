# CLAUDE.md: Übergabe & Arbeitsanweisungen für Agents

Diese Datei wird von Claude Code automatisch geladen. Sie enthält alles, was ein neuer Agent wissen
muss, um an diesem Projekt weiterzuarbeiten, ohne bei 0 anzufangen.

**Quelle der Wahrheit für Game Design und Architektur ist [`CONCEPT.md`](CONCEPT.md).** Lies sie
vor jeder größeren Arbeit (mindestens Kapitel 1, 3, 4, 10, 11). Diese Datei hier ergänzt
Arbeitsweise, Umgebung, Fallstricke und Konventionen.

---

## 1. Projekt in 30 Sekunden

- Browserbasiertes **Semi-3D-Tycoon-Spiel „KI-Firma“** (Arbeitstitel): KI-Firma aufbauen,
  Rechenzentren betreiben, forschen, gegen Bot-Firmen antreten, im Late Game eigene Hardware bauen.
- Gespielt auch an **Schul-PCs**: nur Chrome, keine Installation, schwache Onboard-Grafik.
- **Autoritativer Server** simuliert tick-basiert; der Client stellt nur dar und schickt Aktionen.
- Hosting: **Docker Compose im Homelab** des Users hinter dem Reverse Proxy **Zoraxy** (TLS dort).
- Max. 2 gleichzeitige Spieler, ca. 4 Accounts insgesamt.
- **Status (2026-12-04):** Konzept fertig (`CONCEPT.md`). **M0 abgeschlossen**: PC-Diagnose gebaut
  (`tools/diagnose/`) und an einem Schul-PC ausgeführt. Ergebnis ist das verbindliche
  **Mindestsystem: [`docs/MINDESTSYSTEM.md`](docs/MINDESTSYSTEM.md)** (Intel UHD 630, überall 60 FPS).
  **2026-12-05:** Dev-Laptop eingerichtet und geprüft (Abschnitt 4.2). **M1 (Fundament) fertig**,
  läuft im Homelab hinter Zoraxy (bestätigt 2026-12-06), per Fast-Forward auf `main`.
  **2026-12-06: M2 (Simulationskern) fertig** und per Fast-Forward auf `main`:
  deterministische Simulation, Welten in Worker-Threads, Slots, Autosave, Snapshots, schlichte
  spielbare Oberfläche, Headless-Runner. Details, Annahmen und Offenes: Abschnitt 6.
  **2026-12-06: M3 (MVP Phase 1) fertig** und per Fast-Forward auf `main`: Ereignisse,
  Forschung, Training, Garagen-Ausbau, Bot BilligByte, lebendige 3D-Garage, Übersicht mit Graphen,
  Erste Schritte, Balancing (Garage nach ~1,5–1,8 h bei 1× ausgereizt). **Offen:** Abnahme am
  Schul-PC (User testet nach M4), offene Fragen in Abschnitt 6 (M3).
  **2026-12-07: M4 (Phase 2) fertig** und per Fast-Forward auf `main`: Colocation,
  Umzug, Personal, Baupläne, Kredite/Insolvenz, Dienste Chat/Code/Bild, neue und eigene Modelle,
  Verträge, Bots Aurelia AI + Quantenfuchs, 7 neue Ereignisse, Balancing, Abnahme (Abschnitt 6).
  **2026-12-07: M5 (Phase 3) fertig** und per Fast-Forward auf `main` (zusammen mit M4, User:
  „führe die Branches zusammen“): Phase 3, Weltkarte mit 7 Regionen, eigene Rechenzentren S/M/L, Latenz,
  Hardware-Knappheit, große und eigene 30B-Modelle, Enterprise, 6 Bot-Persönlichkeiten (bis 5 pro
  Spiel), 6 neue Ereignisse, Boom-Kurve, Abnahme (Abschnitt 6). **Offen:** Test durch den User
  (läuft parallel), Abnahme am Schul-PC, Plan für M6 (Siege, Bestenliste, Balancing-Runde inkl.
  Schwierigkeitsstufen in Phase 3).

---

## 2. Zusammenarbeit mit dem User

- **Sprache:** Mit dem User **Deutsch** sprechen. Spieltexte Deutsch (über i18n-Dateien).
  Code, Bezeichner, Code-Kommentare und Commit-Messages **Englisch**.
- **Hintergrund:** Starker Self-Hosting- und Infrastruktur-Hintergrund (Docker, Reverse Proxy,
  Homelab), **wenig Erfahrung mit 3D und Game-Dev**. 3D- und Rendering-Entscheidungen kurz und
  begründet erklären; Infrastruktur nicht über-erklären.
- **Arbeitsweise, die der User ausdrücklich will:**
  - Bei größeren Unklarheiten **erst Fragen stellen** (gesammelt, mit Vorschlag bzw. Default), nicht
    stillschweigend annehmen.
  - Annahmen **sichtbar als Annahme markieren** (in Dokumenten: `[Annahme]`).
  - Der User antwortet oft knapp („default“, Nummernliste). „default“ heißt: der zuvor genannte
    Vorschlag gilt.
- **Wer programmiert:** „wenn möglich nur du“, also der Agent. Der User testet, hostet und entscheidet.
- **Kein Pull Request**, solange der User nicht ausdrücklich danach fragt.
- Grafik-Assets: Der User kann **kein Blender bedienen**. Der Agent erstellt Assets selbst (Abschnitt 5).

---

## 3. Getroffene Entscheidungen (nicht neu diskutieren)

Alle Details in `CONCEPT.md`. Kurzliste:

| Thema | Entscheidung |
|---|---|
| Rendering | **Client-seitig, Three.js (WebGL2)**, orthografische Iso-Kamera, Zoom, Drehung in 90°-Schritten. **Kein** Server-Side-Rendering/Streaming. |
| Fallback | Spiel komplett über UI-Panels spielbar; ohne WebGL2: 2D-Canvas-Draufsicht bzw. UI-only. |
| Sprache | **TypeScript** überall (User ist die Sprache egal). |
| Backend | **Node.js 26 LTS** (geändert von 22 am 2026-12-05), **Fastify**, `@fastify/websocket`, Simulation in `worker_threads` (1 Worker pro aktiver Welt). |
| Client-UI | **Svelte 5** + Vite; Three.js imperativ (kein react-three-fiber). |
| Validierung | **Zod** für Netzwerk-Nachrichten **und** YAML-Konfigs. |
| DB | **SQLite** (WAL) via better-sqlite3 + Drizzle; Weltzustand als komprimiertes JSON-Dokument mit `schemaVersion`. |
| Container | **Ein** Container: `:8080` Spiel, `:8081` Admin. Volumes `./data`, `./backups`, `./config-overrides:/config:ro` (Overrides heißen im Homelab `config-overrides`, weil `config/` im Repo die Defaults sind). Läuft als UID 1000. |
| Admin | Gleicher Container, eigener Port, **eigene Admin-Accounts getrennt von Spielern, ohne 2FA**. |
| Auth | Keine Selbstregistrierung; Argon2id; serverseitige Sessions; Idle-Timeout 2 h; kein „angemeldet bleiben“; Passwortwechsel beim ersten Login. **Passwörter: min. 8 Zeichen, mind. eine Ziffer und ein Sonderzeichen.** |
| Offline | **Welt pausiert**, wenn niemand online ist. Keine Events offline. |
| Welten | **Mehrere Slots** pro Account (Default 3); pro Spiel Schalter **privat / geteilt** (geteilt = 2 Menschen + Bots in einem Markt). Simulation von Anfang an „N Firmen pro Welt“. |
| Tempo | 1 Tick = 1 Spielstunde; Pause/1×/2×/4× (1× = 1 Tick/s). **Event → Tempo auf 1×; auf „Leicht“ → Pause.** |
| Endgame | Wählbare Siegbedingungen + Endlos-Modus + **accountübergreifende Bestenliste**. |
| Inhalte | Alle Firmen-, Modell- und Hardware-Namen **fiktiv** (keine echten Marken). Leicht humorvoll. Sound standardmäßig stumm. |
| Balancing | Alles in YAML unter `config/` (Hardware, Modelle, Forschung, Events, Bots, Schwierigkeit, Regionen …). Keine Balancing-Zahlen hart im Code. |

Offene Annahmen und Entscheidungen: `CONCEPT.md` Kapitel 11. Wenn eine davon für die aktuelle
Arbeit relevant wird, **den User fragen**.

---

## 4. Umgebung & Infrastruktur

### 4.1 Rechner

| Rechner | Rolle | Specs |
|---|---|---|
| **Homelab-Server** | Produktion (Docker Compose hinter Zoraxy) | Ryzen 9 8945HX (16C/32T), 30 GB DDR5, nur iGPU (Radeon 610M). Leistung ist kein Engpass. |
| **Dev-Laptop** | Claude Code + Blender MCP, lokale Tests | Ryzen 9 5900HX, 32 GB DDR4, **RTX 3060** (Laptop), **Windows 11 Pro** (Build 26300, 64-bit). Repo unter `C:\Users\lukas\Game-In-School`. Einrichtung: [`docs/LAPTOP-SETUP.md`](docs/LAPTOP-SETUP.md), Prüfergebnis: 4.2. |
| **Schul-PCs** | Ziel-Clients | Gemessen: Windows 10, Chrome 158, Intel UHD 630, 4 Threads, 1920×1080. Verbindlich: [`docs/MINDESTSYSTEM.md`](docs/MINDESTSYSTEM.md). WebSockets laufen dort (3D-UNO des Users). |

### 4.2 Dev-Laptop: Hinweise

**Umgebungsprüfung vom 2026-12-05** (zweiter Durchlauf, nachdem der User WSL, `gh` und Blender eingerichtet hat):

| Komponente | Status | Details |
|---|---|---|
| Betriebssystem | ok | Windows 11 Pro 10.0.26300, 64-bit; WSL 2 (Ubuntu) installiert |
| Git | ok | 2.56.1.windows.2, Klon ist `sha256`; `gh auth setup-git` als Credential-Helper. Kein globaler `user.name`/`user.email` (siehe Abschnitt 8) |
| Node.js / npm | ok | **Node 26.14.0 LTS** („Lithium“), npm 11.21.3. Node 26 ist Projektstandard (Entscheidung 2026-12-05) |
| Docker + Compose | ok | Engine 29.9.3 (Docker Desktop, WSL 2 Backend), Compose v5.7.0 |
| Chrome | ok | 158.0.8127.108 (gleiche Hauptversion wie die Schul-PCs) |
| GitHub CLI (`gh`) | ok | 2.106.1, angemeldet als `ByQuadiix` |
| Blender | ok | 5.3.0, im Benutzer-PATH (`blender --version` funktioniert in neuen Terminals) |
| uv | ok | 0.13.13 |
| Blender MCP | ok | Add-on 2.2, Protokoll 18, aktuell. Code-Ausführung und Viewport-Screenshots funktionieren. Asset-Bibliotheken und Generatoren sind aus (gewollt). Testwürfel erzeugt, Screenshot gemacht, wieder gelöscht |
| Docker-Praxistest `tools/diagnose` | ok | Image erstmals gebaut, `docker compose up -d --build`, `/healthz` ok, Test im echten Chrome per CDP: alle Szenen ~60 FPS, WebSocket ok, Ergebnis-POST ok. Container wieder entfernt |

- **Chrome nutzt auf dem Laptop die AMD-iGPU** (Radeon Vega im 5900HX, „AMD Radeon(TM) Graphics“),
  nicht die RTX 3060 (Windows-Hybridgrafik). Das ist für Performance-Tests sogar näher an den
  Schul-PCs, aber trotzdem schneller als die UHD 630. Bildschirm des Laptops: DPR 1,5.
- Browser-Tests ohne Zusatzpakete: Chrome mit `--remote-debugging-port` und temporärem Profil starten
  und per CDP (Node hat `WebSocket` eingebaut) steuern.

- Die **Laptop-GPU ist NICHT repräsentativ** für Schul-PCs. Performance-Aussagen immer mit Drosselung
  prüfen:
  - Chrome DevTools Protocol: `Emulation.setCPUThrottlingRate` (z. B. Faktor 4–6),
  - Viewport 1366×768, `devicePixelRatio` 1,
  - Qualitätsstufe „Niedrig“ erzwingen,
  - FPS und Draw-Calls (`renderer.info.render.calls`) loggen. Ziel: < 100 Draw-Calls, stabile 30 FPS.
- Die eigentliche Wahrheit liefert die **M0-Diagnose-Seite an echten Schul-PCs** (Ergebnisse vom
  User erfragen und hier in Abschnitt 8 eintragen).
- Docker lokal nutzen, um `docker compose up` exakt wie im Homelab zu testen.
- Playwright mit echter GPU (headed oder `--use-angle=...`) ist hier möglich, in Cloud-Containern nur
  Software-Rendering (SwiftShader). WebGL-Screenshots also bevorzugt auf dem Laptop machen.

### 4.3 Hosting-Details

- **Zoraxy läuft auf einem separaten VPS**, der per **WireGuard** mit dem Homelab verbunden ist.
  Zoraxy übernimmt Domain + TLS und leitet HTTP/WebSocket über den WireGuard-Tunnel an den Host-Port
  weiter. `TRUSTED_PROXIES` = WireGuard-IP des VPS. Ports optional nur auf die WireGuard-IP des
  Homelab-Hosts binden (`BIND_IP` in `.env`).
- App muss `X-Forwarded-For`/`-Proto` **nur von Zoraxy** vertrauen (Env `TRUSTED_PROXIES`).
- Cookies: `__Host-session`, `Secure`, `HttpOnly`, `SameSite=Lax`. WebSocket-Upgrade prüft `Origin`
  gegen `PUBLIC_URL`. Heartbeat alle 25 s.
- Admin-Port 8081 wird in Zoraxy per IP-Allowlist (LAN/VPN) abgeschottet (Annahme A8).
- Ziel: Alles startet mit `docker compose up -d`. Erster Admin per CLI im Container, kein
  Standardpasswort.
- Domain (D1, entschieden): Spiel **`ai-game.quadiix.net`**. Admin-Domain: **`admin.ai-game.quadiix.net`** (bestätigt 2026-12-06).
  Domains stehen nur in `.env`/Compose, nicht im Code.

---

## 5. Blender & 3D-Assets

### 5.1 Strategie (aus CONCEPT.md 3.6)

1. **MVP:** Modelle **prozedural im Code** (Three.js-Geometrien, Vertex Colors). Kein Blender nötig.
   Nicht auf Blender warten, um M3 fertig zu machen.
2. **Ab M9 (oder früher, wenn Zeit):** Schönere Modelle mit **Blender**, gesteuert vom Agent über
   **Blender MCP** auf dem Laptop.
3. Ergänzend CC0-Assets (Lizenz in `assets/LICENSES.md` dokumentieren).

### 5.2 Regeln für Blender-Arbeit

- **Reproduzierbarkeit vor Klickerei:** Jedes Modell entsteht durch ein **Python-Skript im Repo**
  (`assets-src/blender/<name>.py`). Auch wenn man interaktiv über MCP arbeitet: Den finalen Code als
  Skript speichern, sodass `blender --background --python assets-src/blender/<name>.py` das Asset
  ohne MCP identisch neu erzeugt. Kein Modell, das nur in einer `.blend`-Datei existiert.
- Die verfügbaren Blender-MCP-Tools zuerst auflisten (sie heißen meist `mcp__blender__*`) und prüfen,
  ob Code-Ausführung und Viewport-Screenshots unterstützt werden. Screenshots zur Sichtkontrolle nutzen.
- **Export:** glTF Binary (`.glb`) nach `client/public/models/<name>.glb`.
  Einstellungen: `+Y up`, Modifier anwenden, nur ausgewählte Objekte, **keine** Kameras/Lichter,
  Vertex Colors exportieren, keine Animationen außer wo nötig. Anfangs keine Draco-Kompression
  (Modelle sind winzig; spart den Decoder).
- **Stilvorgaben (Low-Poly):**
  - Einheiten: **1 Blender-Einheit = 1 m**. **1 Bau-Kachel = 1 × 1 m.**
  - Ursprung (Origin) **unten mittig** auf der Grundfläche; Transforms anwenden (Scale = 1).
  - Flat Shading, **keine Texturen**; Farben über Vertex Colors oder wenige Materialien aus der
    Spielpalette (Palette als `client/src/render/palette.ts` und in den Blender-Skripten identisch
    definieren).
  - **Dreiecks-Budgets:** Server-Einschub ≤ 100, Rack ≤ 300, Kühlgerät/USV ≤ 400, Deko ≤ 500,
    Gebäude-Außenansicht ≤ 2.000.
  - Animierbare Teile als **eigene, benannte Objekte**: `fan_*` (Lüfter, dreht um lokale Achse),
    `led_*` (Status-LED, Farbe per Code), `door_*`. Der Code findet sie per Name.
  - Maßstab-Referenz: Rack 0,6 × 1,0 × 2,0 m (B × T × H), 42 HE; Mensch ~1,75 m.
- Fiktive Gestaltung: keine echten Logos oder Markennamen auf Modellen.

### 5.3 Wenn Blender MCP nicht verfügbar ist

Kein Blocker. Weiter mit prozeduralen Modellen im Code bzw. Blender-Skripten, die später auf dem
Laptop ausgeführt werden. Dem User kurz sagen, was fehlt.

---

## 6. Nächste Schritte (Roadmap-Auszug, vollständig in CONCEPT.md Kapitel 10)

### M0: Diagnose-Seite (ABGESCHLOSSEN → docs/MINDESTSYSTEM.md)
Liegt in `tools/diagnose/` (Details: `tools/diagnose/README.md`). Zwei Varianten aus demselben Code
(`public/diag.js`):
- **Offline-Datei** `tools/diagnose/standalone/pc-diagnose.html`: eine HTML-Datei mit eingebettetem
  Three.js, per Doppelklick in Chrome. Kein Netzwerktest. **Diese nutzt der User zuerst.** Neu bauen
  mit `npm run build:standalone` (esbuild).
- **Server-Variante** `node server.mjs` bzw. `docker compose up -d --build` (Host-Port 8090): zusätzlich
  HTTP-Ping, Download, WebSocket-Echo, 5-min-WebSocket-Dauertest, Proxy-Header-Check, Ergebnisse
  in `data/results/*.json`, Übersicht `/results`. Lokal getestet; **Docker-Image noch nie gebaut**
  (Docker Hub war aus der Cloud-Umgebung rate-limited). **Am 2026-12-05 auf dem Dev-Laptop erstmals
  gebaut und getestet: funktioniert** (siehe 4.2).

Ergebnisse kommen vom User als kopierter Text oder JSON. Ablageort im Repo:
`tools/diagnose/results/<ort>.json`. Ursprüngliche Anforderungen (alle umgesetzt):
- WebGL2 verfügbar? `UNMASKED_RENDERER_WEBGL` (GPU-Name), max. Texturgröße
- FPS-Benchmark: orthografische Szene mit 200 instanzierten Racks, 10 s, Ø/min FPS, Draw-Calls
- WebSocket-Echo-Test durch Zoraxy (Latenz, Verbindung nach 5 min noch offen?)
- Bildschirmauflösung, `devicePixelRatio`, `navigator.hardwareConcurrency`, Chrome-Version
- Ergebnis als kopierbarer Text bzw. optional per POST an den Server geloggt (ohne personenbezogene Daten)

Danach den User bitten, die Seite an 2–3 Schul-PCs zu öffnen, und die Ergebnisse in Abschnitt 8 eintragen.

### M1: Fundament (FERTIG 2026-12-05, Branch `m1-fundament`)
Monorepo-Struktur (Abschnitt 7), Dockerfile (multi-stage), Compose, Fastify, SQLite + Migrationen,
Login/Sessions/Rate-Limit, Admin-Panel (Accounts anlegen/sperren/löschen/Passwort-Reset,
Welten/Snapshots verwalten), Admin-CLI, Backup-Job, WebSocket mit Reconnect, leere Iso-Szene.

**Abgestimmt mit dem User (2026-12-05):**
- Node 26 LTS; Domain `ai-game.quadiix.net` (nur in `.env`); Zoraxy auf separatem VPS via WireGuard.
- Admin-Panel in M1: Accounts komplett, Sessions beenden, Audit-Log. Welten/Snapshots nur als
  Liste; Snapshot anlegen/wiederherstellen/exportieren und „Konfig neu laden“ erst in M2.
- Branch `m1-fundament`, Push nach jedem größeren Schritt, kein PR; „führe die Branches zusammen“
  = Fast-Forward von `main`.
- Commits als `Claude <noreply@anthropic.com>` per `git -c`, globale Git-Konfig unverändert.
- Passwörter min. 8 Zeichen mit Ziffer und Sonderzeichen; Benutzernamen `a-z0-9_-`, 3–20 Zeichen,
  ohne Groß-/Kleinschreibung zu unterscheiden.
- Kein CSS-Framework, eigenes CSS mit Design-Tokens. Backup 03:30, 14 Tage.
- Reihenfolge: 1 Gerüst, 2 shared, 3 Server-Grundgerüst, 4 DB, 5 CLI, 6 Spieler-Login,
  7 Admin, 8 WebSocket, 9 Client + Iso-Szene, 10 Backup, 11 Docker, 12 Betriebsdoku.

**Ergebnis / geprüft:** 38 Vitest-Tests (Auth, Sessions, Lockout, Rate-Limit, Proxy-Header, Origin,
WebSocket inkl. Ersetzen/Sperren/Heartbeat, Admin-API, Backup, Konfig-Lader). Browser-Ende-zu-Ende
(`tools/e2e/`) gegen gebauten Server **und** Docker-Container. Reconnect über Container-Neustart
(~1,6 s, Sitzung bleibt). 60 FPS bei CPU ×4, 1920×1080. Image 467 MB, Start bis healthy < 10 s.

**Vom User bestätigt (2026-12-06):**
- Läuft im Homelab hinter Zoraxy (VPS + WireGuard); das Admin-Protokoll zeigt echte Client-IPs
  (nicht die WireGuard-/VPS-Adresse), `TRUSTED_PROXIES` stimmt also.
- Erster Admin per CLI im Container angelegt (TTY-Passworteingabe funktioniert), Spieler-Login klappt.
- Seite öffnet sich über die Domain.

**Noch offen:**
- Build an einem Schul-PC öffnen (Login + Szene + WebSocket durch das Schulnetz).
- Snapshots und „Konfig neu laden“: in M2 erledigt.

### M2: Simulationskern (FERTIG 2026-12-06, auf `main`)
User-Auftrag: „mache mit M2 weiter“. Annahmen am 2026-12-06 vom User bestätigt (siehe unten).

**Umgesetzt:**
- Konfig: `economy`, `difficulty`, `hardware`, `models`, `customers`, `sites`, `regions` (YAML +
  Zod, Querprüfungen). `research`, `events`, `bots` folgen in M3, wenn sie gebraucht werden.
- `shared/src/sim/`: sfc32-RNG im Zustand, `createWorld`, `applyAction` (Kaufen, Server
  zusammenbauen, Teile ein-/ausbauen, Strom, Modell, Preis) mit Fehlercodes, `tick` (Markt:
  Nachschub + Preis-Zufallsweg; Lieferungen; Kapazität mit Temperatur-Drosselung; 2 Segmente mit
  Attraktivitätsmodell und 5 %/Tag Trägheit; Strom/Wärme pro Raum inkl. PUE; Miete; Zuverlässigkeit;
  Ruf; Tagesstatistik), `playerView`, `migrateState`, Dummy-Spieler.
- Server: `worlds/` mit WorldRunner (Tempo, Aktionen auch in der Pause, Deltas ≤ 4/s), Worker pro
  Welt, WorldManager (Start beim Betreten, Stopp + Speichern wenn niemand da ist), Autosave 60 s /
  bei Pause / beim Stopp / beim Herunterfahren, Ring 5, Slots-API, Admin-Snapshots/Restore/Export,
  Konfig neu laden.
- Client: Spielstände, Kopfzeile mit Zeit/Geld/Tempo, Panels Server/Einkauf/Dienst/Finanzen/
  Ereignisse. Texte in `client/src/lib/texts.ts`.
- `npm run sim -- --days 180 --price 0.9` (Headless, ~170.000 Ticks/s, CSV mit `--out`).
- Geprüft: 61 Vitest-Tests, Browser-Durchspiel (`tools/e2e/play.mjs`) lokal und im Docker-Container,
  Speichern beim Container-Stopp.

**Entscheidungen (vom User bestätigt 2026-12-06):**
- Welten starten **pausiert**, wenn man sie betritt.
- In M2 noch **keine Bots**; der Rest des Marktes ist eine feste „Referenz-Konkurrenz“ pro Segment
  (`customers.yaml` → `reference`). BilligByte kommt in M3.
- **Überlast → Sicherung (Wunsch des Users):** Ein Server lässt sich auch dann einschalten, wenn der
  Anschluss bei Volllast (inkl. PUE) nicht reicht. Er läuft eine Spielstunde, dann **brennt die
  Sicherung durch**: alle Server im Raum aus, der Sicherungskasten an der Wand **qualmt** (3D, rote
  LED blinkt, Kamera schwenkt hin), Ersatz kostet `fuse_replacement_cost` (Garage 45 € [Annahme]).
  Bis dahin startet kein Server. Tempo fällt auf 1× (auf Leicht: Pause). Das zufällige Event #1
  „Sicherung fliegt raus bei > 85 % Last“ kommt zusätzlich in M3.
- Ein Preis für die Chatbot-API (gilt für beide Segmente).
- Schlichte Spieler-UI schon in M2; in M3 wird sie schön und 3D.
- Alle Balancing-Zahlen sind Startwerte. Nachfrage gegenüber Konzept-Skizze reduziert
  (Hobby 12, Startup 8 Mio. Token/h), damit der Preis ein echtes Optimum hat (~0,90–1,00 €).

**Balancing-Erkenntnisse (Headless):** Ein Server mit 2 gebrauchten GPUs amortisiert sich in
~2 Spielmonaten (Ziel 2–3 ✓). Die Garage (3 kW inkl. PUE 1,3) fasst nur **2 Server** und ist nach
~1–2 Spielwochen voll; Geld ist danach kein Engpass. Bei 1× sind das nur ~6 min Echtzeit, Konzept
will 1–2 h für Phase 1. → **Auftrag für M3 (User 2026-12-06):** mit Elektriker-Option (Anschluss
+1 kW), Forschung (USV, Effizienz), Kosten und Nachfrage so justieren, dass Phase 1 bei 1× etwa
1–2 h dauert. Mit `npm run sim` prüfen und Ergebnis dokumentieren.

### M3: MVP, Phase 1 spielbar (FERTIG 2026-12-06, auf `main`)
1 Open-Weight-Modell (Kiwi-8B), 5 Forschungsknoten (M1, E1, E2, R1, R4), 3 Events (Sicherung, Lüfter,
Influencer), 1 Bot (BilligByte), Schwierigkeit wirkt, 3D-Garage mit Servern im Rack, Neues-Spiel-Dialog,
Dashboard, Tutorial-Hinweise. **Plus Balancing Phase 1 (Pacing 1–2 h, siehe oben).**

**Plan mit dem User abgestimmt (2026-12-06, alle Defaults):**
1. Pacing über **Garagen-Ausbau** (Anschluss 3 → 5 → 8 kW, Klimagerät, 2. Rack, USV nach R1) – kleine
   Konzept-Erweiterung.
2. **Fine-Tuning (M1)** braucht Datenpunkte (entstehen aus bedienten Anfragen) und Trainings-Rechenzeit
   (Regler „x % der Rechenleistung fürs Training“, fehlt dann den Kunden).
3. **Forschungspunkte** in Phase 1 nur vom Gründer (~1 FP/h), ein Knoten nach dem anderen,
   Mitarbeiter erst M4.
4. **Ereignis-Popup** wie Konzept: Zeit läuft bei 1× weiter, Countdown, Standardausgang.
5. **Qualitätsstufen** manuell (Default „Mittel“), Auto-Benchmark erst M6.
6. **Kein 2D-Fallback** in M3 (Panels reichen ohne WebGL), 2D-Draufsicht M6.
7. **3D-Modelle prozedural**; Blender erst M9 (oder wenn der User es wünscht).
8. **Pacing-Ziel** ~1,5 h bei 1× (~225 Spieltage) bis die Garage ausgereizt ist.
9. Branch `m3-mvp`, Push nach jedem Schritt, kein PR.

Reihenfolge: 1 Ereignisse, 2 Forschung, 3 Garagen-Ausbau, 4 Bot BilligByte, 5 3D-Garage,
6 Dashboard/Einstieg, 7 Balancing, 8 Abnahme.

**Umgesetzt:**
- Ereignisse (`events.yaml`): Sicherung (> 85 % Last; Elektriker +1 kW, USV-Option), Lüfter defekt
  (R4: rechtzeitig tauschen), Influencer. Sichere Formelsprache für Bedingungen (`sim/expr.ts`),
  Effekt-System (`sim/effects.ts`) und Modifikatoren (`sim/modifiers.ts`), Schonfrist, Abklingzeiten,
  Mindestabstand je Schwierigkeit, Standardoption nach Countdown, Tempo-Regel (1× bzw. Pause auf
  Leicht). Admin kann Ereignisse zum Testen auslösen (Welten → Spielstände).
- Forschung (`research.yaml`: M1, E1, E2, R1, R4), Warteschlange, Training mit Datenpunkten und
  Rechenzeit-Regler.
- Garagen-Ausbau (`sites.yaml` → `upgrades`): 5/8 kW, Klimagerät, 2. Rack, USV (nach R1).
- Bot BilligByte (`bots.yaml`, `sim/bots.ts`): gleiche Aktionen wie Spieler, Preis = gesehener
  Spielerpreis (verzögert) × 0,9, nie unter Kosten × Untergrenze; Schwierigkeit wirkt; Konkurrenz und
  Bot-Boni im Dienst-Reiter sichtbar.
- 3D: Racks/Server/LEDs/Lüfter aus dem Zustand (Instancing, 12 Draw-Calls), Ausbauten sichtbar,
  Temperatur-Licht, Klick aufs Rack, Grafik-Einstellungen (Qualität, Animationen).
- Übersicht mit Graphen (eigene SVG-Komponente `client/src/components/Chart.svelte`), Erste-Schritte-
  Checkliste mit „Wusstest du?“-Tipps, Beschreibungen der Schwierigkeiten.
- Meilenstein `garage_full` (Garage ausgereizt), Schema v5.
- Geprüft: 82 Vitest-Tests; Browser-Tests `play`, `fuse`, `m3-events`, `perf` gegen den Docker-
  Container; 60 FPS bei CPU ×4 in 1080p.

**Balancing (Headless, Referenzspieler + BilligByte, 3 Seeds × 4 Stufen):** Grundnachfrage 24/16
Mio. Token/h, Wachstum 1,2/1,7 pro Jahr. Garage ausgereizt nach 216–274 Spieltagen (1,4–1,8 h bei 1×).
Ab ~0,90 € Preis breites Plateau beim Firmenwert (~255–260 k€ nach 250 Tagen), Dumping (0,50 €)
deutlich schlechter. Firmenwert 150 k€ wird um Tag 250 erreicht. Die Garage fasst ~6 Server
(8 kW inkl. Klimagerät-PUE). Schwächen: Geld ist in Phase 1 kaum ein Engpass (Nachfrage bremst);
Schwierigkeitsstufen unterscheiden sich für den Spieler nur mäßig (ein Bot) → in M4 nachschärfen.

**Offene Fragen an den User / [Annahmen]:**
- **Abweichung:** Forschung 0,5 FP/h statt der vereinbarten ~1 FP/h (sonst sind alle 5 Knoten nach
  ~12 von ~225 Tagen fertig). Bestätigen lassen.
- Kosten der Ausbauten (1.500/4.000/2.500/800/1.800 €), Sicherung 45 €, Ereignis-Wahrscheinlichkeiten,
  E2 zusätzlich +20 % Rechenleistung (Konzept nennt nur VRAM −40 %, Qualität −2).
- Firmenwert im Runner: Hardware-Restwert 50 % der Anschaffung.

### M4: Phase 2, Wachstum (fertig 2026-12-07, auf `main`)
**Plan mit dem User abgestimmt (2026-12-06, alle Defaults + Ergänzung):**
- Zwei Teile: **A** (Phasen, Firmenwert, Kredite/Bankrott, Mitarbeiter, Standorte/Umzug, Colocation,
  Baupläne) → Rückmeldung an den User → **B** (Modelle/Dienste, Forschung Phase 2 + eigenes Modell,
  Verträge/SLA, Bots Aurelia AI + Quantenfuchs, 8 Ereignisse, Balancing ~4 h bei 1×, Abnahme).
- **Ergänzung des Users:** Eigener Server-Bau bleibt klein (nur die Garage). Wachstum über
  **gemietete Racks in fremden Rechenzentren (Colocation)**, nicht über eine eigene Halle.
  Freischaltung: Forschung „Colocation-Know-how“ + einmalige Einrichtungsgebühr pro Anbieter
  [Annahme: beides, Werte in YAML]. **Eigene Halle/RZ erst in M5** (Abweichung von CONCEPT M4).
- Garage bleibt beim Umzug, kann gekündigt werden, wenn sie leer ist. Server umziehen mit
  Transportzeit/Ausfall.
- Mitarbeiter als Anzahl pro Rolle, sofort eingestellt, Gehalt monatlich.
- Bot-Anzahl 1–3 im Neues-Spiel-Dialog (Default 2); bis 5 in M5.
- Kundengruppen neu: KMU, Kreativbranche. Enterprise nur über Großkunden-Verträge, als Segment M5.
- Seitenleiste mit zwei Ebenen: Betrieb (Standort, Server, Einkauf) / Firma (Personal, Dienste,
  Verträge, Forschung, Übersicht, Ereignisse).
- Alte Spielstände laden weiter (Phase nach Meilenstein). M3-Annahmen (0,5 FP/h, Kosten) bleiben bis
  zum Test des Users nach M4.
- Branch `m4-wachstum`, Push nach jedem Schritt, kein PR.

**Stand Teil A (fertig, 2026-12-06):** A1 Phasen/Firmenwert/Kredite/Bankrott (3972e1a), A2 Mitarbeiter
(9e2e626), A3/A4 Colocation + Umzug (7eed8aa, Schema v8), A5 Baupläne (7ec1111, Schema v9).
Browser-Test `tools/e2e/m4-colo.mjs` (mit `seed-phase2.ts`) deckt alles ab. Annahmen Teil A:
- Colocation: Hafenblick 6.000 € Einrichtung, 450 €/Rack/Monat, 5 kW/Rack, PUE 1,5, max. 8 Racks;
  KernDC 15.000 €, 900 €, 8 kW, PUE 1,25, max. 12. B0 „Colocation-Know-how“ 60 FP. Umzug 24 h.
- Baupläne: max. 10 Baupläne, 10 Bauaufträge, 20 Server pro Auftrag; ohne Techniker keine
  Bestellung; ein Techniker baut einen Server in **6 Spielstunden** (User 2026-12-06, `staff.yaml`
  `assembly_hours`).
- **Bau-Ereignisse** (User 2026-12-06, neuer Ereignis-Scope `build`, nur für Aufträge, die gerade
  montiert werden; der Auftrag ruht, solange das Ereignis offen ist): `warranty_claim` Garantiefall
  (Garantie: Ersatz kostenlos in 72 h / Express: 1,5-facher Preis, 6 h), `assembly_trouble`
  Technische Probleme (Fehlersuche 12 h Pause / Support 250 €, 2 h / Neustart: 50 % Teil kaputt /
  ab 3 Technikern sofort gelöst), `technician_sick` (nur bei ≤ 2 Technikern: 48 h Pause oder
  Monteur 400 €, 4 h). Neue Effekte `build_delay`, `replace_part`, Variablen
  `company.technicians`, `build.remaining`, `build.total`, Platzhalter `{order}`, `{part}`.
  [Annahme] Wahrscheinlichkeiten 0,25/0,25/0,1 pro Tag.
- Phase-1-Pacing unverändert seit M3: Headless (Seed 1, normal, 0,90 €, `--days 300`) Garage
  ausgereizt an Tag 240 mit `--bots 1` (1,6 h), Tag 184 ohne Bot. Hinweis: `--days 120` ist zu
  kurz für den Meilenstein.

**Stand Teil B (fertig, 2026-12-07):** B6 Dienste/Modelle (498617d, Schema v10), B7 Forschung Phase 2
+ eigene Modelle (b28fad6, v11), B8 Verträge (0085316, v12), B9 Bots + Bot-Anzahl (4e9f6fd),
B10 Ereignisse (6663bce), B11 Referenzspieler Phase 2 + Balancing (e78ed96), Abnahme + Doku danach.
- **Dienste** (`customers.yaml` `services`): `chat`, `code`, `image`, je eigener Preis, eigene
  Kapazität, Märkte pro „Kundengruppe/Dienst“ (Schlüssel z. B. `startup/code`). Ein Server bedient
  genau einen Dienst (`server.service`, sonst der Dienst seines Modells). Textmodelle können Code
  mit `other_service_penalty` (10) Qualitätsabzug. Code und Bild ab Phase 2.
- **Kundengruppen:** Hobby (Chat), Startups (Chat + Code), KMU (Chat 8 + Code 4, ab Phase 2),
  Kreativbranche (Bild 3 × 1000 Bilder/h, Referenzpreis 4 €, ab Phase 2).
- **Modelle:** Kiwi-3B, Kiwi-8B, Fjord-14B (Phase 2), Pinsel-Diffusion 2 (Phase 2); Releases im
  Spiel (Ereignis #16, `available_from_day`): Fjord-Coder-14B (Tag 300), Pinsel-XL (380),
  Strom-32B (460); jedes hebt die Referenzqualität seines Dienstes (`market_quality_shift`).
  Beim Einschalten wird das beste verfügbare Chatmodell gewählt.
- **Forschung Phase 2** (`from_phase: 2`): M2 Datenpipeline, M3 Eigenes Modell 7B (Training,
  1.500 FP, 12 Tage, 250.000 CE-h, 150.000 Daten), M7 Bildmodell, E3 4-bit, E4 KV-Caching,
  R2 Klimatisierung, R8 DDoS-Schutz, B1 SLA-Verträge, B3 Marktanalyse. **[Annahme] R8 statt R3
  Notstrom**, weil Stromausfälle (#6) erst in M5 kommen. Eigene Modelle (`models.yaml` `own`):
  exklusiv, Qualität zufällig zwischen min/max, Name mit Firmenname, erhöhen den Firmenwert
  (60.000 / 40.000 €).
- **Verträge** (`contracts.yaml`, Reiter „Verträge“): Angebote ab Phase 2 nach B1 (Dienst-SLA) bzw.
  M1 (Training für Firmenkunden), im Schnitt alle 5 Tage, mit Vertrieb öfter. Dienst-Verträge
  reservieren Kapazität (vor dem Markt bedient), Gebühr pro Stunde, Strafe + Ruf −2 je verfehltem
  Tag; Training zahlt bei Fertigstellung, Strafe nach Frist. Kündigen kostet 10 Tagesgebühren.
- **Bots** (`bots.yaml`): BilligByte, Aurelia AI (Premium, folgt keinen Konkurrenzpreisen),
  Quantenfuchs Labs (Forschung, eigene Modelle). Gemeinsame Logik `companyStep` in `bots.ts`
  (auch für den Referenzspieler in Phase 2): Wartung über alle Standorte, Modell/Dienst nach
  gewünschtem Mix, Colocation wenn die Garage voll ist, Personal nur wenn der Wochengewinn es
  trägt, Kredit bei Minus. Preisuntergrenze `min_price_mul` je Persönlichkeit und höchstens
  −10 %/+15 % pro Entscheidung (sonst Preisspirale zwischen Bots). Bot-Anzahl 1–3 (Default 2).
- **Ereignisse:** #5 `gpu_defect`, #8 `ddos`, #9 `data_leak`, #10 `viral_hype`, #11 `rush_order`,
  #15 `researcher_leaves`, #18 `price_war` (wählt beim Start einen Bot, Platzhalter `{rival}`).
  Neue Effekte `part_cost`, `contract`, `staff`, `rival_campaign`, `own_model`; Variablen
  `company.phase`, `company.bots`, `staff.<rolle>`.
- **Balancing** (Headless, Referenzspieler, Normal): Phase 2 beginnt bei Garage voll oder
  Firmenwert 300.000 € (vorher 150.000 €, das kam schon nach 0,7 h). Phase 1 ~2,1 h mit 2 Bots,
  Phase 2 bis 2 Mio. € Firmenwert ~3,8 h (1 Bot 3,4 h, 3 Bots 4,4 h). Leicht schneller, Schwer und
  Brutal erreichen 2 Mio. in 1000 Tagen nicht. Preis-Plateau 0,90–1,20 €; Dumping (0,60 €) füllt
  die Garage schnell, verliert in Phase 2 aber Geld (Gehälter, Miete). Alle Bots überleben auf
  allen Stufen.
- **Behoben nebenbei:** Preisfeld `step=0.05` lehnte Preise wie 0,90 € ab (seit M2); insolvente
  Firmen zahlten weiter Miete/Gehälter; `e2e.mjs` war seit M2 veraltet (Spielstandliste).
- **Abnahme 2026-12-07:** 121 Vitest-Tests, Typecheck sauber. Browser-Tests `e2e`, `play`, `fuse`,
  `m3-events`, `m4-colo`, `m4-build-events`, `m4-services`, `m4-contracts`, `perf` gegen den
  gebauten Server, dazu `play`, `m4-colo`, `m4-services`, `m4-contracts`, `perf` gegen den
  Docker-Container: alle ohne Konsolenfehler. 56 FPS bei CPU ×4 in 1080p, 12 Draw-Calls.
- **Annahmen bestätigt (User 2026-12-07):** „deine Annahmen bis jetzt sind ok“: alle M3- und
  M4-Annahmen (Werte in den YAML-Dateien, R8 statt R3, Phase-2-Schwelle 300.000 €, Bau-Ereignisse,
  0,5 FP/h). Der User testet M4 parallel; M5 baut auf `m4-wachstum` auf (Branch `m5-expansion`).

### M5: Phase 3, Expansion (fertig 2026-12-07, auf `main`)
**Plan mit dem User abgestimmt (2026-12-07, alle Defaults):**
- Zwei Teile: **A** (1 Einstieg Phase 3 + Stromausfall #6, R3, R7; 2 Weltkarte mit 7 Regionen;
  3 eigenes Rechenzentrum; 4 Latenz/Lastverteilung) → Rückmeldung → **B** (5 Hardware-Markt +
  #12, #13; 6 große Modelle, eigenes 30B, Enterprise; 7 Bots Titan Compute, Grünwerk KI,
  Kopierwerk, bis 5 Bots; 8 Ereignisse #7, #14, #17; 9 Balancing Phase 3 + Abnahme).
- Eigenes RZ: feste Hallengrößen S/M/L mit Ausbaustufen (kein freies Kachel-Bauen).
- Colocation bleibt, Anbieter je Region. 7 fiktive Regionen, Kunden nach festem Schlüssel verteilt.
- Latenz spürbar, nicht dominant (~10–20 % weniger Attraktivität bei fernen Standorten).
- Ziel Phase 3 ~6–8 h bei 1×, gemessen bis zu einer Firmenwert-Schwelle für Phase 4 (~25 Mio. €).
- Bots bis 5 wählbar, Standard 2. Branch `m5-expansion`, Push nach jedem Schritt, kein PR.

**Stand Teil A (fertig, 2026-12-07):** A1 Phase 3 + Stromausfall (bc8caa7), A2 Weltkarte (e51c435),
A3 eigene Rechenzentren (f9f8ecc), A4 Latenz (9524a6a). Browser-Test `tools/e2e/m5-map.mjs`
(`seed-phase2.ts <user> phase3`). Annahmen Teil A:
- Phase 3: Firmenwert 2 Mio. € **und** R5 RZ-Planung (900 FP, 8 Tage, braucht R2 + R4).
  R3 Notstrom-Diesel (200 FP, Garagen-Ausbau „Notstromaggregat“ 3.000 €), R7 Geo-Redundanz
  (1.200 FP, Phase 3). Ereignis #6 `power_outage`: 0,6 %/Tag × `site.grid_risk` (Region,
  Colocation × 0,2); neue optionale Formel `trigger.chance_mul`.
- Regionen (`regions.yaml`): Strompreis 0,12–0,38 €/kWh, Netzrisiko 0,3–1,8, Klima, Kundenanteil
  (Heimatland 30 %, Hafenmetropole 25 %, Industrie 15 %, Insel 10 %, Wüste 8 %, Bergtal 7 %,
  Nordland 5 %), Grundstück 150.000–900.000 €, Nordland Ruf +2 (grüner Strom). Sechs neue
  Colocation-Anbieter (je Region einer, ab Phase 3).
- Eigene Rechenzentren S/M/L (`sites.yaml` `build`, `hall`): Gebäude 350.000 / 900.000 /
  2,5 Mio. € + Grundstück × 1/2/4, Bauzeit 20/35/50 Tage, Betrieb 3.000/8.000/20.000 € pro Monat,
  10/18/26 Racks à 42 HE je Reihe, 3/4/6 Reihen, 80/250/700 kW (Ausbau ×2). Verkauf = 50 % der
  Kosten; im Firmenwert zählen Grundstück + Gebäude zu 70 %. [Annahme] Räume übernehmen 30 % der
  Außentemperatur der Region (sonst wäre der Wüstenstaat dauerhaft gedrosselt).
- Latenz (`economy.yaml` `latency`): bis −30 % Attraktivität bei 50 Karteneinheiten, normiert auf
  das Heimatland → Phase 1/2 unverändert; nur entfernte Region ≈ −10 %, Hafenmetropole −4 %.
- Annahmen Teil A vom User bestätigt (2026-12-07).

**Stand Teil B (fertig, 2026-12-07):** B5 Hardware-Markt (37e7373), B6 große Modelle/Enterprise
(bd66d5a), B7 Bots (0cdbcea), B8 Ereignisse (6c5de41), B9 Balancing (8188fb0), Performance
(28917ad). Annahmen Teil B:
- **Markt:** Preise ziehen bei leerem Händlerlager bis +50 % an (`scarcity_price_mul`), max. 1,8×.
  Phase-3-Hardware NB-48 (48 GB, 150 CE, 4.200 €), K32, 64 GB RAM, Netzteil 4000 W, Rackserver mit
  8 GPU-Plätzen. Ereignis #12 GPU-Lieferengpass (weltweit 30 Tage: Lieferzeit ×3, Nachschub ×0,3,
  Preise ×1,4), #13 Strompreisexplosion (Standort ×2,5 für 4 Wochen oder Festpreis +10 % ein Jahr).
  Neue Modifikatoren `hardware_price`, `lead_time`, `site_power_price`.
- **Modelle:** Monolith-70B (Q 63, 80 GB, 140 CE), Prisma-34B multimodal (Q 66, Chat und Bild mit
  −10), eigenes 30B (Forschung M4: 4.000 FP, 20 Tage, 1,5 Mio. CE-h, Q 58–67, Firmenwert
  +250.000 €). B2 Enterprise-Vertrieb schaltet Enterprise (Chat 10 + Code 6, Q ≥ 55, Latenz ×2)
  und einen SLA-Vertrag mit 99,9 % frei.
- **Bots:** Titan Compute (Hallen M und L, 90 % Kreditrahmen), Grünwerk KI (Nordland), Kopierwerk
  (folgt Preis und Dienstmix der stärksten Firma). Jeder Bot hat einen Phase-3-Plan (`expansion`:
  Halle, Region, Kreditanteil, GPU für 4-GPU-Server). Modellwahl kapazitätsbewusst: Umstellen auf
  größere Modelle nur mit 20 % Reserve über der Spitzennachfrage (sonst brach die Kapazität ein).
- **Ereignisse:** #7 Kühlungsausfall (eigene Standorte, Kühlung > 70 % ausgelastet), #14 Hitzewelle
  (Phase 3, Außentemperatur ≥ 25 °C), #17 Datenstandort-Pflicht (Heimatland; Server dort schützen).
- **Balancing:** Boom-Kurve (`customers.yaml` `boom`): 4 Jahre volles Wachstum, danach 50 %/Jahr
  (sonst ~50× Markt nach 5 Spieljahren). Referenzspieler + 2 Bots, 3 Seeds je Stufe: Phase 3 ab
  Tag ~850–1300, 25 Mio. € Firmenwert ~6 h später. **Offen für M6:** Die Schwierigkeitsstufen
  unterscheiden sich in Phase 3 kaum (Streuung > Stufe).
- **Behoben:** Wachstumsentscheidung zählte Vertragsmenge nicht (`contractServed`).
- **Performance:** Racks instanziert, Instanzpuffer wachsen, Lüfter ab 300 nicht gezeichnet,
  Serverliste in Seiten zu 24, Debug-Overlay max. 4×/s. Halle L mit 156 Racks und 1.248 Servern:
  56 FPS bei CPU ×4 in 1080p, auch bei laufendem Spiel.
- **Abnahme 2026-12-07:** 138 Vitest-Tests. Browser-Tests `e2e`, `play`, `fuse`, `m3-events`,
  `m4-colo`, `m4-build-events`, `m4-services`, `m4-contracts`, `m5-map`, `perf` gegen den gebauten
  Server; `play`, `m5-map`, `perf` (Garage und große Halle) gegen Docker. Keine Konsolenfehler.

### M6: Siege, Bestenliste, Feinschliff (in Arbeit, Branch `m6-siege`)
**Plan mit dem User abgestimmt (2026-12-07, alle Defaults, aber in zwei Teilen):**
- **Teil A** (klein, wegen Nutzungslimit): Siegbedingungen Marktführer / Monopol / Technologie /
  Endlos im Neues-Spiel-Dialog, Fortschritt in der Übersicht, Sieg-Bildschirm, danach Endlos.
  Monopol in Teil A nur über Insolvenz aller Bots (Übernahmen kommen in B).
- **Teil B:** Übernahmen (B4; eigener Firmenwert ≥ 2× Bot, Preis = Bot-Firmenwert × 1,3; Bots
  übernehmen keine Spieler), Bestenliste (ein Eintrag pro Welt + pro Sieg, Anzeigename +
  Firmenname, Punktzahl nach Konzept), Saisons (Admin setzt zurück, alte bleiben einsehbar),
  Balancing-Runde (Schwierigkeit in Phase 2/3, Siegbedingungen erreichbar), Tipps/Erste Schritte
  für Phase 2/3, Qualitätsstufen für große Hallen, Abnahme, Admin-Knopf „Sieg auslösen“.
- Marktführer-Schwelle wird gemessen und in YAML gesetzt (Konzept 60 % ist mit den Anbietern
  außerhalb des Spiels kaum erreichbar). Technologie ohne Video (Chat, Code, Bild).
- Alte Spielstände bekommen „Endlos“. Branch `m6-siege`, Push nach jedem Schritt, kein PR.

**Stand Teil A (fertig, 2026-12-07):** Siegbedingungen (`shared/src/sim/victory.ts`, Prüfung am
Tagesende nur für menschliche Firmen), Auswahl im Neues-Spiel-Dialog (Default Marktführer +
Technologie), Kasten „Ziele“ in der Übersicht, Sieg-Bildschirm mit Aktion `acknowledgeVictory`,
danach Endlos-Modus. Schema v13 (`settings.victory`, alte Welten „Endlos“). Konkurrenz in der
Spieleransicht enthält jetzt `status` (insolvent, öffentlich). [Annahme] Marktführer 40 % für
360 Tage, Technologie 90 % des Forschungsbaums (`economy.yaml` `victory`), Werte in Teil B prüfen.
143 Tests, `play.mjs` und Ziele-Kasten im Browser geprüft. **Weiter mit Teil B.**

**Playtest-Korrektur (2026-12-07, vom User bestätigt):** Der User hing nach ~2 min mit vollen 3 kW
bis Tag 500 in Phase 1 (Garage nie ausgebaut; Phase 2 kam nur über „Garage ausgereizt“ oder
300.000 € Firmenwert, ohne Ausbau unerreichbar). Behoben: Hinweis-Banner „Der Strom wird knapp“
mit Sprung zum Ausbau (sobald ein weiterer Server nicht mehr in den Anschluss passt), Hinweis in
der Sicherungsmeldung, Phase 2 spätestens an Spieltag 150 (`phase2_max_day`, ~1 h), Garagen-
Ausbauten günstiger (1.000 / 2.500 / 1.800 / 500 €), neue Phase-1-Forschung B5 Entwickler-Doku
(Attraktivität +8 %) und R9 Luftstrom-Planung (−2 °C). Headless: Phase 2 an Tag ~151 mit und ohne
Ausbau (Garage voll Tag ~154).

**Vor jedem Meilenstein:** kurz den Plan mit dem User abstimmen, wenn etwas vom Konzept abweicht.

---

## 7. Code-Konventionen (seit M1 umgesetzt)

```
/
├── CONCEPT.md, CLAUDE.md, README.md
├── docker-compose.yml, Dockerfile, .dockerignore
├── package.json               # npm workspaces
├── shared/                    # Typen, Zod-Schemas, Protokoll, Simulation (pure functions!)
│   └── src/sim/               # tick(), Markt, Kunden, Forschung, Events, Bots
├── server/                    # Fastify, Auth, DB, WorldManager, Worker, Admin-API, CLI
├── client/                    # Svelte-UI + Three.js-Renderer
│   ├── src/render/            # Szene, Kamera, Modelle (prozedural), palette.ts
│   └── public/models/         # exportierte .glb
├── admin/                     # Admin-UI (Svelte), eigener Build, ausgeliefert auf :8081
├── config/                    # Default-Balancing-YAMLs (im Image); Overrides: ./config-overrides → /config
├── assets-src/blender/        # Blender-Python-Skripte → .glb
└── tools/                     # dev.mjs, e2e/ (Browser-Tests), diagnose/ (M0), später Balancing-Runner
```

**Wie M1 tatsächlich aufgebaut ist** (Details im Code):
- `shared` wird nicht gebaut: Pakete importieren die `.ts`-Quellen direkt (`exports` in
  `shared/package.json`). Der Server wird mit esbuild gebündelt (`server/build.mjs`), npm-Pakete
  bleiben extern. Imports mit `.ts`-Endung (`allowImportingTsExtensions`).
- Browser-sicher: `@ki-firma/shared` (Auth-Regeln, API-Typen, Protokoll). Nur Node:
  `@ki-firma/shared/config`.
- Server: `context.ts` bündelt DB, Services, Sessions, Audit, Hub; `http/game.ts` (:8080) und
  `http/admin.ts` (:8081) bauen auf `http/common.ts` auf. Geschäftslogik in Services
  (`auth/accounts.ts`), nicht in Routen. Fehler als `AppError` mit deutscher Meldung.
- DB-Schema in `server/src/db/schema.ts`; nach Änderungen `npm run db:generate -w server` und die
  erzeugte SQL-Migration committen. Zeitstempel sind Epoch-Millisekunden.
- API-Pfade auf beiden Ports unter `/api/...`; WebSocket `/ws`; Close-Codes in `shared/src/protocol`.
- UI: gemeinsame Tokens in `shared/ui/base.css` (Schrift Atkinson Hyperlegible Next, selbst
  ausgeliefert). Palette identisch in `client/src/render/palette.ts`.
- TypeScript **6** (nicht 7): `svelte-check` unterstützt TS 7 noch nicht.

- **Simulation ist pur und deterministisch:** `tick(state, actions, config, rng) → state'`. Kein
  `Date.now()`, kein `Math.random()` in `shared/src/sim/`; nur der geseedete RNG im State. So
  funktionieren Tests, Headless-Balancing und Replays.
- Bots benutzen **dieselbe Aktions-API** wie Spieler. Keine Sonderwege, Boni nur über `difficulty.yaml`.
- Client schickt nur Absichten; Server validiert alles (Zod) und schickt Deltas (≤ 4/s).
- Keine Balancing-Zahl im Code: alles in `config/*.yaml` mit Zod-Schema.
- Tests mit Vitest; die Simulation braucht gute Unit-Tests.
- Rendering-Regeln (CONCEPT.md 2.3): Render-on-Demand, InstancedMesh, keine Echtzeit-Schatten,
  Lambert/Toon-Materialien, Pixel Ratio ≤ 1,5, 30-FPS-Cap, Qualitätsstufen.
- **Three.js ab r163 unterstützt nur WebGL2.** Kein WebGL1-Fallback über Three.js möglich, daher der
  2D-Canvas-Fallback.
- Keine Secrets ins Repo (`.env` ist in `.gitignore`; Beispielwerte in `.env.example`).

---

## 8. Wissen & Fallstricke

### Git / GitHub
- Repo: `ByQuadiix/Game-In-School`. **Das Repo verwendet SHA-256-Objekte** (`git rev-parse
  --show-object-format` → `sha256`). Ein Klon, der versehentlich als SHA-1-Repo angelegt wurde
  (z. B. `git init` + `remote add`), kann **nicht** pushen („the receiving end does not support this
  repository's hash algorithm“ / „mismatched algorithms“). Lösung: immer per `git clone` arbeiten
  (übernimmt das Format) und git ≥ 2.29 nutzen. Manche Tools/IDEs haben mit SHA-256-Repos Probleme.
  Falls etwas Seltsames passiert, zuerst daran denken.
- `main` ist der aktuelle Stand (bisher per Fast-Forward von `claude/awesome-curie-8xfzr2`
  zusammengeführt, auf ausdrückliche Bitte des Users). In anderen Sessions kann ein anderer Branch
  vorgegeben sein: dann von `main` aus arbeiten.
- Ohne ausdrückliche Bitte: keine PRs, kein Push auf `main`. Der User bittet aber oft am Ende mit
  „führe die Branches zusammen“ darum; dann Fast-Forward von `main` auf den Arbeitsbranch.

### Dev-Laptop (Windows)
- Docker Desktop startet ohne installiertes **WSL 2** nicht (Fehler „Docker Desktop is unable to
  start“, `wsl --status` meldet „nicht installiert“). Seit 2026-12-05 installiert.
- Nach PATH-Änderungen sieht eine laufende Shell die neuen Pfade nicht; in PowerShell neu laden mit
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`.
- Blender-MCP: Der MCP-Server in Claude Code kann „verbunden“ sein, obwohl das Blender-Add-on nicht
  lauscht. Prüfen mit `get_addon_status`; der Add-on-Server muss nach jedem Blender-Start neu
  gestartet werden.
- Git: `core.autocrlf=true`. Das Repo erzwingt LF per `.gitattributes`; ältere Dateien können im
  Arbeitsverzeichnis noch CRLF haben (nur Warnungen, harmlos).
- Laufende Dev-Server/Container nach Tests beenden (Ports 5173, 5174, 8080, 8081, 8090).
- Git hat keine globale Identität. Agent-Commits bisher mit
  `git -c user.name=Claude -c user.email=noreply@anthropic.com commit ...` (wie in der Historie).

### Technisches Wissen
- Chrome kann WebGL auf blocklisteten GPUs/Treibern deaktivieren oder auf Software-Rendering fallen;
  deshalb M0 und Fallbacks.
- SQLite: WAL-Modus aktivieren, Backups mit der Online-Backup-API (nicht Datei einfach kopieren,
  während geschrieben wird).
- `@node-rs/argon2` und `better-sqlite3` 13 liefern Prebuilt-Binaries (Windows, Linux glibc/musl,
  macOS). Kein Compiler nötig, auch nicht im Image.
- **npm 11 blockiert Install-Skripte** standardmäßig. In `package.json` → `allowScripts` sind
  `better-sqlite3` (nur ein automatisches `node-gyp rebuild` wegen `binding.gyp`) und `esbuild`
  bewusst abgelehnt. Nicht freigeben, sonst braucht der Build Visual Studio bzw. Build-Tools.
- `@fastify/static` mit `wildcard: false` registriert die Dateien beim Start: Nach einem neuen
  UI-Build den Server neu starten (sonst 404 auf die neuen Asset-Namen).
- `#app` braucht `height: 100%`, sonst ist die 3D-Fläche 0 px hoch (leere Spielansicht).
- Chrome erlaubt `Secure`- und `__Host-`-Cookies auf `http://localhost`. Über eine LAN-IP ohne TLS
  nicht: dafür `INSECURE_DEV_COOKIES=true`.
- Dev mit Vite: Der Browser-Origin ist Vite (5173/5174), daher setzt `tools/dev.mjs`
  `PUBLIC_URL`/`ADMIN_PUBLIC_URL` auf diese Adressen (Origin-Prüfung).
- esbuild-Plugins unter Windows: absolute Pfade (`C:\...`) sehen wie „bare imports“ aus, in
  `onResolve` mit `isAbsolute()` ausschließen.
- readline: Im `line`-Handler erst `resolve()`, dann `rl.close()` (das `close`-Event feuert synchron).
- **Worker-Threads:** Buffer von `zstdCompressSync` (und andere kleine Node-Buffer) liegen oft in einem
  gemeinsamen Pool und lassen sich nicht per `transferList` übertragen (`DataCloneError`). Vorher
  in ein eigenes `Uint8Array` kopieren. `worker.terminate()` endet mit Exit-Code 1, das ist kein Absturz.
- Worker im Dev-Modus: `.ts`-Datei mit `execArgv: ['--import', 'tsx']`; im Bundle liegt
  `dist/worker.js` neben `dist/main.js` (esbuild-Entry-Namen in `server/build.mjs`).
- Lieferungen kommen im Tick `kaufTick + lead_time` an; Tests müssen also `lead_time + 1` Ticks laufen.
- Netzanschluss-Prüfung und Stromrechnung rechnen beide mit PUE (Gesamtlast des Raums).
- Der Runner schickt beim Pausieren sofort die letzte Sicht, sonst zeigt der Client einen Tick zu wenig.
- Simulation mutiert den Zustand in place (schneller), bleibt aber deterministisch; Tests klonen bei Bedarf.
- `WorldState.schemaVersion` ist 2 (Sicherung). Jede Formänderung: Version erhöhen und Schritt in
  `shared/src/sim/migrate.ts` ergänzen (mit Test), sonst laden alte Spielstände nicht.
- `tick()` liefert `alerts` (`fuse_blown`, `site_overheated`, `event`); der Runner bremst dann das
  Tempo. Neue bremsende Dinge dort eintragen. Bots lösen keine Alerts aus.
- Schema-Version ist jetzt 5 (v3 Forschung/Ereignisse/Ausbau, v4 Preisverlauf, v5 Meilensteine).
- **Prettier formatiert nach jedem Commit um.** Skriptgesteuerte Text-Ersetzungen (Python/sed) vorher
  gegen die aktuelle Datei prüfen, sonst greifen sie nicht (mehrfach passiert).
- Svelte 5: `{@const}` muss direkt in `{#each}`/`{#if}` stehen, nicht in einem HTML-Element.
- YAML: Text mit Doppelpunkt („Wie gedacht: …“) in Anführungszeichen setzen.
- Browser-Tests: nach der Überschrift auf die eigentlichen Daten warten (Slots laden asynchron).
  Headless-Chrome rendert per Software; FPS nur im sichtbaren Chrome messen (`perf.mjs`).
- Test-Server mit `Stop-Process -Force` beenden heißt: kein letztes Speichern (Autosave nur alle
  60 s). Für Speicher-Tests SIGTERM bzw. `docker compose stop` nutzen.
- Dauer-Animationen (Rauch) laufen nur solange nötig und mit max. 30 FPS; sonst Render-on-Demand.
- **Browser-Tests (M4):** Login-Ratenbegrenzung 10 pro 10 min und IP. Bei vielen Testläufen den
  Server zwischen den Blöcken neu starten (der Zähler liegt im Speicher). Svelte 5 hängt `oninput`
  per Delegation an: im Test `new Event('input', { bubbles: true })`. Reguläre Ausdrücke in
  Template-Strings von `p.eval` brauchen `\\n` statt `\n` (sonst echter Zeilenumbruch). Sichtbares Chrome im
  Hintergrund pausiert `requestAnimationFrame`; `cdp.mjs` startet deshalb mit
  `--disable-backgrounding-occluded-windows` u. a.
- **Phase-2-Testwelten:** `DATA_DIR=… npx tsx tools/e2e/seed-phase2.ts <user> [contracts]` bei
  gestopptem Server bzw. Container (für Docker: `docker compose stop`, Seed gegen `./data`, `start`).
- **Bash-Werkzeug und Backslashes:** In Heredocs/`sed`/`perl` gehen doppelte Backslashes
  verloren. Für Escapes in Dateien das Edit-Werkzeug nehmen.
- **Performance-Messung (M5):** `perf.mjs` läuft mit `?debug`; ein reaktiver Zustand, der jedes
  Frame geschrieben wird, kostet bei großen Welten viel (die Statistik ist deshalb gedrosselt).
  Lange Listen (Server) immer in Seiten anzeigen. Chrome-CPU-Drosselung verbucht die künstliche
  Wartezeit im Profiler als „idle“: ohne Drosselung profilieren.
- **Balancing:** Der Headless-Runner zeigt die Phase-2-Meilensteine erst nach genügend Tagen
  (`--days 900` und mehr). Bots im selben Markt unterbieten sich ohne Untergrenze bis auf die
  Stromkosten; deshalb `min_price_mul` und Schrittbegrenzung.

### Ergebnisse der Schul-PC-Diagnose (M0)
**Mindestsystem festgelegt → [`docs/MINDESTSYSTEM.md`](docs/MINDESTSYSTEM.md)** (verbindlich).
Kurz: Schul-PC Raum 054, Windows 10, Chrome 158, **Intel UHD 630** (Hardware-WebGL2, kein
Software-Rendering, WebGPU vorhanden), 4 Threads, CPU-Score 60, 1920×1080 @ DPR 1.
**Alle 4 3D-Szenen 60 FPS (Vsync-Limit)**, auch 2000 Racks und 800 Draw-Calls; 2D 60 FPS.
→ 3D-Plan wie im Konzept, Default-Qualität „Mittel“, Ziel 60 FPS im Vollbild, 2D-Fallback nur noch
Notlösung (niedrige Priorität). Weitere Messungen in `tools/diagnose/results/` ablegen.

Referenz (Cloud-Container, Chromium mit **Software-Rendering** SwiftShader, 4 Threads, 1366×768):
3D typisch 59 / groß 38 / 800 Draw-Calls 58 / Pixel-Ratio 2 42 FPS, 2D 60 FPS, CPU-Score ~90.
Liegen Schul-PCs deutlich darunter, ist die GPU oder CPU dort sehr schwach.

**Wie die Ergebnisse das Spiel beeinflussen (Entscheidungsregeln):**
- „3D spieltypisch“ ≥ 30 FPS auf allen Schul-PCs → Plan wie im Konzept, Default-Qualität „Mittel“.
- 20–30 FPS → Default „Niedrig“, LED-/Lüfter-Animationen standardmäßig aus, Render-on-Demand strikt.
- < 20 FPS oder Software-Rendering → 2D-Fallback früher (schon in M3) und als Default für diese PCs.
- WebGL2 fehlt → 2D-Fallback ist Pflicht für das MVP.
- „Pixel-Ratio 2“ deutlich langsamer → Pixel-Ratio im Spiel auf 1 bis 1,25 begrenzen.

---

## 9. Pflege dieser Datei

Am Ende jeder größeren Arbeitssitzung diese Datei aktualisieren:
- Status in Abschnitt 1 (welcher Meilenstein ist fertig?),
- neue Entscheidungen des Users in Abschnitt 3 (und ggf. `CONCEPT.md`),
- neue Fallstricke in Abschnitt 8.

Halte sie knapp. Details gehören in `CONCEPT.md` oder in den Code.
