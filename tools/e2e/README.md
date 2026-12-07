# Browser-Tests (Chrome per DevTools-Protokoll)

Ohne Zusatzpakete: startet das installierte Chrome mit temporärem Profil und steuert es per CDP
(Node hat `WebSocket` eingebaut). Läuft gegen einen gestarteten Server (`node server/dist/main.js`
oder `docker compose up -d` mit `PUBLIC_URL=http://localhost:8080`, `ADMIN_PUBLIC_URL=http://localhost:8081`).

| Skript | Prüft |
|---|---|
| `e2e.mjs [Screenshot-Ordner]` | Admin legt Account an → Spieler meldet sich an, ändert Passwort, 3D-Szene, Drehen/Zoom → Admin sperrt → Spieler wird getrennt; Protokoll. Env: `ADMIN_USER`, `ADMIN_PASS` |
| `play.mjs [Screenshot-Ordner]` | M2-Durchspiel: Passwort festlegen, neues Spiel, Teile kaufen, Zeit vorspulen, Server bauen, Umsatz, zurück und weiterspielen, Admin-Welten. Env: `PLAYER_USER`, `PLAYER_TEMP` (vorläufiges Passwort eines frischen Accounts), `ADMIN_PASS` |
| `fuse.mjs [Screenshot-Ordner]` | Drei Server überlasten die Garage: Sicherung brennt durch, Tempo fällt auf 1×, Kasten qualmt, Ersetzen kostet 45 €. Env: `PLAYER_USER`, `PLAYER_TEMP` (frischer Account) |
| `m3-events.mjs [Screenshot-Ordner]` | Forschung starten/einreihen, Garagen-Ausbau, Ereignisse „Lüfter defekt“ und „Sicherung“ über die Admin-API auslösen und im Dialog beantworten. Env: `PLAYER_USER`, `PLAYER_TEMP`, `ADMIN_PASS` |
| `m4-colo.mjs [Screenshot-Ordner]` | Phase 2: Colocation-Vertrag, Racks mieten, Server aus der Garage umziehen (24 h), Garage kündigen, Mitarbeiter einstellen, Kredit. Vorher `DATA_DIR=… npx tsx tools/e2e/seed-phase2.ts <user>` (Welt in Phase 2 mit B0 und 150.000 €). Env: `PLAYER_USER`, `PLAYER_PASS` oder `PLAYER_TEMP` |
| `m4-build-events.mjs [Screenshot-Ordner]` | Techniker einstellen, Bauplan bestellen, nach der Lieferung „Garantiefall“ über die Admin-API auslösen und beantworten (Ersatz unterwegs, Auftrag wartet). Vorher `seed-phase2.ts`. Env: `PLAYER_USER`, `PLAYER_TEMP`, `PLAYER_PASS`, `ADMIN_PASS` |
| `m4-services.mjs [Screenshot-Ordner]` | Dienste: Server auf Fjord-14B für den Code-Assistenten umstellen, Code-Preis setzen, Zeit laufen lassen, Dienst-Reiter (Kapazität, Umsatz, Kundengruppen je Dienst), Forschungsbaum Phase 2. Vorher `seed-phase2.ts`. Env: `PLAYER_USER`, `PLAYER_TEMP`, `PLAYER_PASS` |
| `m4-contracts.mjs [Screenshot-Ordner]` | Verträge: zwei Angebote (Chat-SLA, Training für Firmenkunden) annehmen, Zeit laufen lassen, Erfüllung und Trainingsfortschritt prüfen. Vorher `seed-phase2.ts <user> contracts`. Env: `PLAYER_USER`, `PLAYER_TEMP`, `PLAYER_PASS` |
| `m5-map.mjs [Screenshot-Ordner]` | Weltkarte (Phase 3): Regionen, Details zu Nordland, Vertrag mit einem Colocation-Anbieter dort, eigenes Rechenzentrum S bauen und fertigstellen (3D-Halle). Vorher `seed-phase2.ts <user> phase3`. Env: `PLAYER_USER`, `PLAYER_TEMP`, `PLAYER_PASS` |
| `perf.mjs` | FPS bei CPU-Drosselung ×4, 1920×1080, Pixel-Ratio 1, Kamera dreht dauernd. Env: `PLAYER_USER`, `PLAYER_PASS`; optional `PERF_SITE` (Standortname, z. B. „Rechenzentrum L“), `PERF_CPU` (Drosselung), `PERF_SHOT` (Screenshot). Große Halle: `SEED_SERVERS=8 seed-phase2.ts <user> bighall` (156 Racks, 1.248 Server). Hinweis: Mit `?debug` misst der Test etwas schlechter als im Spiel |

Hinweis: Auf dem Dev-Laptop nutzt Chrome die AMD-iGPU, nicht die RTX 3060 (Windows-Hybridgrafik).
Der Chrome-Pfad ist für Windows fest eingetragen (`cdp.mjs`).
