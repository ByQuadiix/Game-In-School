# Dev-Laptop einrichten: Claude Code + Blender MCP

Ziel: Auf dem Laptop (Ryzen 9 5900HX, 32 GB, RTX 3060) läuft Claude Code im Projektordner, kann
Docker, Chrome-Tests mit echter GPU und Blender nutzen und ist vom Handy bzw. von claude.ai aus
steuerbar (Remote Control).

Geprüft gegen die Claude-Code-Doku (code.claude.com/docs) am 2026-12-05. Befehle können sich ändern;
im Zweifel dort nachsehen. Die Anleitung geht von **Windows 11** aus; Abweichungen für Linux stehen
jeweils dabei.

---

## Teil A: Laptop für Claude Code

### A1. Grundeinstellungen (5 min)

- **Energieoptionen:** Im Netzbetrieb *nie* in den Standby; Deckel schließen = „Nichts unternehmen“.
  Sonst bricht eine laufende Claude-Sitzung ab, wenn du den Laptop zuklappst.
- **Windows Update:** Nutzungszeit setzen, damit kein Neustart mitten in einer Sitzung passiert.
- **NVIDIA-Treiber** aktuell (GeForce Experience bzw. nvidia.com). Für Blender und GPU-Browser-Tests.
- Optional: Ein eigener Windows-Benutzer nur für die Entwicklung (keine privaten Dateien/Passwörter
  im Zugriff des Agents).

### A2. Software installieren

Am einfachsten per `winget` in PowerShell (keine Admin-Konsole nötig für die meisten):

```powershell
winget install Git.Git
```
```powershell
winget install OpenJS.NodeJS.LTS
```
```powershell
winget install Google.Chrome
```
```powershell
winget install Docker.DockerDesktop
```
```powershell
winget install BlenderFoundation.Blender
```
```powershell
winget install astral-sh.uv
```
```powershell
winget install GitHub.cli
```

| Programm | Wofür |
|---|---|
| **Git** (≥ 2.29) | Repo nutzt **SHA-256** (siehe CLAUDE.md 8). Git for Windows bringt auch Git Bash mit, das Claude Code als Shell bevorzugt. |
| **Node.js 22 LTS** | Projekt-Stack; Diagnose-Seite; später Server und Client |
| **Chrome** | Tests wie an den Schul-PCs |
| **Docker Desktop** | `docker compose up` wie im Homelab (nutzt WSL 2; beim ersten Start den Anweisungen folgen) |
| **Blender** | 3D-Modelle (Teil B) |
| **uv** | Startet den Blender-MCP-Server (`uvx blender-mcp`) |
| **GitHub CLI** | Anmeldung bei GitHub zum Klonen/Pushen (`gh auth login`) |

Danach **neues** PowerShell-Fenster öffnen und prüfen:

```powershell
git --version; node --version; docker --version; uv --version; gh --version
```

Blender für Skripte im Terminal erreichbar machen (für `blender --background --python ...`):
In den Windows-Umgebungsvariablen den Ordner `C:\Program Files\Blender Foundation\Blender <Version>`
zur `Path`-Variable des Benutzers hinzufügen. Prüfen in neuem Fenster: `blender --version`.

> **Linux (z. B. Ubuntu 24.04):** Git, Node 22 (NodeSource oder `nvm`), Docker Engine + Compose-Plugin,
> Chrome, Blender (offizielles Archiv von blender.org oder Snap), `uv` per
> `curl -LsSf https://astral.sh/uv/install.sh | sh`, NVIDIA-Treiber über „Zusätzliche Treiber“.

### A3. Claude Code installieren und anmelden

PowerShell (keine Admin-Rechte nötig):

```powershell
irm https://claude.ai/install.ps1 | iex
```

> Linux/macOS/WSL: `curl -fsSL https://claude.ai/install.sh | bash`

Neues Fenster öffnen, prüfen:

```powershell
claude --version
```
```powershell
claude doctor
```

Anmelden: `claude` starten und der Browser-Anmeldung folgen (Pro/Max-Abo; das kostenlose
claude.ai-Konto reicht nicht). Falls eine Umgebungsvariable `ANTHROPIC_API_KEY` gesetzt ist, nutzt
Claude Code diese statt des Abos; dann entfernen und mit `/status` prüfen.

Die native Installation aktualisiert sich selbst.

### A4. Repo klonen

```powershell
gh auth login
```
```powershell
cd $HOME
git clone https://github.com/ByQuadiix/Game-In-School
cd Game-In-School
git rev-parse --show-object-format
```

Die letzte Zeile muss `sha256` ausgeben. Wichtig: immer `git clone` nutzen, nie `git init` +
`remote add` (sonst SHA-1, Push schlägt fehl).

### A5. Claude Code im Projekt starten

```powershell
cd $HOME\Game-In-School
claude
```

Claude liest `CLAUDE.md` automatisch und kennt damit Konzept, Entscheidungen und nächsten Schritt.
Ein guter erster Satz: *„Lies CLAUDE.md und CONCEPT.md, prüf die Umgebung (Node, Docker, Blender,
Chrome) und sag mir, ob alles für M1 bereit ist.“*

**Berechtigungen:** Standardmäßig fragt Claude vor Dateiänderungen und Befehlen. Empfehlung für den
Alltag: Modus **„Bearbeitungen akzeptieren“** (`acceptEdits`): Dateiänderungen ohne Rückfrage,
Befehle weiterhin mit Rückfrage. Umschalten in der Sitzung mit `Shift+Tab`, oder dauerhaft in
`%USERPROFILE%\.claude\settings.json`:

```json
{
  "permissions": {
    "defaultMode": "acceptEdits"
  }
}
```

Nicht empfohlen auf deinem Laptop: `bypassPermissions` (dann fragt Claude gar nicht mehr).

### A6. Vom Handy / von der Schule aus steuern (Remote Control)

Damit die Sitzung auf dem Laptop läuft, du sie aber z. B. in der Claude-App auf dem Handy oder auf
claude.ai bedienst:

```powershell
cd $HOME\Game-In-School
claude remote-control --name "KI-Firma Laptop"
```

Beim ersten Mal einmalig bestätigen. Danach erscheint die Sitzung in der Claude-App unter **Code**
(oder per angezeigtem Link/QR-Code). In einer schon laufenden Sitzung geht das auch mit `/rc`.

Voraussetzungen: Anmeldung mit Abo (nicht per API-Key), Laptop an und `claude` läuft weiter. Dateien,
Docker und Blender bleiben lokal auf dem Laptop. Alternativ: In der **Claude-Desktop-App** unter
Einstellungen → Code „Connect new sessions to Remote Control“ aktivieren.

### A7. Kurzer Funktionstest

In Claude Code eingeben:
*„Starte die Diagnose-Seite aus tools/diagnose mit `node server.mjs` und öffne sie in Chrome.“*
Wenn das klappt, funktionieren Node, Netzwerk und Browser-Steuerung. Docker-Test:
*„Baue tools/diagnose mit `docker compose up -d --build`.“* (Das Image wurde bisher nie gebaut,
das ist also gleich ein nützlicher Test.)

---

## Teil B: Blender mit dem Agent verknüpfen (Blender MCP)

### Wie das funktioniert

```
Claude Code ──(MCP, stdio)──> blender-mcp (Python, via uvx) ──(Socket, Port 9876)──> Add-on in Blender
```

- **blender-mcp** ist ein Community-Projekt (github.com/ahujasid/blender-mcp), **nicht** von
  Anthropic oder Blender. Es besteht aus zwei Teilen: einem **Add-on**, das in Blender läuft und
  Befehle empfängt, und einem **MCP-Server**, den Claude Code startet.
- Damit kann der Agent die Szene abfragen, **Python-Code in Blender ausführen** und **Viewport-
  Screenshots** anschauen. So kann er Modelle bauen und sein Ergebnis selbst sehen.
- Die Einrichtung unten beschreibt den Stand des Projekts zum Zeitpunkt dieser Anleitung.
  Wenn Menünamen abweichen: README des Projekts auf GitHub ist maßgeblich.

### B1. Add-on in Blender installieren

1. Datei **`addon.py`** aus dem Repository `ahujasid/blender-mcp` herunterladen
   (auf GitHub die Datei öffnen → „Download raw file“).
2. Blender öffnen → **Bearbeiten → Einstellungen → Add-ons** → oben rechts Menü (⌄) →
   **„Install from Disk…“** → `addon.py` auswählen.
3. Das Add-on **„Interface: Blender MCP“** aktivieren (Haken).
4. Im 3D-Viewport **`N`** drücken (Seitenleiste) → Reiter **„BlenderMCP“** →
   **„Connect to MCP server“** bzw. **„Start Server“** klicken. Es lauscht dann auf Port 9876.
5. Die Optionen für Poly Haven / Hyper3D / Sketchfab **aus** lassen. Wir erzeugen Modelle selbst per
   Skript; fremde Assets nur mit geprüfter Lizenz (siehe CLAUDE.md 5).

Dieser Schritt 4 muss **bei jedem Blender-Start** wiederholt werden (Blender offen lassen, solange der
Agent damit arbeitet).

### B2. MCP-Server in Claude Code eintragen

Im Projektordner, PowerShell:

```powershell
claude mcp add --scope user blender -- uvx blender-mcp
```

Falls der Server später mit „Connection closed“ fehlschlägt (bekanntes Windows-Problem bei manchen
MCP-Servern), entfernen und mit `cmd /c` neu eintragen:

```powershell
claude mcp remove blender --scope user
```
```powershell
claude mcp add --scope user blender -- cmd /c uvx blender-mcp
```

`--scope user` heißt: in allen deinen Projekten verfügbar. (Beim Anlegen passiert noch keine
Verbindung; die entsteht erst, wenn Claude Code startet.)

### B3. Prüfen

1. Blender läuft, Add-on-Server gestartet (B1, Schritt 4).
2. Claude Code im Projekt starten, dann eingeben: **`/mcp`**. „blender“ muss **Connected** zeigen.
   Alternativ außerhalb: `claude mcp list`.
3. Testauftrag: *„Nutze das Blender-MCP: Zeig mir die Szene und erstelle einen Testwürfel, dann
   mach einen Viewport-Screenshot.“*
   Erscheint der Würfel in Blender, ist alles verbunden.

### B4. Wie der Agent damit arbeiten soll

Die Regeln stehen verbindlich in `CLAUDE.md` Abschnitt 5. Kurz:

- Jedes Modell wird als **Python-Skript im Repo** (`assets-src/blender/<name>.py`) gespeichert, das
  ohne MCP mit `blender --background --python ...` dasselbe Ergebnis erzeugt. Das MCP ist zum
  Ausprobieren und Anschauen da, die Skripte sind die Quelle.
- Export als `.glb` nach `client/public/models/`. Low-Poly-Budget, 1 Einheit = 1 m.

### B5. Sicherheit & Fallstricke

- Das MCP kann **beliebigen Python-Code** in Blender ausführen, also auch Dateien auf dem Laptop
  lesen und schreiben. Nur mit Projekten nutzen, denen du vertraust; offene `.blend`-Dateien vorher
  speichern.
- Nur **ein** Programm gleichzeitig mit dem Add-on verbinden (nicht parallel Claude Desktop und
  Claude Code mit Blender-MCP betreiben).
- Port 9876 bleibt lokal; in der Windows-Firewall **nicht** für das Netzwerk freigeben.
- Blender-Abstürze bei großen Szenen: Der Agent soll in kleinen Schritten arbeiten und zwischendurch
  speichern.

---

## Checkliste

- [ ] Energieoptionen: kein Standby im Netzbetrieb, Deckel = nichts
- [ ] Git, Node 22, Chrome, Docker Desktop, Blender, uv, gh installiert
- [ ] `blender --version` funktioniert im Terminal
- [ ] `claude doctor` ohne Fehler, angemeldet mit Abo
- [ ] Repo geklont, `git rev-parse --show-object-format` = `sha256`
- [ ] Berechtigungsmodus `acceptEdits` gesetzt
- [ ] `claude remote-control` funktioniert, Sitzung in der Claude-App sichtbar
- [ ] Blender-Add-on installiert und Server gestartet
- [ ] `claude mcp add ... blender ...` ausgeführt, `/mcp` zeigt **Connected**
- [ ] Testwürfel + Screenshot klappt
