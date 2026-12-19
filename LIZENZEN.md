# Lizenzen und kommerzielle Nutzung

Stand 19.12.2026 · dwg 0.2.0 · Maschinenlesbar in [`releases.json`](releases.json) (Abschnitt `external`).

Diese Seite sagt, welche Bausteine der Werkzeugkette unter welcher Lizenz stehen und ob sie in bezahlten Projekten
(Beratung, Umsetzung, Schulung) genutzt werden dürfen. Sie ist eine Arbeitsübersicht, keine Rechtsberatung. Maßgeblich
ist immer der Lizenztext des jeweiligen Herstellers in der genannten Version.

## Kurz gesagt

- **dwg selbst, ChartKitchen, P&L Statement und MockupKitchen** stehen unter offenen Lizenzen (MIT bzw. Apache 2.0) und
  dürfen kommerziell genutzt werden.
- **`pbir` (pbir-cli) ist nur für nicht-kommerzielle Nutzung lizenziert.** Bezahlte Beratung und Entwicklung sind
  ausdrücklich ausgeschlossen. dwg braucht `pbir` nicht mehr: `dwg deploy` ruft es nur noch mit `--pbir` auf. Mockup
  Live und der Skill `mockup-to-powerbi` im Repo PowerBI-Kitchen hängen dagegen fest an `pbir`.
- **Tabular Editor CLI (`te`)** ist eine Preview mit Ablaufdatum und eigener Lizenz (EULA). Für Produktionspipelines
  rät der Hersteller in der Preview ab.

## Matrix

| Baustein | Version | Lizenz | Kommerziell nutzbar | Wo in der Kette | Ohne ihn |
|---|---|---|---|---|---|
| dwg cli | 0.2.0 | MIT | ja | Kern: check, app page, pbip pages, validate, deploy | – |
| MockupKitchen | 0.15.1 | MIT (Repo PowerBI-Kitchen) | ja | Skizze, Export `mockup-spec.json` | – |
| ChartKitchen byDatenWG | 1.62.0.0 | Apache 2.0 laut `package.json`, MIT laut Repo-`LICENSE` (offen, siehe unten) | ja | Visual im Bericht und in der App | – |
| P&L Statement byDatenWG | 1.12.0.0 | MIT | ja | Visual im Bericht und in der App | – |
| Fabric CLI `fab` (ms-fabric-cli) | getestet 1.x, aktuell 1.9.0 | MIT (Microsoft) | ja | `dwg deploy`: IDs, Import, Rebind, Refresh; `dwg fabric serve` | Bericht von Hand importieren |
| Rayfin CLI (`@microsoft/rayfin-cli`) | aus `node_modules` der App | MIT (Microsoft, npm) | ja; Fabric Apps selbst nach Microsoft-Bedingungen | `rayfin up` | keine Fabric App |
| Power BI Desktop Bridge CLI | 0.1.1 (Live) | MIT (Microsoft) | ja | nur Mockup Live | kein Live-Modus |
| Tabular Editor CLI `te` | Preview | EULA Tabular Editor CLI 1.0 (Mai 2026), Preview mit Ablaufdatum | **klären** (Preview, danach kostenpflichtig angekündigt) | `dwg deploy` (te validate), Modelländerungen | `--no-validate` bzw. Modell von Hand |
| `pbir` (pbir-cli) | 0.9.32 | Custom Non-Commercial License (Kurt Buhler, Maxim Anatsko) | **nein**, nur mit schriftlicher Erlaubnis | `dwg deploy --pbir`; Mockup Live; Skill `mockup-to-powerbi` | dwg: entfällt, `dwg validate` prüft die Schemas |
| npm-Pakete von dwg | siehe `package-lock.json` | MIT, Apache 2.0, BSD-3-Clause, ISC | ja | Build, Tests, `dwg validate` (ajv) | – |
| Schriften Geist, JetBrains Mono | – | SIL OFL 1.1 | ja | App (`vendor/dwg-fonts`) | – |
| Claude Code, MCP | – | Bedingungen von Anthropic bzw. offener Standard | ja, im eigenen Konto | Bedienung durch einen Agenten | alles läuft auch ohne Agent |

## pbir im Wortlaut

Aus der Lizenz von pbir-cli 0.9.32 (PyPI):

> 2. The Software may not be used for commercial purposes without prior written permission from the copyright holders.
> 3. Commercial purposes include, but are not limited to: … Using the Software to provide paid consulting or development services
> 5. … The software may not be copied, modified, or used in other software, products, or services without express consent from the authors.

Punkt 5 betrifft auch das Einbinden in andere Werkzeuge. Deshalb ruft dwg `pbir` nur auf ausdrücklichen Wunsch auf
(`--pbir`) und liefert es nie mit.

## Was das für Kundenprojekte heißt

| Ablauf | Ohne pbir möglich | Hinweis |
|---|---|---|
| Skizze in MockupKitchen, Export, Workshop-Doku | ja | – |
| App-Spec prüfen und bauen (`dwg check`, `app page`, `pbip pages`, `dwg validate`) | ja | eigener PBIR-Generator, offizielle Schemas |
| `dwg deploy` | ja | ohne `--pbir`; `te validate` ist Preview, siehe oben |
| Mockup Live (Deploy aus dem Kitchen in Desktop) | nein | Backend schreibt über `pbir`; kommerziell erst nach Klärung |
| Skill `mockup-to-powerbi` | nein | baut den Bericht über `pbir`; Alternative: `dwg mockup import` und `dwg pbip pages` |

## Offen

1. **pbir:** Liegt eine schriftliche Erlaubnis der Rechteinhaber für bezahlte Projekte vor? Ohne sie bleiben Mockup
   Live und der Skill `mockup-to-powerbi` in Kundenprojekten außen vor.
2. **ChartKitchen:** `package.json` sagt Apache 2.0, die Repo-`LICENSE` MIT. Eine von beiden angleichen.
3. **Rechteinhaber:** Die Repo-Lizenzen nennen eine Person als Rechteinhaber. Welche Nutzungsrechte die Firma hat, die
   die Werkzeuge in Projekten einsetzt, ist eine Vertragsfrage und hier nicht geregelt.
4. **te:** Lizenz nach der Preview, Ablaufdatum der installierten Fassung (`te --version`).
