# KI-Firma

Browserbasiertes Semi-3D-Tycoon-Spiel: eine KI-Firma aufbauen, Rechenzentren betreiben, forschen und
gegen Bot-Firmen antreten. Konzept: [`CONCEPT.md`](CONCEPT.md). Hinweise für Entwickler und Agents:
[`CLAUDE.md`](CLAUDE.md).

**Stand:** Meilenstein M4 (Phase 2 „Wachstum“): nach der Garage (Phase 1, ~2 h bei 1×) Racks in
fremden Rechenzentren mieten (Colocation), Server umziehen, Personal, Baupläne mit automatischem
Zusammenbau, Kredite und Insolvenz, Dienste Chat, Code und Bild mit eigenen Preisen, neue Modelle
und eigene trainierte Modelle, Verträge mit Großkunden, drei Bot-Persönlichkeiten (1–3 pro Spiel)
und neue Ereignisse. Phase 2 dauert bei 1× etwa 4 Stunden bis zu einem Firmenwert von 2 Mio. €.
Mit M5 (Phase 3 „Expansion“, Branch `m5-expansion`) kommen eine Weltkarte mit sieben Regionen,
eigene Rechenzentren in drei Größen, Latenz zu den Kunden, Hardware-Knappheit, große und eigene
Modelle, Enterprise-Kunden und bis zu fünf Bots dazu.

---

## Betrieb im Homelab

Ein Container, zwei Ports:

| Port | Inhalt | Zoraxy |
|---|---|---|
| `8080` | Spiel (Seite, `/api`, WebSocket `/ws`) | `ai-game.quadiix.net` → `http://<homelab>:8080`, WebSocket an |
| `8081` | Admin-Panel | `admin.ai-game.quadiix.net` → `http://<homelab>:8081`, **nur mit IP-Allowlist** |

### Erste Einrichtung

```bash
git clone https://github.com/ByQuadiix/Game-In-School ki-firma
cd ki-firma
cp .env.example .env          # Werte anpassen (siehe unten)
mkdir -p data backups config-overrides
sudo chown -R 1000:1000 data backups   # der Container läuft als UID 1000 (PUID/PGID in .env)
docker compose up -d --build
docker compose logs -f        # "Server listening" abwarten, dann Strg+C
```

Ersten Admin anlegen (Passwort wird verdeckt abgefragt, es gibt kein Standardpasswort):

```bash
docker compose exec ki-firma node dist/cli.js admin create <name>
```

Spieler-Accounts legst du danach im Admin-Panel an (oder per CLI, siehe unten). Jeder Spieler muss
beim ersten Login ein eigenes Passwort wählen (mind. 8 Zeichen, Ziffer und Sonderzeichen).

### Wichtige Einstellungen in `.env`

| Variable | Bedeutung |
|---|---|
| `PUBLIC_URL`, `ADMIN_PUBLIC_URL` | Adressen, die der Browser aufruft. Müssen exakt stimmen (Origin-Prüfung gegen CSRF und WebSocket-Hijacking). |
| `TRUSTED_PROXIES` | IP von Zoraxy, wie sie beim Container ankommt: die **WireGuard-IP des VPS**. Nur von dieser Adresse werden `X-Forwarded-For`/`-Proto` akzeptiert (Rate-Limit, Audit-Log). |
| `BIND_IP` | Interface für die veröffentlichten Ports. Am besten die **WireGuard-IP des Homelab-Hosts**, dann sind 8080/8081 nur durch den Tunnel erreichbar. |
| `PUID`, `PGID` | Besitzer von `./data` und `./backups` auf dem Host. |
| `BACKUP_CRON`, `BACKUP_KEEP_DAYS` | Tägliches Backup (Standard 03:30, 14 Tage). |

### Zoraxy (auf dem VPS, per WireGuard verbunden)

1. Proxy-Regel `ai-game.quadiix.net` → `http://<WireGuard-IP des Homelabs>:8080`. WebSocket-Weiterleitung
   ist in Zoraxy automatisch aktiv. TLS-Zertifikat (ACME) in Zoraxy.
2. Proxy-Regel `admin.ai-game.quadiix.net` → `http://<WireGuard-IP des Homelabs>:8081` mit
   **Access Control / IP-Allowlist** (nur dein LAN bzw. VPN).
3. In `.env`: `TRUSTED_PROXIES=<WireGuard-IP des VPS>`.
4. Prüfen: Login im Spiel, dann im Admin-Panel unter *Protokoll* nachsehen. Dort muss die echte IP des
   Spielers stehen, nicht die des VPS. Steht dort die VPS-IP, stimmt `TRUSTED_PROXIES` nicht.

Session-Cookies sind `Secure`: Das Spiel funktioniert nur über **https** (oder lokal auf
`http://localhost`). Für einen Test im LAN ohne TLS gibt es `INSECURE_DEV_COOKIES=true` (nie in
Produktion).

### Admin-CLI

```bash
docker compose exec ki-firma node dist/cli.js help
docker compose exec ki-firma node dist/cli.js admin create <name>
docker compose exec ki-firma node dist/cli.js admin reset-password <name>
docker compose exec ki-firma node dist/cli.js account create <name> [Anzeigename]
docker compose exec ki-firma node dist/cli.js account list
docker compose exec ki-firma node dist/cli.js backup now
```

### Update

```bash
git pull
docker compose up -d --build
```

Datenbank-Migrationen laufen beim Start automatisch. Laufende Spieler verbinden sich nach dem Neustart
von selbst wieder; ihre Sitzung bleibt erhalten.

### Backups und Wiederherstellung

- Der Container legt täglich eine konsistente Kopie nach `./backups/game-JJJJ-MM-TT.db` (SQLite-Online-
  Backup, auch während das Spiel läuft). Dein Backup-System muss nur `./backups` mitsichern.
- Wiederherstellen:

  ```bash
  docker compose stop
  cp backups/game-2026-12-05.db data/game.db
  rm -f data/game.db-wal data/game.db-shm
  docker compose start
  ```

### Spielstände (Admin-Panel → Welten)

Jede Welt speichert automatisch alle 60 s, beim Pausieren und wenn der Spieler geht (die letzten 5
Autosaves bleiben). Im Admin-Panel kannst du pro Welt einen Snapshot mit Notiz anlegen, einen älteren
Stand wiederherstellen (der Spieler landet dann kurz in der Spielstand-Auswahl) und Stände als JSON
exportieren. Zum Testen kannst du dort in einer laufenden Welt ein Ereignis auslösen (der Spieler
muss gerade im Spiel sein).

### Balancing anpassen

Die Standardwerte liegen im Image (`config/*.yaml` im Repo). Eine Datei mit gleichem Namen in
`./config-overrides/` überschreibt einzelne Schlüssel, z. B. `config-overrides/economy.yaml`:

```yaml
slots_per_account: 4
```

Ungültige Werte (Tippfehler, falscher Typ) verhindern den Start mit einer genauen Meldung im Log.
Im laufenden Betrieb: Admin-Panel → System → „Konfiguration neu laden“. Ungültige Dateien werden
dann abgelehnt und die bisherige Konfiguration bleibt aktiv. Neue Werte gelten für Welten, die danach
starten.

Zum Ausprobieren von Werten ohne Spiel gibt es den Headless-Simulator (siehe Entwicklung).

---

## Entwicklung

Voraussetzung: Node.js 26, npm 11.

```bash
npm ci
npm run dev          # Spiel http://localhost:5173, Admin http://localhost:5174 (Server :8080/:8081)
npm test             # Vitest (Server, shared)
npm run typecheck    # TypeScript + svelte-check
npm run build        # client/dist, admin/dist, server/dist
npm run cli -w server -- admin create root   # CLI ohne Docker (Daten in ./data)
npm run sim -- --days 900 --bots 2           # Headless-Balancing: Referenzspieler (+ Bots), Firmenwert,
                                             # Tag „Garage ausgereizt“, Meilensteine Phase 2, Umsatz je
                                             # Dienst; optional --price, --difficulty, --seed,
                                             # --out tage.csv, --config ./config-overrides
```

`npm run dev` startet den Server mit `tsx watch` und beide Oberflächen mit Vite (inklusive Proxy für
`/api` und `/ws`). Mit `?debug` an der Spiel-URL erscheinen Draw-Calls und Frame-Zeit.

| Ordner | Inhalt |
|---|---|
| `shared/` | Typen, Zod-Schemas (Protokoll, API), Konfig-Lader, gemeinsames CSS |
| `server/` | Fastify (Spiel + Admin), SQLite/Drizzle, Auth, WebSocket, CLI, Backups |
| `client/` | Spiel-Oberfläche (Svelte 5) und 3D-Szene (Three.js) |
| `admin/` | Admin-Panel (Svelte 5) |
| `config/` | Balancing-Standardwerte (YAML) |
| `tools/diagnose/` | M0: PC-Diagnose für Schul-PCs |
