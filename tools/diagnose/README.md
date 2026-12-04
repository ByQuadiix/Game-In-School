# M0: PC-Diagnose für Schul-PCs

Misst, was ein PC und sein Browser für das geplante 3D-Spiel können: Grafikchip, WebGL2,
Software-Rendering ja/nein, FPS in vier 3D-Szenen, 2D-Fallback, CPU-Leistung, Bildschirm.

## Variante A: Offline-Datei (sofort nutzbar, empfohlen für den ersten Test)

Eine einzige Datei, kein Server, kein Docker, keine Installation:
**[`standalone/pc-diagnose.html`](standalone/pc-diagnose.html)** (~700 KB, enthält Three.js).

1. Datei auf den Schul-PC bringen: auf GitHub die Datei öffnen → „Download raw file“, oder per USB-Stick / E-Mail.
2. Doppelklick, damit sie in **Chrome** öffnet (oder per Drag & Drop in ein Chrome-Fenster ziehen).
3. Ort eintragen (z. B. „Schule Raum 204, PC 3“), **Test starten**, ca. 1 Minute warten, Fenster im Vordergrund lassen.
4. **Bericht kopieren** oder **JSON herunterladen** und das Ergebnis dem Agent geben (z. B. in eine
   Datei `tools/diagnose/results/<ort>.json` im Repo legen oder in den Chat kopieren).

Was die Offline-Variante **nicht** testet: Netzwerk, WebSocket und Reverse Proxy. Das macht Variante B.
(Hinweis: Das 3D-UNO-Spiel des Users läuft bereits im Schulnetz, WebSockets sind also sehr wahrscheinlich ok.)

Neu bauen nach Änderungen an `public/`:

```bash
npm install && npm run build:standalone
```

## Variante B: Mit Server (Netzwerk + WebSocket durch Zoraxy)

Gleiche Seite, zusätzlich: HTTP-Latenz, Download-Geschwindigkeit, WebSocket-Echo, 5-Minuten-Dauertest
(kappt der Schul-Proxy Verbindungen?) und Prüfung der `X-Forwarded-*`-Header. Ergebnisse werden
serverseitig gespeichert; Übersicht unter `/results`.

Ohne Docker (Node ≥ 22):

```bash
npm install && PORT=8090 node server.mjs
```

Mit Docker:

```bash
docker compose up -d --build
```

Danach in Zoraxy eine Regel auf `http://<host>:8090` anlegen (WebSocket wird automatisch durchgereicht).
Optional `RESULTS_TOKEN=geheim` setzen; dann ist die Übersicht nur unter `/results?token=geheim` erreichbar.

> Stand: Server-Variante lokal getestet (`node server.mjs` + Chromium). Das Docker-Image wurde in der
> Cloud-Umgebung nicht gebaut (kein Zugriff auf Docker Hub); beim ersten `docker compose up` im
> Homelab bitte kurz prüfen.

## Messwerte deuten

| Messung | Bedeutung für das Spiel |
|---|---|
| **3D spieltypisch** (200 Racks, instanziert) | So ungefähr sieht ein normaler Spielstand aus. ≥ 30 FPS = gut spielbar. |
| **3D großes RZ** (2000 Racks) | Late Game. Wenn hier < 20 FPS: Detailstufen bzw. weniger Objekte nötig. |
| **3D viele Draw-Calls** (400 einzelne Objekte) | Zeigt, wie stark fehlendes Instancing bremst. |
| **3D Pixel-Ratio 2** | Kosten hoher Auflösung → Grenze für die Pixel-Ratio im Spiel. |
| **Software-Rendering: JA** | Chrome nutzt die GPU nicht (Blocklist/Treiber). Dann 3D nur „Niedrig“ oder 2D. |
| **2D-Fallback** | Reserve, falls WebGL2 fehlt. |
| **CPU-Score** | 100 ≈ schneller Desktop. < 35: UI schlank halten. |
| **1 % low** | Ruckler. Werte deutlich unter dem Durchschnitt = sichtbares Stocken. |

FPS sind durch die Bildwiederholrate begrenzt (meist 60). Referenzwert aus der Cloud-Testumgebung
(Software-Rendering, 4 Threads): typisch 59, groß 38, Draw-Calls 58, Pixel-Ratio 2 42, 2D 60 FPS.
