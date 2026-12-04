# Mindestsystem (Zielhardware)

**Verbindlich:** Das Spiel muss auf diesem System flüssig laufen. Es ist ein echter Schul-PC, gemessen
am 2026-12-04 mit der M0-Diagnose (Offline-Variante).
Rohdaten: [`tools/diagnose/results/schule-raum-054-2026-12-04.json`](../tools/diagnose/results/schule-raum-054-2026-12-04.json)

## Gemessenes System: Schule, Raum 054

| Bereich | Wert |
|---|---|
| Betriebssystem | Windows 10, 64-bit (x86) |
| Browser | Google Chrome 158 |
| CPU | 4 Threads (Modell vom Browser nicht auslesbar; vermutlich Intel Core i3/i5 8.–9. Gen. passend zur GPU), **CPU-Score 60** (100 = schneller Desktop) |
| RAM | ≥ 16 GB (Browser meldet maximal 16); JS-Heap-Limit 3,5 GB |
| GPU | **Intel UHD Graphics 630** (Onboard, Gen 9, Direct3D 11 über ANGLE) |
| Grafik-APIs | WebGL2 ✅ · WebGL1 ✅ · WebGPU ✅ · **Hardware-beschleunigt** (kein Software-Rendering) |
| Max. Texturgröße | 16384 |
| Bildschirm | 1920×1080, Pixel-Ratio 1; Browserfenster beim Test 1279×925 (nicht maximiert) |
| Netzwerk (Browser-Schätzung) | „4g“, ~5 Mbit/s, ~50 ms RTT (Schätzwert, kein echter Test) |

## Messergebnisse

| Test | FPS Ø | 1 % low | Draw-Calls | Dreiecke |
|---|---|---|---|---|
| 3D spieltypisch (200 Racks, instanziert), 886×498 px | 60,4 | 59,5 | 3 | 12 k |
| 3D großes RZ (2000 Racks, instanziert) | 60,2 | 59,5 | 3 | 120 k |
| 3D viele Draw-Calls (400 Racks einzeln) | 60,4 | 59,5 | 801 | 9,6 k |
| 3D Pixel-Ratio 2 (1772×996 px) | 60,2 | 59,5 | 3 | 12 k |
| 2D-Fallback (1000 Iso-Boxen) | 60,0 | 38,9 | – | – |

CPU-Teilwerte: Mathe 175 ms · Objekte/Sortieren 67 ms · Markt-Sim 6 ms (gesamt 249 ms).

## Bewertung

- **Alle 3D-Szenen laufen am Limit der Bildwiederholrate (60 Hz) ohne Ruckler.** Der Test hat die GPU
  also nicht ausgereizt; die echte Reserve ist unbekannt, aber **mindestens** so groß wie gemessen.
- Die Szene mit Pixel-Ratio 2 (1772×996 ≈ 1,76 MPixel) entspricht fast einem **Vollbild in 1920×1080**
  (2,07 MPixel). Das Spiel kann also auch im Vollbild flüssig laufen.
- 800 Draw-Calls ohne Einbruch: Instancing bleibt trotzdem Pflicht (Late Game hat mehr Objekte), aber
  es gibt Spielraum für UI-Overlays, Beschriftungen und Effekte.
- Die CPU ist der schwächere Teil (Score 60, 4 Threads). Für das Spiel unkritisch, weil die Simulation auf
  dem Server läuft. Trotzdem: UI schlank halten, keine schweren Berechnungen im Client.
- WebGPU ist verfügbar, wird aber **nicht** genutzt (WebGL2 reicht und ist breiter kompatibel).
- Annahme: Die anderen Schul-PCs sind gleich oder ähnlich ausgestattet. Weitere Messungen bitte in
  `tools/diagnose/results/` ablegen und hier ergänzen.

## Konsequenzen für die Entwicklung (Zielwerte)

| Vorgabe | Wert |
|---|---|
| Ziel-FPS auf dem Mindestsystem | **60 FPS** bei Qualität „Mittel“ im Vollbild (1920×1080), nie unter 30 FPS |
| Default-Qualität auf dem Mindestsystem | „Mittel“, „Hoch“ wählbar (Auto-Benchmark entscheidet) |
| Pixel-Ratio | max. 1,5 (Vollbild 1080p ist erlaubt und getestet) |
| Budget pro Frame (Richtwert) | ≤ 300 Draw-Calls, ≤ 300 k Dreiecke |
| Schatten | Weiterhin keine Echtzeit-Schatten als Default; einfache Schatten als Option „Hoch“ denkbar |
| Mindest-Auflösung UI | 1280×720 (Fenster war beim Test nur 1279 px breit: UI muss damit funktionieren) |
| 2D-Fallback | Für dieses System nicht nötig. Bleibt als Notlösung, Priorität sinkt (spätestens M6 statt M3) |
| Client-CPU | Keine Simulation im Client, nur Darstellung + Interpolation |

**Wichtig:** Jede größere Grafik-Änderung muss auf dem Mindestsystem bestehen. Lokal (RTX 3060)
mit CPU-Drosselung ×4 und 1920×1080 bei Pixel-Ratio 1 gegenprüfen; im Zweifel den User bitten, die
Diagnose bzw. einen Build am Schul-PC zu testen.

**Offen:** Der Test endet bei 60 FPS (Bildwiederholrate). Wer die echte Grenze kennen will, braucht
einen Stresstest mit deutlich mehr Last (z. B. 20.000 Racks, Schatten, Pixel-Ratio 2 im Vollbild).
Optional für später.
