# dwg installieren

Zwei Wege. Für die Arbeit mit Claude reicht Weg A; Weg B braucht, wer dwg selbst weiterentwickelt, Tests laufen lässt
oder die Visuals neu baut.

| | Weg A: Plugin für Claude Code | Weg B: Repo klonen |
| --- | --- | --- |
| Aufwand | zwei Zeilen in Claude Code | `git clone`, `node install.mjs` |
| bringt | Skill `dwg`, MCP-Server `dwg` | dasselbe, dazu Tests, Beispiele, Build der Visuals |
| braucht | Node ab 20, git | Node ab 20, git, npm |
| Stand | folgt `main`, `/plugin marketplace update dwg-cli` | `node dwg.mjs update` |

## Weg A: Plugin

In einer Sitzung von Claude Code (Terminal, Desktop-App oder IDE):

```
/plugin marketplace add Losveratos/dwg-cli
/plugin install dwg@dwg-cli
```

Danach eine neue Sitzung starten oder `/reload-plugins`. Aus einer Shell geht dasselbe mit `claude plugin …`; so sieht
es aus:

```
> claude plugin marketplace add Losveratos/dwg-cli
Cloning repository (timeout: 120s): https://github.com/Losveratos/dwg-cli.git
Clone complete, validating marketplace…
✔ Successfully added marketplace: dwg-cli (declared in user settings)

> claude plugin install dwg@dwg-cli
Installing plugin "dwg@dwg-cli"...
✔ Successfully installed plugin: dwg@dwg-cli (scope: user)
```

`--scope project` schreibt das Plugin in `.claude/settings.json` des Projekts, dann hat es das ganze Team.

### Prüfen

```
> claude plugin list
  ❯ dwg@dwg-cli
    Version: d118b70a1706
    Status: ✔ enabled

> claude mcp list
plugin:dwg:dwg: node …/plugins/cache/dwg-cli/dwg/d118b70a1706/dwg.mjs mcp --live - ✓ Connected
```

Die Version ist der Commit von `main`, aus dem das Plugin stammt. In Claude Code zeigt `/mcp` den Server `dwg` und
`/plugin` das Plugin; die Werkzeuge heißen `mcp__plugin_dwg_dwg__kitchen_open` und so weiter.

### Erster Einsatz

Zu Claude sagen: *„Öffne specs/showcase.json in MockupKitchen.“* Claude ruft `kitchen_open` auf:

```
showcase.json offen in MockupKitchen (live): 47 Seiten, 94 Kacheln.
Ansicht: http://127.0.0.1:55838/mockup-kitchen.html?dwg=…&token=…
```

Die Adresse öffnet die Skizze im Browser (in der Desktop-App im Browser-Bereich). Dort Seiten und Kacheln ändern,
dann „Zurück an dwg“ klicken: dwg schreibt die App-Spec. Mit einer eigenen Spec im Projekt geht es genauso, Pfade
gelten ab dem Projektordner.

*„Prüf die Spec.“* liefert:

```
47 Seiten, 94 Kacheln, 0 Fehler, 0 Warnungen, 0 Hinweise
```

Danach baut Claude auf Wunsch die Fabric App (`dwg_build_app`) oder den Power-BI-Bericht (`dwg_build_pbip`).
`dwg_deploy` zeigt erst den Plan und läuft nur nach ausdrücklicher Freigabe.

### Aktualisieren und entfernen

```
/plugin marketplace update dwg-cli
/plugin uninstall dwg@dwg-cli
/plugin marketplace remove dwg-cli
```

## Weg B: Repo klonen

```bash
git clone https://github.com/Losveratos/dwg-cli && cd dwg-cli
node install.mjs
```

Der Installer prüft Node, git und npm, installiert die Pakete, lädt Chromium für die Browser-Tests, kopiert den Skill
nach `~/.claude/skills/dwg` und endet mit einem Selbsttest:

```
✓ dwg geprüft: 13 ok, 3 Hinweise, 0 Fehler
```

Später: `node dwg.mjs doctor` (prüfen), `node dwg.mjs update` (neuer Stand). Den MCP-Server trägt
`claude mcp add dwg -- node "<Pfad>/dwg-cli/dwg.mjs" mcp` ein (mit `--live` am Ende kommt MockupKitchen von der
Live-Seite, ohne Kitchen-Klon). Weg A und Weg B zugleich ergeben den Skill doppelt; `doctor` meldet das.

## Voraussetzungen

- **Node.js ab 20** im `PATH` (22 empfohlen) und **git**. Das Plugin braucht kein `npm install`.
- **Python 3** für die Übergabe aus MockupKitchen (`kitchen_handover`, `mockup import`).
- **Nur für den Deploy:** Rayfin-CLI im App-Ordner, Fabric CLI `fab`, zum Prüfen `te` und `pbir`.
- **Internet** beim Öffnen von MockupKitchen: die Seite kommt von `datenwgknowledgekitchen.com`. Spec und Modell
  bleiben auf dem Rechner.

## Wenn es hakt

| Zeichen | Ursache | Abhilfe |
| --- | --- | --- |
| Windows: Marketplace „nicht gefunden“ oder „Filename too long“ | Benutzername über 33 Zeichen, Git ohne lange Pfade | `git config --global core.longpaths true`, dann erneut hinzufügen |
| Server `dwg` fehlt in `/mcp` | Sitzung lief schon vor der Installation | neue Sitzung oder `/reload-plugins` |
| Server startet nicht | Node fehlt oder ist älter als 20 | `node --version`, Node aktualisieren |
| `dwg validate` meldet fehlende Pakete | Plugin ohne npm-Pakete | einmal `npm ci --no-audit --no-fund` im Plugin-Ordner, oder Weg B |
| MockupKitchen bleibt leer | keine Verbindung zu `datenwgknowledgekitchen.com` | Netz prüfen; mit Kitchen-Klon geht `dwg mockup open` auch lokal |

## Wichtige Links

| Was | Wo |
| --- | --- |
| Überblick, Befehle, Beispiele | [README](../README.md) |
| Handbuch (Aufbau, App-Spec, Deploy) | [docs/handbuch.md](handbuch.md) |
| App-Spec im Detail | [skill/dwg/references/app-spec.md](../skill/dwg/references/app-spec.md) |
| Skill, wie Claude ihn liest | [skill/dwg/SKILL.md](../skill/dwg/SKILL.md) |
| Beispiel-Specs | [specs/](../specs) |
| Notation (Szenarien, Farben) | [docs/notation.md](notation.md) |
| Änderungen | [CHANGELOG.md](../CHANGELOG.md) |
| Fragen und Fehler | [Issues](https://github.com/Losveratos/dwg-cli/issues) |
| MockupKitchen | [datenwgknowledgekitchen.com/mockup-kitchen.html](https://datenwgknowledgekitchen.com/mockup-kitchen.html) |
| ChartKitchen, Doku | [chartkitchen-doku_en.html](https://datenwgknowledgekitchen.com/chartkitchen-doku_en.html) |
| P&L Statement, Doku | [pnl-doku_en.html](https://datenwgknowledgekitchen.com/pnl-doku_en.html) |
| Visuals als `.pbiviz` | [Power-BI-Custom-Visuals-byDatenWG](https://github.com/Losveratos/Power-BI-Custom-Visuals-byDatenWG) |
| Claude Desktop (Chat) ohne Claude Code | `node mcp/mcpb.mjs`, siehe [Handbuch](handbuch.md#in-einem-anderen-claude-nutzen) |
| Plugin-Verzeichnis von Anthropic (später) | [docs/plugin-einreichen.md](plugin-einreichen.md) |
