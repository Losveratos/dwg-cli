#!/usr/bin/env node
// dwg pbip: dieselbe App-Spec, aus der @visuals eine Fabric App rendert, als Power-BI-Bericht (PBIP/PBIR).
//
// Einstieg normalerweise über `node dwg.mjs pbip …`, direkt geht auch:
//   node pbip/dwg-pbip.mjs new      --out "dwg Spike.Report" --name "dwg Spike" --model "<X>.SemanticModel" --template "<Y>.Report"
//   node pbip/dwg-pbip.mjs register --report "dwg Spike.Report" --pbiviz <datei.pbiviz> [--pbiviz …]
//   node pbip/dwg-pbip.mjs plan     … wie pages, schreibt nichts [--json]
//   node pbip/dwg-pbip.mjs pages    --report "dwg Spike.Report" --spec specs/spike.json [--scale <spec>.scale.json | --no-scale] [--prune | --add-only]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readSpec } from "../templates/lib/readspec.mjs";
import { newReport, registerVisual, addPages, modelDirOf } from "./lib/report.mjs";
import { readScaleFile, scaleFileOf } from "./lib/scale.mjs";
import { isNotationSpec } from "../notation/lib/source.mjs";

function args(argv) {
    const out = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith("--")) { out._.push(a); continue; }
        const key = a.slice(2);
        const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
        out[key] = key in out ? [].concat(out[key], val) : val;
    }
    return out;
}

const need = (a, k) => {
    if (!a[k] || a[k] === true) { throw new Error(`--${k} fehlt.`); }
    return a[k];
};

const HELP = `dwg pbip · App-Spec → Power-BI-Projekt (PBIR)

  new       --out <X.Report> --name <Anzeigename> --model <Y.SemanticModel> --template <Z.Report>
  register  --report <X.Report> --pbiviz <datei.pbiviz> [--pbiviz …]
  pages     --report <X.Report> --spec <app-spec.json> [--scale <datei> | --no-scale] [--prune | --add-only]
            [--register]
            Liegt <spec>.scale.json neben der Spec (dwg scale snapshot), bekommt jede Kachel einer Skalengruppe ein
            Bericht-Measure für die Rolle scaleMax (und scaleVarMax), nur bei Specs mit Notation.
            Seiten werden erst geschrieben, wenn alle gebaut sind: ein Abbruch lässt den Bericht unverändert.
            Am Ende stehen die Seiten, die im Bericht sind, aber nicht in der Spec („Nicht in der Spec“).
            --prune entfernt davon die Seiten, die dwg aus dieser Spec angelegt hat (Annotation dwg.spec in
            page.json); von Hand gebaute Seiten bleiben immer
            --add-only legt nur neue Seiten an (für gerahmte Seiten aus MockupKitchen, Einstieg „Bestehendes
            Projekt“; gilt auch ohne Flag, wenn die Spec deploy.addOnly trägt). Ersetzt werden nur Seiten, die dwg
            aus dieser Spec angelegt hat (zweiter Deploy); trägt eine Seite der Spec den Namen einer fremden Seite,
            bricht der Lauf ab, bevor etwas geschrieben ist. Theme und Berichtseinstellungen bleiben
            --register trägt Custom Visuals der Spec, die im Bericht fehlen, aus visuals/pbiviz gleich mit ein
  plan      --report <X.Report> --spec <app-spec.json> [wie pages] [--json]
            dasselbe wie pages, schreibt aber nichts: neue und ersetzte Seiten, einzutragende Visuals, Hinweise und
            der Grund, falls es nicht geht. Exit 0 = geht, 1 = geht nicht
`;

/** Seite im Bericht, die nicht in der Spec steht, mit dem, was --prune mit ihr täte */
const staleLabel = spec => p => {
    const name = `„${p.name ?? p.id}“`;
    if (!p.dwg) { return `${name} (ohne dwg-Kennung, bleibt)`; }
    if (p.spec !== (typeof spec.name === "string" ? spec.name : "")) { return `${name} (aus der Spec „${p.spec}“, bleibt)`; }
    return `${name} (von dwg, --prune entfernt sie)`;
};

/** pages und plan: gleiche Angaben, gleicher Aufbau; dryRun schreibt nichts */
function runPages(a, dryRun) {
    const specFile = need(a, "spec");
    const spec = readSpec(specFile);
    if (a.scale === true) { throw new Error("--scale braucht eine Datei."); }
    for (const k of ["prune", "add-only", "register"]) { if (a[k] != null && a[k] !== true) { throw new Error(`--${k} hat keinen Wert („${a[k]}“).`); } }
    const auto = scaleFileOf(specFile);
    const scaleFile = a["no-scale"] ? null : a.scale ?? (isNotationSpec(spec) && fs.existsSync(auto) ? auto : null);
    const scale = scaleFile ? readScaleFile(scaleFile) : null;
    const result = addPages(need(a, "report"), spec, { scale, prune: Boolean(a.prune), addOnly: Boolean(a["add-only"]), register: Boolean(a.register),
        specDir: path.dirname(path.resolve(specFile)), dryRun });
    return { spec, scale, scaleFile, result };
}

/** dwg pbip plan: was pages täte, ohne zu schreiben (--json für MockupKitchen) */
function planPages(a) {
    const report = path.resolve(need(a, "report"));
    let plan;
    try {
        const { result: r } = runPages(a, true);
        plan = { ok: true, report, problems: [], pages: r.created.map(p => ({ name: p.name, tiles: p.tiles, state: r.replaced.includes(p.id) ? "replace" : "new" })),
            removed: r.pruned.map(p => p.name), keeps: r.stale.map(p => p.name ?? p.id), registers: r.registered, warnings: r.warnings, addOnly: Boolean(r.addOnly) };
    } catch (e) {
        plan = { ok: false, report, problems: [e.message], pages: [], removed: [], keeps: [], registers: [], warnings: [], addOnly: Boolean(a["add-only"]) };
    }
    if (a.json) { console.log(JSON.stringify(plan, null, 2)); } else {
        console.log(`Plan für ${report} (nichts geschrieben)`);
        for (const p of plan.pages) { console.log(`Seite „${p.name}“: ${p.tiles} Kacheln, ${p.state === "new" ? "neu" : "ersetzt die vorhandene"}`); }
        for (const n of plan.removed) { console.log(`Entfernt (--prune): „${n}“`); }
        if (plan.keeps.length) { console.log(`Bleibt unverändert: ${plan.keeps.map(n => `„${n}“`).join(", ")}`); }
        for (const v of plan.registers) { console.log(`Visual wird eingetragen: ${v.displayName} ${v.version}`); }
        for (const w of plan.warnings) { console.log(`Hinweis: ${w}`); }
        for (const p of plan.problems) { console.error(`Problem: ${p}`); }
    }
    if (!plan.ok) { process.exitCode = 1; }
}

export function main(argv) {
    const a = args(argv);
    const cmd = a._[0];
    if (cmd === "new") {
        const out = newReport({ out: need(a, "out"), name: need(a, "name"), modelDir: need(a, "model"), template: need(a, "template") });
        console.log(`Report angelegt: ${out} → Modell ${path.relative(process.cwd(), modelDirOf(out))}`);
    } else if (cmd === "register") {
        for (const f of [].concat(need(a, "pbiviz"))) {
            const r = registerVisual(need(a, "report"), f);
            console.log(`${r.replaced ? "aktualisiert" : "eingetragen"}: ${r.displayName} ${r.version} (${r.guid})`);
        }
    } else if (cmd === "plan") {
        planPages(a);
    } else if (cmd === "pages") {
        const { spec, scale, scaleFile, result } = runPages(a, false);
        const { created, warnings, scaleMeasures, stale, pruned, images, theme, addOnly, replaced, registered } = result;
        for (const v of registered) { console.log(`Visual eingetragen: ${v.displayName} ${v.version}`); }
        if (addOnly) { console.log(`Nur neue Seiten (${addOnly}): vorhandene Seiten und Theme bleiben unverändert.`); }
        for (const p of created) { console.log(`Seite „${p.name}“: ${p.tiles} Kacheln (${p.id})${addOnly && replaced.includes(p.id) ? ", ersetzt (von dwg aus dieser Spec)" : ""}`); }
        if (images.length) { console.log(`Bilder: ${images.join(", ")} (StaticResources/RegisteredResources)`); }
        if (theme) { console.log(`Theme: ${theme} (Farben aus design: Akzent, Paletten, Schrift; Grundlage das eigene Theme des Berichts)`); }
        if (scale) { console.log(`Skala: ${scaleMeasures} Bericht-Measures aus ${path.basename(scaleFile)} (Stand ${scale.stand})`); }
        for (const w of warnings) { console.log(`Hinweis: ${w}`); }
        if (pruned.length) { console.log(`Entfernt (--prune): ${pruned.map(p => `„${p.name}“`).join(", ")}`); }
        if (stale.length) { console.log(`Nicht in der Spec: ${stale.map(staleLabel(spec)).join(", ")}`); }
    } else {
        console.log(HELP);
        if (cmd) { throw new Error(`Unbekannter Befehl: ${cmd}`); }
    }
}

export { args };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { main(process.argv.slice(2)); } catch (e) { console.error(`Fehler: ${e.message}`); process.exit(1); }
}
