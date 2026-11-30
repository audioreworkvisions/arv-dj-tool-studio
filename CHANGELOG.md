# Änderungen

## 2.0.0 · 28. November 2026

- Cutter und neue Preload-Bridge verbunden. Framegenaue Regionen, Bearbeitungsverlauf, Loops, Grid-Editor, Stereo-/RGB-Waveforms und direkter Transfer in den Sampler.
- Lokale Worker-Analyse für Tempo, Kandidaten, Kick-/Percussion-Onsets, Downbeat-, Phrasen- und Strukturvorschläge. Versionsgebundener Analysecache.
- Acht Startspuren, dynamische Erweiterung, gemeinsamer Audiotransport, Vinyl und Key Lock, quantisierte Starts/Stops, Phasensteuerung und vorbereiteter Tempowechsel.
- Kanalzüge mit geglätteten Parametern, EQ, Filtern, Stereo-Pan, Sends, Messwerten und Master-Limiter. Interne PCM-Aufnahme mit festen Taktlängen, Overdub und Rücktransfer.
- SQLite-Bibliothek, Projekt- und Asset-Speicherung, Autosave, Wiederherstellung, fehlende Quellen und Transport-Bundles.
- WAV-, MP3- und FLAC-Ausgabe, Batch-Export, Spur- und Session-Mixdown mit eigener Ausgabeverzeichniswahl für Traktor.
- Tastaturzuordnung, MIDI Learn, Windows-Ausgangswahl, CPU-/Speicheranzeige und vom Gerät bereitgestellte Underrun-Zähler.
- Electron von 35.7.5 auf 45.5.0 aktualisiert. Rubber Band aus der vorhandenen FFmpeg-Binärdatei aktiviert. Die ungenutzte Signalsmith-Abhängigkeit entfällt. ESLint, globals und Prettier als Entwicklungswerkzeuge ergänzt.
- Beide Windows-Skripte aktualisiert. Electron Builder nimmt Main-Module, Renderer-Module, Worklets und die Bedienungs-/Lizenzhinweise mit. Portables x64-Paket in einem eigenen Ausgabeordner.

## 1.0.0

Einzeltrack-Cutter mit Canvas-Waveform, manuellen Regionen, BPM-Schätzung, HTML-Audio-Vorschau und FFmpeg-Export als WAV oder MP3.
