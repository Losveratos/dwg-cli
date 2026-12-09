// Regel-Engine für dwg check --notation (docs/notation.md, 3.1 bis 3.3).
// Lädt die Regeln aus rules/lib/rules/<CODE>.mjs (eine Datei je Regel, Paket 2.3; Dateien mit _ am Anfang sind
// Hilfsmodule), baut den Kontext ctx, ergänzt code, rule und die Standardstufe, wendet notation.waive an und filtert
// --only. --fix wendet die Patches in höchstens zehn Runden an (rules/lib/patch.mjs) und prüft erneut. Eine Regel, die
// wirft, ergibt einen Fehlerbefund mit ihrem Code; der lässt sich nicht ausnehmen.
// scope ist "spec", "report", "app" oder eine Liste davon: "spec" gilt nur für Specs mit Notation (Entscheidung 1),
// "report" nur mit --report, "app" nur mit --app. Die Scans (rules/lib/scan-report.mjs, scan-app.mjs) werden erst
// geladen, wenn eine Regel mit diesem scope läuft.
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
/** Codes, die nicht aus Regelmodulen kommen: check selbst, applyNotation, Ausnahmen */
export const ENGINE_CODES = ["SPEC", "FIELD", "VALUE_TYPE", "DAX_MEASURE", "TIME_FILTER", "FONT", "FORMAT", "IMAGE", "PLACEHOLDER", "NOTATION", "WAIVE_UNUSED"];
const CODE_RX = /^[A-Z][A-Z0-9_]*$/;
/** Meldungen, die sich nicht ausnehmen lassen: eine kaputte Spec bleibt kaputt, eine Ausnahme nimmt sich nicht selbst aus */
const NOT_WAIVABLE = new Set(["SPEC", "FIELD", "WAIVE_UNUSED"]);
/** Abbruch- und Ladefehler von Regeln und applyNotation: nie ausgenommen */
const FATAL = new WeakSet();
const fatal = f => { FATAL.add(f); return f; };

/** Aufruf- oder Lesefehler (dwg check: Exit 2) */
export class InputError extends Error {}

/** JSON-Pointer in die Spec, mit ~0/~1-Escaping */
export const ptr = {
    spec: (...rest) => formatPointer(rest),
    page: (pi, ...rest) => formatPointer("pages", pi, rest),
    tile: (pi, ti, ...rest) => formatPointer("pages", pi, "tiles", ti, rest),
};

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isSpecError = f => (f.code === "SPEC" || f.code === "FIELD") && f.level === "error";

// ---- Regeln laden

const loaded = new Map();

/** scope einer Regel als Liste; null, wenn ungültig */
function scopesOf(scope) {
    const list = scope == null ? ["spec"] : [].concat(scope);
    return list.length && list.every(s => SCOPES.includes(s)) && new Set(list).size === list.length ? list : null;
}

/**
 * Alle Regeln eines Ordners (*.mjs, alphabetisch; Dateien mit _ am Anfang sind Hilfsmodule). Ein fehlender oder leerer
 * Ordner ergibt keine Regeln. Ein Modul, das sich nicht laden lässt oder nicht dem Regelformat folgt, ergibt einen
 * Fehlerbefund mit dem Dateinamen als Code.
 * @returns {Promise<{ rules: object[], findings: object[] }>} rules[].scopes ist immer eine Liste
 */
export async function loadRules(dir = RULES_DIR) {
    const key = path.resolve(dir);
    if (loaded.has(key)) { return loaded.get(key); }
    const rules = [], findings = [];
    const files = fs.existsSync(key) ? fs.readdirSync(key).filter(f => f.endsWith(".mjs") && !f.startsWith("_")).sort() : [];
    for (const file of files) {
        const code = path.basename(file, ".mjs");
        const bad = msg => findings.push(fatal(finding("error", code, null, null, `Regel ${file} lässt sich nicht verwenden: ${msg}`,
            "Regelmodul nach docs/notation.md 3.1 aufbauen (export default { code, level, rule, summary, scope, check }).")));
        let mod;
        try { mod = (await import(pathToFileURL(path.join(key, file)).href)).default; }
        catch (e) { bad(e.message); continue; }
        if (!isObj(mod)) { bad("kein export default mit einem Objekt."); continue; }
        if (typeof mod.code !== "string" || !CODE_RX.test(mod.code)) { bad("code fehlt oder ist nicht GROSS_MIT_UNTERSTRICH."); continue; }
        if (mod.code !== code) { bad(`code „${mod.code}“ passt nicht zum Dateinamen.`); continue; }
        if (ENGINE_CODES.includes(code)) { bad(`${code} ist ein Code der Engine.`); continue; }
        if (typeof mod.check !== "function") { bad("check(ctx) fehlt."); continue; }
        if (mod.level != null && !LEVELS.includes(mod.level)) { bad(`level „${mod.level}“ gibt es nicht (${LEVELS.join(", ")}).`); continue; }
        const scopes = scopesOf(mod.scope);
        if (!scopes) { bad(`scope „${[].concat(mod.scope).join(", ")}“ gibt es nicht (${SCOPES.join(", ")} oder eine Liste davon).`); continue; }
        rules.push({ level: "warn", rule: null, summary: "", ...mod, scope: mod.scope ?? "spec", scopes });
    }
    const out = { rules, findings };
    loaded.set(key, out);
    return out;
}

/** alle Codes, die ein Befund haben kann: Engine plus Regeln des Ordners (auch die, die sich nicht laden ließen) */
export async function knownCodes(dir = RULES_DIR) {
    const { rules, findings } = await loadRules(dir);
    return new Set([...ENGINE_CODES, ...rules.map(r => r.code), ...findings.map(f => f.code)]);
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

/** Eine Regel ausführen; was sie wirft oder falsch liefert, wird zum Fehlerbefund mit ihrem Code (nicht ausnehmbar) */
async function runRule(rule, ctx) {
    const broken = msg => [fatal({ level: "error", code: rule.code, page: null, tile: null, text: `Regel ${rule.code} ist abgebrochen: ${msg}`,
        hint: "Die übrigen Regeln liefen weiter. Fehler in der Regel beheben oder melden.", patch: null, rule: rule.rule ?? null })];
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

/**
 * Ausnahmen der Spec und der Seiten. Aufbau und Pflicht-reason prüft specProblems (notationProblems in
 * notation/lib/source.mjs) als SPEC-Fehler; hier zählt nur, was gültig ist, eine Ausnahme ohne reason greift nie.
 * Eine Seiten-Ausnahme gilt nur auf ihrer Seite: `page` hat dort nichts zu suchen (SPEC-Fehler), Seiten ohne Namen
 * bilden keine Einträge (Befunde nennen die Seite über den Namen).
 */
function waiveEntries(spec) {
    const out = [], problems = [];
    const collect = (block, where, base, pageName) => {
        if (!isObj(block) || !Array.isArray(block.waive)) { return; }
        block.waive.forEach((w, i) => {
            if (!isObj(w) || typeof w.rule !== "string" || !w.rule || typeof w.reason !== "string" || !w.reason.trim()) { return; }
            if ([w.page, w.tile].some(v => v != null && (typeof v !== "string" || !v))) { return; }
            const at = `${where}notation.waive, Ausnahme ${i + 1} (${w.rule})`;
            if (NOT_WAIVABLE.has(w.rule)) {
                problems.push(finding("error", "SPEC", pageName, null, `${at}: ${w.rule} lässt sich nicht ausnehmen.`,
                    "Den Fehler in der Spec beheben und die Ausnahme streichen."));
                return;
            }
            if (pageName != null && w.page != null) {
                problems.push(finding("error", "SPEC", pageName, null, `${at}: page gehört nicht in eine Ausnahme der Seite, sie gilt ohnehin nur hier.`,
                    "page streichen oder die Ausnahme in den notation-Block der Spec verschieben."));
                return;
            }
            out.push({ rule: w.rule, page: pageName ?? w.page ?? null, tile: w.tile ?? null, reason: w.reason.trim(), at, path: formatPointer(base, "waive", i) });
        });
    };
    collect(spec?.notation, "", ["notation"], null);
    for (const [pi, page] of (Array.isArray(spec?.pages) ? spec.pages : []).entries()) {
        if (isObj(page) && typeof page.name === "string" && page.name) { collect(page.notation, `Seite „${page.name}“, `, ["pages", pi, "notation"], page.name); }
    }
    return { entries: out, problems };
}

/**
 * notation.waive anwenden: Treffer über rule und optional page (Name oder id der Seite) und tile. Der Befund bleibt
 * mit `waived` (Begründung) stehen und zählt nicht. Abbruch- und Ladefehler von Regeln, SPEC und FIELD lassen sich
 * nicht ausnehmen. Mit `evaluated` (Codes, die in diesem Lauf geprüft wurden) meldet sie Ausnahmen, die keinen Befund
 * treffen, als WAIVE_UNUSED (Hinweis, Patch entfernt die Ausnahme); mit `known` auch Ausnahmen für unbekannte Codes.
 * @returns {object[]} Befunde (neue Objekte), ergänzt um SPEC-Fehler und WAIVE_UNUSED
 */
export function applyWaivers(spec, findings, { evaluated = null, known = null } = {}) {
    const { entries, problems } = waiveEntries(spec);
    const pages = Array.isArray(spec?.pages) ? spec.pages.filter(isObj) : [];
    const pageIs = (name, want) => name === want || pages.some(p => p.id === want && p.name === name);
    const used = new Set();
    const out = findings.map(f => {
        if (NOT_WAIVABLE.has(f.code) || FATAL.has(f)) { return f; }
        const w = entries.find(e => e.rule === f.code && (e.page == null || pageIs(f.page, e.page)) && (e.tile == null || e.tile === f.tile));
        if (!w) { return f; }
        used.add(w);
        return { ...f, waived: w.reason };
    });
    const crashed = new Set(findings.filter(f => FATAL.has(f)).map(f => f.code));
    const unused = [];
    for (const e of entries) {
        if (used.has(e) || crashed.has(e.rule)) { continue; }
        const where = [e.page != null && `Seite „${e.page}“`, e.tile != null && `Kachel ${e.tile}`].filter(Boolean).join(", ");
        if (known && !known.has(e.rule)) {
            unused.push({ ...finding("info", "WAIVE_UNUSED", e.page, e.tile, `${e.at}: Regel ${e.rule} gibt es nicht.`,
                "Code der Regel prüfen (dwg check --only nennt die bekannten Codes) oder die Ausnahme streichen.") });
        } else if (evaluated?.has(e.rule)) {
            unused.push({ ...finding("info", "WAIVE_UNUSED", e.page, e.tile, `${e.at}${where ? ` für ${where}` : ""} trifft keinen Befund.`,
                "Die Ausnahme ist überflüssig; --fix entfernt sie. Sonst page und tile prüfen."), patch: [{ op: "remove", path: e.path }] });
        }
    }
    return [...out, ...problems, ...unused];
}

// ---- Eingaben

/**
 * Dateien lesen; jeder Fehler ist ein InputError (Exit 2).
 * @returns {{ spec: object|null, model: object|null, reportDir: string|null, appDir: string|null, data: string|null }}
 */
export function readInputs({ specFile = null, modelDir = null, reportDir = null, appDir = null, data = null } = {}) {
    const wrap = fn => { try { return fn(); } catch (e) { throw new InputError(e.message); } };
    const dir = (p, what) => { if (p && !fs.existsSync(p)) { throw new InputError(`${what} ${p} nicht gefunden.`); } return p; };
    return {
        spec: specFile ? wrap(() => readSpec(specFile)) : null,
        specDir: specFile ? path.dirname(path.resolve(specFile)) : null,
        model: modelDir ? wrap(() => readModel(modelDir)) : null,
        reportDir: dir(reportDir, "Bericht"),
        appDir: dir(appDir, "App"),
        data: dir(data, "Daten"),
    };
}

/** Rayfin-Layout (packages/frontend): nur dort prüft check die Schriften; der App-Scan geht auch ohne */
export const isRayfinApp = appDir => fs.existsSync(path.join(appDir, "packages", "frontend"));

/** einfacher Ersatz, falls notation/lib/source.mjs kein resolveNotation hat */
function fallbackNotation(spec, pi) {
    const page = Array.isArray(spec?.pages) ? spec.pages[pi] : null;
    return { ...(isObj(spec?.notation) ? spec.notation : {}), ...(isObj(page?.notation) ? page.notation : {}) };
}

const DEFAULT_SCANNERS = {
    report: async () => (await import("./scan-report.mjs")).scanReport,
    app: async () => (await import("./scan-app.mjs")).scanApp,
};

/**
 * Eine Prüfung: Meldungen von check (SPEC, FIELD, VALUE_TYPE, DAX_MEASURE, TIME_FILTER, FONT), mit notation auch applyNotation und die Regeln,
 * dann Ausnahmen und --only. Wurden Regeln für die Spec wegen SPEC-Fehlern übersprungen, bleiben die SPEC-Fehler auch
 * mit --only stehen.
 * @param {object} o
 * @param {object|null} o.spec            gelesene Spec (oder null, nur --app/--report)
 * @param {object|null} o.model           readModel(...) oder null
 * @param {string|null} o.reportDir       --report
 * @param {string|null} o.appDir          --app
 * @param {boolean} o.notation            Regelkatalog zuschalten
 * @param {string|null} o.data            --data, nur an ctx
 * @param {string[]|null} o.only          nur diese Codes
 * @param {string} [o.rulesDir]           Regelordner (Tests)
 * @param {object} [o.scanners]           { report: async () => scanReport, app: async () => scanApp } (Tests)
 * @returns {Promise<{ pages: number|null, tiles: number|null, findings: object[], counts: object, notes: string[],
 *   unfiltered: object[], notationSkipped: boolean }>} unfiltered: alle Befunde vor --only; notationSkipped: mit notation
 *   eine Spec ohne Notation, die Regeln für die Spec liefen nicht (dwg check --strict endet dann mit Exit 1)
 */
export async function runCheck({ spec = null, model = null, reportDir = null, appDir = null, notation = false, data = null, only = null,
    rulesDir = RULES_DIR, scanners = DEFAULT_SCANNERS, specDir = null } = {}) {
    const base = spec ? await checkSpecFile(spec, { model, specDir }) : { pages: null, tiles: null, findings: [] };
    let findings = [...base.findings];
    const evaluated = new Set(spec ? ["SPEC", "FIELD", "VALUE_TYPE", "DAX_MEASURE", "TIME_FILTER", "FORMAT", "IMAGE", "PLACEHOLDER"] : []);
    if (appDir && isRayfinApp(appDir)) {
        try { findings.push(...fontFindings(appDir)); } catch (e) { throw new InputError(e.message); }
        evaluated.add("FONT");
    }
    const notes = [];
    const wanted = only?.length ? new Set(only) : null;
    let keepSpec = false, known = null, notationSkipped = false;

    if (notation) {
        const { rules: all, findings: loadProblems } = await loadRules(rulesDir);
        known = await knownCodes(rulesDir);
        findings.push(...loadProblems);
        const catalog = loadCatalog();
        const { ROLES } = await import(pathToFileURL(path.join(DIST, "dwg-visuals.js")).href);
        let applied = { spec, findings: [], tiles: [] };
        if (spec) {
            try {
                applied = applyNotation(spec, catalog, model);
                findings.push(...(applied.findings ?? []).map(f => ({ level: "warn", code: "NOTATION", page: null, tile: null, hint: null, patch: null, rule: null, ...f })));
            } catch (e) {
                findings.push(fatal(finding("error", "NOTATION", null, null, `Die Notation lässt sich nicht anwenden: ${e.message}`, "notation-Block und measure der Kacheln prüfen.")));
            }
            evaluated.add("NOTATION");
        }
        const notationSpec = Boolean(spec) && source.isNotationSpec(spec);
        // nur die Meldungen von check zählen (ein Regelmodul namens SPEC.mjs ist ein Ladefehler, keine kaputte Spec)
        const broken = base.findings.some(f => f.code === "SPEC" && f.level === "error");
        const active = { spec: notationSpec && !broken, report: Boolean(reportDir), app: Boolean(appDir) };
        const runs = all.filter(r => (!wanted || wanted.has(r.code)) && r.scopes.some(s => active[s]));
        const specRules = all.filter(r => r.scopes.includes("spec") && (!wanted || wanted.has(r.code)));
        if (spec && !notationSpec && specRules.length) {
            notes.push('Spec ohne Notation (specVersion 2 oder notation-Block): Regeln für die Spec übersprungen. ' +
                'Nächster Schritt: "specVersion": 2 in die Spec setzen und erneut prüfen.');
            notationSkipped = true;
        } else if (notationSpec && broken && specRules.length) {
            notes.push("Regeln für die Spec übersprungen: erst die SPEC-Fehler beheben.");
            keepSpec = true;
        }
        const scan = async (kind, dir) => {
            if (!dir || !runs.some(r => r.scopes.includes(kind))) { return null; }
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
        for (const rule of runs) { findings.push(...await runRule(rule, ctx)); evaluated.add(rule.code); }
    }
    if (spec) { findings = applyWaivers(spec, findings, { evaluated, known }); }
    const unfiltered = findings;
    if (wanted) { findings = findings.filter(f => wanted.has(f.code) || (keepSpec && f.code === "SPEC" && f.level === "error")); }
    return { pages: base.pages, tiles: base.tiles, findings, counts: countFindings(findings), notes, unfiltered, notationSkipped };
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

const errKey = f => `${f.code}|${f.page ?? ""}|${f.tile ?? ""}|${f.text}`;

/**
 * --fix: prüfen, Patches anwenden, erneut prüfen, solange Patches greifen (höchstens maxRounds Runden). Ein Patch, der in
 * einer Runde übersprungen wird (Konflikt mit einem früheren), kommt in der nächsten Runde dran.
 * @returns {Promise<{ first: object, result: object, spec: object, applied: object[], skipped: object[], pending: number,
 *   rounds: number, broken: object[] }>} skipped: Patches, die am Ende nicht passen; pending: Patches, die nach der
 *   letzten Runde noch greifen würden; broken: SPEC- und FIELD-Fehler, die erst durch die Patches entstanden
 */
export async function fixLoop(opts, { maxRounds = 10 } = {}) {
    const first = await runCheck(opts);
    let result = first, spec = opts.spec, rounds = 0;
    const applied = [];
    while (rounds < maxRounds) {
        const fx = fixSpec(spec, result.findings);
        if (!fx.applied.length) { break; }
        rounds++;
        applied.push(...fx.applied);
        spec = fx.spec;
        result = await runCheck({ ...opts, spec });
    }
    const rest = fixSpec(spec, result.findings);
    const before = new Set(first.unfiltered.filter(isSpecError).map(errKey));
    const broken = result.unfiltered.filter(f => isSpecError(f) && !before.has(errKey(f)));
    return { first, result, spec, applied, skipped: rest.applied.length ? [] : rest.skipped, pending: rest.applied.length, rounds, broken };
}

/** Spec so schreiben wie dwg tile add (2 Leerzeichen, Zeilenumbruch am Ende), damit der Diff klein bleibt */
export function writeSpec(file, spec) {
    fs.writeFileSync(file, JSON.stringify(spec, null, 2) + "\n");
}
