// Fixture-Läufer für die Notationsregeln (docs/notation.md, 3.1).
//   node rules/test/run.mjs [--fixtures <ordner>] [--rules <ordner>]
// Je Regel rules/test/fixtures/<CODE>/<fall>.spec.json plus <fall>.expected.json (Liste der Befunde ohne text und
// hint; verglichen werden level, code, page, tile, patch, waived, die Reihenfolge zählt nicht) und optional
// <fall>.opts.json: { "model": "...", "report": "...", "app": "...", "data": "...", "only": ["CODE", …] }, Pfade relativ
// zum Repo. Ohne only zählen nur die Befunde des Ordner-Codes. Ordner, die kein Code sind (z. B. scan/ von Paket 2.4),
// überspringt der Läufer.
// Je Fall: Befunde prüfen, die Spec darf keine SPEC- oder FIELD-Fehler außerhalb von only haben, kein „IBCS“ in text
// oder hint, dann alle Patches anwenden und erneut prüfen (Idempotenz): ein Befund mit patch kommt nicht wieder, und
// kein neuer Befund entsteht.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runCheck, readInputs, fixSpec, RULES_DIR } from "../lib/engine.mjs";
import { readJsonFile } from "../../templates/lib/readspec.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
export const FIXTURES_DIR = path.join(HERE, "fixtures");
const CODE_RX = /^[A-Z][A-Z0-9_]*$/;
/** Marke nur im Feld rule; Objektnamen wie ibcsTitle sind klein geschrieben und zählen nicht */
export const BRAND_RX = /\bIBCS\b/;

/** die verglichenen Felder eines Befunds */
export const pick = f => ({ level: f.level, code: f.code, page: f.page ?? null, tile: f.tile ?? null, patch: f.patch ?? null, waived: f.waived ?? null });
const key = f => `${f.code}|${f.page ?? ""}|${f.tile ?? ""}|${f.level}`;
const sorted = list => list.map(pick).map(f => JSON.stringify(f)).sort();

/** Fälle eines Fixture-Ordners: [{ code, name, base }] */
export function listCases(fixturesDir = FIXTURES_DIR) {
    if (!fs.existsSync(fixturesDir)) { return []; }
    const out = [];
    for (const code of fs.readdirSync(fixturesDir).sort()) {
        const dir = path.join(fixturesDir, code);
        if (!CODE_RX.test(code) || !fs.statSync(dir).isDirectory()) { continue; }
        for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".spec.json")).sort()) {
            const name = f.slice(0, -".spec.json".length);
            out.push({ code, name, base: path.join(dir, name) });
        }
    }
    return out;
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
    const run = async s => (await runCheck({ ...inputs, spec: s, notation: true, rulesDir, scanners })).findings;

    const all1 = await run(spec);
    const branded = all1.find(f => BRAND_RX.test(f.text ?? "") || BRAND_RX.test(f.hint ?? ""));
    if (branded) { throw new Error(`„IBCS“ in text oder hint (nur rule darf es nennen): ${branded.code}: ${branded.text} ${branded.hint ?? ""}`); }
    const invalid = all1.filter(f => (f.code === "SPEC" || f.code === "FIELD") && f.level === "error" && !only.has(f.code));
    if (invalid.length) { throw new Error(`Fixture-Spec ist ungültig:\n      ${invalid.map(f => f.text).join("\n      ")}`); }
    const first = all1.filter(f => only.has(f.code));
    const got = sorted(first), want = sorted(expected);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
        throw new Error(`Befunde passen nicht.\n    erwartet:\n      ${want.join("\n      ") || "(keine)"}\n    erhalten:\n      ${got.join("\n      ") || "(keine)"}`);
    }

    // Idempotenz: alle Patches anwenden, zweiter Lauf
    const fx = fixSpec(spec, first);
    if (fx.skipped.length) { throw new Error(`Patches übersprungen: ${fx.skipped.map(s => `${s.code} ${s.page ?? ""}/${s.tile ?? ""}: ${s.reason}`).join("; ")}`); }
    const second = (await run(fx.spec)).filter(f => only.has(f.code));
    const pool = first.filter(f => f.patch == null || f.waived);
    for (const f of second) {
        const i = pool.findIndex(p => key(p) === key(f));
        if (i >= 0) { pool.splice(i, 1); continue; }
        const back = first.some(p => p.patch && !p.waived && key(p) === key(f));
        throw new Error(`${back ? "Befund kommt nach dem Patch wieder" : "Patch erzeugt einen neuen Befund"}: ${f.level} ${f.code} ${f.page ?? ""}/${f.tile ?? ""}: ${f.text}`);
    }
    return { first, second, patched: fx.spec };
}

/** Alle Fälle; Ausgabe je Fall, Rückgabe { cases, failed } */
export async function runFixtures({ fixturesDir = FIXTURES_DIR, rulesDir = RULES_DIR, scanners, log = console.log } = {}) {
    const cases = listCases(fixturesDir);
    let failed = 0;
    for (const c of cases) {
        try { await runCase(c, { rulesDir, scanners }); log(`  ok  ${c.code}/${c.name}`); }
        catch (e) { failed++; log(`  FEHLER  ${c.code}/${c.name}: ${e.message}`); }
    }
    return { cases: cases.length, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const argv = process.argv.slice(2);
    const opt = k => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : undefined; };
    const r = await runFixtures({ fixturesDir: opt("fixtures"), rulesDir: opt("rules") });
    if (r.failed) { console.log(`Regel-Fixtures: ${r.failed} von ${r.cases} Fällen fehlgeschlagen`); process.exit(1); }
    console.log(`Regel-Fixtures: ${r.cases} Fälle ok`);
}
