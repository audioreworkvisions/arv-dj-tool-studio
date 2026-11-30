# Architektur

Die Offline-Anwendung läuft unter Electron 45.5.0 auf Windows x64. Die App-Oberfläche wird über den lokalen, sicheren Ursprung arv://app ausgeliefert. Es gibt keinen lokalen HTTP-Dienst im normalen Betrieb.

| Bereich | Zuständigkeit |
| --- | --- |
| main.js, main/protocol.js, preload.js | Fenster, Sandbox, Berechtigungen und schmale IPC-Bridge. Audiozugriff über registrierte Medientokens. |
| main/ipc.js, main/audio-jobs.js, export.js | Dateidialoge, Metadaten, Decoder-Fallback und FFmpeg-Worker. Aufrufe verwenden eine feste Binärdatei und Argumentlisten. Export erstellt erst eine temporäre Datei und veröffentlicht sie mit exklusivem Kopieren. |
| main/store.js, main/library.js | Projekt-JSON, Aufnahmedateien, Autosave, lokale Einstellungen, versionierter Analysecache und paginierte SQLite-Abfragen. |
| src/core/, src/worker.js, src/media.js | FFT, Bandenergie, Onsets, Tempokandidaten, Tonart- und Strukturvorschläge, Min/Max-Pyramiden und PCM-Schnitt. Analyse und Regionenrendering laufen in einem Web Worker. |
| src/audio/ | AudioContext-Transport, Spurvorbereitung, OfflineAudioContext-Mixdown, Effektgraph, Stereo-Meter und Recorder-Worklet. |
| src/studio.js, src/cutter.js, src/waveform.js, src/performance.js, src/session-views.js | Sitzung, sieben Arbeitsbereiche, Canvas-Darstellung, Datei- und Controller-Workflows. |

## Ressourcen und Persistenz

Die Wellenform nutzt eine Peak-Pyramide ab 128 Frames pro Block und PCM beim Detailzoom. Der bewegliche Spielkopf ist vom statischen Canvas getrennt. Das Leistungsprofil steuert die Aktualisierungsrate der Anzeige. Pro Spur wird eine vorbereitete Wiedergabevariante gehalten. Gleichzeitige Anfragen für dieselbe Variante teilen die Vorbereitung. Austausch oder Entladen verwirft die alte Variante. Der Medien-Cache hält schwache Referenzen, der Festplattencache maximal 256 Einträge beziehungsweise 128 MiB.

Projekt-Schema 2 speichert Quellreferenzen, Audioschnitt in Frames, Master, Spuren, Effekte, Recorder und Notizen. Direkte Cutter-Transfers referenzieren die Ausgangsdatei plus Bearbeitungsparameter. Aufnahmen verwenden WAV-Assets. „Speichern unter“ und Bundle übernehmen auch eingebettete Medien. Autosaves folgen nach einer Bearbeitungspause. Fehlende Quellen bleiben im Projekt relinkbar.

## Sicherheitsgrenzen

Kontextisolation und Renderer-Sandbox sind aktiv, Node-Integration ist deaktiviert. Navigation und neue Fenster sind gesperrt. Nur der Hauptframe der App erhält Zugriff auf benannte IPC-Operationen. Native Dialoge wählen Verzeichnisse. Die App akzeptiert Drag-and-drop über Electrons webUtils. Die CSP beschränkt Skripte, Worker, Verbindungen und Medien auf den App-Ursprung. Der Windows-Transport unterstützt die normale Chromium-Geräteausgabe. Der Entwicklungs-Smoke-Test öffnet einen temporären lokalen Debug-Port ausschließlich für die Testinstanz.
