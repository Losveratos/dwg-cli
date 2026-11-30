// Prüft die Template-IDs in den Hints von CHART_TYPE gegen den Katalog (der Fixture-Läufer vergleicht text/hint nicht).
//   node rules/test/chart-type-hints.mjs
import assert from "node:assert/strict";
import rule, { ALT } from "../lib/rules/CHART_TYPE.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";

const catalog = loadCatalog();
const ids = new Set(catalog.templates.filter(t => t.visual === "chartkitchen").map(t => t.id));
const title = id => catalog.templates.find(t => t.visual === "chartkitchen" && t.id === id)?.title.de ?? "";
let n = 0;
for (const kind of ["pie", "donut", "gauge", "funnel", "radar"]) {
    const [f] = rule.check({ report: { charts: [{ kind, page: "S", visual: "v", visualType: "x" }] } });
    const named = [...f.hint.matchAll(/\bC\d\d\b/g)].map(m => m[0]);
    assert.ok(named.length, `${kind}: Hint nennt kein Template`);
    for (const id of named) { assert.ok(ids.has(id), `${kind}: Template ${id} gibt es nicht im Katalog`); }
    // der Text vor der ID passt zum Titel im Katalog (z. B. „Balken mit Plan-Abweichung (C04)“)
    for (const id of ALT[kind].ids) { assert.ok(f.hint.includes(`${title(id)} (${id})`), `${kind}: ${id} heißt im Katalog „${title(id)}“`); }
    assert.ok(!/\.\.\.|…\.|\.\./.test(f.hint), `${kind}: doppeltes Satzzeichen im Hint`);
    n++;
}
console.log(`CHART_TYPE-Hints: ${n} Arten ok`);
