// dwg model scaffold --apply mit te an einer Kopie des Fixtures Unvollstaendig:
// Kontenplan, Szenarien, bis Ist, Gesamtjahr, Sortierung, Kennzahl-Gruppe schreiben, te validate ohne Fehler,
// danach model check ohne Rot und scaffold ohne offene Änderung bis auf Forecast.
// Ohne te (CI) übersprungen. Dauert rund 2 bis 3 Minuten (te script lädt Roslyn).
//
//   node model/test/apply.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { teAvailable } from "../lib/apply.mjs";
import { modelCheck } from "../lib/check.mjs";
import { readModelTree } from "../lib/read.mjs";
import { planScaffold } from "../lib/plan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const FIX = path.join(HERE, "fixtures");

if (!teAvailable().ok) {
    console.log("  übersprungen: te nicht gefunden (DWG_TE oder te im PATH)\n\nModell --apply: übersprungen");
    process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-apply-"));
const dir = path.join(tmp, "Unvollstaendig.SemanticModel");
fs.cpSync(path.join(FIX, "Unvollstaendig.SemanticModel"), dir, { recursive: true });
let failed = 0;
const ok = async (label, fn) => {
    try { await fn(); console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 6).join("\n       ")}`); process.exitCode = 1; }
};

const t0 = Date.now();
const r = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "model", "scaffold", "--model", dir, "--accounts", path.join(FIX, "kontenplan.csv"), "--deltas", "--apply", "--json"],
    { encoding: "utf8", timeout: 900000 });
const out = r.stdout ? JSON.parse(r.stdout) : null;

await ok(`scaffold --apply: Exit 0, te validate ohne Fehler (${Math.round((Date.now() - t0) / 1000)} s)`, () => {
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(out.result.ok, true, JSON.stringify(out.result));
});
await ok("TMDL: Konto mit Sortierspalten, Kennzahl-Gruppe, Kalender markiert, neue Measures", () => {
    const m = readModelTree(dir);
    assert.equal(m.tables.get("Konto").columns.get("L1").sortBy, "L1 Sort");
    assert.deepEqual(m.tables.get("Kennzahl").calculationGroup.items.map(i => i.name), ["Umsatz", "Kosten"]);
    assert.equal(m.tables.get("Kalender").dataCategory, "Time");
    assert.equal(m.tables.get("Kalender").columns.get("Monatsname").sortBy, "Monat");
    const f = m.tables.get("Fakten").measures;
    for (const n of ["Umsatz PY", "Umsatz PL bis Ist", "Umsatz PL FY", "GuV AC", "GuV PY", "Kennzahl AC"]) { assert.ok(f.has(n), `${n} fehlt`); }
    assert.ok(m.relationships.some(x => x.from.join(".") === "Fakten.KontoID" && x.to.join(".") === "Konto.KontoID"));
});
await ok("danach: model check ohne Rot, scaffold hat nichts mehr anzulegen", async () => {
    const c = await modelCheck({ modelDir: dir });
    assert.equal(c.counts.red, 0, JSON.stringify(c.items.map(i => [i.id, i.status])));
    const p = planScaffold(readModelTree(dir), {});
    assert.deepEqual(p.actions.map(a => a.name ?? a.kind), []);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\nModell --apply: ${failed} Fehler` : "\nModell --apply: 3/3 grün");
