// Unit-Tests für die Laufzeit-Skala (scale/src/measure.ts, scale/src/solve.ts; docs/notation.md 4.3 bis 4.5).
// Braucht visuals/dist (gebauter Adapter).
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const {
    readScale, tileAxes, solveGroup, checkGroup, scaleObjects, explicitScale, groupTiles, roundUpAmount, symSpan,
} = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

/** Messwert wie aus readScale */
const m = (axis, min, max, len, extra = {}) => ({
    axis, dir: "v", min, max, len, zero: null, px: null, fixed: null, path: null, cell: null, zoom: null, kind: null, cap: null, ...extra,
});
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
/** px je Einheit, die eine Kachel nach der Injektion zeichnet (Visual: Domain [min, max(Daten, fixedMax)]) */
const pxAfter = (base, fixedMax) => base.len / (Math.max(base.max, fixedMax ?? 0) - (base.min ?? 0));

/** Fake-Element: nur querySelectorAll und getAttribute */
const fakeEl = attrs => ({ getAttribute: k => (k in attrs ? attrs[k] : null) });
const fakeRoot = list => {
    const seen = [];
    return { seen, querySelectorAll(sel) { seen.push(sel); return list.map(fakeEl); } };
};

await test("zwei Säulenkacheln verschiedener Höhe und Daten: gleiche px je Einheit nach Injektion", () => {
    const a = m("base", 0, 80, 300);   // 3,75 px je Einheit
    const b = m("base", 0, 120, 200);  // 1,667 px je Einheit, braucht am meisten Platz
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: a, fixed: false },
        { id: "b", visual: "chartkitchen", base: b, fixed: false },
    ]);
    close(r.s, 200 / 120);
    close(r.tiles.a.fixedMax, 180);    // L / s(G) = 300 / (200/120)
    close(r.tiles.b.fixedMax, 120);
    assert.ok(r.tiles.a.fixedMax >= a.max && r.tiles.b.fixedMax >= b.max, "Injektion nie kleiner als die Domain");
    close(pxAfter(a, r.tiles.a.fixedMax), pxAfter(b, r.tiles.b.fixedMax));
    close(pxAfter(a, r.tiles.a.fixedMax), r.s);
    assert.deepEqual(r.problems, []);
    // gleiche Werte, gleiche Längen: 60 Einheiten in beiden Kacheln
    close(60 * pxAfter(a, r.tiles.a.fixedMax), 60 * pxAfter(b, r.tiles.b.fixedMax));
});

await test("Δ-Panel ChartKitchen: fixedVarMax im selben Verhältnis, Aufteilung bleibt", () => {
    const aB = m("base", 0, 80, 300), aV = m("var", -10, 20, 90);
    const bB = m("base", 0, 120, 200), bV = m("var", -30, 30, 100);
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: aB, var: aV, fixed: false },
        { id: "b", visual: "chartkitchen", base: bB, var: bV, fixed: false },
    ]);
    // r_a = 3,75 / 1,667 = 2,25: Δ-Spanne 30 → 67,5, symmetrisch ±33,75
    close(r.tiles.a.fixedVarMax, 33.75);
    const spanVar = 2 * r.tiles.a.fixedVarMax;
    close(spanVar / r.tiles.a.fixedMax, (aV.max - aV.min) / (aB.max - aB.min));
    // b gibt den Maßstab vor: Δ-Domain bleibt [-30, 30]
    close(r.tiles.b.fixedVarMax, 30);
    // symSpan: einseitige Δ-Domain [0, 10] auf Spanne 15 → [-5, 10]; auf 30 → ±15; nicht größer → kleinere Seite
    close(symSpan(0, 10, 15), 5);
    close(symSpan(0, 10, 30), 15);
    assert.equal(symSpan(0, 10, 10), null);
    close(symSpan(-4, 10, 14), 4);
});

await test("Δ-Spalten P&L: Δ begrenzt den Maßstab, fixedVarMax = L∆ / (2 · s(G))", () => {
    const p1 = { id: "p1", visual: "pnl", base: m("base", 0, 100, 200, { dir: "h" }), var: m("var", -50, 50, 50, { dir: "h" }), fixed: false };
    const p2 = { id: "p2", visual: "pnl", base: m("base", 0, 100, 200, { dir: "h" }), var: m("var", -10, 10, 50, { dir: "h" }), fixed: false };
    const r = solveGroup([p1, p2]);
    close(r.s, 0.5);                   // p1: Δ ±50 auf 50 px → 0,5 px je Einheit, gilt für beide Skalen
    close(r.tiles.p2.fixedMax, 400);
    close(r.tiles.p2.fixedVarMax, 50); // 50 / (2 · 0,5)
    close(r.tiles.p1.fixedVarMax, 50);
    close(p2.var.len / (2 * r.tiles.p2.fixedVarMax), r.s);
});

await test("feste Kachel: behält ihren Maßstab, Fall 5 wenn eine andere mehr Platz braucht", () => {
    const r = solveGroup([
        { id: "fest", visual: "chartkitchen", base: m("base", 0, 80, 300), var: m("var", -10, 10, 50), fixed: true },
        { id: "frei", visual: "chartkitchen", base: m("base", 0, 120, 200), fixed: false },
    ]);
    assert.deepEqual(r.tiles.fest, { fixedMax: null, fixedVarMax: null });
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].case, 5);
    assert.equal(r.problems[0].tile, "fest");
    assert.match(r.problems[0].text, /fest/);
    // feste Kachel mit kleinerem Maßstab gibt ihn vor, die freie streckt sich: kein Befund
    const ok = solveGroup([
        { id: "fest", visual: "chartkitchen", base: m("base", 0, 300, 300), fixed: true },
        { id: "frei", visual: "chartkitchen", base: m("base", 0, 50, 200), fixed: false },
    ]);
    close(ok.s, 1);
    close(ok.tiles.frei.fixedMax, 200);
    assert.deepEqual(ok.problems, []);
    // explicitScale: fixedMax oder capOverflow ist fest, fixedVarMax nur für Δ
    assert.deepEqual(explicitScale("chartkitchen", { scale: { capOverflow: true } }), { fixed: true, fixedVar: false });
    assert.deepEqual(explicitScale("chartkitchen", { scale: { fixedVarMax: 5 } }), { fixed: false, fixedVar: true });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMax: "1m" } }), { fixed: true, fixedVar: false });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMax: "" } }), { fixed: false, fixedVar: false });
});

await test("negative Werte: Fall 6, Injektion kappt nichts", () => {
    const neg = m("base", -20, 80, 300);  // 3 px je Einheit
    const pos = m("base", 0, 50, 200);    // 4 px je Einheit
    const r = solveGroup([
        { id: "neg", visual: "chartkitchen", base: neg, fixed: false },
        { id: "pos", visual: "chartkitchen", base: pos, fixed: false },
    ]);
    close(r.s, 3);
    assert.deepEqual(r.problems.map(p => [p.case, p.tile]), [[6, "neg"]]);
    assert.match(r.problems[0].text, /negative Werte/);
    close(r.tiles.neg.fixedMax, 80);      // min + L / s(G) = -20 + 100
    close(r.tiles.pos.fixedMax, 200 / 3);
    assert.ok(r.tiles.neg.fixedMax >= neg.max && r.tiles.pos.fixedMax >= pos.max);
});

await test("leere Kachel trägt nichts bei, Gruppe mit einer Domain bekommt nichts", () => {
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 80, 300), fixed: false },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 120, 200), fixed: false },
        { id: "leer", visual: "chartkitchen", base: null, fixed: false },
        { id: "null", visual: "chartkitchen", base: m("base", 0, 0, 200), fixed: false },
    ]);
    close(r.s, 200 / 120);
    assert.deepEqual(r.tiles.leer, { fixedMax: null, fixedVarMax: null });
    assert.deepEqual(r.tiles.null, { fixedMax: null, fixedVarMax: null });
    const one = solveGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 80, 300), fixed: false },
        { id: "leer", visual: "chartkitchen", base: null, fixed: false },
    ]);
    assert.deepEqual(one.tiles.a, { fixedMax: null, fixedVarMax: null });
    const none = solveGroup([{ id: "leer", visual: "pnl", base: null, fixed: false }]);
    assert.equal(none.s, null);
    assert.deepEqual(solveGroup([]), { s: null, tiles: {}, problems: [] });
});

await test("P&L-Text ohne Tausendertrenner und aufgerundet, ChartKitchen als Zahl", () => {
    assert.deepEqual(scaleObjects("pnl", 45123456.7, 1234.5678), { numbers: { fixedMax: "45123500", fixedVarMax: "1234.57" } });
    assert.deepEqual(scaleObjects("chartkitchen", 45123456.7, 1234.5678), { scale: { fixedMax: 45123500, fixedVarMax: 1234.57 } });
    assert.equal(roundUpAmount(45000000), "45000000");
    assert.equal(roundUpAmount(1234567890), "1234570000");
    assert.equal(roundUpAmount(0.000123456789), "0.000123457");
    assert.equal(roundUpAmount(180.00000000000003), "180");
    assert.equal(roundUpAmount(66.66666666666667), "66.6667");
    assert.equal(roundUpAmount(0), null);
    assert.equal(roundUpAmount(null), null);
    for (const v of [45123456.7, 1234.5678, 66.66666666666667, 0.3, 987654321.123]) {
        const t = roundUpAmount(v);
        assert.match(t, /^\d+(\.\d+)?$/, t);
        assert.ok(Number(t) >= v - 1e-9 * v, `${t} < ${v}`);
        assert.ok(Number(t) <= v * (1 + 1e-5), `${t} zu grob für ${v}`);
    }
    assert.deepEqual(scaleObjects("pnl", null, null), {});
    assert.deepEqual(scaleObjects("table", 100, 10), {});
});

await test("explizite Werte bleiben", () => {
    assert.deepEqual(scaleObjects("chartkitchen", 100, 20, { scale: { fixedMax: 50 } }), { scale: { fixedVarMax: 20 } });
    assert.deepEqual(scaleObjects("pnl", 100, 20, { numbers: { fixedMax: "1m", fixedVarMax: "5k" } }), {});
    // 0 bzw. leerer Text heißt automatisch und zählt nicht als explizit
    assert.deepEqual(scaleObjects("chartkitchen", 100, null, { scale: { fixedMax: 0 } }), { scale: { fixedMax: 100 } });
    assert.deepEqual(scaleObjects("pnl", 100, null, { numbers: { fixedMax: "" } }), { numbers: { fixedMax: "100" } });
    // fixedVar: nur das Δ bleibt frei von Injektion
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 80, 300), var: m("var", -10, 20, 90), fixed: false, fixedVar: true },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 120, 200), fixed: false },
    ]);
    close(r.tiles.a.fixedMax, 180);
    assert.equal(r.tiles.a.fixedVarMax, null);
});

await test("readScale mit Fake-Element: mit und ohne Attribute", () => {
    const root = fakeRoot([
        { "data-icd": "scale", "data-axis": "base", "data-dir": "v", "data-min": "0", "data-max": "45000000", "data-len": "312.5",
            "data-zero": "312.5", "data-px": "0.0000069444", "data-fixed": "1", "data-path": "combined", "data-cell": "",
            "data-zoom": "1", "data-kind": "columns", "data-cap": "0" },
        { "data-icd": "scale", "data-axis": "var", "data-min": "-1.5e6", "data-max": "x", "data-cell": "2", "data-zoom": "4", "data-fixed": "ja" },
        { "data-icd": "scale" },
    ]);
    const list = readScale(root);
    assert.deepEqual(root.seen, ['[data-icd="scale"]']);
    assert.equal(list.length, 3);
    assert.deepEqual(list[0], { axis: "base", dir: "v", min: 0, max: 45000000, len: 312.5, zero: 312.5, px: 0.0000069444,
        fixed: true, path: "combined", cell: null, zoom: 1, kind: "columns", cap: false });
    assert.deepEqual(list[1], { axis: "var", dir: null, min: -1500000, max: null, len: null, zero: null, px: null,
        fixed: null, path: null, cell: 2, zoom: 4, kind: null, cap: null });
    assert.deepEqual(Object.values(list[2]).filter(v => v !== null), []);
    // Stand vor K3: keine Elemente
    assert.deepEqual(readScale(fakeRoot([])), []);
    assert.deepEqual(readScale(null), []);
    // tileAxes: Element ohne Zelle vor Zellen
    const axes = tileAxes([m("base", 0, 5, 50, { cell: 1 }), m("base", 0, 9, 90), m("var", -1, 1, 20, { cell: 0 })]);
    assert.equal(axes.base.max, 9);
    assert.equal(axes.var.cell, 0);
    assert.deepEqual(tileAxes([]), { base: null, var: null });
});

await test("checkGroup: innerhalb und außerhalb 1 px", () => {
    const s = 200 / 120;
    const ok = checkGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 180, 300.8), fixed: false },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 120, 200), fixed: false },
    ], s);
    assert.deepEqual(ok, []);
    const bad = checkGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 180, 302), fixed: false },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 120, 200), fixed: false },
        { id: "fest", visual: "chartkitchen", base: m("base", 0, 100, 400), fixed: true },
    ], { s });
    assert.deepEqual(bad.map(p => [p.case, p.tile, p.axis]), [[6, "a", "base"]]);
    assert.match(bad[0].text, /2,0 px/);
    // Δ-Achse mit Lupe ×4: Länge = Spanne · s · 4
    const zoomed = checkGroup([
        { id: "a", visual: "chartkitchen", base: m("base", 0, 180, 300), var: m("var", -6, 6, 12 * s * 4, { zoom: 4 }), fixed: false },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 120, 200), var: m("var", -3, 3, 6 * s * 4 + 3, { zoom: 4 }), fixed: false },
    ], s);
    assert.deepEqual(zoomed.map(p => [p.case, p.tile, p.axis]), [[6, "b", "var"]]);
});

await test("checkGroup: Pfadwechsel und Lupe in der Gruppe", () => {
    const s = 1;
    const tile = (id, p, zoom = null) => ({ id, visual: "chartkitchen", base: m("base", 0, 100, 100, { path: p }),
        var: m("var", -10, 10, 20 * (zoom ?? 1), { path: p, zoom }), fixed: false });
    const r = checkGroup([tile("a", "combined", 2), tile("b", "separate", 2), tile("c", "combined", 4)], s);
    assert.deepEqual(r.map(p => [p.case, p.tile]), [[6, "b"], [6, "c"]]);
    assert.match(r[0].text, /„separate“ statt „combined“/);
    assert.match(r[1].text, /×4 statt ×2/);
    assert.deepEqual(checkGroup([tile("a", "combined"), tile("b", "combined")], s), []);
});

await test("Durchgang 3: Injektion wird im Verhältnis nachgeführt", () => {
    // Visual polstert die Domain um 2 %: fixedMax 180 zeichnet [0, 183,6]
    const s = 200 / 120;
    const pass2 = [
        { id: "a", visual: "chartkitchen", base: m("base", 0, 183.6, 300), fixed: false },
        { id: "b", visual: "chartkitchen", base: m("base", 0, 122.4, 200), fixed: false },
    ];
    assert.equal(checkGroup(pass2, s).length, 2);
    const r = solveGroup(pass2, { s, previous: { a: { fixedMax: 180 }, b: { fixedMax: 120 } } });
    close(r.s, s);
    // gepolstert ergibt das wieder L / s(G)
    close(r.tiles.a.fixedMax * 1.02, 300 / s, 1e-9);
    close(r.tiles.b.fixedMax * 1.02, 200 / s, 1e-9);
});

await test("groupTiles: Gruppen aus dem Feld scale, Small Multiples für sich", () => {
    const tiles = [
        { id: "a", visual: "chartkitchen", scale: { group: "EUR|v|page", unit: "EUR", dir: "v" } },
        { id: "b", visual: "pnl", scale: { group: "EUR|h|page", unit: "EUR", dir: "h" } },
        { id: "c", visual: "chartkitchen", scale: { group: "EUR|v|page", unit: "EUR", dir: "v" } },
        { id: "d", visual: "chartkitchen", scale: { group: null, unit: null, dir: "v" } },
        { id: "e", visual: "chartkitchen" },
        { id: "sm", visual: "chartkitchen", bindings: { multiples: "'Region'[Name]" }, scale: { group: "EUR|v|vergleich", unit: "EUR", dir: "v" } },
        { id: "f", visual: "chartkitchen", scale: { group: "EUR|v|vergleich", unit: "EUR", dir: "v" } },
    ];
    const g = groupTiles(tiles);
    assert.deepEqual(g.map(x => [x.group, x.tiles.map(t => t.id)]), [
        ["EUR|v|page", ["a", "c"]],
        ["EUR|h|page", ["b"]],
        ["EUR|v|multiples:sm", ["sm"]],
        ["EUR|v|vergleich", ["f"]],
    ]);
    assert.deepEqual(groupTiles([]), []);
});

console.log(`scale: ${n} Tests ok`);
