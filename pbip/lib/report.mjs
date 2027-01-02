// Arbeitet auf einem *.Report-Ordner (PBIP/PBIR): Report anlegen, Custom Visuals aus
// .pbiviz eintragen, Seiten aus einer App-Spec erzeugen.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "./zip.mjs";
import { readModel, resolveField, parseRef } from "./tmdl.mjs";
import { SCHEMA, newName, objects, queryState, fieldExpr, categoricalFilter, visualContainer, pageJson, textbox, slicerVisual, shape, tileFrame, drillthroughPage, backButton } from "./pbir.mjs";
import { drillFieldsOf } from "../../app/lib/drill.mjs";
import { resolveDesign, resolveColors } from "../../app/lib/design.mjs";
import { isNativeVisual } from "../../app/lib/native.mjs";
import { nativeVisual, varianceObjects, writeResources } from "./native.mjs";
import { checkSpec, checkValues, slug, isShellSpec, layoutOf, addOnlyOf } from "../../app/lib/app.mjs";
import { slicerStack } from "../../layout/pixelgrid.mjs";
import { isNotationSpec } from "../../notation/lib/source.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { scaleBindings, writeExtensions } from "./scale.mjs";

/** Kurzname in der App-Spec → Präfix der Visual-GUID */
export const VISUAL_KINDS = { chartkitchen: "chartKitchenByDatenWG", pnl: "pnlByDatenWG" };

/** Annotation in page.json: Seite von dwg pbip pages, Wert = Name der Spec (für --prune) */
export const PAGE_MARK = "dwg.spec";

const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const writeJson = (f, data) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(data, null, 2) + "\n");
};
const reportJsonPath = dir => path.join(dir, "definition", "report.json");

/** Bericht muss ein PBIR-Ordner sein (definition.pbir vorhanden) */
function needReport(dir) {
    if (!fs.existsSync(path.join(dir, "definition.pbir"))) { throw new Error(`Bericht ${dir} nicht gefunden (definition.pbir fehlt).`); }
}

/** Pfad zum Semantikmodell aus definition.pbir (byPath) */
export function modelDirOf(reportDir) {
    needReport(reportDir);
    const pbir = readJson(path.join(reportDir, "definition.pbir"));
    const rel = pbir.datasetReference?.byPath?.path;
    if (!rel) { throw new Error("definition.pbir verweist nicht per byPath auf ein Modell (byConnection wird nicht unterstützt)."); }
    return path.resolve(reportDir, rel);
}

/**
 * Neuer, leerer Report neben einem Modell. Theme, Basis-Theme und Einstellungen kommen aus
 * einem bestehenden Report (template), damit das Ergebnis wie die anderen Berichte aussieht.
 */
export function newReport({ out, name, modelDir, template }) {
    if (fs.existsSync(out)) { throw new Error(`${out} gibt es schon.`); }
    if (!fs.existsSync(path.join(modelDir, "definition"))) { throw new Error(`Modellordner ${modelDir} nicht gefunden (definition fehlt, erwartet wird ein TMDL-Modell).`); }
    if (!fs.existsSync(reportJsonPath(template))) { throw new Error(`Vorlagenbericht ${template} nicht gefunden (definition/report.json fehlt).`); }
    const tpl = readJson(reportJsonPath(template));
    writeJson(path.join(out, ".platform"), {
        $schema: "https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json",
        metadata: { type: "Report", displayName: name },
        config: { version: "2.0", logicalId: crypto.randomUUID() },
    });
    writeJson(path.join(out, "definition.pbir"), {
        $schema: "https://developer.microsoft.com/json-schemas/fabric/item/report/definitionProperties/2.0.0/schema.json",
        version: "4.0",
        datasetReference: { byPath: { path: path.relative(out, modelDir).split(path.sep).join("/") } },
    });
    writeJson(path.join(out, "definition", "version.json"), readJson(path.join(template, "definition", "version.json")));
    // Theme-Dateien übernehmen (nur die, auf die themeCollection zeigt)
    const keep = [tpl.themeCollection?.baseTheme?.name, tpl.themeCollection?.customTheme?.name].filter(Boolean);
    const packages = [];
    for (const pkg of tpl.resourcePackages ?? []) {
        if (pkg.type !== "SharedResources" && pkg.type !== "RegisteredResources") { continue; }
        const items = pkg.items.filter(i => keep.some(k => i.name === k || i.name === `${k}.json` || i.path.endsWith(`${k}.json`)));
        if (!items.length) { continue; }
        for (const i of items) {
            const src = path.join(template, "StaticResources", pkg.name, i.path);
            const dst = path.join(out, "StaticResources", pkg.name, i.path);
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(src, dst);
        }
        packages.push({ ...pkg, items });
    }
    const report = { $schema: tpl.$schema, themeCollection: tpl.themeCollection, resourcePackages: packages };
    for (const k of ["objects", "settings", "slowDataSourceSettings"]) { if (tpl[k]) { report[k] = tpl[k]; } }
    writeJson(reportJsonPath(out), report);
    writeJson(path.join(out, "definition", "pages", "pages.json"), { $schema: SCHEMA.pages, pageOrder: [] });
    return out;
}

/** Inhalt einer .pbiviz: Dateien, Name der Paketdatei und deren JSON (visual, capabilities, content) */
function readPbiviz(pbivizFile) {
    if (!fs.existsSync(pbivizFile)) { throw new Error(`Datei ${pbivizFile} nicht gefunden.`); }
    const files = readZip(fs.readFileSync(pbivizFile));
    const pkgName = Object.keys(files).find(f => /^resources\/.+\.pbiviz\.json$/.test(f));
    if (!files["package.json"] || !pkgName) { throw new Error(`${pbivizFile} ist keine gültige .pbiviz (package.json oder resources/*.pbiviz.json fehlt).`); }
    return { files, pkgName, meta: JSON.parse(files[pkgName].toString("utf8")) };
}

/** Mitgelieferte .pbiviz (ChartKitchen, P&L) */
const PBIVIZ_DIR = fileURLToPath(new URL("../../visuals/pbiviz/", import.meta.url));

/**
 * Custom Visuals, die die Spec braucht und die im Bericht nicht eingetragen sind, mit der mitgelieferten .pbiviz:
 * [{ visual, file, guid, displayName, version, meta }]. Liegt keine bei, fehlt file (addPages meldet das wie bisher).
 */
export function missingVisuals(reportDir, spec) {
    const have = Object.keys(registeredVisuals(reportDir));
    const used = new Set((spec.pages ?? []).flatMap(p => (p.tiles ?? []).map(t => t.visual)));
    const files = fs.existsSync(PBIVIZ_DIR) ? fs.readdirSync(PBIVIZ_DIR).filter(f => f.endsWith(".pbiviz")).sort() : [];
    return [...used].filter(v => VISUAL_KINDS[v] && !have.some(g => g.startsWith(VISUAL_KINDS[v]))).map(visual => {
        const f = files.filter(x => x.startsWith(VISUAL_KINDS[visual])).pop();
        if (!f) { return { visual }; }
        const file = path.join(PBIVIZ_DIR, f), { meta } = readPbiviz(file);
        return { visual, file, guid: meta.visual.guid, displayName: meta.visual.displayName, version: meta.visual.version, meta };
    });
}

/** Trägt ein Custom Visual aus einer .pbiviz in den Report ein (ersetzt eine ältere Version). */
export function registerVisual(reportDir, pbivizFile) {
    needReport(reportDir);
    const { files, pkgName, meta } = readPbiviz(pbivizFile);
    const guid = meta.visual.guid;
    const target = path.join(reportDir, "CustomVisuals", guid);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(path.join(target, "resources"), { recursive: true });
    fs.writeFileSync(path.join(target, "package.json"), files["package.json"]);
    fs.writeFileSync(path.join(target, "resources", `${guid}.pbiviz.json`), files[pkgName]);

    const rj = readJson(reportJsonPath(reportDir));
    const before = (rj.resourcePackages ?? []).find(p => p.name === guid);
    rj.resourcePackages = (rj.resourcePackages ?? []).filter(p => p.name !== guid);
    rj.resourcePackages.push({
        name: guid,
        type: "CustomVisual",
        items: [{ name: `${guid}.pbiviz.json`, path: `${guid}.pbiviz.json`, type: "CustomVisualMetadata" }],
    });
    writeJson(reportJsonPath(reportDir), rj);
    return { guid, version: meta.visual.version, displayName: meta.visual.displayName, replaced: Boolean(before) };
}

/** Seitenname mit Template-Kennung („C03 Säulen im Zeitverlauf“), wie pageLabel() in der App */
export function pageLabel(page) {
    const t = page.template?.trim();
    return t && !page.name.trim().toLowerCase().startsWith(t.toLowerCase()) ? `${t} ${page.name}` : page.name;
}

/**
 * Rahmen einer Seite nach dem Pixelraster (layout/pixelgrid.mjs, wie die App): im Kopf ein Textfeld mit Kennung + Name, Gruppe
 * und Erklärtext, im Filter-Panel links die Slicer der Spec (Sync-Gruppe je Spalte, Auswahl gilt auf allen Seiten,
 * leere Werte ausgeblendet), in der Fußleiste der Fußtext der Spec. Kacheln liegen im Inhaltsbereich.
 */
function frameVisuals(spec, page, model, zFrom) {
    const out = [];
    const L = layoutOf(spec, page);
    const { header, footer } = L;
    const stack = slicerStack(L, (spec.slicers ?? []).length);
    const add = json => out.push({ name: json.name, json });
    // Zonentöne (App-Spec design, wie MockupKitchen): Bänder als Formen hinter allem (z unter den Kacheln ab 1000),
    // Kanten als 1-px-Flächen, Kopfband-Schatten per dropShadow; ohne design keine Bänder und die festen Farben
    const d = resolveDesign(spec.design);
    if (d) {
        let n = 0;
        const band = (rect, fill, shadow) => { n++; add(shape({ name: newName(), rect: rect.map(Math.round), z: n, tabOrder: zFrom + 950 + n, fill, shadow })); };
        if (header) {
            band([header.x, header.y, header.w, header.h], d.header.bg, d.header.rule === "shadow" ? "#0F1E2E" : null);
            if (d.header.rule === "line") { band([header.x, header.y + header.h - 1, header.w, 1], d.line); }
        }
        if (L.filter) {
            const f = L.filter, left = f.x <= (L.content?.x ?? 0);
            band([f.x, f.y, f.w, f.h], d.filter.bg);
            band([left ? f.x + f.w - 1 : f.x, f.y, 1, f.h], d.line);
        }
        if (footer) {
            band([footer.x, footer.y, footer.w, footer.h], d.footer.bg);
            band([footer.x, footer.y, footer.w, 1], d.line);
        }
    }
    const ink = { title: d?.header.ink ?? "#1F2328", group: d?.header.accent ?? resolveColors(spec.design)?.accent?.base ?? "#A84A22", muted: d?.header.muted ?? "#5F6368", footer: d?.footer.ink ?? "#5F6368" };
    const title = [{ text: pageLabel(page), size: 14, color: ink.title, bold: true }];
    if (page.group) { title.push({ text: `   ${page.group}`, size: 9, color: ink.group, bold: true }); }
    const paragraphs = [{ runs: title }];
    if (page.description) { paragraphs.push({ text: page.description, size: 10, color: ink.muted }); }
    add(textbox({ name: newName(), rect: [L.m0, header.y, header.w - 2 * L.m0, header.h], z: zFrom, tabOrder: zFrom, paragraphs }));
    // Handy-Format (resolution phone): kein Filter-Panel auf der Seite, die App zeigt die Slicer im Burger-Menü; im
    // Bericht lägen sie über den Kacheln, daher keine Slicer (Hinweis in addPages)
    (L.filter ? spec.slicers ?? [] : []).forEach((s, i) => {
        const col = resolveField(model, s.column, "Grouping");
        const z = zFrom + (i + 1) * 1000;
        add(slicerVisual({
            name: newName(), rect: stack[i], z, tabOrder: z, col, label: s.label, values: s.default ?? [],
            multi: Boolean(s.multi), hideEmpty: !s.showEmpty, syncGroup: `dwg-${slug(`${col.table} ${col.name}`)}`,
            ...(d ? { colors: { head: d.filter.ink, ink: d.filter.slicerInk, bg: d.filter.slicerBg, line: d.filter.slicerLine } } : {}),
        }));
    });
    if (spec.footer) {
        const z = zFrom + 900;
        add(textbox({ name: newName(), rect: [L.m0, footer.y, footer.w - 2 * L.m0, footer.h], z, tabOrder: z,
            paragraphs: [{ text: spec.footer, size: 8, color: ink.footer }] }));
    }
    return out;
}

/** Wert der Kennung dwg.spec für eine Spec (Name der Spec) */
const specMarkOf = spec => (typeof spec.name === "string" ? spec.name : "");

/** Vorhandene Seiten eines Berichts: Anzeigename und dwg-Kennung (Annotation dwg.spec in page.json, Wert = Name der Spec) */
function existingPages(pagesDir, pageOrder) {
    return (pageOrder ?? []).map(id => {
        const pj = path.join(pagesDir, id, "page.json");
        const json = fs.existsSync(pj) ? readJson(pj) : null;
        const mark = Array.isArray(json?.annotations) ? json.annotations.find(a => a?.name === PAGE_MARK) : null;
        return { id, name: json?.displayName ?? null, dwg: Boolean(mark), spec: mark?.value ?? null };
    });
}

/**
 * Für --add-only: Seiten im Bericht mit dem Namen einer Seite der Spec, die dwg nicht aus dieser Spec angelegt hat.
 * Eigene Seiten (Kennung dwg.spec mit dem Namen dieser Spec, z. B. aus dem ersten Deploy gerahmter Seiten) darf dwg
 * ersetzen; fremde nie. Ergebnis: [{ name, spec }] (spec: Name der Spec einer dwg-Seite aus einer anderen Spec, sonst null).
 */
function conflictsOf(existing, spec) {
    const labels = new Set((spec.pages ?? []).map(pageLabel));
    const mark = specMarkOf(spec);
    return existing.filter(e => e.name && labels.has(e.name) && !(e.dwg && e.spec === mark)).map(e => ({ name: e.name, spec: e.dwg ? e.spec : null }));
}
/** Meldung für Seiten aus conflictsOf, ohne Rat zum Ersetzen */
export function conflictText(clash) {
    const list = names => names.map(n => `„${n}“`).join(", ");
    const foreign = clash.filter(c => c.spec == null).map(c => c.name);
    const other = clash.filter(c => c.spec != null);
    const parts = [];
    if (foreign.length) { parts.push(`${foreign.length === 1 ? `Seite ${list(foreign)} gibt` : `Seiten ${list(foreign)} gibt`} es im Bericht schon und ${foreign.length === 1 ? "stammt" : "stammen"} nicht von dwg.`); }
    for (const c of other) { parts.push(`Seite „${c.name}“ gibt es im Bericht schon, dwg hat sie aus einer anderen Spec angelegt („${c.spec}“).`); }
    return `${parts.join(" ")} Andere Seitennamen wählen.`;
}
/** Dasselbe für einen Report-Ordner, ohne etwas zu bauen (deploy --plan) */
export function pageConflicts(reportDir, spec) {
    const pagesDir = path.join(reportDir, "definition", "pages");
    const pj = path.join(pagesDir, "pages.json");
    if (!fs.existsSync(pj)) { return []; }
    return conflictsOf(existingPages(pagesDir, readJson(pj).pageOrder), spec);
}

/** Datenrollen eines eingetragenen Visuals (aus seiner pbiviz.json) */
export function registeredVisuals(reportDir) {
    const dir = path.join(reportDir, "CustomVisuals");
    const out = {};
    if (!fs.existsSync(dir)) { return out; }
    for (const guid of fs.readdirSync(dir)) {
        const f = path.join(dir, guid, "resources", `${guid}.pbiviz.json`);
        if (!fs.existsSync(f)) { continue; }
        out[guid] = visualCaps(readJson(f));
    }
    return out;
}
const visualCaps = meta => ({
    version: meta.visual.version,
    roles: Object.fromEntries(meta.capabilities.dataRoles.map(r => [r.name, r.kind])),
    max: Object.fromEntries(Object.entries(meta.capabilities.dataViewMappings?.[0]?.conditions?.[0] ?? {}).map(([r, c]) => [r, c.max])),
    objects: Object.fromEntries(Object.entries(meta.capabilities.objects ?? {}).map(([o, d]) => [o, Object.keys(d.properties ?? {})])),
    drill: meta.capabilities.drilldown?.roles ?? [],
});

/**
 * Slicer-Startwerte, Seiten- und Kachelfilter gegen den Datentyp ihrer Spalte prüfen (Spalten, die fehlen, meldet
 * resolveField später mit eigener Meldung). Ein Wert vom falschen Typ träfe in Power BI still nichts.
 */
export function valueProblems(spec, model) {
    const problems = [];
    // dieselbe Prüfung wie dwg check und dwg app page (checkValues), fehlende Spalten zählen hier nicht
    const check = (where, column, values) => {
        problems.push(...checkValues(where, model, column, values).filter(p => p.code === "VALUE_TYPE").map(p => p.text));
    };
    for (const s of spec.slicers ?? []) { check(`Slicer „${s.label}“, default`, s.column, s.default); }
    for (const page of spec.pages ?? []) {
        for (const f of page.filters ?? []) { check(`Seite „${page.name}“, Filter`, f.column, f.values); }
        for (const t of page.tiles ?? []) {
            for (const f of t.filters ?? []) { check(`Seite „${page.name}“, Kachel ${t.id}, Filter`, f.column, f.values); }
        }
    }
    return problems;
}

/**
 * Erzeugt Seiten aus einer App-Spec. Eine Seite mit gleichem Anzeigenamen wird ersetzt,
 * damit der Lauf wiederholbar ist. Gibt Hinweise (warnings) zurück.
 * `scale`: gelesene Begleitdatei `<spec>.scale.json` (Skalen-Snapshot, pbip/lib/scale.mjs): je Gruppe Bericht-Measures
 * in definition/reportExtensions.json, gebunden an die Rollen scaleMax und scaleVarMax, dazu feste Objekte aus dem
 * Snapshot (fixedMin). Ohne `scale` entstehen keine Bericht-Measures; alte der Skala auf den neu erzeugten Seiten
 * fallen weg.
 * Jede erzeugte Seite trägt in page.json die Annotation `dwg.spec` (Wert: Name der Spec). Seiten im Bericht, die nicht
 * in der Spec stehen, kommen als `stale` zurück; mit `prune` entfernt dwg davon nur die mit eigener Kennung aus
 * derselben Spec, von Hand gebaute Seiten bleiben immer. Gebaut wird erst im Speicher, geschrieben danach: ein Abbruch
 * lässt den Bericht unverändert.
 * `addOnly` (--add-only oder deploy.addOnly in der Spec, ab dem Einstieg „Bestehendes Projekt“ in MockupKitchen): nur
 * neue Seiten. Eine vorhandene Seite ersetzt dwg nur, wenn es sie selbst aus dieser Spec angelegt hat (zweiter Deploy
 * gerahmter Seiten); trägt eine Seite der Spec den Namen einer fremden Seite, bricht der Lauf vor dem Schreiben ab.
 * report.json, Theme und Bericht-Measures bleiben unverändert (nur neue Bilder kommen als Ressource dazu); die Farben
 * der Spec stehen in den Objekten der neuen Visuals.
 * `register`: fehlende Custom Visuals der Spec aus visuals/pbiviz mit eintragen (erst beim Schreiben; registered in der Rückgabe).
 * `dryRun`: alles bauen und prüfen, aber nichts schreiben (dwg pbip plan).
 */
export function addPages(reportDir, spec, { scale = null, prune = false, specDir = process.cwd(), addOnly = false, register = false, dryRun = false } = {}) {
    needReport(reportDir);
    checkSpec(spec);
    const addOnlySource = addOnly ? "--add-only" : addOnlyOf(spec) ? "Spec (deploy.addOnly)" : null;
    addOnly = Boolean(addOnlySource);
    const model = readModel(modelDirOf(reportDir));
    // Notation (docs/notation.md, 2.5): dieselben objects wie in der App; das App-Feld scale ignoriert der Bericht
    if (isNotationSpec(spec)) { spec = applyNotation(spec, loadCatalog(), model).spec; }
    const typeProblems = valueProblems(spec, model);
    if (typeProblems.length) { throw new Error(`Werte passen nicht zum Datentyp der Spalte:\n  ${typeProblems.join("\n  ")}`); }
    const visuals = registeredVisuals(reportDir);
    const toRegister = register ? missingVisuals(reportDir, spec).filter(v => v.file) : [];
    for (const v of toRegister) { visuals[v.guid] = visualCaps(v.meta); }
    const registered = toRegister.map(({ displayName, version, guid }) => ({ displayName, version, guid }));
    const warnings = [];
    // Skala je Einheit (2.5b): Bericht-Measures aus der Begleitdatei, nur für Specs mit Notation (sonst keine Gruppen)
    const capsOf = visual => visuals[Object.keys(visuals).find(g => g.startsWith(VISUAL_KINDS[visual] ?? "\u0000"))]?.roles ?? {};
    let scaled = null;
    if (scale && !isNotationSpec(spec)) {
        warnings.push("Skala: Spec ohne Notation (specVersion 2 oder notation-Block), Begleitdatei nicht verwendet.");
    } else if (scale) {
        const drillOf = visual => visuals[Object.keys(visuals).find(g => g.startsWith(VISUAL_KINDS[visual] ?? "\u0000"))]?.drill ?? [];
        scaled = scaleBindings(spec, model, scale, { labelOf: pageLabel, kinds: capsOf, drill: drillOf });
        warnings.push(...scaled.warnings);
    }
    const slicers = spec.slicers ?? [];
    if (spec.resolution === "phone") {
        warnings.push(`Handy-Format: Seiten 1080 × 1920 wie in der App; ${slicers.length ? "Slicer (in der App im Burger-Menü) legt dwg im Bericht nicht an, Startauswahl dort als Seiten- oder Berichtsfilter setzen. " : ""}Tab-Leiste, gespeicherte Filter, Ansichten-Schalter und Visual-Wechsel gibt es nur in der App; Ansichten sind im Bericht eigene Seiten.`);
    } else if ((spec.savedFilters ?? []).length || spec.navigation === "tabs" || spec.pages.some(pg => pg.tiles.some(t => t.alternatives?.length))) {
        warnings.push("Gespeicherte Filter, Tab-Leiste und Visual-Wechsel gibt es nur in der App (in Power BI über Lesezeichen von Hand).");
    }
    // Drill-through: Power BI bietet die Zielseite im Kontextmenü (Rechtsklick) jedes Visuals mit dem Feld an; tiles[].link
    // braucht der Bericht dafür nicht. ChartKitchen und P&L rufen dazu showContextMenu mit der Auswahl des Datenpunkts auf.
    const drillPages = spec.pages.filter(pg => pg.drillthrough);
    if (drillPages.length) {
        warnings.push(`Drill-through: ${drillPages.map(pg => `„${pageLabel(pg)}“`).join(", ")} als ausgeblendete Drill-through-Seite${drillPages.length > 1 ? "n" : ""} mit Zurück-Knopf. `
            + "Power BI bietet den Sprung per Rechtsklick auf einen Datenpunkt jedes Visuals an, das die Felder enthält (ChartKitchen: Kategorie und Small Multiples, "
            + "nicht Datenreihe; P&L: Kontenschlüssel bzw. erste Ebene, nur mit eingeschalteten Interaktionen). In Desktop einmal prüfen.");
    }
    for (const s of slicers) {
        const c = resolveField(model, s.column, "Grouping");
        const want = s.sortBy ? parseRef(s.sortBy).name : null;
        if (want && want !== c.name && c.sortBy !== want) {
            warnings.push(`Slicer „${s.label}“: '${c.table}'[${c.name}] ist im Modell ${c.sortBy ? `nach [${c.sortBy}]` : "nicht"} sortiert, die App sortiert nach [${want}]. In Power BI „Nach Spalte sortieren“ setzen.`);
        }
    }
    const pagesDir = path.join(reportDir, "definition", "pages");
    const pagesJson = readJson(path.join(pagesDir, "pages.json"));
    // vorhandene Seiten: Anzeigename und dwg-Kennung (Annotation dwg.spec in page.json, Wert = Name der Spec)
    const existing = existingPages(pagesDir, pagesJson.pageOrder);
    const specMark = specMarkOf(spec);
    if (addOnly) {
        if (prune) { throw new Error(addOnlySource === "--add-only" ? "--add-only und --prune schließen sich aus." : "--prune geht nicht: die Spec verlangt nur neue Seiten (deploy.addOnly, Stand aus einem bestehenden Projekt)."); }
        const clash = conflictsOf(existing, spec);
        if (clash.length) { throw new Error(`Nur neue Seiten (${addOnlySource}), nichts geschrieben. ${conflictText(clash)}`); }
    }
    const created = [];
    // Erst alle Seiten im Speicher bauen, dann schreiben: bricht der Aufbau ab, bleibt der Bericht unverändert
    const built = [];
    // Zonentöne (App-Spec design): Kachelrahmen und Seitengrund wie in der App, Bänder in frameVisuals
    const design = resolveDesign(spec.design);
    // Farben ohne Zonen (Akzent, Paletten, Schrift): Theme-Fragment, Abweichungsfarben der Visuals, native Kacheln
    const colors = resolveColors(spec.design);
    const resources = [];

    for (const page of spec.pages) {
        // gleichnamige Seite ersetzen; ihre ID und Position bleiben (Links und Lesezeichen im Service, kleiner Git-Diff)
        const same = existing.filter(e => e.name === pageLabel(page)).map(e => e.id);
        const reused = same.length > 0;
        const pageId = reused ? same[0] : newName();
        const files = [];
        const filters = (page.filters ?? []).map(f => categoricalFilter(resolveField(model, f.column, "Grouping"), f.values, f.label));
        const frame = tileFrame(design, design ? layoutOf(spec, page).k : 1);

        page.tiles.forEach((tile, i) => {
            // Kacheln ohne Custom Visual: Tabelle, Text, Bild, Platzhalter (pbip/lib/native.mjs)
            if (isNativeVisual(tile.visual)) {
                const name = newName();
                const v = nativeVisual(tile, { name, z: (i + 1) * 1000, tabOrder: i * 1000 }, { model, frame, colors, specDir, warnings, lang: spec.lang });
                files.push([path.join("visuals", name, "visual.json"), v.json]);
                resources.push(...v.resources);
                return;
            }
            const prefix = VISUAL_KINDS[tile.visual];
            const guid = Object.keys(visuals).find(g => g.startsWith(prefix ?? "\0"));
            if (!prefix) { throw new Error(`Kachel ${tile.id}: unbekanntes Visual "${tile.visual}" (${Object.keys(VISUAL_KINDS).join(", ")}).`); }
            if (!guid) { throw new Error(`Kachel ${tile.id}: Visual "${tile.visual}" ist im Report nicht eingetragen (erst dwg-pbip register).`); }
            const caps = visuals[guid];
            const roles = {};
            const scaleEntry = scaled?.tiles.get(`${pageLabel(page)}\u0000${tile.id}`) ?? null;
            const tileObjects = varianceObjects(tile.visual, scaleEntry?.objects ? mergeObjects(tile.objects, scaleEntry.objects) : tile.objects, colors);
            for (const [role, refs] of Object.entries(tile.bindings)) {
                const kind = caps.roles[role];
                if (!kind) { throw new Error(`Kachel ${tile.id}: ${tile.visual} kennt die Rolle "${role}" nicht.`); }
                const list = [].concat(refs);
                if (caps.max[role] != null && list.length > caps.max[role]) {
                    throw new Error(`Kachel ${tile.id}: Rolle "${role}" nimmt höchstens ${caps.max[role]} Feld(er).`);
                }
                roles[role] = {
                    kind,
                    fields: list.map(ref => {
                        try { return { ...resolveField(model, ref, kind), ref }; }
                        catch (e) { throw new Error(`Kachel ${tile.id}, Rolle ${role}: ${e.message}`); }
                    }),
                };
            }
            // Sortierung: in Power BI eine Eigenschaft des Modells, nicht des Visuals
            let sortDefinition;
            for (const [col, sortCol] of Object.entries(tile.sortBy ?? {})) {
                const c = resolveField(model, col, "Grouping");
                if (sortCol && typeof sortCol === "object") {
                    // Measure-Sortierung: in der App ORDER BY. ChartKitchen deklariert sorting.default und nimmt bei
                    // chart.sortMode "off" die Datenreihenfolge, Power BI liefert dann sortiert (Microsoft Learn, "Sorting
                    // options for Power BI visuals"): für ein an eine Rolle gebundenes Measure steht die Sortierung als
                    // query.sortDefinition im Visual. In Desktop noch nicht gegengeprüft. P&L deklariert sorting.implicit
                    // und ordnet selbst (columns.sort), nicht gebundene Measures hat das Visual nicht in der Abfrage: Hinweis.
                    const clean = e => String(e).replace(/\s+/g, " ").trim();
                    const m = String(sortCol.measure ?? "").trim();
                    const role = Object.keys(roles).find(r => roles[r].kind === "Measure" && (r === m || clean(tile.bindings[r]) === clean(m)));
                    if (role && tile.visual === "chartkitchen") {
                        sortDefinition = { sort: [{ field: fieldExpr(roles[role].fields[0]), direction: sortCol.desc ? "Descending" : "Ascending" }] };
                    } else {
                        const own = tile.visual === "pnl" ? "columns.sort (cat, min, delta, pct)" : "chart.sortMode (Brücken und Balken ohne Stapel)";
                        warnings.push(`Kachel ${tile.id}: sortBy nach Measure (${sortCol.measure}) gilt nur in der App. In Power BI sortiert das Visual selbst: ${own} in objects setzen.`);
                    }
                    continue;
                }
                const want = parseRef(sortCol).name;
                if (c.sortBy !== want) {
                    warnings.push(`Kachel ${tile.id}: '${c.table}'[${c.name}] ist im Modell ${c.sortBy ? `nach [${c.sortBy}]` : "nicht"} sortiert, die App sortiert nach [${want}]. In Power BI „Nach Spalte sortieren“ setzen.`);
                }
            }
            // Bericht-Measures der Skala (Schema extension), nach den Rollen der Spec
            for (const [role, m] of Object.entries(scaleEntry?.roles ?? {})) {
                roles[role] = { kind: "Measure", fields: [{ node: "Measure", table: m.entity, name: m.name, schema: "extension", ref: `'${m.entity}'[${m.name}]` }] };
            }
            for (const obj of Object.keys(tileObjects ?? {})) {
                if (!caps.objects[obj]) { warnings.push(`Kachel ${tile.id}: Objekt "${obj}" gibt es in ${tile.visual} nicht.`); continue; }
                for (const prop of Object.keys(tileObjects[obj])) {
                    if (!caps.objects[obj].includes(prop)) { warnings.push(`Kachel ${tile.id}: Eigenschaft ${obj}.${prop} gibt es in ${tile.visual} nicht.`); }
                }
            }
            const name = newName();
            files.push([path.join("visuals", name, "visual.json"), visualContainer({
                name,
                rect: tile.rect,
                z: (i + 1) * 1000,
                tabOrder: i * 1000,
                visualType: guid,
                state: queryState(roles, { showAll: Boolean(tile.showItemsWithNoData), displayNames: tile.displayNames, drillRoles: caps.drill }),
                objs: objects(tileObjects),
                title: tile.title,
                subtitle: tile.subtitle,
                sortDefinition,
                filters: (tile.filters ?? []).map(f => categoricalFilter(resolveField(model, f.column, "Grouping"), f.values, f.label)),
                frame,
            })]);
        });

        for (const v of isShellSpec(spec) ? frameVisuals(spec, page, model, (page.tiles.length + 1) * 1000) : []) {
            files.push([path.join("visuals", v.name, "visual.json"), v.json]);
        }
        // Drill-through-Seite: pageBinding mit den Feldern, Drill-Filter, ausgeblendet, Zurück-Knopf im Kopf (ohne Rahmen oben rechts)
        let drill = null;
        if (page.drillthrough) {
            const cols = drillFieldsOf(page).map(f => resolveField(model, f, "Grouping"));
            drill = drillthroughPage(cols, { keepFilters: page.drillthrough.keepFilters !== false });
            const L = isShellSpec(spec) ? layoutOf(spec, page) : null;
            const k = L?.k ?? 1, w = Math.round(104 * k), h = Math.round(30 * k);
            const rect = L?.header ? [L.header.x + L.header.w - L.m0 - w, L.header.y + Math.round((L.header.h - h) / 2), w, h] : [(page.width ?? 1920) - w - 16, 8, w, h];
            const d = resolveDesign(spec.design);
            const z = (page.tiles.length + 1) * 1000 + 990;
            const name = newName();
            files.push([path.join("visuals", name, "visual.json"), backButton({ name, rect, z, tabOrder: z, label: spec.lang === "en" ? "Back" : "Zurück",
                ...(d ? { colors: { ink: d.header.ink, bg: d.header.bg, line: d.line } } : {}) })]);
        }
        const pj = pageJson({
            name: pageId, displayName: pageLabel(page), width: page.width ?? 1920, height: page.height ?? 1080,
            // mit design der Seitengrund des Stils wie in der App (die Shell zeigt pages[].background nicht)
            background: design?.page ?? page.background, filters: [...filters, ...(drill?.filters ?? [])],
            ...(drill ? { pageBinding: drill.pageBinding, visibility: "HiddenInViewMode" } : {}),
        });
        pj.annotations = [{ name: PAGE_MARK, value: specMark }];
        files.push(["page.json", pj]);
        built.push({ pageId, same, reused, files });
        created.push({ id: pageId, name: pageLabel(page), tiles: page.tiles.length, slicers: slicers.length });
    }

    // Seiten im Bericht, die nicht in der Spec stehen: melden; --prune entfernt nur die von dwg aus dieser Spec
    const labels = new Set(spec.pages.map(pageLabel));
    const others = existing.filter(e => !labels.has(e.name));
    const pruned = prune ? others.filter(e => e.dwg && e.spec === specMark) : [];
    const stale = others.filter(e => !pruned.includes(e));

    if (addOnly && colors) {
        warnings.push(`Theme des Berichts bleibt (${addOnlySource}): Farben der Spec stehen nur in den neuen Visuals (Abweichung, Akzent, Schrift)`
            + `${colors.dataColors ? "; die Datenfarben (nativePalette) setzt dwg nicht, sie gelten nur über ein Theme" : ""}.`);
    }
    const replaced = built.filter(b => b.reused).map(b => b.pageId);
    const prunedList = pruned.map(({ id, name }) => ({ id, name }));
    if (dryRun) {
        return { created, warnings, scaleMeasures: (scaled?.measures ?? []).length, stale, pruned: prunedList, images: [], theme: null, addOnly: addOnlySource, replaced, registered };
    }

    // schreiben: die alte Fassung einer Seite erst jetzt ersetzen
    for (const v of toRegister) { registerVisual(reportDir, v.file); }
    for (const b of built) {
        for (const id of b.same) { fs.rmSync(path.join(pagesDir, id), { recursive: true, force: true }); }
        pagesJson.pageOrder = pagesJson.pageOrder.filter(p => p === b.pageId || !b.same.includes(p));
        for (const [rel, json] of b.files) { writeJson(path.join(pagesDir, b.pageId, rel), json); }
        if (!b.reused) { pagesJson.pageOrder.push(b.pageId); }
    }
    for (const e of pruned) { fs.rmSync(path.join(pagesDir, e.id), { recursive: true, force: true }); }
    pagesJson.pageOrder = pagesJson.pageOrder.filter(p => !pruned.some(e => e.id === p));
    if (!pagesJson.activePageName || !pagesJson.pageOrder.includes(pagesJson.activePageName)) {
        pagesJson.activePageName = pagesJson.pageOrder[0];
    }
    writeJson(path.join(pagesDir, "pages.json"), pagesJson);
    // Bilder und Theme-Fragment (RegisteredResources). Nur neue Seiten: das Theme gilt für den ganzen Bericht (auch die
    // alten Seiten), es bleibt; Abweichungsfarben, Akzent und Schrift stehen schon in den Objekten der neuen Visuals
    const written = writeResources(reportDir, resources, colors, { theme: !addOnly });
    // Bericht-Measures der Skala: neu erzeugte und entfernte Seiten verlieren ihre alten. Nur neue Seiten: die Datei des
    // Berichts nur anfassen, wenn es Measures der Skala gibt oder eigene Seiten ersetzt werden
    const touchExt = !addOnly || (scaled?.measures ?? []).length > 0 || built.some(b => b.reused);
    const measures = touchExt ? writeExtensions(reportDir, [...labels, ...pruned.map(e => e.name)], scaled?.measures ?? []) : 0;
    return { created, warnings, scaleMeasures: measures, stale, pruned: prunedList, images: written.images, theme: written.theme,
        addOnly: addOnlySource, replaced, registered };
}

/** Objekte zusammenführen (je Objekt Eigenschaften überlagern), ohne die Spec zu ändern */
function mergeObjects(base = {}, extra = {}) {
    const out = { ...base };
    for (const [o, props] of Object.entries(extra)) { out[o] = { ...(base[o] ?? {}), ...props }; }
    return out;
}
