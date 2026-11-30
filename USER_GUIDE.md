# ARV DJ Tool Studio · Bedienung

## Vom Track zum DJ Tool

1. Im Audio Cutter eine Datei öffnen oder in den Editor ziehen. Detaillierte Waveform und Übersicht erscheinen nach der lokalen Analyse. „Abbrechen“ beendet einen laufenden Import.
2. BPM, Konfidenz und Downbeat nach Gehör prüfen. Auf die Wellenform klicken, dann „Downbeat hier“ oder „Beat hier“ wählen. Verschieben, Halbieren, Verdoppeln und Tap korrigieren das Raster. „Sperren“ schützt es vor Änderungen.
3. Eine Auswahl ziehen oder Start und Ende in Frames, Sekunden, Beats oder Takten eingeben. „+ Cut“ legt eine Region an. Bestehenden Cut auswählen und eine Kante ziehen. Umschalt-Ziehen innerhalb des aktiven Cuts verschiebt ihn. „Übernehmen“ übernimmt die Eingabefelder.
4. Über die Auswahlkästchen mehrere Cuts markieren. Teilen nutzt den Spielkopf. Mehrere Regionen können verbunden oder auf aufeinanderfolgende Sampler-Spuren geschickt werden. Fades, Gain, DC-Korrektur, Crossfade und Normalisierung wirken auf Vorschau, Transfer und Export.
5. „Auto Create DJ Tools“ erzeugt Regionen aus den Strukturschätzungen. Abschnittsbezeichnungen und Cuts lassen sich bearbeiten. Für genaue Loop-Grenzen WAV oder FLAC verwenden. MP3 kann Encoder-Padding enthalten.

## Performance

Jede der acht Startspuren kann eine Datei, einen Cut oder eine Aufnahme spielen. Eine Spur über ihren Namen auswählen. Der Inspektor enthält Loop-Grenzen in Sekunden, Quelltempo, Phasenversatz in Beats und den Startversatz. Der erste Downbeat dient bei importierten Tracks als vorgeschlagener Einstieg. Für die gesamte Datei den Loop-Start auf null setzen.

Der Play-Schalter im Kopf startet geladene Spuren gemeinsam. Play auf der Spur startet oder retriggert sie. Der Q-Wert bestimmt die Launch- und Stop-Grenze für quantisierte Spuren. Pause hält die Position. Stop und Neustart setzen den Transport zurück. Ein Beat entspricht einer Viertelnote, ein Takt vier Beats und eine Phrase acht Takten.

Im Vinyl-Modus beeinflusst das Tempo die Tonhöhe. Key Lock bereitet eine PCM-Fassung mit unabhängiger Tonhöhe vor. Bei Tempoänderungen spielen die bisherigen Stimmen während der Vorbereitung weiter. Große Abschnitte brauchen mehr Vorbereitungszeit als kurze Loops.

## Mixer und interne Aufnahme

Der Mixer zeigt Peak und RMS in dBFS. Master-CLIP zeigt eine Überschreitung vor dem Master-Limiter. Kanal-EQ, Filter, Echo und Hall sitzen im digitalen Signalweg. Klick und Cutter-Vorhören gehen direkt an den Ausgang.

Im Loop Recorder Länge, Vorlauf und Master oder ausgewählte Kanäle wählen. Der Aufnahmeschalter startet den Transport, falls nötig. Feste Längen enden automatisch. Erneuter Druck fordert den Stopp an der nächsten Quantisierungsgrenze an. Die Aufnahme sperrt Tempoänderungen. Der freie Modus ist auf zehn Minuten begrenzt. Ein Overdub verwendet die Länge der vorherigen Aufnahme und mischt sie nach der Aufnahme mit dem eingestellten Feedback zu. „Overdub rückgängig“ holt die vorige Fassung zurück. Die Waveform der fertigen Aufnahme lässt sich vorhören, exportieren und an Cutter oder Sampler senden.

## Projekte und Bibliothek

Projektdateien enden auf .arvproj. Originaldateien bleiben referenziert. Generierte Aufnahmen liegen als Float-WAV im benachbarten Ordner „Projektname Assets“. Beide gemeinsam verschieben. „Mit Audio bündeln“ kopiert referenzierte Audiodateien mit. Der Projektmanager zeigt fehlende Quellen und bietet eine Dateiauswahl zum Relinken. Die Wiederherstellung öffnet den letzten Autosave nach einem Prozessabbruch.

In den Einstellungen Sample-Ordner, Exportordner und Traktor-DJ-Tool-Ordner wählen. Scannen registriert Dateien in der lokalen SQLite-Bibliothek. „Verschieben / relinken“ aktualisiert Referenzen nach einem externen Umzug. Suchtext mit Eingabe bestätigen. Metadaten über den Sample-Namen bearbeiten.

Als Exportziel „Traktor DJ Tools“ wählen. Exportierte Audiodateien anschließend in Traktor importieren oder in einen Remix-Deck-Slot ziehen. Grid, Loop und Metadaten dort prüfen. Die Anwendung schreibt keine collection.nml. [Traktor-Handbuch](https://docs.native-instruments.com/ni-tech-manuals/traktor-pro-manual/en/)

## Tastatur, Controller und Ausgabe

Leertaste spielt oder pausiert im aktiven Arbeitsbereich. Home springt zum Anfang. I und O setzen Schnittgrenzen, L schaltet Loop, R Aufnahme und S Sync. Strg+Z und Strg+Umschalt+Z steuern den Cutter-Verlauf. Strg+S speichert, Strg+E exportiert. F11 schaltet Vollbild. Shortcuts lassen sich in den Einstellungen neu lernen.

MIDI aktivieren, ein Ziel wählen, „MIDI Learn“ drücken und eine Note oder einen CC am Controller senden. Die Zuordnung enthält MIDI-Port, Kanal und Nummer. Der S4 MK2 benötigt den MIDI-Modus über Shift + Preview und einen vom Treiber bereitgestellten MIDI-Eingang. Der proprietäre Traktor-Modus und seine Displays sind nicht implementiert. Die physische S4-Zuordnung wurde hier nicht getestet. [Native Instruments MIDI-Modus](https://support.native-instruments.com/support/solutions/articles/69000880031-native-instruments-switching-your-controller-to-midi-mode)

Der Ausgang verwendet Chromium/Web Audio und die Windows-Audioausgabe. Gerätestandard oder sichtbaren Audioausgang wählen. Änderungen an Latenzhinweis und Samplerate greifen beim nächsten Audiokontext. Ein nativer ASIO-Treiber und ein separater Kopfhörerausgang gehören nicht zu diesem Build.
