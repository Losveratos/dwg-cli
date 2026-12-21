// Rundweg App-Spec → MockupKitchen → App-Spec für die Rollen und Arten, die beim Live-Rundlauf (`mockup open`, `pull`,
// `import --base`) verloren gingen oder falsch gemeldet wurden. Fixture: mockup/test/rundweg/cockpit.app.json
// (synthetisches Management-Cockpit, dazu zwei Seiten mit Fläche, Index, Marimekko, Kumuliert, Zeitpfad, Anteil, GuV).
//   1. Export: die Arten, die MockupKitchen ab 0.11 eigen zeichnet, kommen als diese Art an (nicht als Säulen/Linie)
//   2. mit --base: Spec kommt unverändert zurück
//   3. ohne --base: Art, Modus und feste Optionen kommen über den Konverter zurück
//   4. Rollen in MockupKitchen geändert: Rollen ohne Platz dort (Karte je Kategorie, Forecast im Stapel, Kontenrollen,
//      Serie im Scatter, Small Multiples im Zeitpfad) bleiben aus --base
//   5. kein falscher Hinweis „weder fcFlag noch forecast“, wenn forecast gebunden ist
//   node mockup/test/rundweg.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateOf, specOf, nodeIds, mockupKindOf, MK_VERSION } from "../lib/export.mjs";
import { buildSpec, runSkill, prepareBase, mergeBase } from "../lib/import.mjs";
import { checkSpec } from "../../app/lib/app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "rundweg", "cockpit.app.json");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) {
    console.log("  --  Rundweg übersprungen: Python 3 fehlt (Import nutzt den Konverter des Skills)");
    process.exit(0);
}

const app = readJson(FIXTURE);
const ids = nodeIds(app);
const where = id => { for (const [pi, p] of app.pages.entries()) { const ti = p.tiles.findIndex(t => t.id === id); if (ti >= 0) { return { pi, ti, tile: p.tiles[ti], sid: ids.get(`${pi}:${ti}`) }; } } throw new Error(id); };
/** Rundlauf wie export → MockupKitchen (mutate ändert die Export-Spec) → import [--base] */
function roundTrip({ base = false, mutate } = {}) {
    const mockup = specOf(stateOf(app).state);
    if (mutate) { mutate(mockup); }
    const prep = base ? prepareBase(app) : null;
    const built = buildSpec(mockup, runSkill(mockup), { pageSize: prep?.pageSize });
    return { mockup, ...(prep ? mergeBase(built.spec, mockup, prep) : built) };
}
const visualOf = (mockup, id) => { const w = where(id); return mockup.pages[w.pi].visuals.find(v => v.stableId === w.sid); };
const tileOf = (spec, id) => spec.pages[where(id).pi].tiles.find(t => t.id === id);

const plain = roundTrip();
const based = roundTrip({ base: true });

test("Export: Fläche, Index, Marimekko, Kumuliert, Zeitpfad und Anteil mit Small Multiples als eigene Art", () => {
    const m = plain.mockup;
    assert.equal(m.meta.version, MK_VERSION);
    const expect = { flaeche: ["areastack", { stackShape: "area" }], index: ["lineidx", { lineSeries: true, lineIndex: "base100" }],
        mix: ["marimekko", { stackNormalize: "pct100", stackThickness: "total" }], kumuliert: ["cumline", { cumulative: true, cumulativeKind: "qtd" }],
        pfad: ["scatpath", { scatterPath: "line", scatterPlay: true }], anteil: ["bubshare", { scatterTotalBubble: true }], bruecke: ["wfint", null] };
    for (const [id, [kind, props]] of Object.entries(expect)) {
        const v = visualOf(m, id);
        assert.equal(v.kind, kind, id);
        for (const [k, x] of Object.entries(props ?? {})) { assert.equal(v.chartKitchenProps?.[k], x, `${id}: ${k}`); }
    }
    assert.deepEqual(visualOf(m, "anteil").analysis.smallMultiples, { field: "Sparte.Sparte" });
    assert.ok(visualOf(m, "anteil").roles.multiples, "Anteil: Small Multiples");
    assert.ok(visualOf(m, "index").roles.series && visualOf(m, "flaeche").roles.series, "Serie bei Fläche und Index");
});

test("mit --base: die Spec kommt unverändert zurück", () => {
    assert.deepStrictEqual(based.spec, clone(app));
});

test("ohne --base: Modus und feste Optionen kommen über den Konverter zurück", () => {
    const chart = id => tileOf(plain.spec, id).objects.chart;
    assert.equal(chart("flaeche").stackShape, "area");
    assert.equal(chart("index").lineIndex, "base100");
    assert.equal(chart("mix").stackThickness, "total");
    assert.equal(chart("kumuliert").cumulativeKind, "qtd");
    assert.equal(chart("pfad").scatterPath, "line");
    assert.equal(chart("bruecke").orientation, "catbridge");
    assert.equal(tileOf(plain.spec, "anteil").bindings.multiples, "'Sparte'[Sparte]");
    assert.equal(tileOf(plain.spec, "pfad").bindings.series, "'Kunde'[Region]");
    checkSpec(plain.spec);
});

test("Rollen in MockupKitchen geändert: Rollen ohne Platz dort bleiben aus --base", () => {
    const other = { table: "Fakten", name: "Andere AC", kind: "measure", ref: "Fakten.Andere AC", isNew: false };
    const cases = { kpis: "indicator", sparten_karten: "indicator", flaeche: "ac", index: "ac", gruppen: "y", guv: "ac", pfad: "y" };
    // wie MockupKitchen: Rolle und beim P&L-Visual auch der Bucket (den liest der Konverter)
    const r = roundTrip({ base: true, mutate: m => { for (const [id, role] of Object.entries(cases)) {
        const v = visualOf(m, id); v.roles[role] = [other];
        if (v.customVisual) { v.customVisual.buckets[role] = [{ ref: other.ref, kind: "measure", isNew: false }]; }
    } } });
    for (const id of Object.keys(cases)) {
        const old = where(id).tile, t = tileOf(r.spec, id);
        const lost = mockupKindOf(old).lostRoles;
        assert.ok(lost.length, `${id}: Fall ohne verlorene Rolle`);
        for (const role of lost) { assert.deepEqual(t.bindings[role], old.bindings[role], `${id}: Rolle ${role}`); }
        assert.equal([].concat(t.bindings.actual ?? t.bindings.ac)[0], "'Fakten'[Andere AC]", `${id}: Änderung aus MockupKitchen`);
        assert.ok(r.hints.some(h => h.includes(`Kachel ${id}:`) && h.includes("aus --base behalten")), `${id}: Hinweis`);
    }
    // KPI-Karten je Kennzahl: Kategorie und Sortierung bleiben
    assert.deepEqual(tileOf(r.spec, "kpis").sortBy, where("kpis").tile.sortBy);
    checkSpec(r.spec);
});

test("Art in MockupKitchen gewechselt: keine Rolle aus --base", () => {
    const r = roundTrip({ base: true, mutate: m => { const v = visualOf(m, "flaeche"); v.kind = "stackcol"; delete v.chartKitchenProps; } });
    assert.equal(tileOf(r.spec, "flaeche").bindings.forecast, undefined);
});

test("Hinweise: kein „weder fcFlag noch forecast“ bei gebundenem Forecast, Szenario mit FC ohne Forecast meldet weiter", () => {
    const fc = h => /fcFlag/.test(h) && /weder/.test(h);
    assert.ok(!based.hints.some(fc), based.hints.filter(fc).join("\n"));
    assert.ok(!plain.hints.some(fc), plain.hints.filter(fc).join("\n"));
    assert.equal(visualOf(plain.mockup, "auftragseingang").scenario, "AC/PL/FC");
    const r = roundTrip({ mutate: m => { const v = visualOf(m, "sparten"); v.scenario = "AC/FC"; v.roles.ref = []; } });
    assert.ok(r.hints.some(fc), r.hints.join("\n"));
});

test("Herkunft im Rundlauf Kitchen → dwg → Kitchen: meta.addOnly und pages[].framedFrom bleiben", () => {
    // MockupKitchen-Export aus einem bestehenden Projekt (Einstieg „Bestehendes Projekt“, Seiten gerahmt)
    const mk = readJson(path.join(HERE, "beispiel", "mockup-spec.json"));
    mk.meta.addOnly = true;
    mk.pages[0].framedFrom = { name: "Umsatz (alt)", page: "ReportSection01" };
    const first = buildSpec(mk, runSkill(mk), {});
    assert.deepEqual(first.spec.deploy, { addOnly: true });
    assert.deepEqual(first.spec.pages[0].framedFrom, { name: "Umsatz (alt)", page: "ReportSection01" });
    assert.equal(first.spec.pages[1].framedFrom, undefined);
    // zurück nach MockupKitchen: Arbeitsdatei und Export-Spec tragen die Herkunft
    const { state } = stateOf(first.spec);
    assert.ok(state.source?.pbir);
    assert.deepEqual(state.pages[0].framedFrom, mk.pages[0].framedFrom);
    const again = specOf(state);
    assert.equal(again.meta.addOnly, true);
    assert.deepEqual(again.pages.map(p => p.framedFrom ?? null), [mk.pages[0].framedFrom, null]);
    // und noch einmal zu dwg, mit und ohne --base: dieselbe Herkunft
    const second = buildSpec(again, runSkill(again), {});
    assert.deepEqual(second.spec.deploy, first.spec.deploy);
    assert.deepEqual(second.spec.pages.map(p => p.framedFrom), first.spec.pages.map(p => p.framedFrom));
    const prep = prepareBase(first.spec);
    const merged = mergeBase(buildSpec(again, runSkill(again), { pageSize: prep.pageSize }).spec, again, prep);
    assert.deepStrictEqual(merged.spec, clone(first.spec));
    // die Cockpit-Spec mit deploy.addOnly: mit --base unverändert
    const withAdd = { ...clone(app), deploy: { addOnly: true } };
    const m2 = specOf(stateOf(withAdd).state);
    assert.equal(m2.meta.addOnly, true);
    const p2 = prepareBase(withAdd);
    assert.deepStrictEqual(mergeBase(buildSpec(m2, runSkill(m2), { pageSize: p2.pageSize }).spec, m2, p2).spec, clone(withAdd));
});

console.log(`mockup rundweg: ${n} Tests grün`);
