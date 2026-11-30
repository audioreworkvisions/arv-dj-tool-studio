# Advanced Performance Edition

## Ausgangspunkt

Der Snapshot enthält den 1.0-Cutter und einen teilweise vorbereiteten 2.0-Hauptprozess. Das alte Frontend verwendet `arv.open/drop/export`, während die Bridge bereits `files` und `exporter` bereitstellt. Das App-Protokoll liefert renderer.js nicht aus. Die alte Paketliste enthält weder main/ noch src/. Die FFmpeg-Regressionstests für WAV und MP3 laufen unter Windows mit der lokalen Binärdatei. Der Entwicklungsprozess erreicht beim Start SQLite. Das allein bestätigt die Bedienbarkeit des Cutters nicht.

## Umsetzung und Prüfpunkte

1. Vorhandene Exporttests, Windows-Start und Paketinhalt prüfen. App-Protokoll, Dialogfreigaben und Dateischutz vereinheitlichen.
2. Vorhandene spektrale Analyse, Peak-Pyramide und Beatgrid in Worker und Editor integrieren. Synthetische Tempi und Rastergrenzen prüfen.
3. Audiokontext als gemeinsame Zeitbasis, vorbereitete PCM-Loops und samplegenaue Starts. Vinyl und Rubber Band getrennt mit Testsignalen messen.
4. Kanalzüge, Master und Recorder an denselben Signalfluss anschließen. Aufnahmefenster an ganzzahligen Audioframes prüfen.
5. Regionen, Library, Traktor-Ordner und Projektdateien über die vorhandenen typisierten IPC-Operationen anbinden. Roundtrip mit fehlender Quelle prüfen.
6. Electron-Integration ausführen, portable Windows-Fassung bauen, reale Messungen und ausstehende Hardwaretests dokumentieren.

JavaScript bleibt die Implementierungssprache. Main und Preload verwenden CommonJS, der Renderer ES-Module. Kleine reine Module und Tests nutzen den vorhandenen Code ohne Framework- oder Compilerwechsel.

## Geänderte Dateien und Ergebnisse

| Gruppe | Dateien |
| --- | --- |
| Einstieg, UI und Paket | main.js, preload.js, renderer.js, index.html, style.css, package.json, package-lock.json, START-WINDOWS.bat, BUILD-WINDOWS.bat |
| Hauptprozess | main/protocol.js, main/ipc.js, main/store.js, main/library.js, main/audio-jobs.js, main/stretch-alignment.js |
| Renderer und DSP | src/studio.js, src/cutter.js, src/media.js, src/worker.js, src/ui.js, src/waveform.js, src/performance.js, src/session-views.js, src/audio/engine.js, src/audio/mixer.js, src/audio/processor.js, src/core/analysis.js, src/core/project.js, src/core/util.js |
| Qualitätssicherung | eslint.config.mjs, export.test.js, tests/core.test.js, tests/electron.cjs, tests/long-sync.cjs, tests/portable.cjs |
| Dokumentation | README.md, CHANGELOG.md, DEVELOPMENT_V2.md, ARCHITECTURE.md, AUDIO_ENGINE.md, USER_GUIDE.md, TEST_REPORT.md, THIRD_PARTY_LICENSES.md |

Die ursprünglichen FFmpeg-Helfer und die reinen Beatgrid-, Clock-, Regions-, Peak- und WAV-Module bleiben Teil des Projekts. Die Ergebnisse der sechs Umsetzungsschritte, die Messverfahren und ausstehende Geräteprüfungen sind im [Testbericht](TEST_REPORT.md) beschrieben.
