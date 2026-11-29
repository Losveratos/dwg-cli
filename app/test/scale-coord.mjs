// Seitenweite Skala in der App (Paket 2.5a): ScaleCoordinator aus app/templates/dwg-scale.ts ohne Browser. Die Kacheln
// sind ein lineares Modell einer ChartKitchen-Säulenkachel (feste Achsenlänge, Domain [min(0, Daten, fixedMin),
// max(Daten, fixedMax)], data-fixed wie im Visual), gemeldet wird, was tileAxes(readScale(el)) liefern würde.
//
//   node app/test/scale-coord.mjs
import assert from "node:assert/strict";
import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "scale-coord");
fs.mkdirSync(OUT, { recursive: true });
const outfile = path.join(OUT, "dwg-scale.mjs");
await esbuild.build({
    entryPoints: [path.join(ROOT, "app", "templates", "dwg-scale.ts")],
    bundle: true, format: "esm", platform: "node", outfile, logLevel: "error",
    plugins: [{
        name: "vendor",
        setup(b) {
            b.onResolve({ filter: /dwg-visuals\.js$/ }, () => ({ path: path.join(ROOT, "visuals", "dist", "dwg-visuals.js") }));
        },
    }],
});
const { ScaleCoordinator, scaleGroupsOf, SCALE_TIMEOUT_MS } = await import(pathToFileURL(outfile).href);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

const tile = (id, extra = {}) => ({
    id, visual: "chartkitchen", rect: [0, 0, 100, 100], bindings: { category: "'K'[k]", actual: "[AC]" },
    objects: { chart: { orientation: "columns" } }, scale: { group: "EUR|v|page", unit: "EUR", dir: "v" }, ...extra,
});
/** Messung einer Kachel mit Achsenlänge len, Daten [lo, hi] und ihren Skalen-Objekten; Marke gepolstert wie im Visual */
function axes(len, [lo, hi], objects = {}) {
    const fm = Number(objects.scale?.fixedMax ?? 0), fn = Number(objects.scale?.fixedMin ?? 0);
    const mx = fm > 0 ? Math.max(hi, fm) : hi;
    const mn = Math.min(0, lo, fn < 0 ? fn : 0);
    const fixed = fm > 0 && mx === fm && (mn === 0 || mn === fn);
    const S = mx - mn;
    const min = mn < 0 ? mn - 0.02 * S : mn, max = mx > 0 ? mx + 0.02 * S : mx;
    return { base: { axis: "base", dir: "v", min, max, len, zero: null, px: len / (max - min), fixed, path: "same", cell: null, zoom: null, kind: "columns", cap: false, panel: "main", break: null }, var: null };
}
function clock() {
    let t = 0;
    const timers = [];
    return {
        now: () => t,
        schedule: (fn, ms) => timers.push({ at: t + ms, fn }),
        advance(ms) { t += ms; for (const x of timers.splice(0)) { if (x.at <= t) { x.fn(); } else { timers.push(x); } } },
    };
}
const px = (c, id, len, data, tiles) => {
    const t = tiles.find(x => x.id === id);
    const objects = { ...t.objects, ...c.objectsFor(t) };
    const a = axes(len, data, objects);
    c.report(id, c.round(id), a);
    return a.base.len / (a.base.max - a.base.min);
};

test("ohne Gruppe (Spec ohne Notation, eine Kachel je Gruppe): keine Koordination", () => {
    assert.equal(new ScaleCoordinator([tile("a", { scale: undefined }), tile("b", { scale: undefined })]).active, false);
    assert.equal(new ScaleCoordinator([tile("a"), tile("b", { scale: { group: "EUR|h|page", unit: "EUR", dir: "h" } })]).active, false);
    assert.deepEqual(scaleGroupsOf([tile("a"), tile("b")]).map(g => g.tiles.length), [2]);
});

test("Messung 1 unsichtbar, Injektion, Nachmessung gleich: Gruppe fertig, gleicher Maßstab", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    let changes = 0;
    c.subscribe(() => changes++);
    c.setContext("k1");
    assert.equal(c.hidden("a"), true);
    assert.deepEqual(c.objectsFor(tiles[0]), {});
    px(c, "a", 300, [0, 100], tiles);
    assert.equal(c.state("a").phase, "measure");
    px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "follow");
    assert.equal(c.hidden("a"), false);
    assert.equal(c.objectsFor(tiles[0]).scale.fixedMax, 180);
    assert.deepEqual(c.objectsFor(tiles[1]), {});
    const sa = px(c, "a", 300, [0, 100], tiles), sb = px(c, "b", 200, [0, 120], tiles);
    assert.ok(Math.abs(sa - sb) * 180 <= 1, `${sa} ${sb}`);
    assert.equal(c.state("a").phase, "done");
    assert.deepEqual(c.problems("a"), []);
    assert.ok(changes >= 3);
});

test("Meldung mit alter Runde zählt nicht; vor dem ersten Kontext auch nicht", () => {
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { schedule: () => {}, onProblems: () => {} });
    c.report("a", 0, axes(300, [0, 100]));
    c.report("b", 0, axes(200, [0, 120]));
    assert.equal(c.state("a").phase, "measure");
    c.setContext("k1");
    c.report("a", c.round("a") - 1, axes(300, [0, 100]));
    c.report("b", c.round("b"), axes(200, [0, 120]));
    assert.equal(c.state("a").phase, "measure");
});

test("Klick-Auswahl friert ein, kleinere Daten halten den Maßstab, gesprengte Skala misst neu, Aufheben nimmt die Lösung", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    const s = c.state("a").s;
    c.setSelection("Jan");
    assert.equal(c.state("b").frozen, true);
    assert.equal(c.objectsFor(tiles[1]).scale.fixedMax, 120);
    const sa = px(c, "a", 300, [0, 40], tiles), sb = px(c, "b", 200, [0, 50], tiles);
    assert.ok(Math.abs(sa - s) < 1e-9 && Math.abs(sb - s) < 1e-9, `${sa} ${sb} ${s}`);
    assert.equal(c.state("a").phase, "done");
    px(c, "b", 200, [0, 150], tiles);
    assert.equal(c.state("b").phase, "measure");
    assert.equal(c.hidden("b"), true);
    c.setSelection(null);
    assert.equal(c.state("a").phase, "follow");
    assert.equal(c.objectsFor(tiles[0]).scale.fixedMax, 180);
    assert.deepEqual(c.objectsFor(tiles[1]), {});
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
});

test("Frist: fehlt eine Meldung, rechnet die Gruppe nach SCALE_TIMEOUT_MS mit dem Rest und zeigt die Kacheln", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b"), tile("c")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.hidden("c"), true);
    k.advance(SCALE_TIMEOUT_MS + 20);
    assert.equal(c.hidden("c"), false);
    assert.equal(c.state("a").phase, "follow");
    assert.deepEqual(c.objectsFor(tiles[2]), {});
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    // kommt die Kachel später, misst die Gruppe einmal mit ihr neu
    px(c, "c", 250, [0, 90], tiles);
    assert.equal(c.state("a").phase, "measure");
});

test("negatives Minimum: fixedMin aus Messung 1, Slicer-Wechsel misst neu, Rückwechsel nimmt die gemerkte Lösung", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    c.setContext("2026");
    px(c, "a", 300, [-20, 80], tiles); px(c, "b", 300, [0, 150], tiles);
    assert.equal(c.objectsFor(tiles[0]).scale.fixedMin, -20);
    px(c, "a", 300, [-20, 80], tiles); px(c, "b", 300, [0, 150], tiles);
    assert.equal(c.state("a").phase, "done");
    c.setContext("2025");
    assert.equal(c.state("a").phase, "measure");
    assert.deepEqual(c.objectsFor(tiles[0]), {});
    c.setContext("2026");
    assert.equal(c.state("a").phase, "follow");
    assert.equal(c.objectsFor(tiles[0]).scale.fixedMin, -20);
});

test("gemerkte Lösung nach Leser-Schalter: Prüfung scheitert, Cache verworfen, neu gemessen (Review H1)", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    c.setContext("A");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    c.setContext("B");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    // Leser schaltet b auf YTD: andere Daten, Gruppe misst neu und verwirft die gemerkten Lösungen
    px(c, "b", 200, [0, 400], tiles);
    assert.equal(c.state("a").phase, "measure");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 400], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 400], tiles);
    assert.equal(c.state("a").phase, "done");
    // zurück auf A: keine veraltete Lösung, sondern Messung 1
    c.setContext("A");
    assert.equal(c.state("a").phase, "measure");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 400], tiles);
    const sa = px(c, "a", 300, [0, 100], tiles), sb = px(c, "b", 200, [0, 400], tiles);
    assert.ok(Math.abs(sa - sb) * 400 <= 1, `${sa} ${sb}`);
    assert.equal(c.state("a").phase, "done");
    // gemerkte Lösung, deren Prüfung scheitert (b inzwischen anders ohne Meldung): verwerfen, neu messen
    c.setContext("B");
    c.setContext("A");
    assert.equal(c.state("a").phase, "follow");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 900], tiles);
    assert.equal(c.state("a").phase, "measure");
});

test("neue Auswahl ohne Aufheben: wieder Neumessungen, an der Grenze ein Befund (Review M5)", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const seen = [];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: (g, p) => seen.push(...p) });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    const settleGroup = data => { px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, data, tiles); px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, data, tiles); };
    c.setSelection("Jan");
    for (let i = 0; i < 3; i++) { px(c, "b", 200, [0, 200 + i * 100], tiles); assert.equal(c.state("b").phase, "measure"); settleGroup([0, 200 + i * 100]); }
    // vierte Sprengung derselben Auswahl: keine Messung mehr, aber ein Befund
    px(c, "b", 200, [0, 900], tiles);
    assert.equal(c.state("b").phase, "done");
    assert.ok(seen.some(p => p.tile === "b" && /Grenze der Neumessungen/.test(p.text)));
    // andere Auswahl: wieder drei Neumessungen
    c.setSelection("Feb");
    px(c, "b", 200, [0, 1200], tiles);
    assert.equal(c.state("b").phase, "measure");
});

test("Nachführung mit Frist: meldet eine Kachel nicht mehr, schließt die Gruppe trotzdem ab (Review N1)", () => {
    const k = clock();
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: () => {} });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "follow");
    px(c, "b", 200, [0, 120], tiles);
    k.advance(SCALE_TIMEOUT_MS + 20);
    assert.notEqual(c.state("a").phase, "follow");
});

test("nach dem Abschluss: gleiche Messung lässt die Gruppe in Ruhe, geänderte Achse (Leser-Schalter) misst neu", () => {
    const tiles = [tile("a"), tile("b")];
    const c = new ScaleCoordinator(tiles, { schedule: () => {}, onProblems: () => {} });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 200, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    px(c, "b", 200, [0, 400], tiles);
    assert.equal(c.state("a").phase, "measure");
});

test("Nachprüfung NP1 bis NP3: bleibender Befund verwirft keine gemerkte Lösung, vierter Schalter ergibt einen Befund", () => {
    const k = clock();
    const tiles = [tile("a", { objects: { chart: { orientation: "columns" }, scale: { fixedMax: 100 } } }), tile("b")];
    const seen = [];
    const c = new ScaleCoordinator(tiles, { now: k.now, schedule: k.schedule, onProblems: (g, p) => seen.push(...p) });
    // feste Kachel a mit kleinerem Maßstab als b braucht: Fall 5 bleibt stehen
    c.setContext("A");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 100, [0, 120], tiles);
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 100, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    assert.ok(c.problems("a").length, "Fall 5 an der festen Kachel");
    // NP1: Rückwechsel mit demselben Befund: Lösung bleibt, keine unsichtbare Messung
    c.setContext("B");
    c.setContext("A");
    assert.equal(c.state("a").phase, "follow");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 100, [0, 120], tiles);
    assert.equal(c.state("a").phase, "done");
    // NP2: Auswahl, die Kachel mit bleibendem Basis-Befund meldet wieder dasselbe: keine Neumessung
    c.setSelection("Jan");
    px(c, "a", 300, [0, 100], tiles);
    assert.equal(c.state("a").phase, "done");
    c.setSelection(null);
    // NP3: viermal Leser-Schalter im selben Kontext, beim vierten bleibt ein Befund
    const t2 = [tile("a"), tile("b")];
    const d = new ScaleCoordinator(t2, { now: k.now, schedule: k.schedule, onProblems: (g, p) => seen.push(...p) });
    d.setContext("A");
    const settle = data => { px(d, "a", 300, [0, 100], t2); px(d, "b", 200, data, t2); px(d, "a", 300, [0, 100], t2); px(d, "b", 200, data, t2); };
    settle([0, 120]);
    for (const data of [[0, 400], [0, 120], [0, 400]]) { px(d, "b", 200, data, t2); assert.equal(d.state("a").phase, "measure"); settle(data); }
    px(d, "b", 200, [0, 120], t2);
    assert.equal(d.state("a").phase, "done");
    assert.ok(seen.some(p => p.tile === "b" && /Darstellung geändert/.test(p.text)));
});

test("explizites fixedMax: feste Kachel bekommt nichts, die andere folgt ihr", () => {
    const tiles = [tile("a", { objects: { chart: { orientation: "columns" }, scale: { fixedMax: 300 } } }), tile("b")];
    const c = new ScaleCoordinator(tiles, { schedule: () => {}, onProblems: () => {} });
    c.setContext("k1");
    px(c, "a", 300, [0, 100], tiles); px(c, "b", 300, [0, 120], tiles);
    assert.deepEqual(c.objectsFor(tiles[0]), {});
    assert.equal(c.objectsFor(tiles[1]).scale.fixedMax, 300);
});

console.log(`scale-coord: ${n} Tests ok`);
