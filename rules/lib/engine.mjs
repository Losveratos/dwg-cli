// Regel-Engine für dwg check --notation (docs/notation.md, 3.1 bis 3.3).
// Lädt die Regeln aus rules/lib/rules/<CODE>.mjs (eine Datei je Regel, Paket 2.3), baut den Kontext ctx, ergänzt
// code, rule und die Standardstufe, wendet notation.waive an und filtert --only. --fix wendet alle Patches an
// (rules/lib/patch.mjs) und prüft erneut. Eine Regel, die wirft, ergibt einen Fehlerbefund mit ihrem Code.
// Regeln mit scope "spec" laufen nur für Specs mit Notation (Entscheidung 1), "report" nur mit --report, "app" nur mit
// --app. Die Scans (rules/lib/scan-report.mjs, scan-app.mjs) werden erst geladen, wenn eine solche Regel läuft.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { readSpec } from "../../templates/lib/readspec.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { checkSpecFile, fontFindings, countFindings, finding } from "../../app/lib/check.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import * as source from "../../notation/lib/source.mjs";
import { applyPatches, formatPointer } from "./patch.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, "../../visuals/dist");
/** Standardordner der Regeln */
export const RULES_DIR = path.join(HERE, "rules");

export const LEVELS = ["error", "warn", "info"];
export const SCOPES = ["spec", "report", "app"];
const CODE_RX = /^[A-Z][A-Z0-9_]*$/;
/** Meldungen von check, die sich nicht ausnehmen lassen: eine kaputte Spec bleibt kaputt */
const NOT_WAIVABLE = new Set(["SPEC", "FIELD"]);

/** Aufruf- oder Lesefehler (dwg check: Exit 2) */
export class InputError extends Error {}

/** JSON-Pointer in die Spec, mit ~0/~1-Escaping */
export const ptr = {
    spec: (...rest) => formatPointer(rest),
    page: (pi, ...rest) => formatPointer("pages", pi, rest),
    tile: (pi, ti, ...rest) => formatPointer("pages", pi, "tiles", ti, rest),
};

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- Regeln laden

const loaded = new Map();

/**
 * Alle Regeln eines Ordners (*.mjs, alphabetisch). Ein fehlender oder leerer Ordner ergibt keine Regeln.
 * Ein Modul, das sich nicht laden lässt oder nicht dem Regelformat folgt, ergibt einen Fehlerbefund mit dem
 * Dateinamen als Code.
 * @returns {Promise<{ rules: object[], findings: object[] }>}
 */
export async function loadRules(dir = RULES_DIR) {
    const key = path.resolve(dir);
    if (loaded.has(key)) { return loaded.get(key); }
    const rules = [], findings = [];
    const files = fs.existsSync(key) ? fs.readdirSync(key).filter(f => f.endsWith(".mjs")).sort() : [];
    for (const file of files) {
        const code = path.basename(file, ".mjs");
        const bad = msg => findings.push(finding("error", code, null, null, `Regel ${file} lässt sich nicht verwenden: ${msg}`,
            "Regelmodul nach docs/notation.md 3.1 aufbauen (export default { code, level, rule, summary, scope, check })."));
        let mod;
        try { mod = (await import(pathToFileURL(path.join(key, file)).href)).default; }
        catch (e) { bad(e.message); continue; }
        if (!isObj(mod)) { bad("kein export default mit einem Objekt."); continue; }
        if (typeof mod.code !== "string" || !CODE_RX.test(mod.code)) { bad("code fehlt oder ist nicht GROSS_MIT_UNTERSTRICH."); continue; }
        if (mod.code !== code) { bad(`code „${mod.code}“ passt nicht zum Dateinamen.`); continue; }
        if (typeof mod.check !== "function") { bad("check(ctx) fehlt."); continue; }
        if (mod.level != null && !LEVELS.includes(mod.level)) { bad(`level „${mod.level}“ gibt es nicht (${LEVELS.join(", ")}).`); continue; }
        if (mod.scope != null && !SCOPES.includes(mod.scope)) { bad(`scope „${mod.scope}“ gibt es nicht (${SCOPES.join(", ")}).`); continue; }
        rules.push({ level: "warn", scope: "spec", rule: null, summary: "", ...mod });
    }
    const out = { rules, findings };
    loaded.set(key, out);
    return out;
}

// ---- Befunde einer Regel

/** Teil-Befund einer Regel zum vollen Befund ergänzen; wirft mit Grund, wenn er nicht passt */
function complete(rule, f) {
    if (!isObj(f)) { throw new Error("Befund ist kein Objekt."); }
    const level = f.level ?? rule.level;
    if (!LEVELS.includes(level)) { throw new Error(`level „${level}“ gibt es nicht.`); }
    if (typeof f.text !== "string" || !f.text) { throw new Error("text fehlt."); }
    for (const k of ["page", "tile", "hint"]) { if (f[k] != null && typeof f[k] !== "string") { throw new Error(`${k} muss Text oder null sein.`); } }
    const patch = f.patch ?? null;
    if (patch !== null && (!Array.isArray(patch) || !patch.length || !patch.every(op => isObj(op) && typeof op.op === "string" && typeof op.path === "string"))) {
        throw new Error("patch muss null oder eine Liste von JSON-Patch-Operationen sein.");
    }
    return { level, code: rule.code, page: f.page ?? null, tile: f.tile ?? null, text: f.text, hint: f.hint ?? null, patch, rule: rule.rule ?? null };
}

/** Eine Regel ausführen; was sie wirft oder falsch liefert, wird zum Fehlerbefund mit ihrem Code */
async function runRule(rule, ctx) {
    const broken = msg => [{ level: "error", code: rule.code, page: null, tile: null, text: `Regel ${rule.code} ist abgebrochen: ${msg}`,
        hint: "Die übrigen Regeln liefen weiter. Fehler in der Regel beheben oder melden.", patch: null, rule: rule.rule ?? null }];
    let out;
    try { out = await rule.check(ctx); } catch (e) { return broken(e?.message ?? String(e)); }
    if (out == null) { return []; }
    if (!Array.isArray(out)) { return broken("check(ctx) liefert keine Liste."); }
    const res = [];
    for (const [i, f] of out.entries()) {
        try { res.push(complete(rule, f)); } catch (e) { res.push(...broken(`Befund ${i + 1}: ${e.message}`)); }
    }
    return res;
}

// ---- Ausnahmen (notation.waive)

/** Ausnahmen der Spec und der Seiten; eine Seiten-Ausnahme gilt nur auf ihrer Seite */
function waiveEntries(spec) {
    const out = [], problems = [];
    const collect = (block, where, pageDefault) => {
        if (!isObj(block) || block.waive == null) { return; }
        if (!Array.isArray(block.waive)) {
            problems.push(finding("error", "SPEC", pageDefault, null, `${where}notation.waive muss eine Liste sein.`,
                'Ausnahmen als [{ "rule": "CODE", "page": "…", "tile": "…", "reason": "…" }] angeben.'));
            return;
        }
        // Aufbau und Pflicht-reason prüft specProblems (notationProblems in notation/lib/source.mjs) als SPEC-Fehler;
        // hier greift nur, was gültig ist. Eine Ausnahme ohne reason greift nie.
        block.waive.forEach((w, i) => {
            if (!isObj(w) || typeof w.rule !== "string" || !w.rule || typeof w.reason !== "string" || !w.reason.trim()) { return; }
            if ([w.page, w.tile].some(v => v != null && (typeof v !== "string" || !v))) { return; }
            if (NOT_WAIVABLE.has(w.rule)) {
                problems.push(finding("error", "SPEC", pageDefault, null, `${where}notation.waive, Ausnahme ${i + 1} (${w.rule}): ${w.rule} lässt sich nicht ausnehmen.`,
                    "Den Fehler in der Spec beheben und die Ausnahme streichen."));
                return;
            }
            out.push({ rule: w.rule, page: w.page ?? pageDefault, tile: w.tile ?? null, reason: w.reason.trim() });
        });
    };
    collect(spec?.notation, "", null);
    for (const [pi, page] of (Array.isArray(spec?.pages) ? spec.pages : []).entries()) {
        if (isObj(page)) { collect(page.notation, `Seite „${page.name ?? pi + 1}“, `, typeof page.name === "string" ? page.name : null); }
    }
    return { entries: out, problems };
}

/**
 * notation.waive anwenden: Treffer über rule und optional page (Name oder id der Seite) und tile. Der Befund bleibt
 * mit `waived` (Begründung) stehen und zählt nicht. Ungültige Ausnahmen sind SPEC-Fehler.
 * @returns {object[]} Befunde (neue Objekte), ergänzt um die SPEC-Fehler der Ausnahmen
 */
export function applyWaivers(spec, findings) {
    const { entries, problems } = waiveEntries(spec);
    const pages = Array.isArray(spec?.pages) ? spec.pages.filter(isObj) : [];
    const pageIs = (name, want) => name === want || pages.some(p => p.id === want && p.name === name);
    const out = findings.map(f => {
        if (NOT_WAIVABLE.has(f.code)) { return f; }
        const w = entries.find(e => e.rule === f.code && (e.page == null || pageIs(f.page, e.page)) && (e.tile == null || e.tile === f.tile));
        return w ? { ...f, waived: w.reason } : f;
    });
    return [...out, ...problems];
}

// ---- Eingaben

const given = v => (v == null || v === true ? null : String(v));

/**
 * Dateien lesen; jeder Fehler ist ein InputError (Exit 2).
 * @returns {{ spec: object|null, model: object|null, reportDir: string|null, appDir: string|null, data: string|null }}
 */
export function readInputs({ specFile = null, modelDir = null, reportDir = null, appDir = null, data = null } = {}) {
    const wrap = fn => { try { return fn(); } catch (e) { throw new InputError(e.message); } };
    const dir = (p, what) => { if (p && !fs.existsSync(p)) { throw new InputError(`${what} ${p} nicht gefunden.`); } return p; };
    return {
        spec: specFile ? wrap(() => readSpec(specFile)) : null,
        model: modelDir ? wrap(() => readModel(modelDir)) : null,
        reportDir: dir(reportDir, "Bericht"),
        appDir: dir(appDir, "App"),
        data: dir(data, "Daten"),
    };
}

/** einfacher Ersatz, solange notation/lib/source.mjs kein resolveNotation hat (Paket 2.1) */
function fallbackNotation(spec, pi) {
    const page = Array.isArray(spec?.pages) ? spec.pages[pi] : null;
    return { ...(isObj(spec?.notation) ? spec.notation : {}), ...(isObj(page?.notation) ? page.notation : {}) };
}

const DEFAULT_SCANNERS = {
    report: async () => (await import("./scan-report.mjs")).scanReport,
    app: async () => (await import("./scan-app.mjs")).scanApp,
};

/**
 * Eine Prüfung: Meldungen von check (SPEC, FIELD, TIME_FILTER, FONT), mit notation auch applyNotation und die Regeln,
 * dann Ausnahmen und --only.
 * @param {object} o
 * @param {object|null} o.spec            gelesene Spec (oder null, nur --app)
 * @param {object|null} o.model           readModel(...) oder null
 * @param {string|null} o.reportDir       --report
 * @param {string|null} o.appDir          --app
 * @param {boolean} o.notation            Regelkatalog zuschalten
 * @param {string|null} o.data            --data, nur an ctx
 * @param {string[]|null} o.only          nur diese Codes
 * @param {string} [o.rulesDir]           Regelordner (Tests)
 * @param {object} [o.scanners]           { report: async () => scanReport, app: async () => scanApp } (Tests)
 * @returns {Promise<{ pages: number|null, tiles: number|null, findings: object[], counts: object, notes: string[] }>}
 */
export async function runCheck({ spec = null, model = null, reportDir = null, appDir = null, notation = false, data = null, only = null,
    rulesDir = RULES_DIR, scanners = DEFAULT_SCANNERS } = {}) {
    const base = spec ? await checkSpecFile(spec, { model }) : { pages: null, tiles: null, findings: [] };
    let findings = [...base.findings];
    if (appDir) {
        try { findings.push(...fontFindings(appDir)); } catch (e) { throw new InputError(e.message); }
    }
    const notes = [];
    const wanted = only?.length ? new Set(only) : null;

    if (notation) {
        const { rules: all, findings: loadProblems } = await loadRules(rulesDir);
        findings.push(...loadProblems);
        const catalog = loadCatalog();
        const { ROLES } = await import(pathToFileURL(path.join(DIST, "dwg-visuals.js")).href);
        let applied = { spec, findings: [], tiles: [] };
        if (spec) {
            try {
                applied = applyNotation(spec, catalog, model);
                findings.push(...(applied.findings ?? []).map(f => ({ level: "warn", code: "NOTATION", page: null, tile: null, hint: null, patch: null, rule: null, ...f })));
            } catch (e) {
                findings.push(finding("error", "NOTATION", null, null, `Die Notation lässt sich nicht anwenden: ${e.message}`, "notation-Block und measure der Kacheln prüfen."));
            }
        }
        const notationSpec = Boolean(spec) && source.isNotationSpec(spec);
        const broken = findings.some(f => f.code === "SPEC" && f.level === "error");
        const runs = all.filter(r => (!wanted || wanted.has(r.code)) &&
            (r.scope === "spec" ? notationSpec && !broken : r.scope === "report" ? Boolean(reportDir) : Boolean(appDir)));
        if (spec && !notationSpec && all.some(r => r.scope === "spec")) {
            notes.push("Spec ohne Notation (specVersion 2 oder notation-Block): Regeln für die Spec übersprungen.");
        } else if (notationSpec && broken && all.some(r => r.scope === "spec")) {
            notes.push("Regeln für die Spec übersprungen: erst die SPEC-Fehler beheben.");
        }
        const scan = async (kind, dir) => {
            if (!dir || !runs.some(r => r.scope === kind)) { return null; }
            try { const fn = await scanners[kind](); return { dir, charts: fn(dir) }; }
            catch (e) { throw new InputError(`${kind === "report" ? "Bericht" : "App"} ${dir} lässt sich nicht lesen: ${e.message}`); }
        };
        const ctx = {
            spec, applied, model, catalog, ROLES,
            notation: pi => (typeof source.resolveNotation === "function" ? source.resolveNotation(spec, pi) : fallbackNotation(spec, pi)),
            report: await scan("report", reportDir),
            app: await scan("app", appDir),
            data,
            ptr,
        };
        for (const rule of runs) { findings.push(...await runRule(rule, ctx)); }
    }
    if (spec) { findings = applyWaivers(spec, findings); }
    if (wanted) { findings = findings.filter(f => wanted.has(f.code)); }
    return { pages: base.pages, tiles: base.tiles, findings, counts: countFindings(findings), notes };
}

/**
 * Alle Patches der Befunde (ohne Ausnahme) nacheinander auf die Spec anwenden.
 * @returns {{ spec: object, applied: object[], skipped: object[] }} applied/skipped: { code, page, tile[, reason] }
 */
export function fixSpec(spec, findings) {
    const withPatch = findings.filter(f => Array.isArray(f.patch) && f.patch.length && !f.waived);
    const res = applyPatches(spec, withPatch.map(f => f.patch));
    const who = f => ({ code: f.code, page: f.page, tile: f.tile });
    return {
        spec: res.doc,
        applied: res.applied.map(i => who(withPatch[i])),
        skipped: res.skipped.map(s => ({ ...who(withPatch[s.index]), reason: s.reason })),
    };
}

/** Spec so schreiben wie dwg tile add (2 Leerzeichen, Zeilenumbruch am Ende), damit der Diff klein bleibt */
export function writeSpec(file, spec) {
    fs.writeFileSync(file, JSON.stringify(spec, null, 2) + "\n");
}
