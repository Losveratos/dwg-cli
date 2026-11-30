// Fixture-Läufer für die Notationsregeln (docs/notation.md, 3.1).
//   node rules/test/run.mjs [--fixtures <ordner>] [--rules <ordner>]
// Je Regel rules/test/fixtures/<CODE>/<fall>.spec.json plus <fall>.expected.json (Liste der Befunde ohne text und
// hint; verglichen werden level, code, page, tile, patch, waived, die Reihenfolge zählt nicht) und optional
// <fall>.opts.json: { "model": "...", "report": "...", "app": "...", "data": "...", "only": ["CODE", …] }, Pfade relativ
// zum Repo. Ohne only zählen für den Vergleich nur die Befunde des Ordner-Codes. Ordner, die kein Code sind (z. B. scan/
// von Paket 2.4), überspringt der Läufer; ein Code-Ordner ohne Regel ist ein Fehler, ebenso eine Regel ohne Fall.
// Je Fall: Befunde prüfen, die Spec darf keine SPEC- oder FIELD-Fehler außerhalb von only haben, kein „IBCS“ in text
// oder hint. Dann die Patches wie --fix anwenden (höchstens zehn Runden) und erneut prüfen, über alle Codes
// (Idempotenz): kein Patch bleibt übrig, kein SPEC- oder FIELD-Fehler entsteht, ein Befund mit patch kommt nicht wieder,
// und kein neuer Befund entsteht.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runCheck, readInputs, fixLoop, loadRules, RULES_DIR, ENGINE_CODES } from "../lib/engine.mjs";
import { readJsonFile } from "../../templates/lib/readspec.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
export const FIXTURES_DIR = path.join(HERE, "fixtures");
const CODE_RX = /^[A-Z][A-Z0-9_]*$/;
/** Marke nur im Feld rule; Objektnamen wie ibcsTitle sind klein geschrieben und zählen nicht */
export const BRAND_RX = /\bIBCS\b/;

/** die verglichenen Felder eines Befunds */
export const pick = f => ({ level: f.level, code: f.code, page: f.page ?? null, tile: f.tile ?? null, patch: f.patch ?? null, waived: f.waived ?? null });
/** Schlüssel für den Idempotenz-Vergleich: zwei Befunde derselben Kachel unterscheiden sich über ihre Patch-Pfade */
const key = f => `${f.level} ${f.code} ${f.page ?? "-"}/${f.tile ?? "-"} [${(f.patch ?? []).map(o => `${o.op} ${o.path}`).join(", ")}]`;
const isSpecError = f => (f.code === "SPEC" || f.code === "FIELD") && f.level === "error";
const show = f => `${key(f)}: ${f.text}`;

/** Fälle eines Fixture-Ordners: [{ code, name, base }] */
export function listCases(fixturesDir = FIXTURES_DIR) {
    if (!fs.existsSync(fixturesDir)) { return []; }
    const out = [];
    for (const code of codeDirs(fixturesDir)) {
        for (const f of fs.readdirSync(path.join(fixturesDir, code)).filter(x => x.endsWith(".spec.json")).sort()) {
            const name = f.slice(0, -".spec.json".length);
            out.push({ code, name, base: path.join(fixturesDir, code, name) });
        }
    }
    return out;
}

const codeDirs = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort().filter(c => CODE_RX.test(c) && fs.statSync(path.join(dir, c)).isDirectory()) : []);

/** Ordner ohne Regel und Regeln ohne Fall */
export async function coverage(fixturesDir = FIXTURES_DIR, rulesDir = RULES_DIR) {
    const { rules } = await loadRules(rulesDir);
    const codes = new Set(rules.map(r => r.code));
    const withCases = new Set(listCases(fixturesDir).map(c => c.code));
    return [
        ...codeDirs(fixturesDir).filter(c => !codes.has(c) && !ENGINE_CODES.includes(c)).map(c => `Fixture-Ordner ${c}: keine Regel mit diesem Code.`),
        ...rules.filter(r => !withCases.has(r.code)).map(r => `Regel ${r.code}: kein Fixture-Fall unter ${path.relative(ROOT, fixturesDir)}/${r.code}/.`),
    ];
}

/** Liste a ohne die Elemente von b (Multimenge) */
function minus(a, b, k) {
    const rest = b.map(k);
    return a.filter(x => { const i = rest.indexOf(k(x)); if (i >= 0) { rest.splice(i, 1); return false; } return true; });
}

/** Ein Fall; wirft mit einer lesbaren Meldung, wenn er nicht stimmt. Liefert die Befunde beider Läufe. */
export async function runCase({ code, base }, { rulesDir = RULES_DIR, scanners } = {}) {
    const spec = readJsonFile(`${base}.spec.json`, "Spec");
    const expected = readJsonFile(`${base}.expected.json`, "Erwartung");
    if (!Array.isArray(expected)) { throw new Error(`${base}.expected.json muss eine Liste von Befunden sein.`); }
    const opts = fs.existsSync(`${base}.opts.json`) ? readJsonFile(`${base}.opts.json`, "Optionen") : {};
    const rel = p => (typeof p === "string" && p ? path.resolve(ROOT, p) : null);
    const inputs = readInputs({ modelDir: rel(opts.model), reportDir: rel(opts.report), appDir: rel(opts.app), data: rel(opts.data) });
    const only = new Set(Array.isArray(opts.only) && opts.only.length ? opts.only : [code]);
    const o = { ...inputs, notation: true, rulesDir, ...(scanners ? { scanners } : {}) };

    const all1 = (await runCheck({ ...o, spec })).findings;
    const branded = all1.find(f => BRAND_RX.test(f.text ?? "") || BRAND_RX.test(f.hint ?? ""));
    if (branded) { throw new Error(`„IBCS“ in text oder hint (nur rule darf es nennen): ${branded.code}: ${branded.text} ${branded.hint ?? ""}`); }
    const invalid = all1.filter(f => isSpecError(f) && !only.has(f.code));
    if (invalid.length) { throw new Error(`Fixture-Spec ist ungültig:\n      ${invalid.map(f => f.text).join("\n      ")}`); }
    const first = all1.filter(f => only.has(f.code));
    const j = f => JSON.stringify(pick(f));
    const missing = minus(expected, first, j), extra = minus(first, expected, j);
    if (missing.length || extra.length) {
        throw new Error(`Befunde passen nicht.${missing.length ? `\n    erwartet, aber nicht erhalten:\n      ${missing.map(j).join("\n      ")}` : ""}` +
            `${extra.length ? `\n    erhalten, aber nicht erwartet:\n      ${extra.map(f => `${j(f)}\n        ${f.text}`).join("\n      ")}` : ""}`);
    }

    // Idempotenz: Patches wie --fix anwenden (Runden), dann alle Codes gegen den ersten Lauf
    const fx = await fixLoop({ ...o, spec, only: [...only] });
    if (fx.broken.length) { throw new Error(`Patch erzeugt SPEC- oder FIELD-Fehler:\n      ${fx.broken.map(f => f.text).join("\n      ")}`); }
    if (fx.pending) { throw new Error(`nach ${fx.rounds} Runden greifen noch ${fx.pending} Patches (kein fester Stand).`); }
    if (fx.skipped.length) { throw new Error(`Patches passen auch nach ${fx.rounds} Runden nicht: ${fx.skipped.map(s => `${s.code} ${s.page ?? ""}/${s.tile ?? ""}: ${s.reason}`).join("; ")}`); }
    const second = (await runCheck({ ...o, spec: fx.spec })).findings;
    const specErr = second.filter(isSpecError);
    if (specErr.length) { throw new Error(`nach den Patches SPEC- oder FIELD-Fehler:\n      ${specErr.map(f => f.text).join("\n      ")}`); }
    const pool = all1.filter(f => !(only.has(f.code) && f.patch && !f.waived));
    const left = minus(second, pool, key);
    if (left.length) {
        const patched = all1.filter(f => only.has(f.code) && f.patch && !f.waived).map(key);
        throw new Error(left.map(f => `${patched.includes(key(f)) ? "Befund kommt nach dem Patch wieder" : "Patch erzeugt einen neuen Befund"}: ${show(f)}`).join("\n    "));
    }
    return { first, second, patched: fx.spec, rounds: fx.rounds };
}

/** Alle Fälle; Ausgabe je Fall, Rückgabe { cases, failed, coverage } (coverage: Ordner ohne Regel, Regeln ohne Fall) */
export async function runFixtures({ fixturesDir = FIXTURES_DIR, rulesDir = RULES_DIR, scanners, log = console.log, requireCoverage = true } = {}) {
    const cases = listCases(fixturesDir);
    let failed = 0;
    for (const c of cases) {
        try { await runCase(c, { rulesDir, scanners }); log(`  ok  ${c.code}/${c.name}`); }
        catch (e) { failed++; log(`  FEHLER  ${c.code}/${c.name}: ${e.message}`); }
    }
    const gaps = await coverage(fixturesDir, rulesDir);
    if (requireCoverage) { for (const g of gaps) { failed++; log(`  FEHLER  ${g}`); } }
    return { cases: cases.length, failed, coverage: gaps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const argv = process.argv.slice(2);
    const opt = k => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : undefined; };
    const r = await runFixtures({ fixturesDir: opt("fixtures"), rulesDir: opt("rules") });
    if (r.failed) { console.log(`Regel-Fixtures: ${r.failed} Fehler bei ${r.cases} Fällen`); process.exit(1); }
    console.log(`Regel-Fixtures: ${r.cases} Fälle ok`);
}
