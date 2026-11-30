# Testbericht · Windows x64 · 28. November 2026

## Testumgebung

Windows 11 Build 26300, Intel Core Ultra 7 155U, rund 31 GiB für Windows sichtbarer RAM. Node 24.14.1, Electron 45.5.0, electron-builder 26.18.0 und mitgeliefertes FFmpeg 6.1.1. Die Electron-Integration öffnete die echte Anwendung mit separatem Profil und stummgeschaltetem Geräteausgang. Nur die nativen Dateidialoge wurden auf temporäre Testdateien gelenkt.

## Automatisierte Prüfungen

| Prüfung | Ausgeführtes Ergebnis |
| --- | --- |
| 1.0-Ausgangsbasis | 2/2 Exporttests bestanden. Portable erzeugt. Im vorgefundenen Quellstand verhinderten veraltete Renderer-API-Aufrufe und fehlende Paketdateien die vollständige Cutter-Nutzung. |
| ESLint | Erfolgreich. JavaScript-Projekt ohne TypeScript-Kompilierung. |
| Node-Tests | 19 bestanden, 0 fehlgeschlagen, 0 übersprungen. Echter WAV-/MP3-/FLAC-Encode, Dekodierung, konkurrierende Exporte, Quellschutz, Projekt-/Cachetests und SQLite enthalten. |
| BPM und Beatgrid | Synkopierte Drumloops bei 120, 128, 132, 136, 140, 142, 145, 150 und 160 BPM innerhalb der Testtoleranz von 0,15 BPM. Weitere Fixtures für Klicks, Stille, bekannten Offset, Breakdown und Tempowechsel. |
| Key Lock | 440-Hz-Sinus bei 132, 145 und 148 → 142 BPM. Gemessene Frequenz jeweils 440,000 Hz im mittleren Messfenster, Toleranz ±1 Hz. Ausgabe auf den erwarteten Frame gerundet. |
| Gestreckte Kicks | Bei vier Quelltempi und 15 ausgewerteten Kicks pro Tempo maximal 4,78 ms Abstand zum Soll-Beat, Testgrenze 8 ms. |
| Lange Synchronisation | Vier getrennte Audiokanäle mit 138, 145, 132 und 148 BPM auf einem 142-BPM-Master. Chromium renderte 1801 s beschleunigt bei 8 kHz. Auf den letzten 17 geprüften Beats maximal ein Frame Abweichung je Kanal, entsprechend 0,125 ms. |
| Recorder | Acht gleichzeitig laufende Spuren, Änderung des Masters auf 145 BPM, interne Aufnahme bei 48 kHz. Ein Takt ergab exakt 79.448 Stereo-Frames. Separater Rampentest zwischen Frame 281 und 1399 prüfte ersten/letzten Samplewert und exakt 1.118 Frames über Worklet-Blockgrenzen. |
| Arbeitsablauf | WAV per Cutter-Button geöffnet, analysiert und geschnitten. Zwei Regionen in allen drei Formaten exportiert. Cut auf Spur übertragen, acht Spuren gemeinsam gestartet, quantisierten Stop geprüft. Overdub, Aufnahme-Assets, Save/Open, Cutter-/Sampler-Rückladung, Offline-Mixdown und alle sieben Arbeitsbereiche geprüft. Sieben fehlende Verweise erkannt, eine Spur erfolgreich relinkt. Quellbytes nach dem Export identisch. |
| Wiederholtes Laden | Zwölf erneute Lade-/Entladevorgänge. Drei Cache-Schlüssel, null aktive Stimmen am Ende. Dies ist ein kurzer Regressionstest. |

## Leistung und Einordnung

Ein Messpunkt im finalen Entwicklungs-Integrationstest mit acht Spuren ergab 2,06 % summierte Electron-Prozess-CPU und 736 MiB summierten Working Set. Chromium meldete einen Underrun seit Erstellung des Audiokontexts. Die Anwendung lief in einem automatisierten Test mit stummgeschaltetem Ausgang. Die Werte sind Momentaufnahmen einschließlich der Testoberfläche und der kürzlich erfolgten Spurvorbereitung. Der beschleunigte 30-Minuten-Test misst die digitale Zeitbasis, keine 30 Minuten Soundkartenausgabe.

## Offene Praxisprüfungen

- Hörtest mit kommerziellen Tracks, insbesondere bei langen Breakdowns, Gesang und extremen Stretch-Verhältnissen. Struktur-, Tonart- und Downbeat-Vorschläge bleiben Schätzungen.
- 30 Minuten über den physischen Windows-Ausgang unter paralleler Last von Traktor Pro und OBS. Geräte-Latenz, CPU-Spitzen und Aussetzer separat erfassen.
- S4 MK2 im MIDI-Modus mit installiertem Treiber sowie Import in reale Traktor Remix Decks prüfen. Keine Hardwarezertifizierung und keine direkte NML-Bearbeitung.
- Volle Titel werden im RAM gehalten. Vorbereitung großer Key-Lock-Abschnitte und das Erzeugen sehr großer Batch-Exporte benötigen zusätzlichen Arbeitsspeicher. Einzelne Analyse-/Encoderaufträge können laufende Decoderarbeit erst an deren nächster Rückgabe verwerfen.
- Vor öffentlicher Distribution Signierung und Bereitstellung der vollständigen korrespondierenden Fremdquellen klären. Der erzeugte Build ist unsigniert.

Die Befehle zur Wiederholung stehen in README.md. Die Fixtures werden im Test erzeugt. Es werden keine Musikdateien aus der persönlichen Sammlung benötigt.

## Windows-Artefakt

Der Produktionsbuild und der anschließende Starttest der selbstentpackenden EXE endeten jeweils mit Exitcode 0. Die gestartete Anwendung meldete Version 2.0.0, acht Startspuren und verfügbares FFmpeg. Der Integrationstest gegen das gepackte app.asar bestand ebenfalls. Mute ergab im Offline-Render exakt null. Bei hartem Rechts-Pan lagen die gemessenen Kanalpeaks bei weniger als 10⁻¹⁶ links und 0,14354 rechts.

- Datei: dist/performance/ARV DJ Tool Studio 2.0.0.exe
- Größe: 131.873.662 Byte (125,8 MiB)
- SHA-256: C64271BE0F1700E1C9EE8F4DD8C1360CD9D48AB3CDBA833F1D46179B22F62ADA
- Signatur: unsignierter lokaler Build

