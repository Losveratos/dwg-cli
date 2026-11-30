// Unit-Tests für die Laufzeit-Skala (scale/src/measure.ts, scale/src/solve.ts; docs/notation.md 4.3 bis 4.5).
// Braucht visuals/dist (gebauter Adapter). Geprüft wird gegen Modelle der Visuals, nachgebaut aus den Quellen von
// Kitchen 536970c und 9a6248f (ChartKitchen visual.ts panelGeom/sameScaleSplit/makePanelScale mit Polster 2 % je belegter
// Seite, P&L megatable.ts Phantome; die P&L-Marke im Modell ohne Beschriftungsraum),
// nicht gegen die Formeln aus solve.ts.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const {
    readScale, tileAxes, solveGroup, checkGroup, scaleObjects, explicitScale, groupTiles, roundUpAmount, symSpan, unpadded, MAX_MEASURES,
} = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

/** Messwert wie aus readScale */
const M = (axis, min, max, len, extra = {}) => ({
    axis, dir: "v", min, max, len, zero: null, px: null, fixed: null, path: null, cell: null, zoom: null, kind: null, cap: null, ...extra,
});
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

// ---- Modell ChartKitchen (visual.ts: fixedMax/fixedVarMax als Mindest-Maximum, panelGeom, sameScaleSplit, Lupe)
const ZOOM = [2, 4, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
// makePanelScale: Polster 2 % der Spanne je belegter Seite (Säulen und Balken auch im Δ-Panel; beide Enden nur beim
// Δ-Panel des Wasserfalls); die Marke (K3) meldet die gepolsterte Domain und die ganze Plotlänge
const geom = ([mn, mx], pad, both = false) => {
    const lo = both || mn < 0, hi = both || mx > 0;
    const raw = mx - mn;
    return { ov: (hi ? pad + 12 : 12) + (lo ? pad : 2), span: raw * (1 + 0.02 * ((lo ? 1 : 0) + (hi ? 1 : 0))), raw,
        lo: mn - (lo ? 0.02 * raw : 0), hi: mx + (hi ? 0.02 * raw : 0) };
};
/** eine ChartKitchen-Säulenkachel: avail px für Basis und Δ, Daten main/abs, wirksame Objekte obj.scale */
function ckTile(avail, dataMain, dataAbs, obj = {}, pad = 16, minPlot = 10) {
    const fm = Number(obj.scale?.fixedMax ?? 0), fv = Number(obj.scale?.fixedVarMax ?? 0), fn = Number(obj.scale?.fixedMin ?? 0);
    // K2: fixedMin < 0 ist ein Höchst-Minimum (kleinere Daten erweitern weiter)
    const main = [fn < 0 ? Math.min(dataMain[0], fn) : dataMain[0], fm > 0 ? Math.max(dataMain[1], fm) : dataMain[1]];
    const b = geom(main, pad);
    if (!dataAbs) {
        const plot = avail - b.ov;
        return { base: M("base", b.lo, b.hi, plot, { px: plot / b.span }), var: null };
    }
    const abs = fv > 0 ? [Math.min(dataAbs[0], -fv), Math.max(dataAbs[1], fv)] : dataAbs;
    const t = geom(abs, pad);
    const free = avail - b.ov - t.ov;
    const solve = f => { const r = f * t.span / b.span; const bp = free / (1 + r); return { bp, tp: r * bp, f }; };
    let best = solve(1);
    if (best.tp > 0 && best.tp < minPlot) { for (const f of ZOOM) { best = solve(f); if (best.tp >= minPlot) { break; } } }
    return {
        base: M("base", b.lo, b.hi, best.bp, { px: best.bp / b.span }),
        var: M("var", t.lo, t.hi, best.tp, { zoom: best.f, px: best.tp / t.span }),
    };
}

// ---- Modell P&L (megatable.ts: Phantome mit Beschriftungsraum, eine Skala für Werte und Δ)
const needs = (els, k) => { let L = 0, R = 0; for (const e of els) { L = Math.max(L, e.a - e.p * k); R = Math.max(R, e.q * k + e.c); } return L + R; };
const solveK = (els, W) => {
    let lo = 0, hi = 1e-3;
    while (needs(els, hi) <= W && hi < 1e7) { hi *= 2; }
    for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (needs(els, m) <= W) { lo = m; } else { hi = m; } }
    return lo;
};
/** P&L-Kachel: Wertspalte W px mit Elementen, Δ-Spalte Wd px; fixedMax/fixedVarMax als Text (parseAmount) */
function pnlTile(W, vals, Wd, deltas, obj = {}) {
    const F = Number(obj.numbers?.fixedMax ?? 0), Fv = Number(obj.numbers?.fixedVarMax ?? 0);
    // Phantom: Zahl des Maximums fett (lblW(fmt.val(F), true)), hier breiteste Datenzahl plus 6 px
    const ve = vals.map(v => ({ p: 0, q: v.q, a: 0, c: v.c }));
    if (F > 0) { ve.push({ p: 0, q: F, a: 0, c: Math.max(...vals.map(v => v.c)) + 6 }); }
    const de = (deltas ?? []).map(d => ({ p: Math.min(0, d.v), q: Math.max(0, d.v), a: d.v < 0 ? d.c : 0, c: d.v > 0 ? d.c : 0 }));
    const dc = Math.max(0, ...(deltas ?? []).map(d => d.c)) + 6;
    if (Fv > 0) { de.push({ p: -Fv, q: 0, a: dc, c: 0 }, { p: 0, q: Fv, a: 0, c: dc }); }
    const kv = solveK(ve, W);
    const kd = de.length ? solveK(de, Wd) : Infinity;
    const k = Math.min(kv, kd);
    const max = Math.max(...ve.map(e => e.q));
    const base = M("base", 0, max, k * max, { dir: "h", px: k });
    if (!de.length) { return { base, var: null }; }
    const lo = Math.min(...de.map(e => e.p)), hi = Math.max(...de.map(e => e.q));
    return { base, var: M("var", lo, hi, k * (hi - lo), { dir: "h", px: k }) };
}

/**
 * Ablauf wie in DwgPage geplant: Messung 1, solveGroup, dann prüfen und nachführen, höchstens MAX_MEASURES Messungen.
 * defs: [{ id, visual, render(objects) → { base, var }, explicit?, fixed?, fixedVar? }]
 */
function run(defs) {
    let objects = Object.fromEntries(defs.map(d => [d.id, d.explicit ?? {}]));
    const measure = () => defs.map(d => ({ id: d.id, visual: d.visual, fixed: !!d.fixed, fixedVar: !!d.fixedVar, ...d.render(objects[d.id]) }));
    const apply = sol => {
        for (const d of defs) {
            const t = sol.tiles[d.id];
            objects[d.id] = { ...(d.explicit ?? {}), ...scaleObjects(d.visual, t.fixedMax, t.fixedVarMax, d.explicit, t.spanMax, t.fixedMin) };
            prev[d.id] = { fixedMax: Number(Object.values(objects[d.id])[0]?.fixedMax ?? 0) || null,
                fixedVarMax: Number(Object.values(objects[d.id])[0]?.fixedVarMax ?? 0) || null,
                fixedMin: Number(Object.values(objects[d.id])[0]?.fixedMin ?? 0) || null };
        }
    };
    const prev = {};
    const firstList = measure();
    const first = Object.fromEntries(firstList.map(m => [m.id, { base: m.base, var: m.var }]));
    let sol = solveGroup(firstList);
    const log = [{ objects: structuredClone(objects), problems: sol.problems, members: firstList }];
    apply(sol);
    let members, problems = [], count = 1;
    while (count < MAX_MEASURES) {
        members = measure(); count++;
        problems = checkGroup(members, sol.s);
        log.push({ objects: structuredClone(objects), problems, members });
        if (!problems.length) { break; }
        if (count === MAX_MEASURES) { break; }
        sol = solveGroup(members, { s: sol.s, previous: prev, first });
        apply(sol);
    }
    return { s: sol.s, members, problems, count, log };
}
/** Abweichung je Kachel in px über die Basis-Achse gegen s, aus dem Modell */
const devOf = (members, s) => Object.fromEntries(members.map(m => [m.id, Math.abs(m.base.len - (m.base.max - m.base.min) * s)]));

await test("zwei Säulenkacheln verschiedener Höhe und Daten: gleiche px je Einheit nach einer Injektion", () => {
    const r = run([
        { id: "a", visual: "chartkitchen", render: o => ckTile(400, [0, 80], null, o) },
        { id: "b", visual: "chartkitchen", render: o => ckTile(250, [0, 120], null, o) },
    ]);
    assert.equal(r.count, 2, "eine Injektion genügt");
    assert.deepEqual(r.problems, []);
    const px = r.members.map(m => m.base.px);
    assert.ok(Math.abs(px[0] - px[1]) * 120 <= 1, `px ${px}`);
    // die Kachel mit dem kleineren Maßstab behält ihre Domain, die andere bekommt mehr
    assert.ok(r.members[0].base.max > 80);
    close(r.members[1].base.max, 120 * 1.02);
    // 60 Einheiten sind in beiden Kacheln gleich lang
    assert.ok(Math.abs(60 * px[0] - 60 * px[1]) < 0.5);
});

await test("Δ-Panel ChartKitchen zweiseitig: Basis und Δ im selben Verhältnis, ein Durchgang", () => {
    const r = run([
        { id: "a", visual: "chartkitchen", render: o => ckTile(400, [0, 80], [-10, 20], o) },
        { id: "b", visual: "chartkitchen", render: o => ckTile(300, [0, 120], [-30, 30], o) },
    ]);
    assert.equal(r.count, 2);
    assert.deepEqual(r.problems, []);
    const [a1] = [ckTile(400, [0, 80], [-10, 20])];
    const a = r.members[0];
    // Länge der Basis bleibt, Δ-Spanne zur Basisspanne bleibt
    assert.ok(Math.abs(a.base.len - a1.base.len) < 0.01, `${a.base.len} gegen ${a1.base.len}`);
    close((a.var.max - a.var.min) / (a.base.max - a.base.min), (30 * 1.04) / (80 * 1.02), 1e-4);
    // Δ-only mit einseitigen Abweichungen (Review M1): erreichbarer Maßstab wie gezeichnet, nicht 2 % zu hoch
    const only = solveGroup([
        { id: "d", visual: "chartkitchen", base: null, var: M("var", 0, 51, 200, { kind: "columns" }), fixed: false },
        { id: "e", visual: "chartkitchen", base: null, var: M("var", 0, 102, 200, { kind: "columns" }), fixed: false },
    ]);
    close(only.s, 200 / 102, 1e-9);
    assert.ok(Object.values(devOf(r.members, r.s)).every(d => d <= 1));
});

await test("Δ-Panel ChartKitchen einseitig: kein fixedVarMax bis zur Gegenseite, Nachführung konvergiert", () => {
    // Gegenbeispiel aus dem Review: a [0, 80] mit Δ [0, 10] auf 400 px, r knapp über 1
    const r = run([
        { id: "a", visual: "chartkitchen", render: o => ckTile(400, [0, 80], [0, 10], o) },
        { id: "b", visual: "chartkitchen", render: o => ckTile(400, [0, 81.2], [-10, 10.2], o) },
    ]);
    assert.equal(r.log[1].objects.a.scale.fixedVarMax, undefined, "einseitige Δ-Domain bleibt zu");
    assert.deepEqual(r.problems, []);
    assert.ok(r.count <= MAX_MEASURES);
    assert.ok(devOf(r.members, r.s).a <= 1, JSON.stringify(devOf(r.members, r.s)));
    assert.equal(r.members[0].var.min, 0);   // Δ bleibt einseitig (Säulen polstern nur belegte Seiten)
    // große Streckung öffnet die Gegenseite symmetrisch, spannentreu nachgeführt
    const r2 = run([
        { id: "a", visual: "chartkitchen", render: o => ckTile(400, [0, 80], [0, 10], o) },
        { id: "b", visual: "chartkitchen", render: o => ckTile(300, [0, 120], [-30, 30], o) },
    ]);
    assert.deepEqual(r2.problems, []);
    assert.ok(devOf(r2.members, r2.s).a <= 1);
    // Streuung über Größen, Δ und Streckung: nach höchstens MAX_MEASURES Messungen nie über 1 px, außer die Lupe
    // springt unterwegs (das Δ-Panel fällt unter minPlot, s(F) ist dort unstetig): dann bleibt ein Befund stehen
    let worst = 0, jumps = 0;
    for (const avail of [250, 400, 550, 700]) {
        for (const d of [2, 5, 10, 40]) {
            for (const rr of [1.01, 1.05, 1.2, 2, 3]) {
                const a1 = ckTile(avail, [0, 80], [0, d]);
                const sG = a1.base.px / rr;
                const x = run([
                    { id: "a", visual: "chartkitchen", render: o => ckTile(avail, [0, 80], [0, d], o) },
                    { id: "b", visual: "chartkitchen", render: o => { const mx = Math.max(100, Number(o.scale?.fixedMax ?? 0)) * 1.02; return { base: M("base", 0, mx, mx * sG), var: null }; } },
                ]);
                const dev = devOf(x.members, x.s).a;
                const zooms = new Set(x.log.map(l => l.members[0].var.zoom));
                if (dev > 1 && zooms.size > 1) {
                    jumps++;
                    assert.ok(x.problems.some(p => p.tile === "a" && p.case === 6), "Lupensprung ohne Befund");
                    continue;
                }
                worst = Math.max(worst, dev);
            }
        }
    }
    assert.ok(worst <= 1, `größte Abweichung ${worst} px`);
    // mit dem an beiden Enden gepolsterten Δ-Panel (wie im Visual) liegen 3 der 80 Fälle am Lupensprung
    assert.ok(jumps <= 3, `${jumps} Lupensprünge`);
    // symSpan: Regeln einzeln
    assert.equal(symSpan(0, 10, 15), null);           // einseitig, Ziel <= 2 · große Seite
    close(symSpan(0, 10, 30), 15);                    // öffnet symmetrisch
    close(symSpan(0, 10, 15, 3), 5);                  // schon offen: spannentreu F' = Ziel - große Seite
    close(symSpan(-4, 10, 18), 8);
    assert.equal(symSpan(-4, 10, 14), null);
});

await test("Lupe: bleibt ungleich und wird als eigener Fall-6-Text gemeldet", () => {
    const r = run([
        { id: "a", visual: "chartkitchen", render: o => ckTile(400, [0, 80], [-1, 1], o) },
        { id: "b", visual: "chartkitchen", render: o => ckTile(300, [0, 120], [-30, 30], o) },
    ]);
    assert.ok(Object.values(devOf(r.members, r.s)).every(d => d <= 1), "Basis gleich");
    assert.notEqual(r.members[0].var.zoom, r.members[1].var.zoom);
    assert.ok(r.problems.some(p => p.case === 6 && /^Lupe ungleich/.test(p.text)), JSON.stringify(r.problems));
});

await test("P&L mit Beschriftungsraum: Phantom-Zahl verschiebt L_k, Nachführung trifft s(G)", () => {
    // Spalte 200 px, größter Wert 100 mit 30 px Zahl; Phantom für fixedMax fett 36 px; die andere Kachel gibt 1,0 vor
    const r = run([
        { id: "p", visual: "pnl", render: o => pnlTile(200, [{ q: 100, c: 30 }], 0, null, o) },
        { id: "q", visual: "pnl", render: o => pnlTile(160, [{ q: 130, c: 30 }], 0, null, o) },
    ]);
    assert.ok(r.log[1].problems.length > 0, "Messung 2 weicht ab");
    assert.deepEqual(r.problems, []);
    assert.ok(r.count <= MAX_MEASURES);
    assert.ok(Object.values(devOf(r.members, r.s)).every(d => d <= 1), JSON.stringify(devOf(r.members, r.s)));
    assert.match(r.log.at(-1).objects.p.numbers.fixedMax, /^\d+(\.\d+)?$/);
});

await test("P&L-Δ begrenzt den Maßstab: fixedVarMax hält die Δ-Spalte im Gruppenmaßstab", () => {
    const r = run([
        { id: "p1", visual: "pnl", render: o => pnlTile(200, [{ q: 100, c: 30 }], 140, [{ v: -50, c: 20 }, { v: 50, c: 20 }], o) },
        { id: "p2", visual: "pnl", render: o => pnlTile(200, [{ q: 100, c: 30 }], 140, [{ v: -10, c: 20 }, { v: 10, c: 20 }], o) },
    ]);
    const p1 = pnlTile(200, [{ q: 100, c: 30 }], 140, [{ v: -50, c: 20 }, { v: 50, c: 20 }]);
    close(r.log[0].members[0].base.px, 1);   // p1: Δ ±50 mit 20 px Zahlen auf 140 px begrenzt den Wertmaßstab
    assert.deepEqual(r.problems, []);
    close(r.s, p1.base.px, 1e-6);            // p1 gibt vor und bekommt nichts (kein Phantom, kein Platzverlust)
    assert.deepEqual(r.log[1].objects.p1, {});
    for (const m of r.members) {
        assert.ok(Math.abs(m.base.len - (m.base.max - m.base.min) * r.s) <= 1);
        assert.ok(Math.abs(m.var.len - (m.var.max - m.var.min) * r.s) <= 1);
    }
    assert.ok(Number(r.log.at(-1).objects.p2.numbers.fixedVarMax) >= 10);
});

await test("P&L-Δ mit Lupe (Pfad reduced): kein fixedVarMax, die Δ-Spalte begrenzt den Maßstab nicht", () => {
    const sol = solveGroup([
        { id: "p", visual: "pnl", base: M("base", 0, 100, 200, { dir: "h" }), var: M("var", -4, 4, 40, { dir: "h", path: "reduced", zoom: 5 }), fixed: false },
        { id: "q", visual: "pnl", base: M("base", 0, 50, 200, { dir: "h" }), fixed: false },
    ]);
    close(sol.s, 2);
    assert.equal(sol.tiles.p.fixedVarMax, null);
    close(sol.tiles.q.fixedMax, 100);
});

await test("feste P&L-Kachel mit Δ [-10, 50]: gemessener Maßstab, keine Symmetrie-Formel", () => {
    const fest = { id: "fest", visual: "pnl", base: M("base", 0, 100, 100), var: M("var", -10, 50, 60), fixed: true };
    const frei = { id: "frei", visual: "pnl", base: M("base", 0, 100, 200), var: M("var", -20, 20, 80), fixed: false };
    const r = solveGroup([fest, frei]);
    close(r.s, 1);
    assert.deepEqual(r.problems, []);
    close(r.tiles.frei.fixedMax, 200);
    close(r.tiles.frei.fixedVarMax, 40);
    assert.deepEqual({ fixedMax: r.tiles.fest.fixedMax, fixedVarMax: r.tiles.fest.fixedVarMax }, { fixedMax: null, fixedVarMax: null });
    // checkGroup prüft feste Kacheln gegen s: Fall 5
    const p = checkGroup([fest, { ...frei, base: M("base", 0, 200, 200), var: M("var", -40, 40, 80) }], 0.9);
    assert.ok(p.some(x => x.case === 5 && x.tile === "fest"), JSON.stringify(p));
    assert.ok(!p.some(x => x.tile === "frei" && x.case === 5));
});

await test("feste ChartKitchen-Kachel: Fall 5 wenn eine andere mehr Platz braucht, sonst gibt sie den Maßstab vor", () => {
    const r = solveGroup([
        { id: "fest", visual: "chartkitchen", base: M("base", 0, 80, 300), var: M("var", -10, 10, 50), fixed: true },
        { id: "frei", visual: "chartkitchen", base: M("base", 0, 120, 200), fixed: false },
    ]);
    assert.deepEqual(r.problems.map(p => [p.case, p.tile]), [[5, "fest"]]);
    assert.equal(r.tiles.fest.fixedMax, null);
    const ok = run([
        { id: "fest", visual: "chartkitchen", fixed: true, explicit: { scale: { fixedMax: 300 } }, render: o => ckTile(320, [0, 100], null, o) },
        { id: "frei", visual: "chartkitchen", render: o => ckTile(250, [0, 50], null, o) },
    ]);
    assert.deepEqual(ok.problems, []);
    assert.equal(ok.log[1].objects.fest.scale.fixedMax, 300);
    assert.ok(Object.values(devOf(ok.members, ok.s)).every(d => d <= 1));
});

await test("negative Werte: fixedMin hält das Minimum (K2), Nachführung, Rundung", () => {
    const r = run([
        { id: "neg", visual: "chartkitchen", render: o => ckTile(400, [-20, 80], [0, 6], o) },
        { id: "pos", visual: "chartkitchen", render: o => ckTile(300, [0, 120], [-30, 30], o) },
    ]);
    assert.deepEqual(r.log[0].problems, []);
    assert.ok(devOf(r.members, r.s).neg <= 1, JSON.stringify(devOf(r.members, r.s)));
    // die Marke ist gepolstert, ungepolstert bleibt das Minimum der Daten
    close(unpadded("chartkitchen", { lo: r.members[0].base.min, hi: r.members[0].base.max }).lo, -20, 1e-6);
    assert.equal(r.log[1].objects.neg.scale.fixedMin, -20);
    assert.equal(r.log[1].objects.pos.scale?.fixedMin, undefined);
    // Daten fallen nach einem Filter (eingefroren): das Minimum bleibt bei fixedMin, der Maßstab auch
    const frozen = ckTile(400, [-5, 60], [0, 6], r.log[r.log.length - 1].objects.neg);
    close(unpadded("chartkitchen", { lo: frozen.base.min, hi: frozen.base.max }).lo, -20, 1e-6);
    // unpadded: ChartKitchen polstert je belegter Seite 2 % der Spanne, P&L nicht
    const u = unpadded("chartkitchen", { lo: -22.4, hi: 102.4 });
    close(u.lo, -20, 1e-9); close(u.hi, 100, 1e-9);
    assert.deepEqual(unpadded("chartkitchen", { lo: 0, hi: 102 }), { lo: 0, hi: 100 });
    assert.deepEqual(unpadded("pnl", { lo: -22, hi: 102 }), { lo: -22, hi: 102 });
    // je Darstellung (Review M2): ohne Polster bei Brücken, Bestand und Fluss, Tabelle, GuV-Statement; beide Enden mit both
    for (const kind of ["catbridge", "intwaterfall", "stockflow", "table", "pnl"]) {
        assert.deepEqual(unpadded("chartkitchen", { lo: 0, hi: 102 }, kind), { lo: 0, hi: 102 }, kind);
    }
    const ub = unpadded("chartkitchen", { lo: -0.2, hi: 10.2 }, "waterfall", true);
    close(ub.lo, 0, 1e-9); close(ub.hi, 10, 1e-9);
    assert.deepEqual(unpadded("chartkitchen", { lo: 0, hi: 102 }, "columns"), { lo: 0, hi: 100 });
    // explizites fixedMin bleibt, feste Kachel mit negativem Minimum ohne fixedMin meldet Fall 6
    assert.deepEqual(scaleObjects("chartkitchen", null, null, { scale: { fixedMin: -50 } }, 100, -20), {});
    assert.deepEqual(scaleObjects("pnl", null, null, { numbers: { fixedMin: "50k" } }, 100, -20), {});
    assert.deepEqual(scaleObjects("pnl", 120, null, null, 140, -20.4), { numbers: { fixedMax: "120", fixedMin: "-20.4" } });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMin: "-1.5m" } }), { fixed: false, fixedVar: false, fixedMin: true });
    assert.deepEqual(explicitScale("chartkitchen", { scale: { fixedMin: 0 } }), { fixed: false, fixedVar: false, fixedMin: false });
    const f6 = solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", -20, 80, 300), fixed: true },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 300), fixed: false },
    ]);
    assert.ok(f6.problems.some(p => p.case === 6 && p.tile === "a" && /negative Werte/.test(p.text)));
    assert.ok(!solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", -20, 80, 300), fixed: true, fixedMin: true },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 300), fixed: false },
    ]).problems.some(p => /negative Werte/.test(p.text)));
    // Rundung: Bezug ist die Spanne, nicht der Wert (Marken ohne Polster, darum P&L)
    const w = solveGroup([
        { id: "a", visual: "pnl", base: M("base", -999990, 10, 300), fixed: false },
        { id: "b", visual: "pnl", base: M("base", -999990, 30, 300), fixed: false },
    ]);
    const t = w.tiles.a;
    const o = scaleObjects("chartkitchen", t.fixedMax, null, null, t.spanMax);
    assert.ok(o.scale.fixedMax >= t.fixedMax);
    assert.ok((o.scale.fixedMax - t.fixedMax) / t.spanMax <= 1e-5);
    const far = solveGroup([
        { id: "a", visual: "pnl", base: M("base", 1000000, 1000010, 100), fixed: false },
        { id: "b", visual: "pnl", base: M("base", 1000000, 1000020, 100), fixed: false },
    ]);
    const of = scaleObjects("pnl", far.tiles.a.fixedMax, null, null, far.tiles.a.spanMax);
    assert.equal(of.numbers.fixedMax, "1000020");
    assert.equal(roundUpAmount(1000010.4, 10.4), "1000010.4");
});

await test("rein negative Domain: fixedMax schafft Raum über der Nulllinie", () => {
    const r = run([
        { id: "neg", visual: "chartkitchen", render: o => ckTile(330, [-100, 0], null, o) },
        { id: "pos", visual: "chartkitchen", render: o => ckTile(250, [0, 150], null, o) },
    ]);
    assert.ok(r.members[0].base.max > 0);
    assert.ok(devOf(r.members, r.s).neg <= 1, JSON.stringify(devOf(r.members, r.s)));
    // die Kachel mit dem kleinsten Maßstab bekommt nichts (F <= 0 wäre automatisch)
    const x = solveGroup([
        { id: "neg", visual: "chartkitchen", base: M("base", -100, 0, 100), fixed: false },
        { id: "pos", visual: "chartkitchen", base: M("base", 0, 150, 300), fixed: false },
    ]);
    assert.equal(x.tiles.neg.fixedMax, null);
});

await test("Nachführung: Injektion unter dem Datenmaximum lässt s(G) sinken", () => {
    const first = { a: { base: M("base", 0, 100, 200) }, b: { base: M("base", 0, 100, 100) } };
    const s1 = solveGroup([{ id: "a", visual: "pnl", base: first.a.base, fixed: false }, { id: "b", visual: "pnl", base: first.b.base, fixed: false }]);
    close(s1.s, 1);
    close(s1.tiles.a.fixedMax, 200);
    // Messung 2: a hat Platz an Beschriftung verloren, mit fixedMax 200 nur noch 80 px
    const r = solveGroup([
        { id: "a", visual: "pnl", base: M("base", 0, 200, 80), fixed: false },
        { id: "b", visual: "pnl", base: M("base", 0, 100, 100), fixed: false },
    ], { s: 1, previous: { a: { fixedMax: 200 }, b: { fixedMax: 100 } }, first });
    close(r.s, 0.8);
    close(r.tiles.a.fixedMax, 100);   // genau das Datenmaximum
    close(r.tiles.b.fixedMax, 125);
});

await test("leere Kachel trägt nichts bei, Gruppe mit einer Domain bekommt nichts", () => {
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 80, 300), fixed: false },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 200), fixed: false },
        { id: "leer", visual: "chartkitchen", base: null, fixed: false },
        { id: "null", visual: "chartkitchen", base: M("base", 0, 0, 200), fixed: false },
    ]);
    close(r.s, 200 / 120);
    assert.equal(r.tiles.leer.fixedMax, null);
    assert.equal(r.tiles.null.fixedMax, null);
    const one = solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 80, 300), fixed: false },
        { id: "leer", visual: "chartkitchen", base: null, fixed: false },
    ]);
    assert.equal(one.tiles.a.fixedMax, null);
    assert.equal(solveGroup([{ id: "leer", visual: "pnl", base: null, fixed: false }]).s, null);
    assert.deepEqual(solveGroup([]), { s: null, tiles: {}, problems: [] });
});

await test("P&L-Text ohne Tausendertrenner und aufgerundet, ChartKitchen als Zahl", () => {
    assert.deepEqual(scaleObjects("pnl", 45123456.7, 1234.5678), { numbers: { fixedMax: "45123500", fixedVarMax: "1234.57" } });
    assert.deepEqual(scaleObjects("chartkitchen", 45123456.7, 1234.5678), { scale: { fixedMax: 45123500, fixedVarMax: 1234.57 } });
    assert.equal(roundUpAmount(45000000), "45000000");
    assert.equal(roundUpAmount(1234567890), "1234570000");
    assert.equal(roundUpAmount(0.000123456789), "0.000123457");
    assert.equal(roundUpAmount(180.00000000000003), "180");
    assert.equal(roundUpAmount(0), null);
    assert.equal(roundUpAmount(Infinity), null);
    assert.equal(roundUpAmount(1e21), "1000000000000000000000");
    assert.equal(roundUpAmount(999999.5), "1000000");
    assert.equal(roundUpAmount(1e-7), "0.0000001");
    for (const v of [45123456.7, 1234.5678, 66.66666666666667, 0.3, 987654321.123]) {
        const t = roundUpAmount(v);
        assert.match(t, /^\d+(\.\d+)?$/, t);
        assert.ok(Number(t) >= v * (1 - 1e-12), `${t} < ${v}`);
        assert.ok(Number(t) <= v * (1 + 1e-5), `${t} zu grob für ${v}`);
    }
    assert.deepEqual(scaleObjects("pnl", null, null), {});
    assert.deepEqual(scaleObjects("table", 100, 10), {});
});

await test("explizite Werte bleiben, automatisch wie in den Visuals", () => {
    assert.deepEqual(scaleObjects("chartkitchen", 100, 20, { scale: { fixedMax: 50 } }), { scale: { fixedVarMax: 20 } });
    assert.deepEqual(scaleObjects("pnl", 100, 20, { numbers: { fixedMax: "1m", fixedVarMax: "5k" } }), {});
    assert.deepEqual(scaleObjects("chartkitchen", 100, null, { scale: { fixedMax: 0 } }), { scale: { fixedMax: 100 } });
    assert.deepEqual(scaleObjects("chartkitchen", 100, null, { scale: { fixedMax: -5 } }), { scale: { fixedMax: 100 } });
    assert.deepEqual(scaleObjects("pnl", 100, null, { numbers: { fixedMax: " " } }), { numbers: { fixedMax: "100" } });
    assert.deepEqual(scaleObjects("pnl", 100, null, { numbers: { fixedMax: "auto" } }), { numbers: { fixedMax: "100" } });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMax: " " } }), { fixed: false, fixedVar: false, fixedMin: false });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMax: "auto" } }), { fixed: false, fixedVar: false, fixedMin: false });
    assert.deepEqual(explicitScale("pnl", { numbers: { fixedMax: "2,5m" } }), { fixed: true, fixedVar: false, fixedMin: false });
    assert.deepEqual(explicitScale("chartkitchen", { scale: { fixedMax: -5 } }), { fixed: false, fixedVar: false, fixedMin: false });
    // capOverflow kappt nur mit fixedMax > 0 (visual.ts cfg.capMax), allein ändert es nichts
    assert.deepEqual(explicitScale("chartkitchen", { scale: { capOverflow: true } }), { fixed: false, fixedVar: false, fixedMin: false });
    assert.deepEqual(explicitScale("chartkitchen", { scale: { capOverflow: true, fixedMax: 10 } }), { fixed: true, fixedVar: false, fixedMin: false });
    assert.deepEqual(explicitScale("chartkitchen", { scale: { fixedVarMax: 5 } }), { fixed: false, fixedVar: true, fixedMin: false });
    // fixedVar: nur das Δ bleibt frei von Injektion
    const r = solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 80, 300), var: M("var", -10, 20, 90), fixed: false, fixedVar: true },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 200), fixed: false },
    ]);
    close(r.tiles.a.fixedMax, 180 / 1.02);   // Marken gepolstert, fixedMax ungepolstert
    assert.equal(r.tiles.a.fixedVarMax, null);
});

await test("readScale mit Fake-Element: mit und ohne Attribute, nur Dezimalzahlen", () => {
    const fakeEl = attrs => ({ getAttribute: k => (k in attrs ? attrs[k] : null) });
    const seen = [];
    const root = list => ({ querySelectorAll(sel) { seen.push(sel); return list.map(fakeEl); } });
    const list = readScale(root([
        { "data-icd": "scale", "data-axis": "base", "data-dir": "v", "data-min": "0", "data-max": "45000000", "data-len": "312.5",
            "data-zero": "312.5", "data-px": "6.9444e-6", "data-fixed": "1", "data-path": "combined", "data-cell": "",
            "data-zoom": "1", "data-kind": "columns", "data-cap": "0" },
        { "data-icd": "scale", "data-axis": "var", "data-min": "-1.5e6", "data-max": "x", "data-cell": "2", "data-zoom": "4", "data-fixed": "ja" },
        { "data-icd": "scale", "data-min": "0x10", "data-max": "1,5", "data-len": "Infinity", "data-zoom": "0b1", "data-px": " 2 " },
        { "data-icd": "scale" },
    ]));
    assert.deepEqual(seen, ['[data-icd="scale"]']);
    assert.equal(list.length, 4);
    assert.deepEqual(list[0], { axis: "base", dir: "v", min: 0, max: 45000000, len: 312.5, zero: 312.5, px: 6.9444e-6,
        fixed: true, path: "combined", cell: null, zoom: 1, kind: "columns", cap: false, panel: null, break: null });
    assert.deepEqual(list[1], { axis: "var", dir: null, min: -1500000, max: null, len: null, zero: null, px: null,
        fixed: null, path: null, cell: 2, zoom: 4, kind: null, cap: null, panel: null, break: null });
    assert.deepEqual([list[2].min, list[2].max, list[2].len, list[2].zoom, list[2].px], [null, null, null, null, 2]);
    assert.deepEqual(Object.values(list[3]).filter(v => v !== null), []);
    assert.deepEqual(readScale(root([])), []);
    assert.deepEqual(readScale(null), []);
    const axes = tileAxes([M("base", 0, 5, 50, { cell: 1 }), M("base", 0, 9, 90), M("var", -1, 1, 20, { cell: 0 })]);
    assert.equal(axes.base.max, 9);
    assert.equal(axes.var.cell, 0);
    assert.deepEqual(tileAxes([]), { base: null, var: null });
    // mit data-panel (ChartKitchen 1.60, P&L 1.10): Basis = main, Δ = abs bzw. delta/bridge; Jahressäule, abs2,
    // Vergleichskaskade (ref) und Marken mit Achsenschnitt zählen nicht
    const P = (axis, panel, max, extra = {}) => M(axis, 0, max, 100, { panel, ...extra });
    const ck = tileAxes([P("base", "year", 99), P("base", "main", 9), P("var", "abs2", 7), P("var", "year-abs", 6), P("var", "abs", 3)]);
    assert.deepEqual([ck.base.max, ck.var.max], [9, 3]);
    const pnl = tileAxes([P("base", "ref", 50), P("base", "main", 40), P("var", "bridge", 8), P("var", "delta", 5)]);
    assert.deepEqual([pnl.base.max, pnl.var.max], [40, 5]);
    assert.equal(tileAxes([P("var", "bridge", 8)]).var.max, 8);
    assert.deepEqual(tileAxes([P("base", "main", 9, { break: 4 }), P("base", "year", 3)]), { base: null, var: null });
    assert.deepEqual(tileAxes([P("base", "flow", 2), P("var", "net", 1)]), { base: null, var: null });
    const el = { getAttribute: n => ({ "data-panel": "main", "data-break": "1250.5" })[n] ?? null };
    const parsed = readScale({ querySelectorAll: () => [el] })[0];
    assert.deepEqual([parsed.panel, parsed.break], ["main", 1250.5]);
});

await test("checkGroup: innerhalb und außerhalb 1 px, Gegenprobe data-px", () => {
    const s = 200 / 120;
    assert.deepEqual(checkGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 180, 300.8), fixed: false },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 200), fixed: false },
    ], s), []);
    const bad = checkGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 180, 302), fixed: false },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 200), fixed: false },
    ], { s });
    assert.deepEqual(bad.map(p => [p.case, p.tile, p.axis]), [[6, "a", "base"]]);
    assert.match(bad[0].text, /2,0 px/);
    // Δ mit Lupe ×4: Länge = Spanne · s · 4
    const zoomed = checkGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 180, 300), var: M("var", -6, 6, 12 * s * 4, { zoom: 4 }), fixed: false },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 120, 200), var: M("var", -3, 3, 6 * s * 4 + 3, { zoom: 4 }), fixed: false },
    ], s);
    assert.deepEqual(zoomed.map(p => [p.case, p.tile, p.axis]), [[6, "b", "var"]]);
    // Gegenprobe: px passt nicht zu len / (max - min)
    const odd = checkGroup([{ id: "a", visual: "chartkitchen", base: M("base", 0, 100, 200, { px: 2.01 }), fixed: false }], 2);
    assert.deepEqual(odd.map(p => [p.case, p.tile]), [[6, "a"]]);
    assert.match(odd[0].text, /^Skalenwerte widersprüchlich/);
    assert.ok(solveGroup([
        { id: "a", visual: "chartkitchen", base: M("base", 0, 100, 200, { px: 3 }), fixed: false },
        { id: "b", visual: "chartkitchen", base: M("base", 0, 100, 100), fixed: false },
    ]).problems.some(p => /widersprüchlich/.test(p.text)));
});

await test("checkGroup: Pfadwechsel und Lupe in der Gruppe", () => {
    const tile = (id, p, zoom = null) => ({ id, visual: "chartkitchen", base: M("base", 0, 100, 100, { path: p }),
        var: M("var", -10, 10, 20 * (zoom ?? 1), { path: p, zoom }), fixed: false });
    const r = checkGroup([tile("a", "combined", 2), tile("b", "separate", 2), tile("c", "combined", 4)], 1);
    assert.deepEqual(r.map(p => [p.case, p.tile]), [[6, "b"], [6, "c"]]);
    assert.match(r[0].text, /„separate“ statt „combined“/);
    assert.match(r[1].text, /^Lupe ungleich: ×4 statt ×2/);
    assert.deepEqual(checkGroup([tile("a", "combined"), tile("b", "combined")], 1), []);
    // ohne Δ-Achse (Wasserfall „single“) zählt der Pfad nicht
    const single = { id: "w", visual: "chartkitchen", base: M("base", 0, 100, 100, { path: "single" }), var: null, fixed: false };
    assert.deepEqual(checkGroup([tile("a", "same"), tile("b", "same"), single], 1), []);
});

await test("groupTiles: Gruppen aus dem Feld scale, Small Multiples für sich, ohne id keine Gruppe", () => {
    const tiles = [
        { id: "a", visual: "chartkitchen", scale: { group: "EUR|v|page", unit: "EUR", dir: "v" } },
        { id: "b", visual: "pnl", scale: { group: "EUR|h|page", unit: "EUR", dir: "h" } },
        { id: "c", visual: "chartkitchen", scale: { group: "EUR|v|page", unit: "EUR", dir: "v" } },
        { visual: "chartkitchen", scale: { group: "EUR|v|page", unit: "EUR", dir: "v" } },
        { id: "d", visual: "chartkitchen", scale: { group: null, unit: null, dir: "v" } },
        { id: "e", visual: "chartkitchen" },
        { id: "sm", visual: "chartkitchen", bindings: { multiples: "'Region'[Name]" }, scale: { group: "EUR|v|vergleich", unit: "EUR", dir: "v" } },
        { id: "f", visual: "chartkitchen", scale: { group: "EUR|v|vergleich", unit: "EUR", dir: "v" } },
    ];
    assert.deepEqual(groupTiles(tiles).map(x => [x.group, x.tiles.map(t => t.id)]), [
        ["EUR|v|page", ["a", "c"]],
        ["EUR|h|page", ["b"]],
        ["EUR|v|multiples:sm", ["sm"]],
        ["EUR|v|vergleich", ["f"]],
    ]);
    assert.deepEqual(groupTiles([]), []);
});

console.log(`scale: ${n} Tests ok`);
