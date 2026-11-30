// Skalen-Snapshot für Power BI (docs/notation.md 4.4, Paket 2.5b): misst je Seite die Kacheln einer Skalengruppe im
// Paritäts-Harness so, wie Power BI sie übergibt (Bericht aus der Spec, Viewport des Visual-Containers, Startkontext
// aus Slicer-Startauswahl, Seiten- und Kachelfiltern), fährt den Ablauf aus scale/src/solve.ts (Messung 1,
// solveGroup, Injektion, nachmessen, checkGroup, Nachführung bis MAX_MEASURES) und schreibt die Begleitdatei
// `<spec>.scale.json`: je Kachel das wirksame Maximum der Basis (injiziert, sonst gemessen) und ggf. der Δ-Achse,
// als Faktor auf die Bezugsgröße R (größter Einzelwert der Wert-Rollen in den Abfragen der Gruppe).
//
// Injiziert wird wie in Power BI über die Rollen scaleMax und scaleVarMax (Kitchen-Punkt K1, eine Spalte in der
// Abfragetabelle, leer wo das Schutz-Measure leer ist), fixedMin als Objekt (es gibt keine Rolle dafür). Abweichend
// von solve.ts bekommt auch die Kachel, die den Maßstab vorgibt, ab Messung 2 ihr gemessenes Maximum: in Power BI
// folgt sie damit wie die anderen R, wenn Slicer wechseln. Kostet das in P&L Beschriftungsraum (Phantomzahl), führt
// die Nachführung es nach.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEngine } from "../../app/test/minidax.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { isNotationSpec } from "../../notation/lib/source.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { readSpec } from "../../templates/lib/readspec.mjs";
import { readModel } from "./tmdl.mjs";
import { addPages, modelDirOf, newReport, pageLabel, registerVisual } from "./report.mjs";
import { reportJobs, valueMax, withRoleValues } from "./jobs.mjs";
import { openHarness, markElement } from "./harness.mjs";
import { SCALE_FILE_VERSION, SCALE_ROLES, guardOf, scaleFileOf, tileFingerprint } from "./scale.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DWG = path.resolve(HERE, "../..");
export const DEFAULTS = {
    model: path.join(DWG, "examples", "showcase", "ZlatyLev Showcase.SemanticModel"),
    template: path.join(DWG, "examples", "showcase", "ZlatyLev Showcase.Report"),
    data: path.join(DWG, "app", "test", "datasets", "showcase.mjs"),
    pbiviz: path.join(DWG, "visuals", "pbiviz"),
};

const OBJ = { chartkitchen: "scale", pnl: "numbers" };
const rel = f => path.relative(DWG, f).split(path.sep).join("/");
const px = v => Math.round(v * 100) / 100;

/** Datum als JJJJ-MM-TT in Ortszeit */
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Snapshot einer Spec. Ohne `reportDir` entsteht ein Wegwerf-Bericht aus der Spec (Modell `modelDir`, Theme aus
 * `templateDir`, Visuals aus `pbivizDir`); mit `reportDir` misst er den vorhandenen Bericht (Seiten aus derselben
 * Spec, Bericht-Measures der Skala bleiben außen vor). Gibt die Begleitdatei zurück und schreibt sie nach `out`
 * (null: nicht schreiben).
 */
export async function snapshot({ specFile, reportDir = null, modelDir = DEFAULTS.model, templateDir = DEFAULTS.template,
    dataFile = DEFAULTS.data, pbivizDir = DEFAULTS.pbiviz, out = undefined, log = () => {}, today = new Date() }) {
    const spec = readSpec(specFile);
    if (!isNotationSpec(spec)) { throw new Error(`${specFile}: Spec ohne Notation (specVersion 2 oder notation-Block), keine Skalengruppen.`); }
    const dist = await import(pathToFileURL(path.join(DWG, "visuals", "dist", "dwg-visuals.js")).href);
    const { daxQuery, readScale, tileAxes, solveGroup, checkGroup, scaleObjects, explicitScale, groupTiles, MAX_MEASURES, VERSIONS } = dist;
    // ungepolsterte Domain aus einer Marke (ChartKitchen polstert 2 % je belegter Seite); ältere Adapter ohne: Marke
    const unpad = dist.unpadded ?? ((visual, a) => a);
    // ohne --model/--data gelten Showcase-Modell und -Datensatz: sagen, damit eine fremde Spec nicht still falsch misst
    if (path.resolve(dataFile) === DEFAULTS.data || path.resolve(modelDir) === DEFAULTS.model) {
        log(`Hinweis: gemessen mit ${path.resolve(modelDir) === DEFAULTS.model ? "dem Showcase-Modell" : rel(modelDir)} und ${path.resolve(dataFile) === DEFAULTS.data ? "dem Showcase-Datensatz" : rel(dataFile)} (andere mit --model und --data).`);
    }
    const { model: data } = await import(pathToFileURL(path.resolve(dataFile)).href);
    const engine = createEngine(data);

    let tmp = null;
    let report = reportDir;
    if (!report) {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scale-"));
        report = path.join(tmp, "Snapshot.Report");
        newReport({ out: report, name: "dwg Skala Snapshot", modelDir, template: templateDir });
        for (const f of fs.readdirSync(pbivizDir).filter(f => f.endsWith(".pbiviz"))) { registerVisual(report, path.join(pbivizDir, f)); }
        addPages(report, spec);
    }
    const model = readModel(modelDirOf(report));
    const nspec = applyNotation(spec, loadCatalog(), model).spec;
    const jobs = reportJobs(report, { model, engine, daxQuery, extensions: "omit" });

    // Gruppen je Seite (mindestens zwei Kacheln), Kachel → Job über die Reihenfolge, in der addPages schreibt (z)
    const groups = [];
    for (const page of nspec.pages) {
        const label = pageLabel(page);
        const pageJobs = jobs.filter(j => j.pageName === label);
        for (const g of groupTiles(page.tiles)) {
            if (g.tiles.length < 2) { continue; }
            const members = g.tiles.map(tile => {
                const i = page.tiles.indexOf(tile);
                const job = pageJobs.find(j => j.z === (i + 1) * 1000);
                if (!job || job.visual !== tile.visual) {
                    throw new Error(`Seite „${label}“, Kachel ${tile.id}: im Bericht nicht gefunden (Seiten aus dieser Spec erzeugen: dwg pbip pages).`);
                }
                // Skalenwerte eines früheren Snapshots (fixedMin als Objekt im Bericht) zählen nicht als explizit:
                // es gilt, was die Spec nach applyNotation setzt
                const objects = specScale(job.objects, tile.objects, tile.visual);
                const explicit = explicitScale(tile.visual, objects);
                return { id: tile.id, tile, visual: tile.visual, job: { ...job, objects }, explicit, guard: guardOf(tile), inj: {}, prev: {} };
            });
            const r = members.reduce((m, x) => {
                const v = valueMax(x.visual, x.job.table, x.job.bindings);
                return v != null && (m == null || v > m) ? v : m;
            }, null);
            groups.push({ page, label, group: g.group, members, r, s: null, first: {}, problems: [], measures: 0, done: false });
        }
    }

    /** Was das Visual bekommt: Rollen scaleMax/scaleVarMax als Spalte, fixedMin als Objekt */
    const harnessJob = (g, m) => {
        const values = { [SCALE_ROLES.max]: m.inj.fixedMax ?? null, [SCALE_ROLES.varMax]: m.inj.fixedVarMax ?? null };
        const guardCol = m.guard ? m.job.bindings[m.guard.role] : null;
        const { table, bindings } = withRoleValues(m.job.table, m.job.bindings, values, guardCol);
        const objects = m.inj.objects ? merge(m.job.objects, m.inj.objects) : m.job.objects;
        return { ...m.job, page: g.label, tile: m.id, table, bindings, objects };
    };
    /** Injektion aus solveGroup in gelieferte Werte (gerundet wie scaleObjects), wie run() in scale/test/unit.mjs */
    const apply = (g, sol) => {
        for (const m of g.members) {
            const t = { ...(sol.tiles[m.id] ?? {}) };
            const b1 = g.first[m.id]?.base;
            // auch die Kachel, die den Maßstab vorgibt: ihr Datenmaximum aus Messung 1 (ohne Polster), damit sie in
            // Power BI wie die anderen R folgt; im Startkontext ändert es nichts (Mindest-Maximum gleich den Daten)
            if (!m.explicit.fixed && t.fixedMax == null && b1?.max > 0) {
                const u = unpad(m.visual, { lo: b1.min ?? 0, hi: b1.max }, b1.kind);
                if (u.hi > 0) { t.fixedMax = u.hi; t.spanMax = u.hi - Math.min(0, u.lo); }
            }
            const obj = scaleObjects(m.visual, t.fixedMax, t.fixedVarMax, m.job.objects, t.spanMax, t.fixedMin)[OBJ[m.visual]] ?? {};
            const num = v => (v == null ? null : Number(v));
            m.inj = {
                fixedMax: num(obj.fixedMax), fixedVarMax: num(obj.fixedVarMax),
                objects: obj.fixedMin != null ? { [OBJ[m.visual]]: { fixedMin: obj.fixedMin } } : null,
            };
            m.prev = { fixedMax: m.inj.fixedMax, fixedVarMax: m.inj.fixedVarMax, fixedMin: obj.fixedMin != null ? Number(obj.fixedMin) : null };
        }
    };

    const harness = await openHarness();
    try {
        const measure = async list => {
            const hj = list.flatMap(g => g.members.map(m => harnessJob(g, m)));
            const seen = new Map((await harness.render(hj)).map(s => [s.key, s]));
            for (const g of list) {
                g.measures++;
                g.current = g.members.map(m => {
                    const s = seen.get(`${g.label}/${m.id}`);
                    if (s?.error) { g.problems.push({ case: 6, tile: m.id, axis: null, text: `Kachel rendert nicht: ${s.error}` }); }
                    const axes = tileAxes(readScale({ querySelectorAll: () => (s?.marks ?? []).map(markElement) }));
                    return { id: m.id, visual: m.visual, fixed: m.explicit.fixed, fixedVar: m.explicit.fixedVar, fixedMin: m.explicit.fixedMin, ...axes };
                });
                if (process.env.DWG_SCALE_DEBUG) {
                    const ax = a => (a ? `[${a.min}, ${a.max}] len ${a.len} zoom ${a.zoom} path ${a.path}` : "-");
                    console.error(`# ${g.label} ${g.group} Messung ${g.measures}, s ${g.s}`);
                    for (const c of g.current) {
                        const m = g.members.find(x => x.id === c.id);
                        console.error(`#   ${c.id}: inj ${JSON.stringify(m.inj)} base ${ax(c.base)} var ${ax(c.var)}`);
                    }
                }
            }
        };
        // Messung 1 und erste Rechnung
        await measure(groups);
        for (const g of groups) {
            g.first = Object.fromEntries(g.current.map(c => [c.id, { base: c.base, var: c.var }]));
            const sol = solveGroup(g.current);
            g.s = sol.s;
            g.firstProblems = sol.problems;
            if (sol.s == null || g.current.filter(c => c.base || c.var).length < 2) { g.done = true; g.final = []; continue; }
            apply(g, sol);
        }
        // nachmessen, prüfen, nachführen
        let active = groups.filter(g => !g.done);
        while (active.length) {
            await measure(active);
            for (const g of active) {
                const problems = checkGroup(g.current, g.s);
                if (!problems.length || g.measures >= MAX_MEASURES) { g.done = true; g.final = problems; continue; }
                const sol = solveGroup(g.current, { s: g.s, previous: Object.fromEntries(g.members.map(m => [m.id, m.prev])), first: g.first });
                g.s = sol.s;
                apply(g, sol);
            }
            active = active.filter(g => !g.done);
        }
    } finally {
        await harness.close();
        if (tmp) { fs.rmSync(tmp, { recursive: true, force: true }); }
    }

    // Begleitdatei
    const findings = [];
    // jede Seite der Spec, auch ohne Gruppe (pbip pages erkennt so eine Begleitdatei, die zu einer anderen Spec gehört)
    const pages = nspec.pages.map(page => ({ page: pageLabel(page), groups: [] }));
    for (const g of groups) {
        let p = pages.find(x => x.page === g.label);
        if (!p) { p = { page: g.label, groups: [] }; pages.push(p); }
        const seenText = new Set();
        const problems = [...(g.firstProblems ?? []).filter(x => x.case === 5), ...g.problems, ...(g.final ?? [])].filter(x => {
            const k = `${x.case}|${x.tile}|${x.axis}|${x.text}`;
            if (seenText.has(k)) { return false; }
            seenText.add(k);
            return true;
        });
        const tiles = {};
        for (const m of g.members) {
            const c = g.current?.find(x => x.id === m.id);
            const base = c?.base, v = c?.var;
            const span = a => (a?.max != null ? a.max - (a.min ?? 0) : null);
            const max = m.inj.fixedMax ?? base?.max ?? null;
            tiles[m.id] = {
                visual: m.visual,
                fingerprint: tileFingerprint(nspec, g.page, m.tile),
                fixed: m.explicit.fixed,
                max,
                factor: !m.explicit.fixed && m.inj.fixedMax != null && g.r > 0 ? m.inj.fixedMax / g.r : null,
                varMax: m.inj.fixedVarMax ?? null,
                varFactor: !m.explicit.fixed && m.inj.fixedVarMax != null && g.r > 0 ? m.inj.fixedVarMax / g.r : null,
                objects: m.inj.objects ?? null,
                devPx: base && g.s ? px(Math.abs(base.len - span(base) * g.s)) : null,
                varDevPx: v && g.s ? px(Math.abs(v.len - span(v) * g.s * (v.zoom > 0 ? v.zoom : 1))) : null,
                zoom: v?.zoom ?? null,
                path: base?.path ?? v?.path ?? null,
            };
        }
        for (const x of problems) { findings.push({ page: g.label, group: g.group, ...x }); }
        p.groups.push({ group: g.group, s: g.s, r: g.r, measures: g.measures, converged: !problems.length, tiles, problems });
    }
    const result = {
        version: SCALE_FILE_VERSION,
        spec: path.basename(specFile),
        stand: isoDay(today),
        harness: {
            report: reportDir ? path.basename(reportDir) : "Wegwerf-Bericht aus der Spec",
            viewport: "wie Power BI: Kachel minus Innenabstand und Rahmen des Visual-Containers (dwg-Rahmen 8 + 1 px je Seite)",
            data: rel(path.resolve(dataFile)),
            visuals: VERSIONS,
            maxMeasures: MAX_MEASURES,
            context: "Startkontext: Slicer-Startauswahl, Seiten- und Kachelfilter",
            slicers: (spec.slicers ?? []).filter(s => s.default?.length).map(s => ({ column: s.column, values: s.default })),
        },
        pages,
        findings,
    };
    const file = out === undefined ? scaleFileOf(specFile) : out;
    if (file) { fs.writeFileSync(file, JSON.stringify(result, null, 2) + "\n"); }
    log(formatSnapshot(result, file));
    return result;
}

/** Objekte aus dem Bericht, die Skalenwerte (fixedMax, fixedVarMax, fixedMin) aber nur so, wie die Spec sie setzt */
function specScale(reportObjects = {}, specObjects = {}, visual) {
    const o = OBJ[visual];
    if (!o || !reportObjects[o]) { return reportObjects; }
    const own = { ...reportObjects[o] };
    for (const k of ["fixedMax", "fixedVarMax", "fixedMin"]) {
        if (specObjects?.[o]?.[k] !== undefined) { own[k] = specObjects[o][k]; } else { delete own[k]; }
    }
    return { ...reportObjects, [o]: own };
}

function merge(base = {}, extra = {}) {
    const out = { ...base };
    for (const [o, props] of Object.entries(extra)) { out[o] = { ...(base[o] ?? {}), ...props }; }
    return out;
}

const fmt = (v, d = 3) => (v == null ? "-" : String(Number(v.toPrecision(d))).replace(".", ","));

/** Kurzausgabe für die Konsole */
export function formatSnapshot(r, file) {
    const lines = [];
    for (const p of r.pages) {
        lines.push(`Seite „${p.page}“`);
        for (const g of p.groups) {
            lines.push(`  ${g.group}: R ${fmt(g.r, 6)}, s ${fmt(g.s, 4)} px je Einheit, ${g.measures} Messungen, ${g.converged ? "gleich (≤ 1 px)" : `${g.problems.length} Befund(e)`}`);
            for (const [id, t] of Object.entries(g.tiles)) {
                const parts = [`max ${fmt(t.max, 6)}`];
                if (t.factor != null) { parts.push(`f ${fmt(t.factor, 4)}`); }
                if (t.varFactor != null) { parts.push(`Δ-f ${fmt(t.varFactor, 4)}`); }
                if (t.fixed) { parts.push("fest"); }
                if (t.devPx != null) { parts.push(`${fmt(t.devPx, 2)} px`); }
                lines.push(`    ${id} (${t.visual}): ${parts.join(", ")}`);
            }
            for (const x of g.problems) { lines.push(`    Fall ${x.case}${x.tile ? ` ${x.tile}` : ""}: ${x.text}`); }
        }
    }
    if (!r.pages.length) { lines.push("Keine Skalengruppe mit mindestens zwei Kacheln."); }
    if (file) { lines.push(`Begleitdatei: ${file} (Stand ${r.stand})`); }
    return lines.join("\n");
}
