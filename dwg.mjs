#!/usr/bin/env node
// dwg cli (Arbeitsname): eine App-Spec für Fabric App und Power BI.
//
//   node dwg.mjs install | update | doctor                         einrichten, aktualisieren, prüfen (install.mjs)
//   node dwg.mjs visuals build [--kitchen <PowerBI-Kitchen-Klon>]   Adapter @visuals bauen
//   node dwg.mjs visuals update [--kitchen <Klon>] [--ref origin/main] [--dry-run] [--commit]   neues Visual-Release einspielen
//   node dwg.mjs app page --app <Rayfin-App> --spec <app-spec.json> --connector <name> [--model <Y.SemanticModel>]
//   node dwg.mjs pbip new|register|pages|plan …                    Power-BI-Projekt (siehe dwg pbip)
//   node dwg.mjs validate [<X.Report> …]                           PBIR gegen die offiziellen Schemas prüfen
//   node dwg.mjs scale snapshot --spec <app-spec.json> [--report <X.Report>] [--model <Y.SemanticModel>] [--out <datei>]
//                                                                  gemeinsame Skala je Einheit für Power BI messen
//   node dwg.mjs lint --spec <app-spec.json> [--json] [--strict]     Raster und Barrierefreiheit prüfen
//   node dwg.mjs check --spec <app-spec.json> [--model <X.SemanticModel>] [--report <X.Report>] [--app <Rayfin-App>]
//                      [--notation] [--data <pfad>] [--json] [--strict] [--fix] [--only CODE,…]   Spec ohne App und Bericht prüfen
//   node dwg.mjs mockup build [--kitchen <pfad>] [--check]          Pixelraster, Prüfungen, Skill-Konverter holen
//   node dwg.mjs mockup import --in <mockup-spec.json | Export-ZIP> --out <app-spec.json> [--model <Y.SemanticModel>] [--base <app-spec.json>]
//   node dwg.mjs mockup export --in <app-spec.json> --out <name.mockup.json | mockup-spec.json | name.zip> [--model <Y.SemanticModel>]
//   node dwg.mjs mockup export --app <Rayfin-App> [--app-name <name>] [--spec-out <app-spec.json>] --out <…>
//   node dwg.mjs mockup open --spec <app-spec.json> [--out <app-spec.json>] [--model <Y.SemanticModel>] [--kitchen <Klon> | --live]
//                                                                  in MockupKitchen öffnen, „Zurück an dwg“ schreibt die Spec
//   node dwg.mjs mockup pull [--out <app-spec.json>] [--port <n> | --spec <app-spec.json>] [--json]   Stand der offenen Seite
//   node dwg.mjs mockup push --in <app-spec.json> [--port <n> | --spec <app-spec.json>] [--if-rev <n>]  neuer Stand hinein
//   node dwg.mjs mcp [--kitchen <Klon> | --live]                   MCP-Server (stdio): MockupKitchen im Chat mit dem Agenten
//   node dwg.mjs deploy --spec <app-spec.json> --workspace <ws> [--model <Modell> | <ws>/<Modell>] [--app <Rayfin-App>] [--pbip <Ordner>] [--add-only] [--plan | --yes]
//                                                                  App und Bericht in einen Workspace (Standard: nur der Plan)
//   node dwg.mjs templates [<ID>] [--visual chartkitchen|pnl] [--lang en] [--json]  Template-Katalog
//   node dwg.mjs tile add --spec <datei> --page <Seite> --template <ID> [--model <Y.SemanticModel>] …  Kachel anlegen
//   node dwg.mjs model check --model <X.SemanticModel> [--spec <app-spec.json>] [--json] [--strict]   Modell für P&L prüfen
//   node dwg.mjs model scaffold --model <X.SemanticModel> [--plan | --apply] …                       Fehlendes anlegen (te)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main as pbip, args } from "./pbip/dwg-pbip.mjs";
import { generateAppPages } from "./app/lib/app.mjs";
import { formatCheck } from "./app/lib/check.mjs";
import { runCheck, readInputs, fixLoop, writeSpec, knownCodes, InputError } from "./rules/lib/engine.mjs";
import { lintSpec, formatFindings } from "./mockup/lib/lint.mjs";
import { importMockup } from "./mockup/lib/import.mjs";
import { exportMockup, MK_VERSION } from "./mockup/lib/export.mjs";
import { openMockup, shownPath } from "./mockup/lib/open.mjs";
import { pull as mockupPull, push as mockupPush } from "./mockup/lib/session.mjs";
import { findTemplate, formatList, formatTemplate, loadCatalog } from "./templates/lib/catalog.mjs";
import { addTile, formatResult } from "./templates/lib/tile.mjs";
import { readSpec } from "./templates/lib/readspec.mjs";
import { snapshot, DEFAULTS as SNAPSHOT_DEFAULTS } from "./pbip/lib/snapshot.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const HELP = `dwg · eine App-Spec für Fabric App und Power BI

  install | update | doctor              einrichten, aktualisieren (git pull), prüfen
  visuals build [--kitchen <pfad>]       Adapter bauen (ChartKitchen + P&L aus dem Kitchen-Repo)
  visuals update [--kitchen <klon>] [--ref origin/main] [--pbiviz <datei> …] [--no-test] [--force] [--dry-run] [--commit]
                                         Neues Visual-Release einspielen: Kitchen-Stand nach .kitchen/, Adapter bauen,
                                         .pbiviz übernehmen, Beispielberichte und Doku heben, CHANGELOG, npm test
  app page --app <Rayfin-App> --spec <datei> --connector <name> [--model <Y.SemanticModel>]
                                         Seiten in eine Rayfin-App schreiben; Schriften lokal statt Google Fonts,
                                         mit --model auch fabscan.json (Konnektor → Modell für fabscan)
  pbip new|register|pages|plan …         Power-BI-Projekt erzeugen (dwg pbip ohne Argumente: Hilfe);
                                         pages [--prune] nennt Seiten, die nicht in der Spec stehen, --prune entfernt
                                         davon die von dwg angelegten; --register trägt fehlende Visuals ein;
                                         plan: dasselbe wie pages, schreibt nichts
  validate [<X.Report> …]                PBIR gegen die offiziellen Schemas prüfen
  scale snapshot --spec <datei> [--report <X.Report>] [--model <Y.SemanticModel>] [--template <Z.Report>]
                 [--data <datensatz.mjs>] [--out <datei>] [--json] [--strict]
                                         Gemeinsame Skala je Einheit für Power BI: rendert die Kacheln jeder
                                         Skalengruppe im Paritäts-Harness (Power-BI-Viewport, Startkontext), misst sie
                                         (K3) und führt nach, bis die px je Einheit gleich sind. Schreibt
                                         <spec>.scale.json (Faktor je Kachel, Befunde Fall 5/6); pbip pages bindet
                                         daraus Bericht-Measures an scaleMax/scaleVarMax. Ohne --report ein
                                         Wegwerf-Bericht aus der Spec. Exit 1 bei Aufruffehlern, mit --strict auch
                                         bei Befunden
  lint --spec <datei> [--json] [--strict]
                                         Pixelraster (bündig, Zwischenräume) und Barrierefreiheit (Kontrast,
                                         Mindestgrößen, Titel) prüfen; Exit 1 bei Fehlern (--strict: auch Warnungen)
  check --spec <datei> [--model <X.SemanticModel>] [--report <X.Report>] [--app <Rayfin-App>] [--notation]
        [--data <pfad>] [--json] [--strict] [--fix] [--only CODE,…]
                                         Spec ohne App und Bericht prüfen: Aufbau (SPEC), Rollen und Bindungen je
                                         Kachel, mit --model auch die Felder (FIELD). Warnungen: feste Jahres-, Monats-
                                         oder Datumsfilter (TIME_FILTER, besser Slicer mit Vorgabe); mit --app fremde
                                         Schriften in der App (FONT, auch ohne --spec).
                                         --notation: Notationsregeln dazu (nur Specs mit specVersion 2 oder
                                         notation-Block; --report und --app für Regeln auf Bericht und App-Code).
                                         Ausnahmen über notation.waive mit Pflicht-reason. --fix wendet die Patches
                                         der Befunde an, schreibt die Spec und prüft erneut. --only filtert Codes.
                                         --json: { pages, tiles, findings, counts, notes }. Ohne --spec
                                         geht auch --report (mit --notation) oder --app.
                                         Mit --model auch Werttypen von Filtern, Slicer-Vorgaben und gespeicherten
                                         Filtern (VALUE_TYPE, wie pbip pages und app page); DAX als Kennzahl ist ein
                                         Hinweis (DAX_MEASURE: nur App, pbip pages lehnt ab).
                                         Exit 0 ohne Fehler (--strict: auch ohne Warnungen), 1 bei Befunden,
                                         2 bei Aufruf- oder Lesefehlern. --notation --strict auf einer Spec ohne
                                         Notation: Exit 1 (nichts geprüft, Hinweis nennt "specVersion": 2)
  mockup build [--kitchen <pfad>] [--check]
                                         Pixelraster, Prüfungen und Skill-Konverter aus dem Kitchen-Repo holen
  mockup import --in <mockup-spec.json | Export-ZIP> --out <app-spec.json> [--model <Y.SemanticModel>] [--width 1920 --height 1080]
               [--base <app-spec.json>]
                                         MockupKitchen-Export in eine App-Spec übersetzen, Nicht-Abbildbares als Hinweis.
                                         --base: Ausgangs-Spec eines mockup export; was MockupKitchen nicht trägt
                                         (Formatbereich, sortBy, Filter, Fußtext, IDs, Seitengrößen), kommt von dort
  mockup export --in <app-spec.json> --out <name.mockup.json | mockup-spec.json | name.zip> [--model <Y.SemanticModel>]
                                         App-Spec als MockupKitchen-Stand: .mockup.json öffnet MockupKitchen ab 0.14
                                         (Datei › Öffnen), mockup-spec.json ist die Export-Spec (specVersion 4), .zip beides.
                                         Seiten, Raster, Kacheln mit Rollen, Rahmen, Format und Gestaltung; Rest als Hinweis
  mockup export --app <Rayfin-App> [--app-name <name>] [--spec-out <app-spec.json>] --out <…> [--model <Y.SemanticModel>]
                                         Dasselbe aus einer Rayfin-App, die dwg app page gebaut hat (src/dwg): Seiten,
                                         Kacheln, Rollen, Filter und Slicer exakt; die Gestaltung nicht (steht dort nur
                                         aufgelöst). --spec-out schreibt die gelesene App-Spec (später als --base).
                                         --out - gibt die Arbeitsdatei auf stdout aus (mit --json samt Hinweisen)
  mockup open --spec <app-spec.json> [--out <app-spec.json>] [--model <Y.SemanticModel>] [--kitchen <Klon> | --live]
              [--port <n>] [--no-browser] [--stay] [--keep]
                                         App-Spec in MockupKitchen öffnen (lokaler Server nur auf 127.0.0.1, zufälliges
                                         Token). Nach „Zurück an dwg“ wie mockup import --base: schreibt die Spec (ohne
                                         --out die Spec selbst) und endet; --stay läuft weiter. MockupKitchen aus dem
                                         Kitchen-Klon (--kitchen, DWG_KITCHEN), sonst live. Abbrechen mit Strg+C.
                                         --no-browser gibt nur die Adresse aus (z. B. für den Browser im Agenten)
  mockup pull [--out <app-spec.json>] [--port <n> | --spec <app-spec.json>] [--json]
                                         aktueller Stand der offenen MockupKitchen-Seite als App-Spec (wie --base-Import),
                                         jederzeit, ohne Knopf; ohne --out auf stdout
  mockup push --in <app-spec.json> [--port <n> | --spec <app-spec.json>] [--if-rev <n>]
                                         App-Spec in die offene Seite schieben, sie übernimmt sie sofort (Rückgängig geht);
                                         --if-rev nur, wenn sich der Stand seit dem pull nicht geändert hat
  fabric serve                           MCP-Server über stdio: Semantikmodelle mit der Anmeldung der Fabric CLI lesen
                                         (find_models, execute_dax über executeQueries), z. B. für StoryKitchen
  fabric check                           prüft, ob fab angemeldet ist und die Power-BI-API erreicht
  fabric status [--json]                 bereit zum Binden? fab gefunden und angemeldet, mit Satz und nächstem Schritt
  fabric list [--workspace <ws>] [--local <Ordner>[;<Ordner>]] [--json]
                                         Workspaces bzw. die Berichte und Fabric Apps darin auflisten (nur lesend,
                                         fab api), für die Auswahl vor fabric pull; --local sucht den Quellordner
                                         jeder Fabric App (rayfin/.deployments.json)
  fabric pull --workspace <ws> --report <Name> --out <Ordner> [--model <Name>] [--model-workspace <ws>] [--no-model]
              [--force | --update] [--json]
                                         Bericht (PBIR) und Semantikmodell (TMDL) aus dem Workspace als PBIP-Ordner holen,
                                         nur lesend (fab export), wiederholbar; --force holt neu und legt den alten
                                         Ordner beiseite, --update nur, was sich im Workspace geändert hat.
                                         definition.pbir zeigt danach aufs geholte Modell, die
                                         Verbindung steht in definition.pbir.fabric. Für MockupKitchen „Bestehendes
                                         Projekt“; zurück mit deploy --pbip <Ordner> --add-only
  mcp [--kitchen <Klon> | --live]        MCP-Server über stdio für Claude und andere Agenten: MockupKitchen im Chat
                                         (MCP Apps) oder als Adresse auf 127.0.0.1, Werkzeuge kitchen_open,
                                         kitchen_attach, kitchen_get_state, kitchen_apply, kitchen_wait, kitchen_handover,
                                         dwg_check, dwg_build_app, dwg_build_pbip, dwg_deploy. Dieselbe Sitzung wie mockup open:
                                         mockup pull|push gehen auch auf eine per MCP geöffnete Seite.
                                         Einrichten: claude mcp add dwg -- node <pfad>/dwg.mjs mcp
  deploy --spec <datei> --workspace <ws> [--model <Modell> | <ws>/<Modell>] [--app <Rayfin-App>] [--connector <name>]
         [--item-name <name>] [--pbip <Projektordner | X.Report>] [--report <Name>] [--local-model <X.SemanticModel>]
         [--no-app] [--no-pbip] [--no-validate] [--pbir] [--refresh] [--add-only] [--plan | --yes] [--json]
                                         Letzter Schritt in einem Befehl. Ohne --yes nur der Plan (Seiten, Konnektor,
                                         Ziel-Items, Rebind, Refresh, Befehle), ändert nichts, auch lokal nichts.
                                         Mit --yes erst alles lokal: dwg check (Abbruch bei Fehlern), IDs per fab get,
                                         App erzeugen, Bericht erzeugen (pbip pages), dwg/te validate (mit --pbir auch
                                         pbir validate, nur nicht-kommerziell lizenziert). Erst dann online: rayfin up,
                                         fab import mit byConnection, Rebind, mit --refresh Refresh. Jeder Lauf hat eine
                                         Release-ID und schreibt .dwg/deploys/<Release-ID>.json neben die Spec; bei
                                         Teilerfolg steht dort, was live ist, und wie der Wiederanlauf geht. Exit 0
                                         fertig bzw. Plan ohne Probleme, 1 Probleme oder Abbruch, 2 Aufruffehler. --add-only: der Bericht
                                         bekommt nur neue Seiten, vorhandene und Theme bleiben (gerahmte Seiten aus
                                         MockupKitchen; auch mit deploy.addOnly in der Spec). Für einen Ordner aus
                                         fabric pull warnt der Plan (SERVICE_REPLACE) und vergleicht mit dem Workspace.
                                         <ws>/<Modell>: Modell in einem anderen Workspace
  templates [<ID>] [--visual chartkitchen|pnl] [--lang en] [--json]
                                         Templates von ChartKitchen und P&L: Zweck, Pflicht- und Kannrollen, Einstellungen
  tile add --spec <datei> (--page <Seite> | --new-page "<Name>" [--group "<Gruppe>"] [--description "…"]) --template <ID>
           [--model <Y.SemanticModel>] [--measure <Stamm>] [--<rolle> <feld> …] [--id <kachel>] [--rect x,y,b,h]
           [--title "…"] [--dry-run] [--json]
                                         Kachel aus einem Template anlegen; fehlende Felder schlägt dwg aus dem Modell
                                         vor (Stamm „Umsatz“ → Umsatz AC/PY/PL/FC, Monatsname, L1..Ln, GuV-Logik).
                                         --title ist die Titelzeile im Visual (ibcsTitle bzw. titleBlock), --description
                                         der Erklärtext der Seite
  sandbox schema|scan|profile|generate|check|build|model|up|swap|status …
                                         Bericht und Modell mit KI bauen, ohne echte Daten zu zeigen: Struktur aus TMDL
                                         oder Gold-Lakehouse, synthetische Beispieldaten mit Seed, Sandbox in Fabric,
                                         am Ende swap --to real (nur die Verbindung). dwg sandbox ohne Argumente: Hilfe
  model check --model <X.SemanticModel> [--spec <datei>] [--json] [--strict]
                                         Reifeprüfung für P&L und ChartKitchen mit Ampel und Fix je Punkt: Datumstabelle,
                                         Monatsname, Periode, Ist-Grenze, AC/PY/PL/FC je Kennzahl mit „bis Ist“ und
                                         Gesamtjahr, Sortierspalten, Kontendimension, Kennzahl-Dimension, Templates;
                                         mit --spec welche Kacheln gehen. Exit 1 bei Rot (--strict: auch Gelb)
  model scaffold --model <X.SemanticModel> [--plan | --apply] [--measure <Stamm> …] [--accounts <kontenplan.csv>]
                 [--accounts-table <Name>] [--account-key "'Fakten'[KontoID]"] [--kpi <Stamm,…> | --no-kpi] [--deltas] [--json]
                                         Fehlendes anlegen: Szenario-Measures, „bis Ist“, Gesamtjahr, Sortierspalten,
                                         Calculation Group Kennzahl, Kontendimension aus CSV. Standard --plan (zeigen),
                                         --apply schreibt über te script, danach te validate --errors-only
`;

/** Optionen von mockup open */
const OPEN_OPTS = new Set(["spec", "out", "model", "kitchen", "live", "port", "no-browser", "stay", "keep"]);

/** dwg mockup open: Exit 0 nach der Rückgabe, 130 bei Strg+C ohne Rückgabe, 1 bei Fehlern */
async function mockupOpen(argv) {
    const a = args(argv);
    const unknown = Object.keys(a).filter(k => k !== "_" && !OPEN_OPTS.has(k));
    if (unknown.length || a._.length) { throw new Error(`${[...unknown.map(k => `--${k}`), ...a._].join(", ")} gibt es bei mockup open nicht (${[...OPEN_OPTS].map(k => `--${k}`).join(", ")}).`); }
    const one = k => {
        if (a[k] == null) { return undefined; }
        if (a[k] === true || Array.isArray(a[k])) { throw new Error(`--${k} braucht genau einen Wert.`); }
        return a[k];
    };
    for (const k of ["live", "no-browser", "stay", "keep"]) { if (a[k] != null && a[k] !== true) { throw new Error(`--${k} hat keinen Wert („${a[k]}“).`); } }
    if (a.live && a.kitchen) { throw new Error("--live und --kitchen schließen sich aus."); }
    const port = one("port") == null ? 0 : Number(one("port"));
    if (!Number.isInteger(port) || port < 0 || port > 65535) { throw new Error(`--port „${a.port}“ ist keine Portnummer.`); }
    const ac = new AbortController();
    const onSig = () => { console.log("\nStrg+C: beende …"); ac.abort(); };
    process.once("SIGINT", onSig);
    try {
        const r = await openMockup({ spec: one("spec"), out: one("out"), model: one("model"), kitchen: one("kitchen"), live: !!a.live, port,
            browser: !a["no-browser"], stay: !!a.stay, keep: !!a.keep, signal: ac.signal });
        const rel = shownPath;
        console.log(r.aborted ? `\nBeendet nach ${r.returns} Rückgabe(n). Zuletzt: ${rel(r.file)}.` : `\nFertig: ${rel(r.file)}${r.unchanged ? " (unverändert)" : ""}.`);
        const m = one("model");
        console.log(`Weiter: node dwg.mjs app page --app <Rayfin-App> --spec "${rel(r.file)}" --connector <name>${m ? ` --model "${m}"` : ""}`);
        console.log(`   oder: node dwg.mjs pbip pages --report <X.Report> --spec "${rel(r.file)}"`);
        return 0;
    } catch (e) {
        if (e.aborted) { console.log(`Abgebrochen. ${one("out") ?? one("spec")} ist unverändert.`); return 130; }
        throw e;
    } finally { process.removeListener("SIGINT", onSig); }
}

/** Optionen von tile add, die keine Datenrolle sind */
/** gültige Werte für templates --visual */
const VISUALS = ["chartkitchen", "pnl"];

const TILE_OPTS = new Set(["_", "spec", "page", "new-page", "group", "description", "template", "model", "measure", "id", "rect", "title", "dry-run", "json"]);

/** Optionen von check */
const CHECK_OPTS = new Set(["spec", "model", "report", "app", "notation", "data", "json", "strict", "fix", "only"]);

/**
 * dwg check: Exit 0 ohne Fehler (mit --strict auch ohne Warnungen), 1 bei Befunden über der Schwelle, 2 bei Aufruf-
 * oder Lesefehlern. Befunde mit Ausnahme (waived) zählen nicht. --notation --strict auf einer Spec ohne Notation
 * (nichts nach Notation geprüft) ergibt Exit 1.
 */
async function check(argv) {
    try {
        const a = args(argv);
        const unknown = Object.keys(a).filter(k => k !== "_" && !CHECK_OPTS.has(k));
        if (unknown.length || a._.length) {
            throw new InputError(`${[...unknown.map(k => `--${k}`), ...a._].join(", ")} gibt es bei check nicht (${[...CHECK_OPTS].map(k => `--${k}`).join(", ")}).`);
        }
        for (const k of ["notation", "json", "strict", "fix"]) { if (a[k] != null && a[k] !== true) { throw new InputError(`--${k} hat keinen Wert („${a[k]}“).`); } }
        const path1 = k => {
            if (a[k] == null) { return null; }
            if (a[k] === true || Array.isArray(a[k])) { throw new InputError(`--${k} braucht genau einen Pfad.`); }
            return a[k];
        };
        const specFile = path1("spec"), appDir = path1("app"), reportDir = path1("report");
        if (!specFile && !appDir && !reportDir) { throw new InputError("--spec oder --app fehlt."); }
        if (!specFile && !appDir && !a.notation) { throw new InputError("--report ohne --spec braucht --notation (Regeln für den Bericht)."); }
        if (a.fix && !specFile) { throw new InputError("--fix braucht --spec."); }
        if (a.only === true) { throw new InputError("--only braucht Codes, z. B. --only SCALE_MIXED,DIGITS."); }
        // DWG_RULES_DIR: anderer Regelordner, nur für Tests (rules/test/engine.mjs)
        const rulesDir = process.env.DWG_RULES_DIR || undefined;
        const only = a.only ? [].concat(a.only).flatMap(s => String(s).split(",")).map(s => s.trim().toUpperCase()).filter(Boolean) : null;
        if (only) {
            const known = await knownCodes(rulesDir);
            const bad = only.filter(c => !known.has(c));
            if (bad.length) { throw new InputError(`--only: ${bad.join(", ")} gibt es nicht. Bekannt: ${[...known].sort().join(", ")}.`); }
        }
        const inputs = readInputs({ specFile, modelDir: path1("model"), reportDir, appDir, data: path1("data") });
        const opts = { ...inputs, notation: Boolean(a.notation), only, rulesDir };
        let res;
        if (a.fix) {
            const fx = await fixLoop(opts);
            const write = fx.applied.length > 0 && !fx.broken.length;
            if (write) { writeSpec(specFile, fx.spec); }
            res = fx.result;
            res.fix = { applied: fx.applied, skipped: fx.skipped, pending: fx.pending, rounds: fx.rounds, written: write ? specFile : null,
                broken: fx.broken.map(f => ({ code: f.code, page: f.page, tile: f.tile, text: f.text })) };
            if (fx.broken.length) { res.notes.push(`--fix: nichts geschrieben, die Patches erzeugen ${fx.broken.length} neue SPEC- oder FIELD-Fehler (oben).`); }
            if (fx.pending) { res.notes.push(`--fix: nach ${fx.rounds} Runden greifen noch ${fx.pending} Patches; die Regeln kommen zu keinem festen Stand.`); }
        } else {
            res = await runCheck(opts);
        }
        const { pages, tiles, findings, counts, notes, fix } = res;
        // --notation --strict auf einer Spec ohne Notation: nichts geprüft ist kein Bestehen
        const unchecked = Boolean(a.strict && res.notationSkipped);
        if (unchecked) { notes.push("--strict: die Spec wurde nicht nach Notation geprüft, darum Exit 1."); }
        console.log(a.json ? JSON.stringify({ pages, tiles, findings, counts, notes, ...(fix ? { fix } : {}) }, null, 2) : formatCheck(res, { notes }));
        return counts.error || (a.strict && counts.warn) || fix?.broken.length || unchecked ? 1 : 0;
    } catch (e) {
        console.error(`Fehler: ${e.message}`);
        return 2;
    }
}

function node(script, rest) {
    if (!fs.existsSync(path.join(HERE, script))) {
        console.error(`${script} gehört nicht zu dieser Installation (Plugin aus dem Verzeichnis: ohne Installer, Tests und Build-Werkzeuge). Dafür das Repo klonen: https://github.com/Losveratos/dwg-cli`);
        process.exit(2);
    }
    const r = spawnSync(process.execPath, [path.join(HERE, script), ...rest], { stdio: "inherit" });
    process.exit(r.status ?? 1);
}

const [cmd, sub, ...rest] = process.argv.slice(2);
try {
    if (cmd === "install" || cmd === "update" || cmd === "doctor") {
        const flag = { install: [], update: ["--update"], doctor: ["--check"] }[cmd];
        node("install.mjs", [...flag, ...[sub, ...rest].filter(Boolean)]);
    } else if (cmd === "visuals" && sub === "build") {
        node("visuals/build.mjs", rest);
    } else if (cmd === "visuals" && sub === "update") {
        node("visuals/update.mjs", rest);
    } else if (cmd === "app" && sub === "page") {
        const a = args(rest);
        for (const k of ["app", "spec", "connector"]) { if (!a[k] || a[k] === true) { throw new Error(`--${k} fehlt.`); } }
        const spec = readSpec(a.spec);
        const r = await generateAppPages({ appDir: a.app, spec, connector: a.connector, model: a.model === true ? undefined : a.model, specDir: path.dirname(path.resolve(a.spec)) });
        for (const f of r.written) { console.log(`  ${f}`); }
        for (const n of r.notes ?? []) { console.log(`  Hinweis: ${n}`); }
        if (r.addOnly) { console.log(`\nBestehende App (deploy.addOnly): nur neue Dateien${r.foreign ? ", der Code der App bleibt unverändert" : ""}.`); }
        if (r.manual?.length) { console.log(`Selbst einbinden:\n  ${r.manual.join("\n  ")}`); }
        console.log(r.slicers
            ? `\nIn der App einbinden (App.tsx), ganze Spec mit Navigation und Filter-Panel:\n  import { DwgShell } from './dwg/DwgShell';\n  import { app } from './dwg/apps/${r.app}';\n  <DwgShell app={app} connection="${r.connector}" isDark={isDark} />`
            : `\nIn der App einbinden (z. B. App.tsx):\n  import { DwgPage } from './dwg/DwgPage';\n  import { page } from './dwg/pages/<seite>';\n  <DwgPage page={page} connection="${r.connector}" isDark={isDark} />\n` +
              `  oder alle Seiten mit Navigation: <DwgShell app={app} …/> aus './dwg/apps/${r.app}'`);
    } else if (cmd === "pbip") {
        pbip([sub, ...rest].filter(Boolean));
    } else if (cmd === "lint") {
        const a = args([sub, ...rest].filter(Boolean));
        if (!a.spec || a.spec === true) { throw new Error("--spec fehlt."); }
        const res = lintSpec(readSpec(a.spec));
        console.log(a.json ? JSON.stringify(res, null, 2) : formatFindings(res, path.basename(a.spec)));
        process.exit(res.counts.error || (a.strict && res.counts.warn) ? 1 : 0);
    } else if (cmd === "check") {
        process.exit(await check([sub, ...rest].filter(Boolean)));
    } else if (cmd === "mockup" && sub === "build") {
        node("mockup/build.mjs", rest);
    } else if (cmd === "mockup" && sub === "import") {
        const a = args(rest);
        for (const k of ["in", "out"]) { if (!a[k] || a[k] === true) { throw new Error(`--${k} fehlt.`); } }
        const num = v => (v == null || v === true ? undefined : Number(v));
        if (a.base === true) { throw new Error("--base braucht die Ausgangs-Spec (App-Spec, aus der `dwg mockup export` den Stand gemacht hat)."); }
        const r = importMockup({ input: a.in, output: a.out, modelDir: a.model === true ? undefined : a.model, width: num(a.width), height: num(a.height), base: a.base });
        const tiles = r.spec.pages.reduce((s, p) => s + p.tiles.length, 0);
        if (a.json) { console.log(JSON.stringify(r, null, 2)); }
        else {
            console.log(`${a.out}: ${r.spec.pages.length} Seiten, ${tiles} Kacheln, ${(r.spec.slicers ?? []).length} Slicer`);
            if (r.spec.deploy?.addOnly) { console.log("Stand aus einem bestehenden Projekt (deploy.addOnly): pbip pages, deploy und app page legen nur neue Seiten an."); }
            if (r.hints.length) { console.log(`\nHinweise (${r.hints.length}):\n  ${r.hints.join("\n  ")}`); }
            const l = lintSpec(r.spec);
            console.log(`\ndwg lint: ${l.counts.error} Fehler, ${l.counts.warn} Warnungen, ${l.counts.info} Hinweise (Details: node dwg.mjs lint --spec ${a.out})`);
            console.log(`Weiter: node dwg.mjs app page --app <Rayfin-App> --spec ${a.out} --connector <name>${a.model && a.model !== true ? ` --model "${a.model}"` : ""}`);
        }
    } else if (cmd === "mockup" && sub === "export") {
        const a = args(rest);
        if (!a.out || a.out === true) { throw new Error("--out fehlt."); }
        if (a.app === true || (!a.app && (!a.in || a.in === true))) { throw new Error("--in <app-spec.json> oder --app <Rayfin-App> fehlt."); }
        if (a.app && a.in) { throw new Error("--in und --app schließen sich aus."); }
        for (const k of ["app-name", "spec-out"]) { if (a[k] === true) { throw new Error(`--${k} braucht einen Wert.`); } }
        if (a["spec-out"] && !a.app) { throw new Error("--spec-out gibt es nur mit --app."); }
        const r = exportMockup({ input: a.in, output: a.out, modelDir: a.model === true ? undefined : a.model,
            appDir: a.app, appName: a["app-name"], specOut: a["spec-out"] });
        const tiles = r.spec.pages.reduce((s, p) => s + p.visuals.length, 0);
        if (a.out === "-") { process.stdout.write(JSON.stringify(a.json ? { state: r.state, hints: r.hints, app: r.app } : r.state) + "\n"); }
        else if (a.json) { console.log(JSON.stringify({ kind: r.kind, files: r.files, hints: r.hints, spec: r.spec }, null, 2)); }
        else {
            const what = { work: `Arbeitsdatei für MockupKitchen ${MK_VERSION}`, spec: "Export-Spec (specVersion 4)", zip: "ZIP mit mockup-spec.json und Arbeitsdatei" }[r.kind];
            console.log(`${a.out}: ${what}, ${r.spec.pages.length} Seiten, ${tiles} Kacheln, ${(r.spec.zones.filter?.slicers ?? []).length} Slicer`);
            if (r.hints.length) { console.log(`\nHinweise (${r.hints.length}):\n  ${r.hints.join("\n  ")}`); }
            if (r.kind !== "spec") { console.log("\nIn MockupKitchen: Datei › Öffnen, die Arbeitsdatei wählen."); }
            if (a.app) {
                console.log(`Gelesen: App „${r.app}“ aus ${a.app} (von dwg app page gebaut)${a["spec-out"] ? `, App-Spec in ${a["spec-out"]}` : ""}.`);
                console.log(`Zurück: node dwg.mjs mockup import --in <MockupKitchen-Export> --out <app-spec.json>${a["spec-out"] ? ` --base ${a["spec-out"]}` : ""}`);
            } else { console.log(`Zurück: node dwg.mjs mockup import --in <MockupKitchen-Export> --out <app-spec.json> --base ${a.in}`); }
        }
    } else if (cmd === "mockup" && (sub === "pull" || sub === "push")) {
        const a = args(rest);
        const one = k => (a[k] == null || a[k] === true ? undefined : a[k]);
        const sel = { port: one("port"), spec: one("spec") };
        if (sub === "pull") {
            const r = await mockupPull(sel);
            const text = JSON.stringify(r.appSpec, null, 2) + "\n";
            if (a.json) { console.log(JSON.stringify({ rev: r.rev, file: r.file, hints: r.hints, moved: r.moved, appSpec: r.appSpec }, null, 2)); }
            else if (one("out")) {
                fs.writeFileSync(one("out"), text);
                console.log(`${one("out")}: rev ${r.rev}, ${r.appSpec.pages.length} Seiten, ${r.appSpec.pages.reduce((n, p) => n + p.tiles.length, 0)} Kacheln (Sitzung ${r.session.port}, ${shownPath(r.session.spec)})`);
                if (r.hints.length) { console.log(`Hinweise (${r.hints.length}):\n  ${r.hints.join("\n  ")}`); }
            } else { process.stdout.write(text); }
        } else {
            if (!one("in")) { throw new Error("--in fehlt (App-Spec, die in die offene Seite soll)."); }
            const r = await mockupPush({ ...sel, appSpec: readSpec(one("in")), ifRev: one("if-rev") });
            console.log(`${one("in")} in die offene Seite geschoben: rev ${r.rev} (Sitzung ${r.session.port}).`);
            if (r.hints?.length) { console.log(`${r.hints.length} Hinweise der Übersetzung in MockupKitchen, wie beim Öffnen (--base holt das zurück).`); }
        }
    } else if (cmd === "mockup" && sub === "open") {
        process.exit(await mockupOpen(rest));
    } else if (cmd === "fabric" && sub === "status") {
        // Bereit zum Binden? fab da und angemeldet (nur lesend, JSON für MockupKitchen)
        const m = await import("./fabric/status.mjs");
        process.exit(await m.main(args(rest)));
    } else if (cmd === "fabric" && sub === "list") {
        // Workspaces bzw. Berichte eines Workspace (nur lesend), für die Auswahl vor fabric pull
        const m = await import("./fabric/list.mjs");
        process.exit(await m.main(args(rest)));
    } else if (cmd === "fabric" && sub === "pull") {
        // Bericht und Modell aus dem Workspace als PBIP-Ordner (nur lesend, Anmeldung der Fabric CLI)
        const m = await import("./fabric/pull.mjs");
        process.exit(await m.main(args(rest)));
    } else if (cmd === "fabric" && (sub === "serve" || sub === "check")) {
        // serve: MCP-Server über stdio (stdout gehört dem Protokoll), check: Anmeldung der Fabric CLI prüfen
        const m = await import("./fabric/serve.mjs");
        if (sub === "serve") { await m.main(rest); process.exit(0); }
        process.exit(await m.check());
    } else if (cmd === "mcp") {
        // stdout gehört dem Protokoll; läuft, bis der Client stdin schließt
        const { main } = await import("./mcp/server.mjs");
        await main([sub, ...rest].filter(Boolean));
        process.exit(0);
    } else if (cmd === "deploy") {
        const { main: deploy } = await import("./deploy/lib/deploy.mjs");
        process.exit(await deploy(args([sub, ...rest].filter(Boolean))));
    } else if (cmd === "templates") {
        const a = args([sub, ...rest].filter(Boolean));
        const cat = loadCatalog();
        const lang = a.lang === "en" ? "en" : "de";
        if (a._[0]) {
            const t = findTemplate(cat, a._[0]);
            console.log(a.json ? JSON.stringify(t, null, 2) : formatTemplate(t, lang));
        } else {
            const visual = a.visual && a.visual !== true ? String(a.visual) : null;
            if (visual && !VISUALS.includes(visual)) { throw new Error(`--visual „${visual}“ gibt es nicht. Gültig: ${VISUALS.join(", ")}.`); }
            console.log(a.json ? JSON.stringify(visual ? { ...cat, templates: cat.templates.filter(t => t.visual === visual) } : cat, null, 2)
                : formatList(cat, lang, visual));
        }
    } else if (cmd === "tile" && sub === "add") {
        const a = args(rest);
        for (const k of ["spec", "template"]) { if (!a[k] || a[k] === true) { throw new Error(`--${k} fehlt.`); } }
        const template = findTemplate(loadCatalog(), a.template);
        const val = k => (a[k] == null || a[k] === true ? undefined : a[k]);
        const given = Object.fromEntries(Object.entries(a).filter(([k, v]) => !TILE_OPTS.has(k) && v !== true));
        const r = addTile({ specPath: a.spec, pageRef: val("page"), newPage: val("new-page"), group: val("group"), description: val("description"), template,
            modelDir: val("model"), given, measure: val("measure"), id: val("id"), rect: val("rect"), title: val("title"), dryRun: !!a["dry-run"] });
        console.log(a.json ? JSON.stringify({ written: r.written, tile: r.tile, rows: r.rows, problems: r.problems, warnings: r.warnings, stem: r.stem }, null, 2)
            : formatResult(r, template, a.spec));
        if (r.problems.length) { process.exit(1); }
    } else if (cmd === "scale" && sub === "snapshot") {
        const a = args(rest);
        const one = k => {
            if (a[k] == null) { return undefined; }
            if (a[k] === true || Array.isArray(a[k])) { throw new Error(`--${k} braucht genau einen Wert.`); }
            return a[k];
        };
        const specFile = one("spec");
        if (!specFile) { throw new Error("--spec fehlt."); }
        const r = await snapshot({
            specFile, reportDir: one("report") ?? null, modelDir: one("model") ?? SNAPSHOT_DEFAULTS.model,
            templateDir: one("template") ?? SNAPSHOT_DEFAULTS.template, dataFile: one("data") ?? SNAPSHOT_DEFAULTS.data,
            out: one("out"), log: a.json ? () => {} : console.log,
        });
        if (a.json) { console.log(JSON.stringify(r, null, 2)); }
        if (a.strict && r.findings.length) { process.exit(1); }
    } else if (cmd === "sandbox") {
        const { main } = await import("./sandbox/cli.mjs");
        process.exit(await main([sub, ...rest].filter(Boolean)));
    } else if (cmd === "model") {
        const { main } = await import("./model/cli.mjs");
        process.exit(await main([sub, ...rest].filter(Boolean)));
    } else if (cmd === "validate") {
        node("pbip/test/validate.mjs", [sub, ...rest].filter(Boolean));
    } else {
        console.log(HELP);
        if (cmd) { process.exit(1); }
    }
} catch (e) {
    console.error(`Fehler: ${e.message}`);
    process.exit(1);
}
