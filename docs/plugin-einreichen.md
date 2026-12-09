# dwg im Plugin-Verzeichnis von Anthropic einreichen

Stand 09.12.2026, nach `claude.com/docs/plugins/submit` und `…/pre-submission-checklist`. Zwei Wege führen zu dwg,
sie schließen sich nicht aus:

| Weg | Für wen | Was nötig ist |
| --- | --- | --- |
| Eigener Marketplace | Claude Code, sofort | `/plugin marketplace add Losveratos/dwg-cli`, dann `/plugin install dwg@dwg-cli` (volles Repo, folgt `main`) |
| Verzeichnis von Anthropic | claude.ai, Cowork und darüber Claude Code (`dwg@synced`) | Einreichung der schlanken Fassung, Prüfung durch Anthropic |

Das offizielle `claude-plugins-official` nimmt keine Einreichungen an. MCP-Bundles (`.mcpb`) nimmt das Verzeichnis
nicht mehr; ein lokaler Server kommt als Teil eines Plugins hinein, so wie hier.

## Was eingereicht wird

Der Ordner aus `node mcp/directory.mjs --out <Ordner>`, veröffentlicht als Repo
**[Losveratos/dwg-claude-plugin](https://github.com/Losveratos/dwg-claude-plugin)** (Plugin im Repo-Root). Er entsteht
aus dwg-cli und wird nicht von Hand geändert. Warum eine eigene Fassung: das Verzeichnis lässt je Plugin-Ordner
höchstens 512 Dateien zu, dwg-cli hat über 1300.

| Regel der Checkliste | Stand |
| --- | --- |
| `.claude-plugin/plugin.json`, Name klein mit Bindestrich, Version, Beschreibung, Autor | erfüllt (`dwg`, Version aus `package.json`) |
| README ab 40 Wörtern, LICENSE | erfüllt (englische README mit Offenlegung, MIT) |
| höchstens 512 Dateien, keine Datei ab 5 MiB | 123 Dateien, größte 1,4 MB |
| keine Lockfile neben `package.json`, kein `npx`, keine Shell | erfüllt (`node ${CLAUDE_PLUGIN_ROOT}/dwg.mjs mcp --live`) |
| keine Zugangsdaten, keine Hooks, keine Pfade aus dem Ordner hinaus | erfüllt |
| nur Text, Bilder, Schriften; Dateien unter 256 KiB | **fünf Ausnahmen, siehe unten** |

`node mcp/test/directory.mjs` prüft das alles (29 Prüfungen), `claude plugin validate <Ordner>` ist ohne Warnung.

### Was ein Prüfer von Hand liest („Held for a reviewer“, kein Hindernis)

Damit ist zu rechnen, die README im Plugin nennt jeden Punkt:

1. Der Server ist ein Node-Programm. Der Validator folgt nur Shell-Skripten, jedes andere Programm liest ein Mensch.
2. `visuals/dist/chunks/chartkitchen-….js` und `pnl-….js`: Originalcode der beiden Visuals, minifiziert, 1,4 und 0,9 MB.
3. `mockup/vendor/skill/scripts/mockup_to_pbir.py`: Konverter aus dem Kitchen-Repo, 281 KB.
4. `visuals/pbiviz/*.pbiviz`: die zwei veröffentlichten Visual-Pakete (binär).
5. Der Server lädt MockupKitchen von `datenwgknowledgekitchen.com` und öffnet einen Port auf 127.0.0.1.

## Einreichen (Michael, im Browser)

Voraussetzung: ein Konto mit Pro, Max, Team oder Enterprise (bei Team/Enterprise als Owner). Free geht nicht.

1. <https://claude.ai/directory/manage> öffnen, **Submit new**, **Plugin bundle**.
2. **Source:** Repository `Losveratos/dwg-claude-plugin`, Plugin-Pfad leer (Root), Zweig `main`.
3. **Validate:** Der Bericht darf nichts „Blocking“ zeigen. „Policy hold“ zu den fünf Punkten oben ist erwartet.
4. **Listing details:** kommt aus `plugin.json` und README. Ändern nur über dwg-cli (`mcp/directory.mjs`,
   `mcp/directory/README.md`), neu bauen, pushen, erneut validieren.
5. **Data handling**, die vier Fragen und die Antworten für dwg:
   - Liest oder speichert das Plugin personenbezogene Daten? **Nein.** Es liest App-Spec und Modell (TMDL) aus dem
     Projekt, speichert nur dorthin und einen Entwurf im Temp-Ordner.
   - Sendet es Daten an andere Dienste als die genannten Konnektoren? **Nein.** Es lädt die MockupKitchen-Seite per
     GET von `datenwgknowledgekitchen.com`; Spec- und Modellinhalte gehen nirgendwohin. `dwg_deploy` startet nach
     Freigabe die eigenen CLIs des Nutzers (`fab`, `rayfin`, `te`, `pbir`) gegen dessen Fabric-Tenant.
   - Wie lange hält es Daten? **Gar nicht** auf Servern; lokal bleibt der Entwurf im Temp-Ordner, bis er übernommen
     oder gelöscht wird.
   - Für Personen unter 18 gedacht? **Nein.**
6. **Compliance:** Kontaktadresse prüfen, die vier Bestätigungen lesen und setzen (Directory Terms und Policy).
7. **Review and submit.** Standard: ein Prüfer von Anthropic veröffentlicht jede Version. Eine Frist nennt die Doku nicht.

Höchstens 10 Einreichungen je 24 Stunden, auch Entwürfe zählen.

## Vor dem Einreichen zu entscheiden

- **Name.** `dwg` ist kurz und auch der Name eines CAD-Dateiformats (Marke von Autodesk). Die Checkliste hält Namen
  zurück, die mit einer bekannten Marke verwechselt werden können, und blockiert einen Namen, den schon ein anderes
  Plugin im Verzeichnis trägt. Das zeigt erst der Schritt Validate. Ausweichname ohne weiteren Aufwand:
  `node mcp/directory.mjs --out <Ordner> --name datenwg-dwg` (der Name bestimmt auch die Werkzeugnamen
  `mcp__plugin_<name>_dwg__…`).
- **Sprache.** README und Beschreibung sind englisch, der Skill ist deutsch. Das ist erlaubt, ein englischer Skill
  wäre für das Verzeichnis freundlicher.

## Neue Version veröffentlichen

1. In dwg-cli `version` in `package.json` erhöhen (das Verzeichnis verlangt eine höhere Version je Release) und mergen.
2. `node mcp/directory.mjs --out ../dwg-claude-plugin` (Klon des Plugin-Repos; `.git` bleibt, alles andere wird ersetzt).
3. `node mcp/test/directory.mjs --dir ../dwg-claude-plugin`, dann im Plugin-Repo committen und pushen.
4. Das Verzeichnis holt den neuen Commit des Zweigs selbst und prüft ihn erneut.

Prüfen, ob das Plugin-Repo zum Stand von dwg-cli passt: `node mcp/directory.mjs --check --out ../dwg-claude-plugin`.
