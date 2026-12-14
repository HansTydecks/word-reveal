# Wort-Versteck – Lückentexte für den Beamer

Eine statische Website, mit der Lehrkräfte in Sekunden Lückentexte erstellen und im Unterricht Wort für Wort aufdecken.

## Features

- **3 Schritte**: Text anlegen → Lücken wählen → Präsentieren
- **KI-Assistent**: Prompt-Generator (Thema, Fach, Zielgruppe, Sprache, Länge, Lückenanzahl und -art). Prompt kopieren oder direkt in ChatGPT/Claude öffnen, die JSON-Antwort einfügen – fertig.
- **Schnell-Markierung**: Wörter in `[eckigen Klammern]` werden automatisch zu Lücken – auch beim normalen Einfügen von Text.
- **Mehrere Texte** als Tabs, umbenennbar, in der Präsentation mit ← / → durchblätterbar
- **Präsentation**
  - Schriftgröße passt sich automatisch dem Bildschirm an (oder fest einstellbar)
  - Wortspeicher seitlich (bei Hochformat unten), scrollbar – nimmt nie den Text-Platz weg
  - Wortspeicher **ein-/ausblendbar** und **gemischt / A–Z / Textreihenfolge**
  - Lücken wahlweise **so lang wie das Wort** oder **alle gleich lang** (verrät nichts)
  - 5 Farbschemata: Papier, Dunkel, Nacht, Tafel, Kontrast
  - Schriften: Atkinson Hyperlegible, Andika (Leseanfänger), Source Serif, OpenDyslexic, JetBrains Mono
  - Vollbild, Fortschrittsanzeige, „Nächste Lücke“, „Alle aufdecken“, „Zurücksetzen“
- **JSON-Export** aller Texte inkl. Lücken (zum Teilen oder Wiederverwenden)
- **Lokale Speicherung** im Browser, ältere Daten werden automatisch übernommen

## JSON-Format

```json
{
  "texte": [
    { "titel": "Photosynthese", "text": "Pflanzen nutzen [Sonnenlicht], um …" }
  ]
}
```

Ebenfalls erkannt: englische Schlüssel (`texts`, `title`), ein einzelnes Objekt, eine Liste von Lückenwörtern (`"luecken": [...]`) statt Klammern, Markdown-Codeblöcke um das JSON und reiner Text mit `[Klammern]`.

## Tastatur in der Präsentation

| Taste | Aktion |
|---|---|
| Leertaste / Enter / Bild ↓ / ↓ | nächste Lücke aufdecken |
| Rücktaste / Bild ↑ / ↑ | zuletzt aufgedeckte Lücke wieder verstecken |
| ← / → | vorheriger / nächster Text |
| A | alle aufdecken |
| R | alle wieder verstecken |
| W | Wortspeicher ein/aus |
| F | Vollbild |
| Esc | zurück zum Bearbeiten |

Bild ↑ / Bild ↓ sind die Tasten, die die meisten Presenter-Fernbedienungen senden.

## Technik

- Reines HTML, CSS und JavaScript – kein Build-Schritt
- Deployment über GitHub Pages (`.github/workflows/deploy.yml`)
- Daten bleiben im `localStorage` des Browsers

### Lokal starten

```bash
git clone https://github.com/HansTydecks/word-reveal.git
```

Dann `index.html` im Browser öffnen.

---

Entwickelt für Lernende und Lehrende.
