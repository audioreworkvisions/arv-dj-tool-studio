# Audio Engine

## Zeit und Spuren

Die Master-Zeit ist AudioContext.currentTime. TempoMap berechnet Beats aus einer Zeit-/Beat-Verankerung. Ein Timer füllt ausschließlich das 150-ms-Planungsfenster für den Metronomklick. Quellen und Stops werden mit absoluten Audiozeiten geplant. Übereinstimmende Starts in einer Gruppe erhalten denselben Zeitpunkt, nachdem alle notwendigen PCM-Daten bereit sind.

Der Quelltempoquotient beträgt Master-BPM / Quell-BPM. Im Vinyl-Modus multipliziert die Tonhöhenänderung den Abspielquotienten. Key Lock bereitet die Region im gebündelten FFmpeg mit Rubber Band separat auf. Vor- und Nachlauf liefern Kontext an den Rändern. Der gemischte Transientenmodus mit kurzem Fenster schützt perkussive Anteile. Isolierte Anstiege im Original und Ergebnis erlauben eine gemeinsame Latenzkorrektur vor dem finalen Trim. Reine Töne behalten den nominalen Trim. Die Ausgabe hat eine feste ganzzahlige Framezahl. Eine kleine Restkorrektur des Wiedergabequotienten gleicht die Rundung auf ganze Frames gegenüber der exakten Beatdauer aus.

Tempoänderungen bereiten betroffene Stimmen vor, verankern den neuen Quotienten an einem gemeinsamen Zeitpunkt und erhalten die Beatposition. Freilaufende Spuren behalten ihren eigenen Zeitbezug. Phasenfehler werden aus dem geplanten Quellverlauf und dem Masterraster bestimmt. Der Vergleich misst keine externe Soundkartenphase. Ein kurzfristiger Bend verändert die Rate für einen Beat und setzt synchronisierte Loops auf ihre Rasterphase zurück.

## Signalfluss

Spurquelle → kurze Einschaltblende → Eingangsgain → Low/Mid/High-EQ → Hoch-/Tiefpass → Pan → Fader/Mute/Solo → Stereo-Meter → Master. Post-Fader-Sends führen zum temposynchronen Delay und Faltungshall. Der Master enthält Volume sowie einen optionalen stereoverkoppelten Kompressor und Sample-Peak-Limiter mit einer Obergrenze von 0,977. Die Anzeige erfasst Stereo-Peak, RMS und Übersteuerung vor der Begrenzung. Eine True-Peak-/LUFS-Messung ist hier nicht implementiert.

Die Aufnahme liest den Master nach seiner Bearbeitung oder die Summe ausgewählter Post-Fader-Kanäle vor den gemeinsamen Effekt-Returns. Das Worklet schneidet jeden Audioblock am absoluten Start-/Endframe und überträgt Stereo-Float32-Blöcke. Eine feste Aufnahme hat round(Beats × 60 × Samplerate / BPM) Frames. Beim Overdub geht die bisherige Aufnahme separat auf den Abhörausgang. Erst nach der Aufnahme wird sie mit Feedback in den neuen Take eingerechnet. Das verhindert rekursive Mitschnitte. Metronom und Editor-Vorhören liegen ebenfalls außerhalb des Aufnahmepfads.

Offline-Export nutzt dieselben vorbereiteten Spuren und denselben Mixergraphen. Ein Projekt-Mixdown startet die geladenen Spuren gemeinsam bei Beat null für die gewählte Taktzahl. Eine live gespielte Trigger- oder Mixerbewegung wird im Master-Take festgehalten.

## Grenzen

Geräte- und Betriebssystempuffer liegen außerhalb des digitalen Aufnahmepunkts. Latenz und hörbare Artefakte hängen von Gerät, Audiomaterial, Quelltempo und Pitch-Verhältnis ab. Lange Dateien werden komplett dekodiert. Große Key-Lock-Regionen benötigen temporär zusätzlichen Speicher und Vorbereitungszeit. Ein variables Tempo wird erkannt und angezeigt. Das editierbare Raster verwendet ein konstantes Tempo pro Quelle.
