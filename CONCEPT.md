# KI-Firma: Konzept & Umsetzungsplan

> Browserbasiertes Semi-3D-Tycoon-Spiel: Man baut eine KI-Firma auf, betreibt Rechenzentren,
> forscht an eigenen Modellen und produziert im Late Game eigene Hardware, im Wettbewerb mit Bot-Firmen.

**Stand:** 2026-12-07 · **Status:** M0–M5 umgesetzt (Phase 1–3 spielbar), M4/M5 warten auf den Test

**Legende:**
- **[Entscheidung]**: von dir in der Fragerunde festgelegt.
- **[Annahme]**: von mir angenommen; bitte prüfen. Alle Annahmen sind in [Kapitel 11](#11-annahmen--offene-entscheidungen) gesammelt.
- **[Empfehlung]**: mein Vorschlag mit Begründung; du kannst ihn überstimmen.

---

## Inhalt

1. [Zusammenfassung](#1-zusammenfassung)
2. [Machbarkeit & Risiken](#2-machbarkeit--risiken)
3. [Tech-Stack](#3-tech-stack)
4. [Architektur](#4-architektur)
5. [Game Design](#5-game-design)
6. [Forschungsbaum](#6-forschungsbaum)
7. [Quick Events](#7-quick-events)
8. [Bot-KI & Schwierigkeitsstufen](#8-bot-ki--schwierigkeitsstufen)
9. [Datenmodell](#9-datenmodell)
10. [Roadmap](#10-roadmap)
11. [Annahmen & offene Entscheidungen](#11-annahmen--offene-entscheidungen)
12. [Anhang: Konfig-Beispiele](#12-anhang-konfig-beispiele)

---

## 1. Zusammenfassung

| Thema | Entscheidung / Empfehlung |
|---|---|
| Rendering | **Client-seitig mit Three.js** (WebGL2), orthografische Kamera, Low-Poly. Kein Server-Side-Rendering. |
| Fallback | Spiel ist vollständig über UI-Panels spielbar; ohne WebGL gibt es eine 2D-Canvas-Draufsicht. |
| Sprache | **TypeScript** in Server und Client (gemeinsame Typen, gemeinsame Validierung). |
| Backend | Node.js 26 LTS (vorher 22, geändert 2026-12-05) + Fastify, WebSocket (`@fastify/websocket`), Simulation in Worker-Threads. |
| UI | Svelte 5 (Panels, Menüs, Admin-Panel), Vite als Build-Tool. |
| DB | **SQLite** (WAL-Modus) in einem Docker-Volume. |
| Deployment | **Ein** Container, zwei interne Ports: `8080` Spiel, `8081` Admin. `docker compose up -d`. |
| Simulation | Autoritativer Server, fester Tick (1 Tick = 1 Spielstunde), deterministisch mit Seed. |
| Offline | **Welt pausiert**, wenn niemand online ist **[Entscheidung]**. |
| Welten | Mehrere Spielstand-Slots pro Account; jede Welt ist **privat** oder **geteilt** (bis 2 Menschen + Bots) **[Entscheidung]**. |
| Balancing | Alles in YAML-Dateien (Hardware, Modelle, Forschung, Events, Bots, Schwierigkeit, Regionen). |

---

## 2. Machbarkeit & Risiken

### 2.1 Gesamteinschätzung

**Machbar.** Das Projekt ist groß, lässt sich aber gut in Meilensteine schneiden. Die technisch
anspruchsvollen Teile (Wirtschaftssimulation, Bot-KI) laufen auf dem Server. Dort ist Leistung
reichlich vorhanden (Ryzen 9 8945HX, 30 GB RAM). Selbst 2 Welten mit 4× Geschwindigkeit und
8 Bots kosten nur einen Bruchteil eines CPU-Kerns.

Der Client muss nur eine **statische, wenig animierte Low-Poly-Szene** darstellen: ein paar
hundert Objekte, eine orthografische Kamera, keine Physik. Das kann Onboard-Grafik der letzten
~10 Jahre, wenn man ein paar Regeln einhält (siehe 2.3).

Positives Signal: Dein 3D-UNO-Spiel läuft bereits über Docker im Schulnetz mit Chrome. Damit
sind WebGL und WebSockets dort sehr wahrscheinlich nutzbar.

### 2.2 Risiken

| # | Risiko | Wahrscheinlichkeit | Auswirkung | Gegenmaßnahme |
|---|---|---|---|---|
| R1 | Schul-PC-GPU zu schwach oder per Chrome-Blocklist ohne Hardware-WebGL | niedrig–mittel | hoch | **M0-Diagnoseseite** vorab; Qualitätsstufen; Render-on-Demand; 2D-Fallback; UI-only-Modus |
| R2 | Schulfilter blockiert die Domain (Kategorie „Games“) | niedrig | hoch | Neutrale Subdomain; da UNO läuft, vermutlich kein Problem |
| R3 | WebSocket-Verbindungen werden nach X Minuten gekappt | niedrig | mittel | Auto-Reconnect, Heartbeat, Zustand liegt komplett auf dem Server; Fallback SSE + HTTP-POST |
| R4 | **Scope Creep**: Late Game (Fabriken, Produktionsketten) ist sehr groß | hoch | mittel | Strikte Meilensteine; MVP klein halten; Late Game zuletzt |
| R5 | **Balancing** einer Wirtschaftssimulation ist schwer | hoch | mittel | Datengetrieben (YAML) + **Headless-Simulator**, der Bots gegeneinander Jahre im Zeitraffer spielen lässt |
| R6 | 3D-Assets ohne Blender-Kenntnisse | mittel | niedrig | Prozedurale Low-Poly-Modelle aus Code bzw. Blender-Skripte (siehe 3.6) |
| R7 | Bot-KI wirkt dumm oder unfair | mittel | mittel | Utility-basierte KI mit transparenten Boni; Bots nutzen dieselbe Aktions-API wie Spieler |
| R8 | Geteilte Welt: Synchronisations- und Fairness-Fragen (Pause, Tempo, Events) | mittel | mittel | Klare Regeln (5.11); Architektur von Anfang an „N Firmen pro Welt“ |
| R9 | Datenverlust | niedrig | hoch | SQLite-Backups täglich, Autosave, Snapshots, Volume-Konzept (4.5) |

### 2.3 Performance-Regeln für Schul-PCs

> **Update 2026-12-04:** Die M0-Messung an einem Schul-PC (Intel UHD 630, Chrome 158, Hardware-WebGL2)
> ergab 60 FPS in allen Testszenen. Das verbindliche **Mindestsystem** steht in
> [`docs/MINDESTSYSTEM.md`](docs/MINDESTSYSTEM.md). Risiko R1 ist damit deutlich gesunken; die Regeln unten gelten weiterhin.

Diese Regeln gelten von Anfang an, nicht erst als spätere Optimierung:

1. **Orthografische Kamera, feste Blickwinkel.** Kein Frustum-Wahnsinn, alles ist vorhersehbar.
2. **Render-on-Demand:** Es wird nur neu gezeichnet, wenn sich etwas ändert (Kamera, neuer Tick,
   Animation). Ein stehendes Bild kostet 0 % GPU. Das ist der größte Hebel auf schwacher Hardware.
3. **Instancing:** 200 gleiche Racks sind *ein* Draw-Call (`InstancedMesh`), nicht 200.
4. **Keine Echtzeit-Schatten.** Stattdessen „Blob-Schatten“ (dunkle Kreise unter Objekten) oder
   vorab eingefärbte Flächen (Vertex Colors).
5. **Einfache Materialien:** `MeshLambertMaterial` bzw. Toon-Shading, Farben per Vertex Color,
   (fast) keine Texturen.
6. **Pixel Ratio begrenzt** (max. 1.5), dynamische Auflösung bei niedriger FPS.
7. **Frame-Cap 30 FPS** bei Animationen (Lüfter, Blinklichter).
8. **Qualitätsstufen** Niedrig / Mittel / Hoch, automatisch per Benchmark beim ersten Start gewählt,
   manuell änderbar.
9. **Kleines Bundle:** Ziel < 1,5 MB JS gezippt für den Spiel-Client; Assets lazy laden.

---

## 3. Tech-Stack

### 3.1 Rendering: Server-Side-Rendering vs. Client-Rendering

Du hattest überlegt, die Grafik auf dem Server zu rendern und als Video-Stream zu schicken
(wie Cloud Gaming). Hier die ehrliche Bewertung:

| Kriterium | Server-Side-Rendering (Streaming) | Client-Rendering (Three.js) |
|---|---|---|
| **GPU im Server** | Nötig. Dein 8945HX hat nur eine kleine iGPU (Radeon 610M); für Encoding und Rendern zweier Streams knapp. Ohne GPU: Software-Rendering + CPU-Encoding = hohe CPU-Last. | Nicht nötig. |
| **Latenz** | Jede Mausbewegung (Kamera drehen, Hover) geht hin und zurück: 30–80 ms plus Encoding. Bei UI-lastigen Spielen fühlt sich das schwammig an. | Kamera, Hover und UI lokal: 0 ms. Nur Spielaktionen gehen zum Server. Das ist für ein Tycoon unkritisch. |
| **Bandbreite im Schulnetz** | 2–8 Mbit/s **pro Spieler, dauerhaft**. Kann im Schulnetz gedrosselt oder als Streaming erkannt werden. | Einmalig ~2–5 MB Download (gecacht), danach wenige KB/s Zustandsupdates. |
| **Bildqualität** | Kompressionsartefakte in Text und UI (Tycoons sind voller Zahlen). | Gestochen scharf, natives HTML-UI. |
| **Aufwand** | Sehr hoch: Headless-Rendering, WebRTC/Video-Pipeline, Input-Weiterleitung, TURN-Server, UI im Stream oder doppelt. | Normal: Standard-Webentwicklung. |
| **Vorteil** | Läuft auch auf Toastern ohne WebGL. | Rechenlast verteilt; offline cachebar; einfach zu debuggen. |

**Empfehlung: klar Client-Rendering.** Die *Simulation* liegt auf dem Server (wie gefordert), die
*Darstellung* im Browser. Server-Streaming löst nur das Problem „kein WebGL“, und dafür ist ein
2D-Fallback (3.2) um Größenordnungen billiger. Bei 2 Spielern lohnt sich der Streaming-Aufwand nicht.

### 3.2 3D-Engine

Kurz zum Hintergrund: Im Browser gibt es für 3D die Schnittstelle **WebGL** (Version 1 von 2011,
Version 2 von 2017) und neuer **WebGPU**. Engines wie Three.js abstrahieren WebGL. Man beschreibt
Szene, Kamera, Licht und Objekte, die Engine erzeugt daraus GPU-Befehle.

| Engine | Bewertung |
|---|---|
| **Three.js** ✅ | Die verbreitetste Web-3D-Bibliothek. Klein (~150 KB gzip), riesige Community, unzählige Beispiele, alles Nötige an Bord: OrthographicCamera, InstancedMesh, Raycasting zum Anklicken, glTF-Import. Bibliothek statt Engine, daher kein Editor-Zwang. Perfekt für eine „Brettspiel-artige“ Szene, bei der die Logik auf dem Server liegt. |
| Babylon.js ❌ | Vollwertige, sehr gute Engine mit Physik, Inspector und GUI. Aber deutlich größer (~1 MB+), mehr Konzepte, als wir brauchen. Wäre die Wahl für ein actionlastiges Spiel. |
| PlayCanvas ❌ | Stark, aber stark auf den Cloud-Editor ausgerichtet. Self-Hosting des Workflows ist umständlicher. |
| Godot/Unity (Web-Export) ❌ | Riesige Downloads (10–40 MB WASM), WebGL2-Pflicht, langsamer Start auf schwachen PCs, UI-Text schlechter als HTML. |

**WebGL1-Hinweis:** Aktuelle Three.js-Versionen (ab r163) unterstützen nur noch **WebGL2**. Chrome
unterstützt WebGL2 auf praktisch jeder GPU der letzten 10 Jahre. Wenn WebGL2 fehlt, gibt es die
Fallbacks:

1. **2D-Fallback:** dieselbe Spielwelt als isometrische Canvas-2D-Darstellung (einfache Formen,
   gleiche Klickflächen). Etwa 10 % des 3D-Aufwands, da sie dieselben Daten nutzt.
2. **UI-only-Modus:** keine Szene, nur Panels. Das Spiel bleibt vollständig spielbar.

Die Auswahl passiert automatisch beim Start; die Diagnoseseite (M0) zeigt vorher, was ein PC kann.

### 3.3 Backend

| Baustein | Wahl | Begründung |
|---|---|---|
| Laufzeit | **Node.js 26 LTS** (Entscheidung 2026-12-05, vorher 22) | Gleiche Sprache wie Client; Simulationscode und Typen werden geteilt. |
| HTTP | **Fastify** | Schnell, schlankes Plugin-System (Rate-Limit, Cookies, WebSocket, Static), sauberes `trustProxy`. |
| Echtzeit | **WebSocket** via `@fastify/websocket` | Bidirektional, durch Zoraxy unproblematisch. Eigenes, schlankes JSON-Protokoll; Fallback SSE + POST. |
| Simulation | **`worker_threads`**, ein Worker pro aktiver Welt | Eine hängende oder rechenintensive Welt blockiert weder Login noch andere Welten. |
| Validierung | **Zod** | Prüft Client-Nachrichten *und* die YAML-Balancing-Dateien beim Start mit derselben Technik. |
| DB-Zugriff | **better-sqlite3** + **Drizzle ORM** (inkl. Migrationen) | Synchron, sehr schnell, keine separate DB nötig. |
| Passwörter | **Argon2id** (`@node-rs/argon2`) | Aktueller Standard, als Prebuilt-Binary ohne Compiler im Container. |
| Tests | **Vitest** | Unit-Tests der Simulation, Headless-Balancing-Läufe. |

**Verworfene Alternativen:**
- **Go** (z. B. mit gorilla/websocket): robuster Single-Binary-Server, aber Typen und Logik müssten
  doppelt gepflegt werden (Server Go, Client TS). Bei einem Ein-Personen-Projekt mit KI-Unterstützung
  ist eine Sprache für alles klar effizienter.
- **Colyseus** (Multiplayer-Framework für Node): bringt Rooms und State-Sync mit. Für 2 Spieler und
  einen tick-basierten Tycoon ist das mehr Framework als nötig und erschwert das Speichern ganzer
  Weltzustände. Ein eigenes, kleines Protokoll ist hier übersichtlicher.

### 3.4 Client

- **Svelte 5** für alle Panels (Finanzen, Bau-Menü, Forschungsbaum, Markt, Events, Admin-Panel).
  Kleine Bundles und wenig Boilerplate. Svelte rendert das UI, **Three.js** die Szene; beides teilt
  sich einen Store mit dem Spielzustand.
- **Vite** als Build-Tool. Ergebnis sind statische Dateien, die der Node-Server ausliefert.
- Forschungsbaum-Darstellung als SVG im UI, nicht in 3D.
- Weltkarte (Standortwahl) als stilisierte SVG-Karte, nicht in 3D (billig, scharf, gut klickbar).

### 3.5 Datenbank: SQLite vs. PostgreSQL

| | SQLite ✅ | PostgreSQL |
|---|---|---|
| Betrieb | Eine Datei im Volume, kein weiterer Container | Eigener Container, Passwort, Updates |
| Leistung für 2 Spieler | Mehr als ausreichend (WAL-Modus: parallel lesen, seriell schreiben) | Überdimensioniert |
| Backup | Online-Backup-API → eine Datei kopieren | `pg_dump`, eigener Ablauf |
| Wann wechseln? | – | Bei vielen gleichzeitigen Schreibern oder mehreren Server-Instanzen; beides ist hier nicht der Fall |

**Empfehlung: SQLite.** Durch Drizzle ist ein späterer Wechsel zu Postgres mit überschaubarem
Aufwand möglich.

### 3.6 3D-Assets ohne Blender-Kenntnisse

**[Empfehlung]** Drei Stufen:

1. **MVP: prozedural im Code.** Racks, Server, Kühlgeräte, Wände, Tische, Personen sind Low-Poly-Formen
   aus Boxen, Zylindern und Extrusionen, mit Vertex Colors eingefärbt. Das passt zum Stil und hat
   null Asset-Pipeline.
2. **Später: Blender per Skript.** Blender lässt sich ohne Oberfläche per Python-Skript steuern
   (`blender --background --python make_rack.py`). Ich kann solche Skripte schreiben; sie erzeugen
   `.glb`-Dateien (glTF), die Three.js lädt. Das ist reproduzierbar und braucht keine Blender-Bedienung.
3. **Ergänzend:** CC0-lizenzierte Low-Poly-Pakete (frei nutzbar) für Deko wie Pflanzen, Fahrzeuge
   und Gebäude-Außenansichten.

---

## 4. Architektur

### 4.1 Übersicht

```mermaid
flowchart LR
    subgraph Schule["Schul-PC / Zuhause (Chrome)"]
        C["Spiel-Client<br/>Svelte-UI + Three.js"]
    end
    subgraph AdminPC["Admin-Gerät (LAN/VPN)"]
        A["Admin-Panel<br/>(Browser)"]
    end

    subgraph Homelab
        Z["Zoraxy<br/>Reverse Proxy<br/>TLS, HTTPS"]
        subgraph Container["Docker: ki-firma"]
            G["HTTP :8080<br/>Spiel-API + Static + WebSocket"]
            AD["HTTP :8081<br/>Admin-API + Admin-UI"]
            WM["World Manager"]
            W1["Worker: Welt A"]
            W2["Worker: Welt B"]
            BK["Backup-Job<br/>(täglich)"]
            DB[("SQLite<br/>/data/game.db")]
        end
        V1[("Volume ./data")]
        V2[("Volume ./backups")]
        V3[("Volume ./config<br/>(read-only)")]
    end

    C -- "HTTPS + WSS<br/>game.example.de" --> Z
    A -- "HTTPS<br/>admin.game.example.de<br/>(IP-Allowlist)" --> Z
    Z -- "HTTP + WS :8080" --> G
    Z -- "HTTP :8081" --> AD
    G <--> WM
    AD <--> WM
    WM <--> W1
    WM <--> W2
    WM <--> DB
    AD <--> DB
    BK --> DB
    DB --- V1
    BK --- V2
    WM -. "lädt Balancing" .-> V3
```

### 4.2 Datenfluss im Spiel

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server (:8080)
    participant M as World Manager
    participant W as Welt-Worker
    participant D as SQLite

    B->>S: POST /api/login (Name, Passwort)
    S->>D: Account + Argon2-Hash prüfen
    S-->>B: Set-Cookie: __Host-session (HttpOnly, Secure)
    B->>S: WebSocket /ws (Cookie wird mitgeschickt)
    S->>M: join(account, slot)
    M->>D: Weltzustand laden (falls nicht aktiv)
    M->>W: Worker starten, Zustand übergeben
    W-->>B: Vollständiger Snapshot (nur Sicht dieses Spielers)
    loop jeder Tick (1x = 1/s)
        B->>S: Aktion {type: "buyComponent", ...}
        S->>W: validierte Aktion (Zod)
        W->>W: tick(): Markt, Kunden, Forschung, Events, Bots
        W-->>B: Delta (geänderte Werte, neue Events)
    end
    W->>D: Autosave (alle 60 s Echtzeit, bei Pause, bei Disconnect)
```

**Prinzipien:**
- Der Client schickt **nur Absichten** („kaufe 2× GPU X“, „setze Preis auf Y“). Der Server prüft
  alles (Geld, Platz, Voraussetzungen) und lehnt ungültige Aktionen ab.
- Der Server schickt **Deltas**, max. 4 pro Sekunde (bei 4× werden Ticks gebündelt).
- **Sichtbarkeit:** Jeder Spieler bekommt nur seine Sicht. Bot-Finanzen gibt es z. B. nur als
  Schätzung, damit niemand im Browser-Devtool spicken kann.
- **Determinismus:** Jede Welt hat einen Zufalls-Seed. Gleicher Zustand + gleiche Aktionen ergeben
  das gleiche Ergebnis. Das ist ideal zum Debuggen und für Balancing-Tests.

### 4.3 Simulation: Tick-Reihenfolge

Ein Tick = 1 Spielstunde. Pro Tick in fester Reihenfolge:

1. Spieler- und Bot-Aktionen aus der Warteschlange anwenden
2. Hardware-Markt: Lieferungen, Preise, Lagerbestände
3. Rechenzentren: Strom, Wärme, Temperatur, Ausfälle, Reparaturen
4. Kapazität berechnen: Inferenz-Kapazität je Modell, reservierte Trainingskapazität
5. Kundennachfrage und Marktanteile verteilen, Anfragen bedienen, SLA prüfen
6. Finanzen: Einnahmen, Stromkosten, Miete, Gehälter (Gehälter und Miete täglich bzw. monatlich)
7. Forschung und Training: Fortschritt
8. Events: Auslöser prüfen, Timer laufender Events, Standardausgänge
9. Bot-Entscheidungen (nicht jeden Tick; Intervall je Schwierigkeit, siehe 8.3)
10. Statistiken und Historie (stündliche Werte werden zu täglichen verdichtet)

### 4.4 Ports & Reverse Proxy (Zoraxy)

| Port (Container) | Zweck | Zoraxy-Regel |
|---|---|---|
| `8080` | Spiel: statische Dateien, `/api/*`, `/ws` | `game.example.de` → `http://<host>:8080`, WebSocket an |
| `8081` | Admin-Panel und Admin-API | `admin.game.example.de` → `http://<host>:8081`, **Zugriff nur aus LAN/VPN** (IP-Allowlist in Zoraxy) |

**[Entscheidung]** Admin läuft im selben Container, Admin-Accounts sind getrennt von
Spieler-Accounts, ohne 2FA. Die Trennung über einen **eigenen Port** erlaubt dir, das Admin-Panel
in Zoraxy getrennt freizugeben oder abzuschotten, ohne Code-Änderung.

**Reverse-Proxy-Details:**
- `trustProxy` wird **nur** für die IP bzw. das Netz von Zoraxy gesetzt (Env `TRUSTED_PROXIES`).
  Dann sind `X-Forwarded-For` (für Rate-Limiting und Logs) und `X-Forwarded-Proto` (für sichere
  Cookies) vertrauenswürdig. Fremde X-Forwarded-Header von außen werden ignoriert.
- Cookies: `__Host-session`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`.
- WebSocket-Upgrade prüft den `Origin`-Header gegen `PUBLIC_URL`. Das schützt vor Cross-Site-WebSocket-Hijacking.
- Zustandsändernde HTTP-Requests (Login, Admin-Aktionen) prüfen `Origin` ebenfalls (CSRF-Schutz).
- Heartbeat (Ping/Pong alle 25 s), damit Proxy-Idle-Timeouts nicht greifen.

### 4.5 Docker Compose, Volumes, Backups

```yaml
# docker-compose.yml (Skizze)
services:
  ki-firma:
    image: ki-firma:latest
    build: .
    restart: unless-stopped
    ports:
      - "8080:8080"     # Spiel   → Zoraxy
      - "8081:8081"     # Admin   → Zoraxy (eingeschränkt)
    environment:
      PUBLIC_URL: "https://game.example.de"
      ADMIN_PUBLIC_URL: "https://admin.game.example.de"
      TRUSTED_PROXIES: "192.168.1.10"     # IP von Zoraxy
      TZ: "Europe/Berlin"
      BACKUP_KEEP_DAYS: "14"
    volumes:
      - ./data:/data                # SQLite-DB
      - ./backups:/backups          # tägliche DB-Backups
      - ./config-overrides:/config:ro   # Balancing-Overrides (optional; config/ im Repo = Defaults)
    healthcheck:
      test: ["CMD", "node", "dist/healthcheck.js"]
      interval: 30s
```

- **Erster Admin:** `docker compose exec ki-firma node dist/cli.js admin create <name>` fragt das
  Passwort ab. Kein Standardpasswort im Image.
- **Balancing:** Standard-YAMLs liegen im Image. Dateien in `./config-overrides` überschreiben sie (schlüsselweise).
  Neu laden ohne Neustart über das Admin-Panel. Ungültige Dateien werden abgelehnt, die alte Konfig bleibt aktiv.
- **Backups [Annahme]:** Täglich um 03:30 erstellt der Container per SQLite-Online-Backup eine
  konsistente Kopie nach `/backups/game-YYYY-MM-DD.db` und löscht Kopien, die älter als 14 Tage
  sind. Dein bestehendes Backup-System muss nur `./backups` mitsichern.
- **Snapshots:** Zusätzlich speichert jede Welt einen Ring der letzten 5 Autosaves in der DB.
  Über das Admin-Panel lassen sich manuelle Snapshots anlegen, wiederherstellen und als JSON exportieren.
- **Ressourcen:** Container begnügt sich mit ~300–500 MB RAM. Dein Server ist weit überdimensioniert.

### 4.6 Sicherheit

| Thema | Umsetzung |
|---|---|
| Passwörter | Argon2id (Memory 64 MB, t=3); Passwortänderung beim ersten Login erzwungen; **mind. 8 Zeichen, davon mind. eine Ziffer und ein Sonderzeichen** [Entscheidung] |
| Keine Selbstregistrierung | Es gibt keinen Registrierungs-Endpunkt. Accounts entstehen nur im Admin-Panel |
| Sessions | Serverseitig in der DB, zufällige 256-bit-ID, Cookie bis Browserende, **Idle-Timeout 2 h**, absolute Laufzeit 12 h, kein „angemeldet bleiben“ (geteilte Schul-PCs) |
| Logout | Gut sichtbar; serverseitige Invalidierung; Admin kann alle Sessions eines Accounts beenden |
| Login-Rate-Limit | Pro IP 10 Versuche/10 min; pro Account nach 5 Fehlversuchen exponentielle Sperre (1, 2, 4 … 30 min) |
| Gesperrte Accounts | Sofortige Trennung laufender WebSockets |
| Admin | Eigene Tabelle, eigener Port, eigenes Cookie (`__Host-admin`), kürzeres Idle-Timeout (30 min) |
| Eingaben | Alle WebSocket-Nachrichten per Zod-Schema validiert; Größenlimit 16 KB; Aktionen pro Sekunde begrenzt |
| Header | CSP (keine Inline-Skripte), `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'` |
| Audit-Log | Admin-Aktionen und Logins (Erfolg/Fehlschlag) mit Zeit und IP |

---

## 5. Game Design

### 5.1 Ton und Stil

- Low-Poly, freundliche Farben, leicht humorvoll. Alle Firmen, Modelle und Hardware sind
  **fiktiv**, Bezüge zu echten Produkten nur als Anspielung **[Entscheidung: Default]**.
- Kamera: orthografisch, schräg von oben, **Zoom** in 3 bis 4 Stufen, **Drehung in 90°-Schritten**.
- Optionale „Wusstest du?“-Tooltips erklären echte Konzepte (Quantisierung, PUE, Fine-Tuning, SLA)
  **[Entscheidung: Default]**.
- Sound standardmäßig stumm.

### 5.2 Ansichten

| Ansicht | Darstellung | Inhalt |
|---|---|---|
| **Standort** (Hauptansicht) | 3D, isometrisch | Ein Raum bzw. RZ als Kachelraster: Racks, Kühlung, USV, Arbeitsplätze, Deko |
| **Rack-Detail** | 3D-Nahansicht + Panel | Server im Rack, Komponenten-Slots, Temperaturen |
| **Weltkarte** | SVG | Regionen, eigene und Bot-Standorte, Strompreise, Klima |
| **Dashboard** | UI | Finanzen, Auslastung, Kunden, Marktanteile, Graphen |
| **Forschung** | SVG-Baum | Knoten, Fortschritt, Warteschlange |
| **Markt** | UI | Hardware-Preise und -Bestände, Modell-Ranking, Preisvergleich |

### 5.3 Ressourcen & Kennzahlen

| Ressource | Einheit | Woher | Wofür |
|---|---|---|---|
| Geld | € | Kundenumsatz, Kredite, Hardware-Verkauf | Alles |
| Rechenleistung | **CE** (Compute-Einheiten, ≈ abstrahierte TFLOPS) | GPUs/Beschleuniger | Inferenz für Kunden, Training |
| VRAM | GB | GPUs | Bestimmt, welche Modelle auf einem Server laufen |
| Strom | kW | Netzanschluss des Standorts | Jede Komponente verbraucht Strom |
| Kühlung | kW Wärmeabfuhr | Lüfter, Klimageräte, Flüssigkühlung | Wärme abführen (Strom ≈ Wärme) |
| Fläche | Kacheln / Höheneinheiten | Standort | Racks, Geräte |
| Forschungspunkte | **FP** | Forscher, Kooperationen, Events | Forschungsknoten |
| Trainings-Rechenzeit | **CE-Stunden** | Für Training reservierte Kapazität | Modell-Training |
| Daten | **Datenpunkte (DP)** | Nutzung durch Kunden (Opt-in), Einkauf, Kooperationen | Voraussetzung für eigene Modelle |
| Ruf | 0–100 | Uptime, Qualität, Events | Kundengewinnung, Preisbereitschaft |
| Uptime / SLA | % | Ausfälle | Vertragsstrafen, Ruf |

### 5.4 Hardware & Server-Bau

**Komponenten** (alle Werte in `hardware.yaml`):

| Typ | Kernwerte |
|---|---|
| GPU / Beschleuniger | CE, VRAM, Leistungsaufnahme (W), Preis, Ausfallrate (MTBF), Zustand (neu/gebraucht) |
| CPU | Kerne (begrenzt, wie viele GPUs sinnvoll versorgt werden), W, Preis |
| RAM | GB (muss ≥ ½ VRAM-Summe sein, sonst Malus), W, Preis |
| Storage | TB, Durchsatz (Ladezeit von Modellen, Datensätze), Preis |
| Netzteil | Max. W, Effizienz (80/90/95 %), Preis |
| Gehäuse | Höheneinheiten, GPU-Slots, Kühlklasse |

**Bau-Regeln:**
- Summe Leistungsaufnahme ≤ Netzteil × 0,9, sonst kein Start bzw. Ausfallgefahr.
- Ein Modell braucht VRAM ≥ Modellbedarf (ggf. über mehrere GPUs im selben Server verteilt).
- **Phase 1:** Komponenten einzeln in Slots einbauen (Lerneffekt).
  **Ab Phase 2:** Aufbau als **Bauplan** speichern und *n*-mal bestellen; Techniker bauen ihn
  automatisch zusammen **[Entscheidung: Default]**.
- **Gebraucht-Hardware:** 40–60 % billiger, doppelte Ausfallrate, kein Garantietausch.
- Verschleiß: Ausfallwahrscheinlichkeit steigt mit Alter und Temperatur.

### 5.5 Strom & Wärme

- Jeder Standort hat einen **Netzanschluss** (max. kW) und einen **Strompreis** (€/kWh, regional,
  schwankt; Events können ihn hochtreiben).
- Wärme ≈ Stromverbrauch. **Kühlkapazität** des Raums (kW) muss ≥ Wärme sein.
- Raumtemperatur steigt bei Überlast: ab 30 °C **Drosselung** (−CE), ab 40 °C stark steigende
  **Ausfallrate**, ab 50 °C Notabschaltung.
- Kennzahl **PUE** (Gesamtstrom / IT-Strom): Garage ≈ 2,0, gutes RZ ≈ 1,2. Wird durch Forschung
  und Bauteile verbessert und senkt die Stromkosten.
- Granularität: **pro Raum**, nicht pro Kachel **[Entscheidung: Default]**.
- **Überlast des Netzanschlusses [Entscheidung 2026-12-06]:** Server lassen sich trotzdem einschalten,
  laufen kurz, dann brennt die Sicherung durch. Alle Server im Raum sind aus, der Sicherungskasten
  qualmt, Ersatz kostet eine kleine Summe. Ergänzt das Zufalls-Event #1 (Sicherung bei > 85 % Last).

### 5.6 KI-Modelle

**Werte jedes Modells:**

| Wert | Bedeutung |
|---|---|
| Qualität (0–100) | Bestimmt, welche Kundensegmente es akzeptieren und welchen Preis sie zahlen |
| Typ | Text, Code, Bild, Video, Multimodal |
| VRAM-Bedarf | GB pro Instanz |
| CE pro 1 Mio. Tokens (bzw. pro Bild) | Rechenaufwand je Anfrage, also Kosten |
| Geschwindigkeit | Tokens/s pro Instanz, beeinflusst die Latenz |
| Lizenz | Open-Weight (gratis, keine Exklusivität) oder Eigenes (exklusiv) |

**Startmodelle (Open-Weight, fiktiv)** **[Annahme: Namen und Werte]**:

| Modell | Klasse | Qualität | VRAM | Hinweis |
|---|---|---|---|---|
| Kiwi-3B | klein | 30 | 4 GB | läuft auf Gebraucht-GPUs, Hobby-Segment |
| Kiwi-8B | klein-mittel | 42 | 10 GB | **MVP-Startmodell** |
| Fjord-14B | mittel | 52 | 18 GB | ab Phase 2 |
| Monolith-70B | groß | 63 | 80 GB | braucht mehrere GPUs, Enterprise-tauglich, teuer im Betrieb |
| Pinsel-Diffusion 2 | Bild | 45 | 8 GB | Bildgenerierung |

Open-Weight-Modelle können **alle** nutzen, also auch die Bots. Deshalb sind sie nie ein Alleinstellungsmerkmal.
Neue Open-Weight-Releases erscheinen im Spielverlauf als Events (Marktverschiebung!).

**Eigene Modelle** entstehen über den Forschungsbaum (Kapitel 6) und durch **Trainingsläufe**:
- Ein Trainingslauf braucht: freigeschalteten Forschungsknoten + **CE-Stunden** + **Daten** + Zeit.
- Qualität des Ergebnisses = Basis des Knotens + Bonus aus mehr Daten/Compute (abnehmender Ertrag)
  + Effizienz-Forschung + kleiner Zufallsanteil („Training lief gut/schlecht“).
- Eigene Modelle können später **verbessert** werden (Versionen v1, v2 …).

### 5.7 Kunden & Markt

**Segmente** (aggregiert) plus wenige benannte **Großkunden** mit Verträgen **[Entscheidung: Default]**:

| Segment | Volumen | Preisempfindlich | Qualitätsanspruch | SLA-Anspruch | Ab Phase |
|---|---|---|---|---|---|
| Hobby/Entwickler | klein | sehr hoch | niedrig | keiner | 1 |
| Startups | mittel | hoch | mittel | gering | 1 |
| KMU | mittel | mittel | mittel | 99 % | 2 |
| Enterprise | groß | niedrig | hoch | 99,9 % | 2–3 |
| Öffentlicher Sektor | groß | mittel | hoch | 99,9 % + Datenstandort | 3 |
| Kreativbranche (Bild/Video) | mittel | mittel | hoch | gering | 2 |

**Marktanteil (Attraktivitätsmodell):** Für jedes Segment und jeden Service berechnet sich die
Attraktivität jeder Firma:

```
A = Qualität^q × Preis^(−p) × Zuverlässigkeit^r × Ruf^s × Latenzfaktor
Anteil_i = A_i / Σ A_alle
```

Die Exponenten `q, p, r, s` sind pro Segment in `customers.yaml` festgelegt. Unter einer
Mindestqualität ist A = 0. **Trägheit:** Kunden wechseln nicht sofort; pro Spieltag wandern maximal
~5 % eines Segments. So gibt es keine Sprünge, und Preiskämpfe brauchen Zeit.

**Kapazität:** Wer mehr Nachfrage gewinnt, als er bedienen kann, bekommt höhere Latenz,
SLA-Verletzungen und Abwanderung. Überbuchen lohnt sich also nicht.

**Gesamtnachfrage** wächst über die Spielzeit (KI-Boom-Kurve), ergänzt durch Hype-Events und Konjunktur.

### 5.8 Wirtschaft

| Einnahmen | Ausgaben |
|---|---|
| API-Nutzung (€ pro 1 Mio. Tokens bzw. pro Bild), Preis frei wählbar | Strom (kW × €/kWh × PUE) |
| Verträge mit Großkunden (Fixbetrag + SLA) | Miete (Garage, Colocation, Halle) bzw. Bau-Kredit |
| Training für Firmenkunden (ab Phase 2) | Gehälter |
| Lizenzierung eigener Modelle an Bots (Late Game) | Hardware (Kauf, Ersatz) |
| Hardware-Verkauf aus eigener Fabrik (Late Game) | Netzanbindung, Datenkauf, Versicherung |
| | Kreditzinsen, SLA-Strafen |

- **Kredite:** Bankkredit mit Limit abhängig von Firmenwert und Ruf; Zinsen 6–15 %/Jahr.
- **Bankrott [Entscheidung: Default]:** Bei Kontostand < 0 über 30 Spieltage ohne Kreditrahmen ist
  das Spiel vorbei („Neu starten“). Auf *Leicht* gibt es einmalig ein Rettungspaket (Investor
  übernimmt 30 %, Ruf −10).
- **Firmenwert** = Vermögen + Hardware-Restwert + 3× Jahresgewinn + Wert eigener Modelle.
  Grundlage für Bestenliste und Übernahmen.

**Balancing-Vorschlag Phase 1 (Normal)** **[Annahme: Startwerte, zum Feintuning im Headless-Simulator]**:
- Startkapital 20.000 €, Garage mit 1 Rack (12 HE), 3 kW Netzanschluss, Kühlung 2 kW (Ventilator).
- Gebrauchte GPU (12 GB) ≈ 400 €, neue Mittelklasse-GPU (16 GB) ≈ 900 €.
- Erster Server mit 2 gebrauchten GPUs ≈ 1.800 €, verbraucht ~700 W.
- Strom 0,30 €/kWh → ~150 € pro Monat pro Server.
- Ziel: Ein vernünftig betriebener Server amortisiert sich in **~2–3 Spielmonaten**. Phase 1
  dauert ca. 1–2 Stunden Echtzeit, bis die Garage voll ist und man umziehen will.

### 5.9 Mitarbeiter **[Entscheidung: Default]**

Rollen als Anzahl, nicht als Einzelpersonen:

| Rolle | Effekt | Gehalt (Monat) |
|---|---|---|
| Forscher | +FP pro Stunde; Voraussetzung für Trainingsläufe | 6.000 € |
| Techniker | Reparaturzeit ↓, Auto-Bau von Bauplänen; pro Techniker n Racks betreubar | 4.000 € |
| Vertrieb | Großkunden-Angebote, schnellere Kundengewinnung | 4.500 € |
| Support | Ruf-Bonus, mildert Folgen von Ausfällen | 3.000 € |
| Security (ab Phase 2) | Wahrscheinlichkeit und Schwere von DDoS/Datenleck ↓ | 5.500 € |

In Phase 1 arbeitet der Gründer selbst (zählt als 1 Forscher + 1 Techniker mit halber Leistung).

### 5.10 Spielablauf und Phasen

Phasen sind **keine harten Level**. Sie ergeben sich aus Meilensteinen (Firmenwert, Forschung,
Standortgröße); neue Inhalte werden schrittweise eingeblendet. Grobe Zielzeiten (Echtzeit, Normal):

| Phase | Einstieg | Inhalte | Zielzeit |
|---|---|---|---|
| **0 Neues Spiel** | – | Firmenname, Slot, privat/geteilt, Schwierigkeit, Anzahl Bots (1–5), Siegbedingungen | 2 min |
| **1 Garage** | Start | 1 Raum, 1 Rack, Komponenten einbauen, Kiwi-8B als Chatbot-API, Hobby- und Startup-Kunden, Events: Sicherung, Lüfter | 1–2 h |
| **2 Wachstum** | Firmenwert ≥ 300 k € *oder* Garage voll | Colocation bzw. kleine Halle mieten, USV, Klimaanlage, Mitarbeiter, Fine-Tuning, erstes eigenes Modell, Bild- und Code-Services, SLA-Verträge, Bots als spürbare Konkurrenz | 3–6 h |
| **3 Expansion** | Forschung „RZ-Planung“ + Firmenwert ≥ 2 Mio. € | Eigene RZ in Regionen, Standortwahl, große Modelle, Hardware-Knappheit, größere Events | 6–12 h |
| **4 Late Game** | Hardware-Design-Zweig | Chip-Design, Fabriken, Produktionsketten, Hardware an Bots verkaufen/verweigern, Übernahmen | 5–10 h |
| **5 Endgame** | Siegbedingung erfüllt | Sieg-Bildschirm, Bestenliste, Endlos-Modus | – |

**Garagen-Ausbau (Phase 1) [Entscheidung 2026-12-06]:** Damit Phase 1 trägt, lässt sich die Garage in
Stufen ausbauen: Hausanschluss 3 → 5 → 8 kW, Klimagerät (5 kW Kühlung, PUE 1,45), zweites Rack, USV
(nach Forschung R1). Phase 1 endet mit dem Meilenstein „Garage ausgereizt“ (kein größerer Anschluss
mehr und ≥ 85 % belegt, oder alle Racks voll). Gemessen: ~1,4–1,8 h bei 1×.

**Standortwahl (Phase 3)**, 6–8 fiktive Regionen **[Annahme]**:

| Region (fiktiv) | Strompreis | Klima/Kühlung | Netz/Latenz | Besonderheit |
|---|---|---|---|---|
| Heimatland | mittel | gemäßigt | sehr gut | Startregion |
| Nordland | sehr niedrig (Wasserkraft) | kalt (PUE −0,15) | mäßig, weit weg | Grüner Ruf-Bonus |
| Wüstenstaat | niedrig (Solar) | heiß (PUE +0,2, Hitzewellen) | mittel | Günstige Fläche |
| Hafenmetropole | hoch | gemäßigt | exzellent, nah an Enterprise | Hohe Miete |
| Inselrepublik | mittel | warm | gut nach Übersee | Steuervorteil, Sturm-Events |
| Industrieregion | niedrig | gemäßigt | gut | Späterer Fabrikstandort, Rohstoffnähe |
| Bergtal | mittel | kühl | mäßig | Sehr stabiles Netz (weniger Stromausfälle) |

### 5.11 Geteilte Welten **[Entscheidung + Annahmen]**

Beim Anlegen eines Spiels wählt man **„Private Welt“** (du + Bots) oder **„Geteilte Welt“**
(du + 1 weiterer Account + Bots, im selben Markt).

| Thema | Regel |
|---|---|
| Einladung | Ersteller lädt einen Account per Name ein; der nimmt die Einladung in einem freien Slot an. |
| Laufen der Welt | **[Annahme]** Die Welt läuft nur, wenn **alle** menschlichen Mitglieder online sind. Sonst pausiert sie. Das ist konsequent zu „Offline = Pause“ und fair. Alternative als Welt-Option: „läuft, sobald einer online ist“, wobei die Firma des Abwesenden im Abwesenheitsmodus ist (keine Events, keine gezielten Bot-Angriffe). |
| Tempo | **[Annahme]** Jeder wählt sein Wunschtempo; es gilt das **Minimum** beider Wünsche. Pause durch einen Spieler pausiert für beide (mit Anzeige, wer pausiert hat). |
| Events | Wie privat (siehe 7.1). Ein Event drosselt die **ganze Welt** auf 1×; auf *Leicht* pausiert es die ganze Welt. Events betreffen meist nur eine Firma; Markt-Events (Hype, GPU-Engpass) betreffen alle. |
| Schwierigkeit | Gilt für die ganze Welt (Bots und Event-Härte). |
| Interaktion | Gleicher Markt, gleiche Kunden, gleicher Hardware-Markt. Später optional: Hardware-Handel und Modell-Lizenzen zwischen Spielern. |
| Sieg | Wer zuerst die Siegbedingung erfüllt, gewinnt; der andere kann im Endlos-Modus weiterspielen. |

Technisch kostet das wenig, wenn die Simulation **von Anfang an** „N Firmen pro Welt, beliebig viele
davon menschlich“ modelliert. Bots und Menschen sind dann einfach Firmen mit unterschiedlichem
Controller. Die Bedienoberfläche für geteilte Welten folgt in einem eigenen Meilenstein (M7).

### 5.12 Spielstände & Slots **[Entscheidung]**

- **3 Slots pro Account** (in der Konfig änderbar). Ein Slot enthält eine private Welt oder die
  Mitgliedschaft in einer geteilten Welt.
- „Neues Spiel“ in einem belegten Slot überschreibt erst nach Bestätigung durch Eintippen des Firmennamens.
- Autosave alle 60 s (Echtzeit), bei Pause, Disconnect und Logout. Ring der letzten 5 Autosaves.
- Gleicher Account auf zwei Geräten: Die neueste Verbindung übernimmt, die alte wird getrennt.

### 5.13 Spieltempo & Pause **[Entscheidung]**

- 1 Tick = 1 Spielstunde. Stufen: **Pause, 1× (1 Tick/s, also 1 Spieltag ≈ 24 s), 2×, 4×**.
- **Event während 2×/4× → automatisch auf 1×.** Auf *Leicht* pausiert das Spiel bei einem Event
  automatisch.
- Manuelle Pause ist immer erlaubt. Während der Pause kann man bauen und planen, aber es vergeht keine Zeit.

### 5.14 Endgame & Bestenliste **[Entscheidung]**

Siegbedingungen, beim Start wählbar (mindestens eine):

| Sieg | Bedingung (Normal) |
|---|---|
| **Marktführer** | ≥ 60 % Gesamtmarktanteil über 12 Spielmonate am Stück |
| **Monopol** | Alle Bots übernommen oder in die Insolvenz getrieben |
| **Technologie** | Bestes Modell in allen Kategorien (Text, Code, Bild, Video) + Forschungsbaum ≥ 90 % |
| **Endlos** | Keine Siegbedingung; Bestenliste nach Firmenwert |

Nach dem Sieg kann man im **Endlos-Modus** weiterspielen.

**Accountübergreifende Bestenliste:**
- Kategorien: *Schnellster Sieg* (Spieltage, je Siegart und Schwierigkeit), *Höchster Firmenwert*.
- **Punktzahl** = Firmenwert × Schwierigkeitsfaktor (Leicht 0,5 / Normal 1 / Schwer 1,5 / Brutal 2,5)
  × Bot-Anzahl-Faktor (1 + 0,1 × Bots).
- Einträge mit Account, Firmenname, Datum, Schwierigkeit und Weltart (privat/geteilt).

---

## 6. Forschungsbaum

### 6.1 Mechanik

**Forschungspunkte (FP) entstehen durch:**
1. **Forscher** (Hauptquelle): z. B. 2 FP/h pro Forscher; Labor-Ausstattung verstärkt das.
2. **Kooperationen** (ab Phase 2): Uni-Partnerschaft (kostet Geld pro Monat, +FP, gelegentlich Daten).
3. **Events:** Paper geht viral, Konferenz-Talk, abgeworbener Top-Forscher.
4. **Open-Source-Beiträge:** Einen Teil der eigenen Modelle veröffentlichen gibt +FP und +Ruf, kostet aber Exklusivität.

**Zwei Arten von Knoten:**

| Art | Kosten | Beispiel |
|---|---|---|
| **Forschungsknoten** | FP + Dauer (Mindestzeit, auch bei vielen FP) | „Quantisierung 8-bit“, „Flüssigkühlung“ |
| **Trainingsknoten** (Modelle) | FP **+ CE-Stunden + Daten** | „Eigenes 7B-Modell“ |

**Trainings-Trade-off:** Für Training reserviert man einen Anteil seiner Rechenkapazität
(Schieberegler pro Standort, 0–100 %). Diese CE fehlen sofort für Kunden. Wer zu viel reserviert,
verliert Kunden; wer zu wenig reserviert, wird überholt. Training kann pausiert werden, verliert
dabei aber nichts.

**Parallelität:**
- **1 Forschungs-Slot** zu Beginn; +1 durch „Forschungsabteilung“ (Phase 2), +1 durch „Forschungscampus“
  (Phase 3). Maximal 3 parallele Forschungsknoten.
- **Trainingsläufe** laufen *zusätzlich* parallel, begrenzt durch die reservierte CE (beliebig viele,
  teilen sich aber die Kapazität).
- Warteschlange: Knoten können vorgemerkt werden.

**Kosten-Skalierung:** `FP = Basis × 1,6^(Stufe−1)`, Dauer `= Basis × 1,3^(Stufe−1)`. Stufe 1 ≈ 50 FP /
2 Spieltage, Stufe 6 ≈ 525 FP / 7 Spieltage. Werte stehen pro Knoten in `research.yaml` und können überschrieben werden.

**Voraussetzungen:** Knoten haben UND-Voraussetzungen (alle nötig) und optional ODER-Gruppen.
Zweigübergreifende Abhängigkeiten sind ausdrücklich gewollt (z. B. Chip-Design braucht Effizienz-Forschung).

### 6.2 Zweige

| Zweig | Kürzel | Inhalt |
|---|---|---|
| Modelle | **M** | Fine-Tuning → eigene Modelle (klein → groß) → Multimodal → Spezialmodelle |
| Effizienz | **E** | Quantisierung, Batching, Caching, Distillation: mehr Anfragen pro CE |
| RZ-Technik | **R** | Kühlung, Strom, Redundanz, Sicherheit: weniger und mildere Events, besserer PUE |
| Hardware-Design | **H** | Eigene Server-Designs → Chip-Design → Fabriken (Late Game) |
| Business | **B** | Vertrieb, SLAs, Verträge, Marktanalyse, Übernahmen |

### 6.3 Skizze

```mermaid
flowchart LR
    subgraph M["Modelle"]
        M1["M1 Fine-Tuning<br/>(Open-Weight anpassen)"]
        M2["M2 Datenpipeline"]
        M3["M3 Eigenes Modell 7B"]
        M4["M4 Eigenes Modell 30B"]
        M5["M5 Frontier-Modell 200B+"]
        M6["M6 Code-Spezialmodell"]
        M7["M7 Bildmodell"]
        M8["M8 Multimodal"]
        M9["M9 Videomodell"]
        M1 --> M3
        M2 --> M3 --> M4 --> M5
        M3 --> M6
        M2 --> M7
        M4 --> M8
        M7 --> M8 --> M9
    end
    subgraph E["Effizienz"]
        E1["E1 Batching"]
        E2["E2 Quantisierung 8-bit"]
        E3["E3 Quantisierung 4-bit"]
        E4["E4 KV-Caching"]
        E5["E5 Distillation"]
        E6["E6 Spekulatives Decoding"]
        E1 --> E4 --> E6
        E2 --> E3
        E3 --> E5
    end
    subgraph R["RZ-Technik"]
        R1["R1 USV"]
        R2["R2 Klimatisierung"]
        R3["R3 Notstrom-Diesel"]
        R4["R4 Monitoring"]
        R5["R5 RZ-Planung"]
        R6["R6 Flüssigkühlung"]
        R7["R7 Geo-Redundanz"]
        R8["R8 DDoS-Schutz"]
        R1 --> R3
        R2 --> R5
        R4 --> R5 --> R6
        R5 --> R7
        R4 --> R8
    end
    subgraph H["Hardware-Design"]
        H1["H1 Eigene Server-Designs"]
        H2["H2 Board-Design"]
        H3["H3 Chip-Architektur"]
        H4["H4 Eigener Beschleuniger v1"]
        H5["H5 Fab-Technik"]
        H6["H6 Speicherchips"]
        H7["H7 Beschleuniger v2"]
        H1 --> H2 --> H3 --> H4 --> H7
        H3 --> H5 --> H6
        H5 --> H7
    end
    subgraph B["Business"]
        B1["B1 SLA-Verträge"]
        B2["B2 Enterprise-Vertrieb"]
        B3["B3 Marktanalyse"]
        B4["B4 Übernahmen"]
        B1 --> B2 --> B4
        B3 --> B4
    end
    E3 --> H3
    R6 --> H4
    M3 --> B2
    R5 --> B4
```

**Beispielknoten** (Auszug; vollständig in `research.yaml`):

| ID | Name | Stufe | Kosten | Effekt |
|---|---|---|---|---|
| M1 | Fine-Tuning | 1 | 50 FP, 2 Tage, 500 CE-h, 1k DP | Open-Weight-Modell +6 Qualität in einem Segment („Kiwi-8B-Support“) |
| E1 | Batching | 1 | 40 FP, 2 Tage | +15 % Anfragen pro CE |
| R1 | USV | 1 | 40 FP, 1 Tag | Baubare USV: überbrückt kurze Stromausfälle |
| R4 | Monitoring | 1 | 60 FP, 2 Tage | Hardwaredefekte werden 12 h vorher angekündigt |
| E2 | Quantisierung 8-bit | 2 | 80 FP, 3 Tage | VRAM-Bedarf −40 %, Qualität −2 |
| M3 | Eigenes Modell 7B | 3 | 200 FP, 5 Tage, 20k CE-h, 50k DP | Trainingsjob → eigenes Modell, Qualität 45–55 |
| R5 | RZ-Planung | 3 | 250 FP, 6 Tage | Schaltet eigene Rechenzentren frei (Phase 3) |
| H4 | Eigener Beschleuniger v1 | 6 | 1.500 FP, 20 Tage | Design für Fabriken |

**MVP-Teilmenge (5 Knoten):** M1 Fine-Tuning, E1 Batching, E2 Quantisierung 8-bit, R1 USV, R4 Monitoring.

---

## 7. Quick Events

### 7.1 Ablauf

1. Jeden Tick prüft das Event-System alle Event-Definitionen: **Auslösebedingung** erfüllt?
   Dann **Zufallswurf** (Basiswahrscheinlichkeit × Schwierigkeitsfaktor × Modifikatoren).
2. **Cooldowns:** pro Event (z. B. 30 Tage) und global (frühestens alle 2 Spieltage ein Event, auf *Leicht* 4).
3. Beim Auslösen:
   - Tempo 2×/4× → **1×**; auf *Leicht* → **Pause** **[Entscheidung]**.
   - Popup mit Titel, Beschreibung, betroffenem Standort (Kamera springt hin) und 2–4 **Optionen**.
   - Optionaler **Timer** in Spielstunden (z. B. 6 h ≈ 6 s bei 1×). Bei Ablauf greift der **Standardausgang**.
4. Optionen können **gesperrt** sein (Geld fehlt, Voraussetzung fehlt). Sie werden ausgegraut mit
   Begründung angezeigt, damit man sieht, welche Vorsorge geholfen hätte.
5. **Vorsorge** wirkt doppelt:
   - **verhindert** Events (z. B. Geo-Redundanz → kein Totalausfall; Wahrscheinlichkeit × 0,3), oder
   - **mildert** sie bzw. schaltet bessere Optionen frei (USV → „automatisch überbrückt“).
6. **Keine Events, wenn niemand online ist:** Die Welt pausiert ohnehin (Kapitel 5.11).
7. Nach dem Event erscheint ein kurzer **Bericht** (Kosten, Ruf, Ausfallzeit), außerdem ein Eintrag im Ereignislog.

### 7.2 Event-Liste

Wahrscheinlichkeit = Basis pro Spieltag (Normal). **Folgen** in Kurzform:
💶 Geld · ⭐ Ruf · ⏱ Uptime/SLA · 🔧 Hardware.

| # | Event | Phase | Auslösung | Optionen → Folgen | Vorsorge |
|---|---|---|---|---|---|
| 1 | **Sicherung fliegt raus** | 1 | Last > 85 % Netzanschluss; 3 % | a) Sofort zurücksetzen (gratis, 30 % Risiko erneut) · b) Last 20 % drosseln für 1 Tag · c) Elektriker (300 €, Netzanschluss +1 kW). *Standard: a* | Stärkerer Netzanschluss, R1 USV |
| 2 | **Lüfter defekt** | 1 | Pro Server, Alter ↑; 2 % | a) Ersatzlüfter (50 €, 2 h Downtime) · b) Weiterlaufen (Temp +8 °C) · c) Server aus bis Reparatur. *Standard: b* | R4 Monitoring (Vorwarnung), Techniker |
| 3 | **Nachbar beschwert sich über Lärm** | 1 | Garage, ≥ 3 Server | a) Dämmung (800 €) · b) Nachts drosseln (−30 % CE nachts) · c) Ignorieren (Risiko Bußgeld 2.000 €). *Standard: c* | Umzug in Colocation |
| 4 | **Influencer empfiehlt euch** | 1–2 | Ruf ≥ 40; 1 % | a) Promo-Preis (−20 % Preis, +50 % Neukunden) · b) Normal weiter (+20 % Neukunden) · c) Warteliste (+⭐, keine Überlast). *Standard: b* | – |
| 5 | **Hardwaredefekt GPU** | 1–4 | Pro GPU je MTBF, Temperatur | a) Expresstausch (Preis +50 %, 4 h) · b) Normal bestellen (3 Tage) · c) Garantie (nur Neuware, gratis, 7 Tage). *Standard: b* | Ersatzteillager, Techniker, R4 |
| 6 | **Stromausfall (Standort)** | 2–4 | Region-Netzstabilität; 0,5–2 % | a) Notstrom starten (Diesel, 200 €/h) · b) Last auf anderes RZ umleiten (Latenz ↑) · c) Abwarten (2–12 h Ausfall). *Standard: c* | R1 USV (überbrückt ≤ 15 min automatisch), R3 Diesel, R7 Geo-Redundanz |
| 7 | **Kühlungsausfall / Überhitzung** | 2–4 | Kühlauslastung > 90 %, Hitzewelle; 1 % | a) Mietkühlgerät (1.500 €) · b) 50 % Server abschalten · c) Weiterlaufen (Temp ↑, 🔧 Schäden). *Standard: c* | Redundante Kühlung (N+1), R6 |
| 8 | **DDoS-Angriff** | 2–4 | Ruf/Bekanntheit ↑; 1 % | a) Scrubbing-Dienst (Kosten/Tag) · b) Rate-Limits (−20 % Kunden-Durchsatz) · c) Aussitzen (⏱ −, ⭐ −). *Standard: c* | R8 DDoS-Schutz, Security-Mitarbeiter |
| 9 | **Datenleck** | 2–4 | Kein Security-Personal / alte Software; 0,5 % | a) Offen kommunizieren (⭐ −5, Bußgeld klein) · b) Vertuschen (50 % Chance unbemerkt, sonst ⭐ −25 + großes Bußgeld) · c) Externe Forensik (💶 hoch, ⭐ −2). *Standard: b* | Security-Team, Audits |
| 10 | **Viraler Hype** | 2–4 | Neues eigenes Modell, Zufall; 1 % | a) Kapazität kurzfristig mieten (Cloud-Burst, teuer) · b) Preise erhöhen · c) Warteliste. *Standard: Überlast → ⏱ −* | Freie Reservekapazität |
| 11 | **Großkunde mit Eilauftrag** | 2–4 | Vertrieb ≥ 1; 1,5 % | a) Annehmen (Bonus 💶, braucht X CE für Y Tage, Strafe bei Verzug) · b) Ablehnen · c) Teilweise. *Standard: b* | Reservekapazität |
| 12 | **GPU-Lieferengpass** (Markt) | 2–4 | Weltweit; Bot-Käufe ↑; 0,5 % | a) Zu Höchstpreisen kaufen · b) Gebrauchtmarkt · c) Abwarten (Lieferzeit ×3, 30 Tage). *Standard: c* | Lagerbestand, eigene Fabrik (Late Game) |
| 13 | **Strompreisexplosion** (Region) | 2–4 | Zufall, Winter; 0,5 % | a) Festpreisvertrag (12 Monate, +10 % über Normal) · b) Spotpreis tragen (×2,5 für 2–6 Wochen) · c) Last verlagern. *Standard: b* | Standorte in mehreren Regionen, eigene Solaranlage |
| 14 | **Hitzewelle** | 3–4 | Sommer, heiße Regionen | a) Zusätzliche Kühlung mieten · b) Drosseln · c) Riskieren. *Standard: c* | Flüssigkühlung, Standort Nordland |
| 15 | **Top-Forscher will kündigen** | 2–4 | Forscher ≥ 5; 0,5 % | a) Gehaltserhöhung · b) Gehen lassen (−FP) · c) Bot-Abwerbung kontern. *Standard: b* | – |
| 16 | **Neues Open-Weight-Modell erscheint** | 1–4 | Zeitplan + Zufall | Info-Event (kein Timer): Neues Modell verfügbar, Markt verschiebt sich | – |
| 17 | **Regulierung: Datenstandort-Pflicht** | 3–4 | Zufall | a) RZ in Region bauen · b) Segment aufgeben · c) Ausnahmeantrag (50 %). *Standard: b* | Mehrere Standorte |
| 18 | **Bot-Preiskampf-Kampagne** | 2–4 | Bot-Persönlichkeit (8.2) | a) Mitziehen · b) Qualität betonen (Marketing) · c) Ignorieren. Info + Optionen | B3 Marktanalyse (Vorwarnung) |
| 19 | **Ausschuss-Charge in der Fabrik** | 4 | Fab-Yield-Zufall | a) Charge verschrotten · b) Als B-Ware verkaufen (⭐ −) · c) Nachprüfen (Zeit) | H5 Fab-Technik |
| 20 | **Rohstoffknappheit** | 4 | Markt | a) Teuer einkaufen · b) Produktion drosseln · c) Langfristvertrag | Lager, Verträge |

**MVP-Events (3):** #1 Sicherung, #2 Lüfter defekt, #4 Influencer.

### 7.3 Datengetriebene Definition

Events stehen in `events.yaml`, Format siehe [Anhang 12.3](#123-eventsyaml-auszug). Bedingungen und
Effekte nutzen eine **kleine, sichere Ausdruckssprache** (kein `eval`), z. B. `power.load_ratio > 0.85`.
Effekte sind eine feste Liste von Effekt-Typen (`money`, `reputation`, `downtime`, `modifier`,
`damage_hardware`, `spawn_contract`, …). Sie werden beim Laden validiert, Tippfehler fallen sofort auf.

---

## 8. Bot-KI & Schwierigkeitsstufen

### 8.1 Grundprinzip: gleiche Regeln

- Bots sind **Firmen wie der Spieler**. Sie nutzen **dieselbe Aktions-API** (`buyHardware`, `setPrice`,
  `startResearch`, `buildDatacenter` …), zahlen dieselben Preise auf demselben Hardware-Markt und
  unterliegen denselben Events (vereinfacht automatisch beantwortet).
- **Kein Cheaten im Verborgenen.** Boni gibt es nur über die Schwierigkeitsstufe und sie sind im Spiel
  unter *Markt → Konkurrenz → „Bot-Boni“* **transparent einsehbar**.
- Bots sehen **nicht mehr** als der Spieler (gleiche Sichtbarkeitsregeln); Ausnahme *Brutal*, transparent markiert.

### 8.2 Persönlichkeiten

Alle Firmennamen fiktiv **[Annahme]**:

| Bot | Persönlichkeit | Strategie | Schwäche |
|---|---|---|---|
| **BilligByte** | Billiganbieter | Gebrauchte Hardware, kleine quantisierte Modelle, Preise knapp über Kosten, Hobby/Startup-Segment | Ausfälle, wenig Ruf, schwach in Enterprise |
| **Aurelia AI** | Premium | Neue Top-Hardware, große Modelle, hohe Preise, starke SLAs, Enterprise | Teuer, wächst langsam, verwundbar bei Hardware-Knappheit |
| **Titan Compute** | Aggressiver Expansionist | Baut früh viele RZ, kauft massiv Hardware (treibt Preise), Kredite | Hoch verschuldet, anfällig für Strompreisexplosion |
| **Quantenfuchs Labs** | Forscher | Viel Forschung, früh eigene Modelle, Open-Source-Releases | Kleine Kapazität, schlechte Margen am Anfang |
| **Grünwerk KI** | Nachhaltig | Standorte mit billigem Grünstrom, Effizienz-Forschung, Ruf-Fokus | Weit weg von Kunden (Latenz), langsam |
| **Kopierwerk** | Opportunist | Kopiert die erfolgreichste Strategie am Markt mit Verzögerung, unterbietet Neuerungen | Nie Erster, abhängig von anderen |

Bei Spielstart werden die gewählte Anzahl Bots (1–5) zufällig aus diesen Persönlichkeiten gezogen;
im MVP gibt es nur **BilligByte**.

### 8.3 Bot-Entscheidungslogik

**Utility-AI:** Alle *n* Spielstunden (Entscheidungsintervall) bewertet der Bot eine Liste möglicher
Aktionen mit einer Nutzenfunktion und führt die besten aus, solange das Budget reicht.

```
Nutzen(Aktion) = Σ Gewicht_Persönlichkeit[Ziel] × erwarteter_Effekt(Aktion, Ziel)
                 + Rauschen(Schwierigkeit)
Ziele: Gewinn, Marktanteil, Qualität, Ruf, Sicherheit/Redundanz, Liquidität
```

- **Erwarteter Effekt** über einfache Prognosen: Was bringt ein Server in 90 Tagen? Wie verändert sich
  mein Marktanteil bei Preis −10 %?
- **Rauschen** sorgt für Fehlentscheidungen auf niedrigen Stufen.
- **Reaktionszeit:** Marktveränderungen (Preissenkung des Spielers, neues Modell) nimmt der Bot erst
  nach der Reaktionsverzögerung wahr.
- **Preiskampf-Logik:** Verliert der Bot Marktanteil, senkt er Preise bis zu einer Untergrenze
  (Kosten × Faktor). Der Faktor hängt von der Aggressivität ab.
- Events werden vom Bot nach einer Regel beantwortet (die Option mit dem besten erwarteten Nutzen,
  auf niedrigen Stufen manchmal die schlechteste).

### 8.4 Schwierigkeitsstufen

Gelten für die ganze Welt. Alle Werte in `difficulty.yaml`:

| Parameter | Leicht | Normal | Schwer | Brutal |
|---|---|---|---|---|
| **Startkapital Spieler** | 30.000 € | 20.000 € | 15.000 € | 12.000 € |
| **Startkapital Bots** (× Spieler) | 0,6× | 1,0× | 1,3× | 2,0× ⚠️ Bonus |
| **Forschungstempo Bots** | 0,7× | 1,0× | 1,0× | 1,25× ⚠️ Bonus |
| **Entscheidungsintervall** | 72 h | 24 h | 8 h | 2 h |
| **Reaktionszeit auf Markt** | 14 Tage | 5 Tage | 2 Tage | 12 h |
| **Entscheidungsqualität** (Rauschen) | ±40 % | ±15 % | ±5 % | 0 % |
| **Preiskampf-Untergrenze** (× Kosten) | 1,4× | 1,15× | 1,0× | 0,85× (Verlust in Kauf) |
| **Aggressivität** (Abwerben, Expansion) | niedrig | mittel | hoch | sehr hoch |
| **Info-Vorteil** | nein | nein | nein | sieht Spielerpreise sofort ⚠️ Bonus |
| **Event-Häufigkeit** | 0,5× | 1,0× | 1,3× | 1,7× |
| **Event-Härte** (Kosten, Schäden) | 0,6× | 1,0× | 1,25× | 1,5× |
| **Event-Timer-Länge** | ∞ (Pause) | 1,0× | 0,75× | 0,5× |
| **Rettungspaket bei Bankrott** | ja | nein | nein | nein |
| **Bestenlisten-Faktor** | 0,5 | 1,0 | 1,5 | 2,5 |

Anzahl Bots: **1–5** frei wählbar (Default 3). Im MVP: 1.

⚠️ = expliziter Bonus, der im Spiel unter „Bot-Boni“ angezeigt wird.

### 8.5 Headless-Balancing

Die Simulation läuft auch **ohne Client und ohne Echtzeit**: Ein CLI-Befehl simuliert z. B. 3 Spieljahre
mit 5 Bots in Sekunden und gibt CSV-Kurven aus (Firmenwert, Marktanteile, Preise, Events). Damit lässt
sich Balancing nach jeder YAML-Änderung objektiv prüfen („Gewinnt BilligByte auf Normal immer? Dann
ist Gebraucht-Hardware zu billig.“). Ein „Dummy-Spieler-Bot“ mit fester, mittelmäßiger Strategie
dient als Referenz.

---

## 9. Datenmodell

### 9.1 Zwei Ebenen

1. **Relationale Tabellen (SQLite)** für alles außerhalb der Simulation: Accounts, Sessions, Welten,
   Slots, Snapshots, Bestenliste, Audit-Log.
2. **Weltzustand als Dokument** (JSON, komprimiert, versioniert) für alles in der Simulation. Der
   Zustand ändert sich jeden Tick in hunderten Feldern. Ihn zu normalisieren wäre langsam und
   kompliziert, ohne Nutzen, da nie quer über Welten abgefragt wird. Ein `schemaVersion`-Feld plus
   Migrationsfunktionen halten alte Spielstände bei Updates lauffähig.

### 9.2 Datenbank

```mermaid
erDiagram
    ACCOUNT ||--o{ SESSION : hat
    ACCOUNT ||--o{ SLOT : besitzt
    WORLD ||--o{ WORLD_MEMBER : hat
    ACCOUNT ||--o{ WORLD_MEMBER : ist
    SLOT |o--o| WORLD_MEMBER : verweist
    WORLD ||--o{ WORLD_SAVE : speichert
    WORLD ||--o{ WORLD_INVITE : hat
    ACCOUNT ||--o{ LEADERBOARD_ENTRY : erreicht
    ADMIN ||--o{ ADMIN_SESSION : hat
    ADMIN ||--o{ AUDIT_LOG : erzeugt

    ACCOUNT {
        int id PK
        string username UK
        string display_name
        string password_hash
        bool must_change_password
        bool is_locked
        int failed_logins
        datetime locked_until
        datetime created_at
        datetime last_login_at
    }
    SESSION {
        string id PK
        int account_id FK
        datetime created_at
        datetime last_seen_at
        string ip
        string user_agent
    }
    SLOT {
        int account_id PK
        int slot_no PK
        int world_member_id FK
    }
    WORLD {
        string id PK
        string name
        string mode "private | shared"
        string difficulty
        int bot_count
        string victory_conditions
        string config_hash
        int seed
        int game_tick
        string status "active | won | bankrupt | archived"
        int owner_account_id FK
        datetime created_at
        datetime updated_at
    }
    WORLD_MEMBER {
        int id PK
        string world_id FK
        int account_id FK
        string company_id
        int desired_speed
    }
    WORLD_INVITE {
        int id PK
        string world_id FK
        int invited_account_id FK
        string status
    }
    WORLD_SAVE {
        int id PK
        string world_id FK
        string kind "autosave | manual | admin"
        int schema_version
        int game_tick
        blob state_zstd
        datetime created_at
        string note
    }
    LEADERBOARD_ENTRY {
        int id PK
        int account_id FK
        string world_id
        string company_name
        string category
        string difficulty
        string world_mode
        int bot_count
        int score
        int game_days
        datetime achieved_at
    }
    ADMIN {
        int id PK
        string username UK
        string password_hash
    }
    ADMIN_SESSION {
        string id PK
        int admin_id FK
        datetime last_seen_at
    }
    AUDIT_LOG {
        int id PK
        string actor_type
        int actor_id
        string action
        string target
        string ip
        datetime at
    }
```

### 9.3 Weltzustand (Simulation)

Skizze als TypeScript-Typen (vereinfacht):

```ts
interface WorldState {
  schemaVersion: number;
  tick: number;                    // Spielstunden seit Start
  rngState: string;                // deterministischer Zufall
  settings: WorldSettings;         // Schwierigkeit, Siegbedingungen, Modus
  market: Market;
  companies: Record<CompanyId, Company>;   // Spieler UND Bots
  activeEvents: ActiveEvent[];
  eventCooldowns: Record<EventId, number>;
  history: History;                // verdichtete Kennzahlen für Graphen
}

interface Company {
  id: CompanyId;
  name: string;
  controller: { kind: "human"; accountId: number } | { kind: "bot"; personality: BotPersonalityId };
  money: number;
  loans: Loan[];
  reputation: number;              // 0–100
  staff: Record<StaffRole, number>;
  sites: Site[];                   // Garage, Colocation, Halle, RZ
  inventory: InventoryItem[];      // Lager: Komponenten, Ersatzteile
  blueprints: ServerBlueprint[];
  models: OwnedModel[];            // eigene Modelle + genutzte Open-Weight-Modelle
  services: Service[];             // angebotene Dienste mit Preisen
  contracts: Contract[];           // Großkunden-Verträge
  research: { completed: NodeId[]; active: ResearchJob[]; queue: NodeId[] };
  trainingJobs: TrainingJob[];
  factories: Factory[];            // Late Game
  stats: CompanyStats;
}

interface Site {
  id: SiteId;
  type: "garage" | "colocation" | "hall" | "datacenter";
  regionId: RegionId;
  grid: { w: number; h: number; tiles: Placement[] };   // Racks, Kühlung, USV …
  powerCapacityKw: number;
  coolingCapacityKw: number;
  temperatureC: number;
  trainingReserveRatio: number;    // 0–1, Trade-off Training vs. Kunden
  racks: Rack[];
}

interface Rack  { id: string; tile: [number, number]; heightUnits: number; servers: Server[] }
interface Server {
  id: string; chassisId: string;
  components: { componentId: string; condition: number; ageTicks: number }[];
  status: "running" | "off" | "broken" | "throttled";
  assignedModel?: ModelInstanceId;
}

interface Market {
  hardware: Record<ComponentId, { stock: number; basePrice: number; price: number; leadTimeTicks: number }>;
  demand: Record<SegmentId, Record<ServiceType, number>>;  // Nachfrage je Segment/Service
  shares: Record<SegmentId, Record<CompanyId, number>>;
  openWeightModels: ModelId[];     // derzeit verfügbare
  energyPrices: Record<RegionId, number>;
  rawMaterials?: Record<MaterialId, { stock: number; price: number }>;  // Late Game
}

interface Factory {               // Late Game
  id: string; regionId: RegionId;
  lines: { productId: string; capacityPerDay: number; yield: number; queue: number }[];
  inputStock: Record<MaterialId, number>;
  outputStock: Record<ComponentId, number>;
  salesPolicy: Record<CompanyId, "sell" | "refuse" | "premium">;   // an Bots verkaufen/verweigern
}

interface ActiveEvent {
  instanceId: string; eventId: EventId; companyId?: CompanyId; siteId?: SiteId;
  startedAt: number; deadline?: number; chosenOption?: string;
}
```

Statische Definitionen (Hardware, Modelle, Knoten, Events, Regionen) liegen **nicht** im Weltzustand,
sondern werden per ID aus der Konfiguration referenziert. Die Welt speichert den `config_hash`, mit dem
sie erstellt wurde. Das Admin-Panel warnt, wenn sich die Konfig seitdem geändert hat.

### 9.4 Late Game: Produktionskette

```mermaid
flowchart LR
    RM["Rohstoffe<br/>(Silizium, Seltene Erden,<br/>Substrat) — Markt"] --> FAB["Fab<br/>Wafer-Fertigung<br/>Kapazität/Tag, Yield %"]
    FAB --> DIE["Dies<br/>(Ausschuss = 1 − Yield)"]
    DIE --> PKG["Packaging &amp; Test"]
    HBM["Speicherchips<br/>(eigene Fab oder Markt)"] --> PKG
    PKG --> CARD["Beschleuniger-Karte<br/>(eigenes Design H4/H7)"]
    CARD --> OWN["Eigene RZ"]
    CARD --> SELL["Hardware-Markt<br/>(an Bots verkaufen /<br/>verweigern / Premiumpreis)"]
```

- **Yield** startet bei ~40 % und steigt durch Forschung und Erfahrung (Learning Curve) bis ~90 %.
- **Design-Werte** des eigenen Chips (CE, VRAM, W) ergeben sich aus den erforschten Knoten.
  Optional wählt man beim Design Schwerpunkte (Effizienz vs. Leistung).
- Eigene Hardware erhöht das Angebot am Markt. **Verweigert** man den Bots die Lieferung, steigt
  deren Kostenbasis. Ein starker strategischer Hebel im Late Game.

---

## 10. Roadmap

Größen: **S** ≈ wenige Sessions · **M** ≈ 1–2 Wochen Teilzeit · **L** ≈ 3–4 Wochen Teilzeit
(Schätzung bei KI-gestützter Entwicklung; keine Deadline **[Entscheidung: Default]**).

### M0: Diagnose-Seite (S)
- Minimaler Container, eine Seite unter deiner Domain: WebGL2 ja/nein, GPU-Renderer-String, FPS mit
  Test-Szene (200 instanzierte Racks), WebSocket-Echo-Test durch Zoraxy, Bildschirmauflösung.
- **Ziel:** An 2–3 Schul-PCs testen, *bevor* das Spiel gebaut wird. Ergebnis entscheidet Qualitäts-Defaults.

### M1: Fundament (M)
- Monorepo (`shared/`, `server/`, `client/`, `admin/`, `config/`), Dockerfile (multi-stage), Compose.
- Fastify-Server, SQLite + Migrationen, Login, Sessions, Rate-Limit, Proxy-Header, Healthcheck.
- **Admin-Panel:** Accounts anlegen, sperren, löschen, Passwort zurücksetzen; Slots/Welten ansehen;
  Snapshot erstellen, wiederherstellen und exportieren; Konfig neu laden; Audit-Log.
- CLI zum Anlegen des ersten Admins; tägliches Backup.
- WebSocket-Verbindung mit Reconnect; leere Spielwelt mit drehbarer Iso-Kamera.

### M2: Simulationskern (M)
- Konfig-Lader + Zod-Schemas für alle YAML-Dateien.
- Tick-Schleife im Worker, Tempo/Pause, deterministischer RNG, Autosave, Slots.
- Hardware-Markt (einfach), Server-Bau, Strom/Wärme pro Raum, Kunden (2 Segmente), Finanzen.
- Headless-Runner + erste Unit-Tests.

### M3: MVP, Phase 1 spielbar (M–L) 🎯
- 3D-Garage: Rack platzieren, Server zusammenbauen (Slots), Status-Visualisierung (Temperatur, Last).
- **1 Open-Weight-Modell** (Kiwi-8B), Chatbot-API-Service mit Preis-Schieberegler.
- **5 Forschungsknoten** (M1, E1, E2, R1, R4) mit Forschungs-Panel.
- **3 Quick Events** (Sicherung, Lüfter, Influencer) inkl. Tempo-Regeln.
- **1 Bot** (BilligByte) mit einfacher Utility-AI; Schwierigkeit wählbar (beeinflusst Bot + Events).
- Neues-Spiel-Dialog (Name, Slot, Schwierigkeit), Dashboard mit Graphen, Tutorial-Hinweise.
- 2D-/UI-only-Fallback in einfacher Form.
- **Abnahme:** 1–2 h spielbar an einem Schul-PC, Spielstand an anderem Gerät fortsetzbar.

### M4: Phase 2, Wachstum (L)
> **Änderung 2026-12-06 (User):** Wachstum in Phase 2 über **gemietete Racks in fremden
> Rechenzentren (Colocation)** statt eigener Halle. Freischaltung über Forschung „Colocation-Know-how“
> und eine einmalige Einrichtungsgebühr pro Anbieter. Eigene Halle/RZ ab M5. Eigener Server-Bau bleibt klein.
- Standorttypen Colocation und Halle, Kachel-Bau mit Kühlung/USV, Baupläne, Mitarbeiter.
- Weitere Open-Weight-Modelle, Fine-Tuning, **erstes eigenes Modell** (Trainingsjob + CE-Reservierung).
- Services: Bild, Code, Training für Firmenkunden. SLA-Verträge, Großkunden.
- Bots: Aurelia AI, Quantenfuchs; vollständige Schwierigkeitsstufen; Bot-Boni-Ansicht.
- Events #5, #8–#11, #15, #16, #18. Kredite, Bankrott.

> **Umgesetzt 2026-12-07** (Abweichungen): keine Halle (M5), stattdessen Colocation-Anbieter.
> Baupläne mit automatischem Zusammenbau durch Techniker (6 h pro Server) und Bau-Ereignissen
> (Garantiefall, technische Probleme, Techniker krank; Wunsch des Users). Dienste Chat, Code, Bild
> mit eigenen Preisen; Kundengruppen KMU und Kreativbranche. Forschung R8 DDoS-Schutz statt R3
> Notstrom (Stromausfälle erst M5). Phase 2 beginnt bei Garage voll oder Firmenwert 300 k€
> (statt 150 k€). Bot-Anzahl 1–3 (Default 2), bis 5 in M5. Balancing: Phase 2 bis 2 Mio. €
> Firmenwert ~4 h bei 1× (Normal, 2 Bots).

### M5: Phase 3, Expansion (L)
- Weltkarte (SVG), Regionen, eigene Rechenzentren bauen, Lastverteilung zwischen Standorten.
- Hardware-Knappheit durch Bot-Einkäufe, dynamische Preise.
- Große Modelle, Multimodal; Titan Compute, Grünwerk, Kopierwerk; bis zu 5 Bots.
- Events #6, #7, #12–#14, #17.

> **Umgesetzt 2026-12-07** (Abweichungen): Rechenzentren in festen Größen S/M/L mit Ausbaustufen
> statt freiem Kachel-Bau (Entscheidung des Users). Phase 3 beginnt bei 2 Mio. € Firmenwert und
> Forschung R5. Latenz über Kundenanteile der Regionen (bis −30 %, normiert aufs Heimatland).
> Datenstandort-Pflicht (#17) betrifft das Heimatland. Nachfrage folgt einer Boom-Kurve (4 Jahre
> starkes Wachstum, danach 50 %/Jahr). Phase 3 bis 25 Mio. € Firmenwert ~6 h bei 1×.

### M6: Siege, Bestenliste, Feinschliff (M)
- Siegbedingungen, Endlos-Modus, accountübergreifende Bestenliste.
- Balancing-Runde mit Headless-Simulator; „Wusstest du?“-Tooltips; Qualitätsstufen-Feinschliff.

### M7: Geteilte Welten (M)
- Einladungen, Welt-Mitgliedschaft, gemeinsames Tempo und Pause, Sichtbarkeit pro Spieler.
- (Simulation ist ab M2 bereits mehrfirmenfähig, hier kommt die Bedienung dazu.)

### M8: Late Game (L)
- Hardware-Design-Zweig vollständig, Fabriken, Rohstoffe, Yield, Produktionskette.
- Hardware verkaufen/verweigern, Modell-Lizenzen, Übernahmen von Bots. Events #19, #20.

### M9: Grafik-Upgrade (M, optional)
- Blender-Skript-Pipeline für schönere Modelle, Außenansichten der RZ, kleine Animationen.

```mermaid
gantt
    dateFormat X
    axisFormat %s
    title Relative Reihenfolge (keine Kalenderwochen)
    section Basis
    M0 Diagnose          :m0, 0, 1
    M1 Fundament         :m1, after m0, 3
    M2 Simulationskern   :m2, after m1, 3
    section Spiel
    M3 MVP Phase 1       :crit, m3, after m2, 4
    M4 Phase 2           :m4, after m3, 5
    M5 Phase 3           :m5, after m4, 5
    M6 Siege/Bestenliste :m6, after m5, 2
    M7 Geteilte Welten   :m7, after m6, 2
    M8 Late Game         :m8, after m7, 5
    M9 Grafik            :m9, after m8, 3
```

**Hinweis zur Reihenfolge:** M7 (geteilte Welten) kann auch direkt nach M4 kommen, wenn ihr früh zu
zweit spielen wollt. Die Architektur lässt das zu.

---

## 11. Annahmen & offene Entscheidungen

### 11.1 Getroffene Annahmen (bitte prüfen)

| # | Annahme | Kapitel |
|---|---|---|
| A1 | Geteilte Welt läuft nur, wenn **beide** Mitglieder online sind (Alternative als Option) | 5.11 |
| A2 | In geteilten Welten gilt das **Minimum** der Wunsch-Tempi; Pause eines Spielers pausiert beide | 5.11 |
| A3 | Event-Pause auf *Leicht* pausiert in geteilten Welten die ganze Welt | 5.11 |
| A4 | 3 Slots pro Account | 5.12 |
| A5 | Fiktive Namen für Bots, Modelle, Regionen, Hardware (Vorschläge in Kap. 5/8) | 5, 8 |
| A6 | Startwerte und Balancing-Zahlen (Startkapital, Preise, Kosten) sind Ausgangswerte, keine finalen | 5.8, 8.4 |
| A7 | Tägliches Backup um 03:30, 14 Tage Aufbewahrung, in `./backups` | 4.5 |
| A8 | Admin-Panel auf eigener Subdomain mit IP-Allowlist in Zoraxy | 4.4 |
| A9 | Phasen-Übergänge über Firmenwert- und Forschungs-Schwellen (keine harten Level) | 5.10 |
| A10 | Bots beantworten Events automatisch nach denselben Optionen | 8.3 |
| A11 | Weltkarte und Forschungsbaum als 2D (SVG), nur Standorte in 3D | 5.2 |

### 11.2 Offene Entscheidungen (nicht dringend, spätestens zum genannten Meilenstein)

| # | Frage | Optionen / Empfehlung | Bis |
|---|---|---|---|
| D1 | Domain/Subdomains für Spiel und Admin | **Entschieden:** Spiel `ai-game.quadiix.net`; Admin `admin.ai-game.quadiix.net` (bestätigt). Zoraxy läuft auf separatem VPS, per WireGuard verbunden | M0 |
| D2 | Ergebnis der Diagnose-Seite an Schul-PCs | Entscheidet Qualitäts-Defaults und ob der 2D-Fallback ausgebaut werden muss | M1 |
| D3 | Spieltitel | Arbeitstitel „KI-Firma“ | M3 |
| D4 | Geteilte Welt: auch laufen, wenn nur einer online ist? | Empfehlung: nein (A1), optional pro Welt | M7 |
| D5 | Soll es Interaktion zwischen zwei Menschen in geteilten Welten geben (Handel, Übernahme)? | Empfehlung: erst Hardware-Handel, Übernahme von Menschen nein | M7 |
| D6 | Grafik-Upgrade über Blender-Skripte, ja/nein und wo es läuft | Siehe 3.6 | M9 |
| D7 | Bestenliste zurücksetzbar bei großen Balancing-Änderungen („Saisons“)? | Empfehlung: ja, über Admin-Panel | M6 |
| D8 | Bots kaufbar durch Spieler, aber auch umgekehrt (Bot kauft Spieler bei Schwäche)? | Empfehlung: nur auf *Brutal* | M8 |

---

## 12. Anhang: Konfig-Beispiele

Verzeichnisstruktur:

```
config/
  economy.yaml       # Startwerte, Kredite, Wachstumskurve, Tick-Länge
  difficulty.yaml    # Stufen (Kap. 8.4)
  hardware.yaml      # Komponenten, Gehäuse, Kühlung, USV
  models.yaml        # Open-Weight-Modelle, Release-Zeitplan
  research.yaml      # Knoten, Kosten, Voraussetzungen, Effekte
  events.yaml        # Quick Events
  bots.yaml          # Persönlichkeiten, Ziel-Gewichte
  customers.yaml     # Segmente, Gewichtungen, Nachfrage
  regions.yaml       # Strompreise, Klima, Latenz
  sites.yaml         # Garage, Colocation, Halle, RZ (Größe, Miete, Netzanschluss)
  production.yaml    # Late Game: Rohstoffe, Fabriken, Yield
```

### 12.1 `hardware.yaml` (Auszug)

```yaml
components:
  - id: gpu_vx8_used
    type: gpu
    name: "Voltara VX-8 (gebraucht)"
    ce: 20
    vram_gb: 12
    power_w: 250
    price: 400
    mtbf_days: 180
    condition: used
    available_from_phase: 1
  - id: gpu_vx16
    type: gpu
    name: "Voltara VX-16"
    ce: 45
    vram_gb: 16
    power_w: 300
    price: 900
    mtbf_days: 720
    available_from_phase: 1
```

### 12.2 `research.yaml` (Auszug)

```yaml
nodes:
  - id: E2
    branch: efficiency
    name: "Quantisierung 8-bit"
    tier: 2
    cost_fp: 80            # optional; sonst aus Tier-Formel
    duration_days: 3
    requires: [E1]
    effects:
      - { type: modifier, target: model.vram_need, op: mul, value: 0.6 }
      - { type: modifier, target: model.quality, op: add, value: -2 }
  - id: M3
    branch: models
    name: "Eigenes Modell 7B"
    tier: 3
    kind: training
    cost_fp: 200
    training_ce_hours: 20000
    data_points: 50000
    requires: [M1, M2]
    produces_model: { class: own_7b, quality_range: [45, 55], vram_gb: 9 }
```

### 12.3 `events.yaml` (Auszug)

```yaml
events:
  - id: breaker_trip
    title: "Sicherung fliegt raus!"
    text: "In der {site.name} ist die Sicherung rausgeflogen. Alle Server sind aus."
    phases: [1, 2]
    scope: site                        # company | site | market
    trigger:
      condition: "site.power.load_ratio > 0.85"
      chance_per_day: 0.03
      cooldown_days: 10
    prevented_by:
      - { research: R1, chance_mul: 0.2 }
    timer_hours: 4
    default_option: reset
    options:
      - id: reset
        label: "Sicherung wieder reindrücken"
        effects:
          - { type: downtime, hours: 0.5 }
          - { type: chance, p: 0.3, then: [ { type: retrigger, after_hours: 6 } ] }
      - id: throttle
        label: "Last 1 Tag um 20 % drosseln"
        effects:
          - { type: modifier, target: site.ce, op: mul, value: 0.8, duration_hours: 24 }
      - id: electrician
        label: "Elektriker rufen"
        cost: 300
        effects:
          - { type: downtime, hours: 2 }
          - { type: site_upgrade, field: power_capacity_kw, add: 1 }
```

### 12.4 `bots.yaml` (Auszug)

```yaml
personalities:
  - id: billigbyte
    name: "BilligByte"
    weights: { profit: 0.6, market_share: 1.0, quality: 0.2, reputation: 0.2, safety: 0.1, liquidity: 0.4 }
    hardware_preference: used
    price_strategy: undercut         # undercut | premium | match | follow_leader
    research_focus: [efficiency]
    expansion_rate: 0.6
```

### 12.5 `difficulty.yaml` (Auszug)

```yaml
levels:
  normal:
    player_start_money: 20000
    bot_start_money_mul: 1.0
    bot_research_mul: 1.0
    bot_decision_interval_hours: 24
    bot_reaction_delay_hours: 120
    bot_decision_noise: 0.15
    bot_price_floor_mul: 1.15
    bot_info_advantage: false
    event_frequency_mul: 1.0
    event_severity_mul: 1.0
    event_timer_mul: 1.0
    pause_on_event: false
    bailout: false
    leaderboard_mul: 1.0
```
