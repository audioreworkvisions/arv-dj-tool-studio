# ARV DJ Tool Studio 2.0.0 · Advanced Performance Edition

Lokale DJ-Workstation für Windows 11 x64. Der Audio Cutter, acht erweiterbare Sampler-Spuren, Mixer, Loop Recorder und die Sample Library teilen sich eine Projektdatei. Die portable Fassung enthält die benötigte Laufzeit und FFmpeg. Der Betrieb benötigt weder Konto noch Netzwerk.

## Starten

Die fertige Anwendung liegt unter **dist/performance/ARV DJ Tool Studio 2.0.0.exe**. Per Doppelklick starten. Sie ist unsigniert. Node.js wird nur für die Entwicklung und eigene Builds benötigt.

Für den Quellstart im Projektordner mit Node.js 24 LTS und npm:

```powershell
npm ci
npm start
```

Alternativ START-WINDOWS.bat verwenden. Die Erstinstallation lädt die festgeschriebenen Pakete und die Windows-Binärdateien. Die Batchdatei entfernt eine eventuell geerbte ELECTRON_RUN_AS_NODE-Umgebungsvariable.

## Windows-Build

```powershell
npm run dist
```

BUILD-WINDOWS.bat führt den Build ebenfalls aus. Ausgabe unter dist/performance. Der Ordner win-unpacked enthält die entpackte Anwendung. Vorhandene 1.0-Artefakte liegen separat unter dist.

## Prüfen

```powershell
npm run lint
npm test
npm run test:electron
npm run test:portable
```

Der Portable-Test benötigt den abgeschlossenen Windows-Build. Die Integrationstests verwenden generierte Audiodateien und temporäre Benutzerprofile.

## Dokumentation

- [Bedienung, Shortcuts und MIDI](USER_GUIDE.md)
- [Architektur und Speicherung](ARCHITECTURE.md)
- [Signalfluss, Timing und Key Lock](AUDIO_ENGINE.md)
- [Roadmap und Repository-Befund](DEVELOPMENT_V2.md)
- [Testbericht und Grenzen](TEST_REPORT.md)
- [Änderungen seit 1.0](CHANGELOG.md)
- [Fremdsoftware und Lizenzen](THIRD_PARTY_LICENSES.md)
