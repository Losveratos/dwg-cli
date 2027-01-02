# Releases und Kompatibilität

Stand 19.12.2026 · Release **dwg 0.2.0**. Quelle aller Zahlen: [`releases.json`](releases.json); `test/releases.mjs`
prüft sie bei jedem `npm test` gegen `package.json`, `.claude-plugin/plugin.json`, `visuals/dist/BUILD.json` und
`visuals/dist/templates.json`. Lizenzen: [`LIZENZEN.md`](LIZENZEN.md).

## Was zusammengehört

| Komponente | Version | Status | Getestet mit |
|---|---|---|---|
| dwg cli | 0.2.0 | Preview | Node 20 und 22, `npm test` mit Attrappen für fab, te, pbir, rayfin |
| dwg Claude-Code-Plugin | 0.2.0 | Preview | Claude Code, Marketplace `dwg-cli` |
| ChartKitchen byDatenWG | 1.63.0.0 | stabil, nicht in AppSource | dwg-App, Browser-Harness; Power BI Desktop und Service bis 1.62 |
| P&L Statement byDatenWG | 1.13.0.0 | stabil, nicht in AppSource | dwg-App, Browser-Harness; Power BI Desktop und Service bis 1.12 |
| MockupKitchen | 0.15.1 | Beta | Chrome und Edge, `dwg mockup open` und `import --base` |
| MockupKitchen Live (`mk-live`) | 0.1.2, Runner 0.3.3 | Beta, nur Testkopien | Windows, Power BI Desktop ab August 2026, pbir 0.9.32, Bridge-CLI 0.1.1 |
| Templates | 47 (24 ChartKitchen, 23 P&L) | | `dwg templates` |
| PBIR-Schemas | report 3.3.0, page 2.1.0, visualContainer 2.10.0 | | `dwg validate` |

Status: **Preview** heißt, Befehle und Spec-Felder können sich noch ändern; **Beta** heißt, nutzbar an Testkopien mit
bekannten Grenzen; **stabil** heißt, für Kundenberichte freigegeben.

## Wie weit die Parität belegt ist

Der Paritätstest vergleicht Power-BI-Bericht und Fabric App, die aus derselben Spec auf demselben Modell entstehen. Er
belegt nicht alles gleich stark:

| Ebene | Was sie heißt | Beleg | Stand |
|---|---|---|---|
| Struktur | dieselben Seiten, Kacheln, Bindungen und Filter | `pbip/test/parity.mjs`, `app/test/showcase-spec.mjs` | belegt |
| Darstellung | gleiches Bild unter festen Bedingungen | Paritätstest rendert beide Ziele im Browser (Mini-DAX) | belegt im Testaufbau |
| Daten | dieselben Zahlen aus echten Modellabfragen | Showcase: 282 von 282 Abfragen im Service fehlerfrei (25.11.2026) | teilweise, keine unabhängigen Referenzwerte |
| Interaktion | Filter, Querfilter, Drill, Navigation | `app/test/drill*.mjs` mit Mock-Konnektor | teilweise (App: eine Auswahl, kein Drill-through, keine Lesezeichen) |
| Dienst | gleiche Ergebnisse im Service mit echten Rollen | keine automatische Prüfung | nicht belegt |

Zwei Ziele, die dasselbe Bild zeichnen, können dieselbe falsche Zahl zeigen. Fachlich freigegebene Referenzwerte je
Testfall stehen deshalb noch aus.

## Plugin-Versionen

Das Plugin trägt ab 0.2.0 eine feste Version in `.claude-plugin/plugin.json`. Ein Update kommt erst an, wenn die Version
steigt, nicht mit jedem Commit auf `main`. Ein Release heißt: Version in `package.json`, `plugin.json` und
`releases.json` erhöhen, Abschnitt im `CHANGELOG.md`, `npm test`, Tag `v<Version>`.
