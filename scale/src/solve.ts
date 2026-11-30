// Seitenweite Skala, reine Rechnung (docs/notation.md, 4.3 bis 4.5): aus den Messwerten der Kacheln einer Gruppe
// (measure.ts, Kitchen-Punkt K3) den Zielmaßstab s(G) in px je Einheit und je Kachel die Skalen-Objekte, die ihn
// herstellen. Ohne DOM, gebündelt im Adapter (visuals/src/index.ts).
//
// So benutzt DwgPage es (Paket 2.5a, app/templates/dwg-scale.ts; K3 seit ChartKitchen 1.60 und P&L 1.10):
//   1. groupTiles(page.tiles) bildet die Gruppen aus dem Feld `scale` der Seiten-Spec; Gruppen mit einer Kachel
//      (auch Small Multiples, die immer eine eigene Gruppe sind) brauchen nichts.
//   2. Messung 1: jede Kachel einer Gruppe rendert mit ihren expliziten Objekten, aber unsichtbar
//      (`visibility: hidden`), und meldet nach `onRendered` tileAxes(readScale(el)) samt explicitScale(...). Diese
//      Messung ist die Datendomain D_k und wird als `first` aufgehoben.
//   3. Haben alle gemeldet (höchstens 1,5 s), rechnet die Seite solveGroup(members) und gibt jeder Kachel
//      scaleObjects(visual, fixedMax, fixedVarMax, explicit, spanMax, fixedMin) über `handle.update({ objects })`. Jeder
//      Durchgang ersetzt die Skalenwerte ganz (null heißt: Eigenschaft weglassen, also automatisch); mount.ts legt
//      das Protokoll mit rebaseObjects darüber, die App-Werte gewinnen nach dropOverridden gegen Gespeichertes.
//   4. Neu messen, checkGroup(members, s). Bleiben Abweichungen, nachführen mit
//      solveGroup(members, { s, previous, first }) und wieder messen, höchstens MAX_MEASURES Messungen insgesamt;
//      was dann bleibt, ist Fall 5 oder 6 (Konsolenwarnung, Fußnote „Skala nicht gleich“). Sichtbar wird die Kachel
//      ab Messung 2.
//   5. Einfrieren bei Klick-Auswahl (Entscheidung 3) und neu rechnen bei Slicer, Filter, Seite, Fenstergröße und
//      Leser-Schaltern bleibt Sache von DwgPage.
//
// Grundsätze:
//   - Beide Visuals lesen fixedMax/fixedVarMax als Mindest-Maximum (ChartKitchen nur Werte > 0, P&L lesbare
//     Beträge > 0). Jede freie Kachel bekommt fixedMax_k = min_k + L_k / s(G); weil s(G) <= s_k, ist das nie
//     kleiner als ihr Datenmaximum, es kappt keine Daten.
//   - Feste Kacheln (explizites fixedMax, in ChartKitchen auch mit capOverflow) bekommen nichts, auch kein
//     fixedVarMax: in ChartKitchen verschiebt fixedVarMax die Aufteilung der Panels und damit L_k, in P&L gilt die
//     kleinere der beiden Skalen für beide. Ihr Maßstab ist der gemessene (len / Spanne) und zählt im Minimum mit;
//     ist er größer als s(G), braucht eine andere Kachel mehr Platz: Fall 5.
//   - `member.fixed` kommt aus den expliziten Objekten (explicitScale), nicht aus `data-fixed`: nach einer
//     Injektion meldet jede Kachel `data-fixed="1"`.
//   - Δ-Panel ChartKitchen: seit 1.52 zeichnet es im Basismaßstab mal Lupenfaktor (splitPanelsSameScale im Visual).
//     Basis und Δ teilen sich den freien Platz im Verhältnis ihrer Spannen (sameScaleSplit: basePlot =
//     free / (1 + f · spanΔ / spanBasis)), fixedVarMax steuert also nur die Aufteilung. Darum kein eigener
//     Δ-Maßstab: die Δ-Spanne wird im selben Verhältnis r = s_k / s(G) gestreckt wie die Basis. Dann bleibt das
//     Verhältnis der Spannen gleich, also L_k und L∆_k, und die Basis trifft s(G) in einem Durchgang. Das gilt,
//     solange beide Seiten der Δ-Domain schon offen sind: fixedVarMax wirkt symmetrisch (Domain mindestens
//     [-F, F]), und eine neu geöffnete Gegenseite bekommt im Visual Beschriftungsraum und 2 % Polster (panelGeom),
//     L_k schrumpft. Bei einseitiger Δ-Domain (alle Abweichungen mit einem Vorzeichen) wird darum nur gestreckt,
//     wenn die Zielspanne die Gegenseite ohnehin öffnet (über 2 · große Seite); sonst kein fixedVarMax, die
//     Aufteilung verschiebt sich, und die Nachführung braucht weitere Messungen. Nachgeführt wird spannentreu:
//     F' = Δ-Spanne · r - große Seite (ckVarMax). Gleiche Δ-Darstellung heißt dann gleicher Basismaßstab, gleiche
//     Lupe und gleicher Panel-Pfad; checkGroup prüft das.
//   - Δ-Spalten P&L: sie folgen dem Wertmaßstab (12A/12G/12H, „die kleinere der beiden Skalen für beide“), die
//     Domain ist mindestens ±fixedVarMax. Eine P&L-Kachel, die fixedVarMax bekommt, erreicht darum höchstens
//     min(L / Spanne, L∆ / (2 · max |Δ|)), und fixedVarMax_k = L∆_k / (2 · s(G)), die halbe Δ-Länge im
//     Gruppenmaßstab. P&L reserviert Beschriftungsraum für die größte Zahl (auch für den Phantomwert von fixedMax),
//     L_k ändert sich also mit der Injektion: für P&L ist kein einzelner Durchgang zugesagt, die Nachführung
//     konvergiert in der Regel mit der zweiten Korrektur.
//   - Bekannte Grenze Lupe: ChartKitchen wählt den Lupenfaktor nach der Länge des Δ-Panels (kleiner als minPlot),
//     nicht nach s(G). Kacheln mit großen und kleinen Δ behalten verschiedene Faktoren; die Rechnung gleicht das
//     nicht an, checkGroup meldet Fall 6 „Lupe ungleich“. Springt die Lupe während der Nachführung (das Δ-Panel
//     fällt durch die gestreckte Basis unter minPlot), ist der Maßstab dort unstetig und s(G) unter Umständen
//     nicht zu treffen: dann bleibt Fall 6.
//   - Nachführung: 1/s ist in beiden Visuals nahezu linear im injizierten Maximum; aus Messung 1 (Datendomain) und
//     der aktuellen Messung ergibt die Sekante das neue fixedMax. Die Kachel, die s(G) vorgibt, bekommt nichts,
//     solange sie nichts hat (ein fixedMax gleich dem Datenmaximum kostet in P&L Beschriftungsraum).
//   - Δ-Kacheln ohne Basis (ChartKitchen varianceOnly, P&L nur mit Δ-Spalten) nehmen ihre Δ-Achse als Wertachse.

import type { ScaleMeasure } from "./measure";

/** Höchstzahl der Messungen je Kontext: Messung 1 plus bis zu drei Nachführungen */
export const MAX_MEASURES = 4;

export interface ScaleMember {
    id: string;
    visual: string;
    /** Basis-Achse aus tileAxes, null = keine Domain (leere Kachel) */
    base: ScaleMeasure | null;
    /** Δ-Achse (absolut), falls gezeichnet */
    var?: ScaleMeasure | null;
    /** explizites fixedMax (ChartKitchen auch mit capOverflow): Maßstab fest, keine Injektion */
    fixed: boolean;
    /** explizites fixedVarMax: kein fixedVarMax injizieren, Δ-Maßstab fest */
    fixedVar?: boolean;
    /** explizites fixedMin (K2): kein fixedMin injizieren */
    fixedMin?: boolean;
}

export interface ScaleInjection {
    fixedMax: number | null;
    fixedVarMax: number | null;
    /** Höchst-Minimum der Basis (K2, ChartKitchen 1.60 und P&L 1.10): hält ein negatives Minimum fest, null = automatisch */
    fixedMin?: number | null;
    /** Spanne der Basis-Achse, auf die fixedMax wirkt (fixedMax - min), für die Rundung in scaleObjects */
    spanMax?: number | null;
}

export interface ScaleProblem {
    /** 5 = Maßstab wegen fester Kachel nicht erreichbar, 6 = nach der Messung nicht gleich */
    case: 5 | 6;
    tile: string;
    axis: "base" | "var" | null;
    text: string;
}

export interface ScaleSolution {
    /** Zielmaßstab der Gruppe in px je Einheit, null = keine Kachel mit Domain */
    s: number | null;
    /** je Kachel die Werte für den nächsten Durchgang, null = nichts setzen */
    tiles: Record<string, ScaleInjection>;
    problems: ScaleProblem[];
}

export interface SolveOptions {
    /** Toleranz für Fall 5 in px über die Achse (Standard 1) */
    tolerancePx?: number;
    /** Zielmaßstab des vorigen Durchgangs (Nachführung); er sinkt, wenn eine Kachel ihn nicht mehr erreicht */
    s?: number | null;
    /** Werte, mit denen die Kacheln gerade gerendert haben */
    previous?: Record<string, Partial<ScaleInjection> | undefined>;
    /** Messung 1 je Kachel (Datendomain D_k); ohne Angabe gilt die aktuelle Messung als Datendomain */
    first?: Record<string, { base?: ScaleMeasure | null; var?: ScaleMeasure | null } | undefined>;
}

interface Axis { lo: number; hi: number; len: number; span: number }

const axisOf = (m: ScaleMeasure | null | undefined): Axis | null => {
    if (!m || m.max == null || m.len == null || !(m.len > 0)) { return null; }
    const lo = m.min ?? 0;
    const span = m.max - lo;
    return span > 0 ? { lo, hi: m.max, len: m.len, span } : null;
};
const absMax = (a: Axis): number => Math.max(Math.abs(a.lo), Math.abs(a.hi));
const pxText = (v: number): string => v.toFixed(1).replace(".", ",");
const pos = (v: number | null | undefined): number => (v != null && v > 0 ? v : 0);

/**
 * fixedVarMax F für ChartKitchen, so dass die Δ-Domain [min(lo, -F), max(hi, F)] die Spanne `target` hat. lo/hi
 * sind die Daten (Messung 1), `current` das F, mit dem gerade gerendert wurde (0 = keins).
 *   target nicht über der Datenspanne: null (nichts zu strecken);
 *   target bis 2 · große Seite: target - große Seite, aber nur, wenn die Gegenseite schon offen ist (Daten auf
 *   beiden Seiten oder schon ein F); bei einseitiger Domain null, sonst bekäme die neue Seite Beschriftungsraum;
 *   darüber: target / 2 (symmetrisch, öffnet die Gegenseite).
 */
export function symSpan(lo: number, hi: number, target: number, current = 0): number | null {
    const a = Math.max(0, -lo);
    const b = Math.max(0, hi);
    const big = Math.max(a, b);
    // Rundung beim Entpolstern (ChartKitchen) hinterlässt 1e-17 statt 0: relativ zur großen Seite vergleichen
    const open = Math.min(a, b) > big * 1e-9 || current > 0;
    if (!(target > (a + b) * (1 + 1e-9))) { return null; }
    if (target <= 2 * big) { return open ? target - big : null; }
    return target / 2;
}

/** Polsterung der Domain je belegter Seite (Anteil der Spanne) wie im Visual gezeichnet */
const PAD: Record<string, number> = { chartkitchen: 0.02 };
/**
 * ChartKitchen-Darstellungen, deren Achse über makePanelScale entsteht (Polster 2 %). Ohne Polster: integrierte Brücke,
 * Kategorie-Brücke, Bestand und Fluss, Tabelle, GuV-Statement (eigene linearScale bzw. Pixelband, visual.ts 9a6248f).
 */
const PADDED_KINDS = new Set(["columns", "bars", "line", "waterfall", "pareto", "dumbbell", "stacked", "area", "lineseries"]);

/**
 * Ungepolsterte Domain aus einer Marke: ChartKitchen zeichnet [min - p·S, max + p·S] (p = 0,02, S = max - min, je
 * Seite nur, wenn sie belegt ist: min < 0 bzw. max > 0; `both`: an beiden Enden, wie das Δ-Panel des Wasserfalls).
 * `kind` ist `data-kind` der Marke; Darstellungen ohne Polster und P&L kommen unverändert zurück, ebenso eine Marke ohne
 * `kind` (ältere Visuals) nur bei P&L.
 */
export function unpadded(visual: string, a: { lo: number; hi: number }, kind?: string | null, both = false): { lo: number; hi: number } {
    const p = PAD[visual] ?? 0;
    if (!p || (kind != null && !PADDED_KINDS.has(kind))) { return { lo: a.lo, hi: a.hi }; }
    const kl = both || a.lo < 0 ? 1 : 0;
    const kh = both || a.hi > 0 ? 1 : 0;
    const span = (a.hi - a.lo) / (1 + p * (kl + kh));
    return { lo: a.lo + p * span * kl, hi: a.hi - p * span * kh };
}

/** Ein Durchgang für eine Kachel: erreichbarer Maßstab und wie die Injektion daraus folgt */
interface Fit {
    m: ScaleMember;
    /** höchster Maßstab, den die Kachel ohne Kappen erreicht (feste: der gemessene) */
    reach: number;
    /** gemessener Maßstab der Wertachse und deren Spanne (für Fall 5) */
    now: number;
    span: number;
    via: "base" | "var";
    inject: (s: number) => ScaleInjection;
}

function fitOf(m: ScaleMember, opts: SolveOptions): Fit | null {
    const b = axisOf(m.base);
    const v = axisOf(m.var);
    const prev = opts.previous?.[m.id];
    const first = opts.first?.[m.id];
    const b1 = axisOf(first?.base) ?? b;
    const v1 = axisOf(first?.var) ?? v;
    const pnl = m.visual === "pnl";
    const none: ScaleInjection = { fixedMax: null, fixedVarMax: null };

    if (m.fixed) {
        // fest: gemessener Maßstab, P&L zeichnet Basis und Δ mit der kleineren Skala
        const axis = b ?? v;
        if (!axis) { return null; }
        const sb = b ? b.len / b.span : Infinity;
        const sv = v ? v.len / v.span : Infinity;
        const now = b ? (pnl ? Math.min(sb, sv) : sb) : sv;
        return { m, reach: now, now, span: axis.span, via: b ? "base" : "var", inject: () => none };
    }

    // Basis: Eingabe `from` ist das wirksame Maximum, mit dem gerendert wurde (Visual: max(Daten, fixedMax))
    let reachB = Infinity;
    let base: ((s: number) => { fixedMax: number | null; spanMax: number | null; fixedMin: number | null }) | null = null;
    /** Faktor, um den die Basisspanne wächst (für die Δ-Spanne in ChartKitchen) */
    let grow: (s: number) => number = () => 1;
    let sNowB = 0;
    if (b && b1) {
        // ChartKitchen polstert die Domain [min, max] je belegter Seite um 2 % der Spanne (makePanelScale), auch wenn
        // fixedMax bzw. fixedMin sie bestimmen; die Marke (data-min/max) ist gepolstert, fixedMax und fixedMin nicht.
        // Gerechnet wird darum in ungepolsterten Werten: lo/x0 = Minimum/Maximum der Daten aus Messung 1.
        // P&L hat keine solche Polsterung (Beschriftungsraum steckt in der Länge), dort gilt die Marke.
        const unpad = unpadded(m.visual, b1, first?.base?.kind ?? m.base?.kind);
        const lo = unpad.lo;
        const x0 = unpad.hi;
        const from = Math.max(pos(prev?.fixedMax), x0);
        sNowB = b.len / b.span;
        // Nachführung: 1/s ist in beiden Visuals nahezu linear im Maximum (ChartKitchen: s = frei / (Spanne +
        // f · Δ-Spanne), P&L: s = (Breite - Beschriftung) / Spanne). Mit Messung 1 und der aktuellen Messung
        // ergibt die Sekante das neue Maximum; ohne zwei Punkte gilt L_k als fest (fixedMax = min + L / s).
        const y0 = b1.span / b1.len;
        const y1 = 1 / sNowB;
        const slope = from - x0 > 1e-9 * Math.max(1, Math.abs(x0)) ? (y1 - y0) / (from - x0) : NaN;
        const secant = slope > 0;
        // erreichbar ohne Kappen (fixedMax = Datenmaximum): bei fester Länge sNow · (from - min) / (D_k - min);
        // die Sekante kann das nur bestätigen, nicht erhöhen. Liegt es unter dem bisherigen s, sinkt s(G).
        const prop = x0 - lo > 0 ? sNowB * (from - lo) / (x0 - lo) : Infinity;
        reachB = secant ? Math.min(prop, 1 / y0) : prop;
        const maxFor = (s: number): number => {
            if (s >= reachB * (1 - 1e-9)) { return x0; }
            const F = secant ? from + (1 / s - y1) / slope : lo + (from - lo) * sNowB / s;
            return Math.max(F, x0);
        };
        grow = s => (from - lo > 0 ? (maxFor(s) - lo) / (from - lo) : 1);
        // K2: ein negatives Minimum aus Messung 1 wird als fixedMin festgehalten (beide Visuals lesen es als
        // Höchst-Minimum). Sonst legte das Visual es nach jedem Filter selbst fest, auch bei eingefrorenem Maßstab.
        const lo1 = lo < 0 ? lo : null;
        const minIn = m.fixedMin ? null : prev?.fixedMin != null && prev.fixedMin < 0 ? prev.fixedMin : lo1;
        base = s => {
            // rein negative Domain (hi 0): fixedMax > 0 schafft leeren Raum über der Nulllinie; F <= 0 lesen beide
            // Visuals als automatisch, dann bleibt nichts zu setzen.
            // Die Kachel, die den Maßstab vorgibt, bekommt kein fixedMax, solange sie noch keins hat: ein fixedMax
            // gleich dem Datenmaximum kostet in P&L Beschriftungsraum (Phantomzahl fett) und änderte ihren Maßstab
            const F = maxFor(s);
            const keep = F > x0 * (1 + 1e-12) || prev?.fixedMax != null;
            return F > 0 && keep ? { fixedMax: F, spanMax: F - lo, fixedMin: minIn } : { fixedMax: null, spanMax: null, fixedMin: minIn };
        };
    }

    let reachV = Infinity;
    let delta: ((s: number) => number | null) | null = null;
    let sNowV = 0;
    if (v && v1) {
        if (m.fixedVar) {
            // Δ fest: gemessener Maßstab; zählt in P&L mit (eine Skala für beide), in ChartKitchen nur ohne Basis
            sNowV = v.len / v.span;
            if (pnl || !b) { reachV = sNowV; }
        } else if (pnl && (m.var?.path === "reduced" || (m.var?.zoom != null && m.var.zoom > 1))) {
            // P&L zeigt das Δ mit Lupe („ΔPY ×5“): es folgt dem Wertmaßstab mal Lupe und ist keine eigene Schranke;
            // ein fixedVarMax kostete in der schmalen Δ-Spalte Beschriftungsraum für die Phantomzahl und drückte über
            // „die kleinere Skala gilt für beide“ den Maßstab der ganzen Gruppe (Waagrecht: s fiel auf ein Drittel)
        } else if (pnl) {
            const M1 = absMax(v1);
            const fromV = Math.max(pos(prev?.fixedVarMax), M1);
            sNowV = v.len / (2 * absMax(v));
            reachV = sNowV * fromV / M1;
            delta = s => {
                const F = Math.max(fromV * sNowV / s, M1);
                return F > M1 * (1 + 1e-12) || prev?.fixedVarMax != null ? F : null;
            };
        } else {
            // ChartKitchen: Δ-Spanne im Verhältnis der Basis (bzw. als eigene Wertachse ohne Basis), spannentreu;
            // gerechnet wird ungepolstert: Säulen, Balken, Linie polstern das Δ-Panel je belegter Seite, der Wasserfall
            // an beiden Enden (makePanelScale bothEnds)
            const vk = first?.var?.kind ?? m.var?.kind;
            const vv = unpadded(m.visual, v1, vk, vk === "waterfall");
            const vu = { lo: vv.lo, hi: vv.hi, span: vv.hi - vv.lo };
            const Fp = pos(prev?.fixedVarMax);
            const spanIn = Math.max(vu.hi, Fp) - Math.min(vu.lo, -Fp);
            sNowV = v.len / v.span;
            if (!b) { reachV = sNowV * spanIn / vu.span; }
            delta = s => symSpan(vu.lo, vu.hi, spanIn * (b ? grow(s) : sNowV / s), Fp);
        }
    }

    const reach = Math.min(reachB, reachV);
    if (!Number.isFinite(reach)) { return null; }
    const axis = b ?? v!;
    return {
        m, reach, now: b ? sNowB : sNowV, span: axis.span, via: b ? "base" : "var",
        inject: s => {
            const out: ScaleInjection = { fixedMax: null, fixedVarMax: null, spanMax: null, fixedMin: null };
            if (base) { Object.assign(out, base(s)); }
            if (delta) { out.fixedVarMax = delta(s); }
            return out;
        },
    };
}

/** Gegenprobe der Skalenwerte: px · (max - min) gegen len, mehr als 0,5 px über die Achse ist widersprüchlich */
function contradictions(members: ScaleMember[]): ScaleProblem[] {
    const out: ScaleProblem[] = [];
    for (const m of members) {
        for (const [axis, x] of [["base", m.base], ["var", m.var]] as const) {
            const a = axisOf(x);
            if (!a || x?.px == null) { continue; }
            if (Math.abs(x.px * a.span - a.len) > 0.5) {
                out.push({ case: 6, tile: m.id, axis,
                    text: `Skalenwerte widersprüchlich: data-px passt nicht zu data-len und Domain (${pxText(Math.abs(x.px * a.span - a.len))} px)` });
            }
        }
    }
    return out;
}

/**
 * Zielmaßstab und Injektion einer Gruppe (Messung 1, mit `opts.s`, `opts.previous` und `opts.first` auch die
 * Nachführung).
 *   s_k = L_k / (max_k - min_k) (bei min 0 also L_k / max_k), P&L zusätzlich begrenzt durch die Δ-Spalten;
 *   s(G) = min über alle Kacheln mit Domain, feste eingeschlossen (eine feste Kachel mit kleinerem Maßstab gibt ihn
 *   vor, die freien strecken sich); feste Kachel mit s_k > s(G): Fall 5.
 * Bei der Nachführung zählt je freie Kachel, was sie mit ihrer aktuellen Länge höchstens erreicht (fixedMax gleich
 * dem Datenmaximum aus Messung 1); liegt das unter dem bisherigen s, sinkt s(G).
 * Leere Kacheln (keine Domain) tragen nichts bei und bekommen nichts. Ohne `opts.s` und mit weniger als zwei Kacheln
 * mit Domain ist nichts anzugleichen, es gibt keine Injektion. Ohne `opts.s` (Messung 1) prüft solveGroup auch die
 * Gegenprobe data-px; bei der Nachführung tut das checkGroup.
 *
 * Negative Minima: ohne fixedMin bestimmt das Visual das Minimum selbst (min(0, Daten), nach eigener Rundung), es
 * wanderte mit jedem Filter. Seit K2 (ChartKitchen 1.60, P&L 1.10) hält die Injektion das Minimum aus Messung 1 als
 * fixedMin fest und setzt fixedMax = min + L / s(G): nie kleiner als das Maximum (s(G) <= s_k), es kappt nichts.
 * Fall 6 „negative Werte“ bleibt nur für feste Kacheln (explizites fixedMax ohne fixedMin), deren Minimum wandern kann.
 */
export function solveGroup(members: ScaleMember[], opts: SolveOptions = {}): ScaleSolution {
    const tol = opts.tolerancePx ?? 1;
    const tiles: Record<string, ScaleInjection> = {};
    const fits: Fit[] = [];
    for (const m of members) {
        tiles[m.id] = { fixedMax: null, fixedVarMax: null, spanMax: null };
        const f = fitOf(m, opts);
        if (f) { fits.push(f); }
    }
    const follow = opts.s != null && opts.s > 0;
    const problems: ScaleProblem[] = follow ? [] : contradictions(members);
    const reach = fits.map(f => f.reach);
    const s = reach.length ? Math.min(follow ? opts.s! : Infinity, ...reach) : follow ? opts.s! : null;
    if (s == null || (fits.length < 2 && !follow)) { return { s, tiles, problems }; }

    for (const f of fits) {
        const b = axisOf(f.m.base);
        if (b && b.lo < 0 && f.m.fixed && !f.m.fixedMin) {
            problems.push({ case: 6, tile: f.m.id, axis: "base",
                text: "Skala nicht gleich (negative Werte): festes fixedMax ohne fixedMin, das Visual legt das Minimum selbst fest" });
        }
        if (f.m.fixed) {
            const dev = (f.now - s) * f.span;
            if (dev > tol) {
                problems.push({ case: 5, tile: f.m.id, axis: f.via,
                    text: `Skala nicht gleich: der feste Maßstab (fixedMax oder capOverflow) zeichnet ${pxText(dev)} px länger als die Gruppe, eine andere Kachel braucht mehr Platz` });
            }
            continue;
        }
        tiles[f.m.id] = f.inject(s);
    }
    return { s, tiles, problems };
}

const majority = <T>(values: T[]): T | undefined => {
    const count = new Map<T, number>();
    for (const v of values) { count.set(v, (count.get(v) ?? 0) + 1); }
    let best: T | undefined;
    let n = 0;
    for (const [v, c] of count) { if (c > n) { best = v; n = c; } }
    return best;
};

/**
 * Prüfung nach jeder Messung ab Messung 2: je Kachel |L_k - (max_k - min_k) · s| <= tolerancePx, Δ-Achsen mit ihrem
 * Lupenfaktor (`data-zoom`, sonst 1); feste Kacheln ebenso, ihre Abweichung ist Fall 5. Dazu gleicher Panel-Pfad
 * und gleiche Lupe in der Gruppe und die Gegenprobe data-px. Gemessen wird über die ganze Achse, sie ist mindestens
 * so lang wie die längste Marke.
 */
export function checkGroup(members: ScaleMember[], s: number | null | { s: number | null }, tolerancePx = 1): ScaleProblem[] {
    const target = typeof s === "number" ? s : s?.s ?? null;
    const problems: ScaleProblem[] = contradictions(members);
    if (target != null && target > 0) {
        for (const m of members) {
            const b = axisOf(m.base);
            if (b) {
                const dev = Math.abs(b.len - b.span * target);
                if (dev > tolerancePx) {
                    problems.push(m.fixed
                        ? { case: 5, tile: m.id, axis: "base", text: `Skala nicht gleich: der feste Maßstab (fixedMax oder capOverflow) liegt ${pxText(dev)} px neben der Gruppe` }
                        : { case: 6, tile: m.id, axis: "base", text: `Skala nicht gleich: ${pxText(dev)} px Abweichung über die Achse (Toleranz ${pxText(tolerancePx)} px)` });
                }
            }
            const v = axisOf(m.var);
            if (v) {
                const zoom = m.var?.zoom != null && m.var.zoom > 0 ? m.var.zoom : 1;
                const dev = Math.abs(v.len - v.span * target * zoom);
                if (dev > tolerancePx) {
                    const fixed = m.fixed || m.fixedVar === true;
                    problems.push({ case: fixed ? 5 : 6, tile: m.id, axis: "var",
                        text: fixed
                            ? `Skala nicht gleich: die feste Δ-Achse (fixedVarMax) liegt ${pxText(dev)} px neben der Gruppe`
                            : `Skala nicht gleich: Δ-Achse ${pxText(dev)} px neben dem Gruppenmaßstab (Toleranz ${pxText(tolerancePx)} px)` });
                }
            }
        }
    }
    // der Pfad beschreibt die Aufteilung zwischen Basis und Δ-Panel: nur Kacheln mit Δ-Achse sind vergleichbar
    // (ein Wasserfall ohne Δ-Stufe heißt „single“, Säulen ohne Δ ebenso)
    // Pfadnamen sind je Visual verschieden (ChartKitchen same/share, P&L combined/separate/reduced): je Visual vergleichen
    const pathOf = (m: ScaleMember) => (m.var ? m.var.path ?? m.base?.path ?? null : null);
    const withPath = members.filter(m => pathOf(m) != null);
    const pathByVisual = new Map<string, string | null | undefined>();
    for (const v of new Set(withPath.map(m => m.visual))) { pathByVisual.set(v, majority(withPath.filter(m => m.visual === v).map(pathOf))); }
    for (const m of withPath) {
        const path = pathByVisual.get(m.visual);
        if (pathOf(m) !== path) {
            problems.push({ case: 6, tile: m.id, axis: null,
                text: `Skala nicht gleich: Panel-Pfad „${pathOf(m)}“ statt „${path}“ wie in der Gruppe` });
        }
    }
    // Lupen ebenfalls je Visual (ChartKitchen-Lupe und P&L-Δ-Vergrößerung sind verschiedene Mechanismen)
    const withZoom = members.filter(m => m.var?.zoom != null);
    const zoomByVisual = new Map<string, number | null | undefined>();
    for (const v of new Set(withZoom.map(m => m.visual))) { zoomByVisual.set(v, majority(withZoom.filter(m => m.visual === v).map(m => m.var!.zoom))); }
    for (const m of withZoom) {
        const zoom = zoomByVisual.get(m.visual);
        if (m.var!.zoom !== zoom) {
            problems.push({ case: 6, tile: m.id, axis: "var",
                text: `Lupe ungleich: ×${String(m.var!.zoom).replace(".", ",")} statt ×${String(zoom).replace(".", ",")} wie in der Gruppe (die Lupe folgt der Länge des Δ-Panels, nicht dem Maßstab)` });
        }
    }
    return problems;
}

/** Objekt der Skala je Visual */
const SCALE_OBJECT: Record<string, string> = { chartkitchen: "scale", pnl: "numbers" };

type Objects = Record<string, Record<string, unknown> | undefined> | null | undefined;

/** Betrag wie P&L parseAmount: "1500", "1.5k", "2,5m", "3b"; leer, unlesbar („auto“), 0 oder negativ = null */
function pnlAmount(v: unknown): number | null {
    const raw = String(v ?? "").trim().replace(/\s/g, "").replace(",", ".");
    const m = /^(\d*\.?\d+)([kKmMbB]?)$/.exec(raw);
    if (!m) { return null; }
    const mult = ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2].toLowerCase()] ?? 1;
    const x = parseFloat(m[1]) * mult;
    return Number.isFinite(x) && x > 0 ? x : null;
}

/** Wirkt der Wert im Visual? ChartKitchen: Zahl > 0, P&L: lesbarer Betrag > 0; sonst automatisch */
const isSet = (visual: string, v: unknown): boolean =>
    visual === "pnl" ? pnlAmount(v) != null : typeof v === "number" ? v > 0 : typeof v === "string" && Number(v) > 0;
/** fixedMin wirksam? ChartKitchen: Zahl < 0; P&L: Betrag mit oder ohne Minus (beides heißt negativ), nicht 0 */
const isSetMin = (visual: string, v: unknown): boolean =>
    visual === "pnl" ? pnlAmount(String(v ?? "").trim().replace(/^[-\u2212]/, "")) != null : typeof v === "number" ? v < 0 : typeof v === "string" && Number(v) < 0;

/**
 * Explizite Skalenwerte einer Kachel: fixed (fixedMax wirksam; ChartKitchen capOverflow kappt nur mit fixedMax > 0,
 * allein ändert es nichts), fixedVar (fixedVarMax wirksam).
 */
export function explicitScale(visual: string, objects: Objects): { fixed: boolean; fixedVar: boolean; fixedMin: boolean } {
    const o = objects?.[SCALE_OBJECT[visual] ?? ""];
    return { fixed: isSet(visual, o?.fixedMax), fixedVar: isSet(visual, o?.fixedVarMax), fixedMin: isSetMin(visual, o?.fixedMin) };
}

/** Signifikante Stellen beim Aufrunden: höchstens 1e-5 relativ, unter 0,01 px auf 1000 px */
const DIGITS = 6;

/**
 * Wert aufgerundet, als Text ohne Tausendertrenner mit Punkt als Dezimaltrenner (P&L parseAmount liest reine
 * Ziffern unabhängig vom Gebietsschema). Die Schrittweite folgt `ref` (Standard: der Wert selbst) auf DIGITS
 * signifikante Stellen; für fixedMax ist ref die Spanne der Achse, sonst wäre bei einer Domain weit weg von 0
 * (Minimum 1000000, Spanne 10) der Schritt größer als die Spanne. Nie kleiner als der Wert; null bei <= 0.
 */
export function roundUpAmount(v: number | null | undefined, ref?: number | null): string | null {
    if (v == null || !Number.isFinite(v) || !(v > 0)) { return null; }
    const r = ref != null && Number.isFinite(ref) && ref > 0 ? Math.min(ref, v) : v;
    const exp = Math.floor(Math.log10(r)) - (DIGITS - 1);
    if (exp >= 0) {
        // als Ganzzahl über BigInt: toFixed schreibt ab 1e21 einen Exponenten, den P&L nicht liest
        const q = Math.ceil(v / 10 ** exp - 1e-9);
        return (BigInt(q) * BigInt(10) ** BigInt(exp)).toString();
    }
    const dec = Math.min(-exp, 20);
    const q = Math.ceil(v * 10 ** dec - 1e-9);
    const t = (q / 10 ** dec).toFixed(dec);
    return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
}

/**
 * Skalen-Objekte einer Kachel: ChartKitchen `scale.fixedMax`/`fixedVarMax`/`fixedMin` als Zahl, P&L
 * `numbers.fixedMax`/`fixedVarMax`/`fixedMin` als Text, Maxima aufgerundet, das Minimum abgerundet (roundUpAmount auf
 * den Betrag, mit `spanMax` aus solveGroup als Bezug). Was `explicit` schon wirksam setzt, bleibt (docs/notation.md
 * 2.6); ohne Wert ein leeres Objekt.
 */
export function scaleObjects(visual: string, fixedMax: number | null | undefined, fixedVarMax: number | null | undefined,
    explicit?: Objects, spanMax?: number | null, fixedMin?: number | null): Record<string, Record<string, unknown>> {
    const obj = SCALE_OBJECT[visual];
    if (!obj) { return {}; }
    const own = explicit?.[obj];
    const props: Record<string, unknown> = {};
    for (const [key, value, ref] of [["fixedMax", fixedMax, spanMax], ["fixedVarMax", fixedVarMax, null]] as const) {
        if (isSet(visual, own?.[key])) { continue; }
        const text = roundUpAmount(value, ref);
        if (text == null) { continue; }
        props[key] = visual === "pnl" ? text : Number(text);
    }
    if (fixedMin != null && fixedMin < 0 && !isSetMin(visual, own?.fixedMin)) {
        const text = roundUpAmount(-fixedMin, spanMax);
        if (text != null) { props.fixedMin = visual === "pnl" ? `-${text}` : -Number(text); }
    }
    return Object.keys(props).length ? { [obj]: props } : {};
}

export interface ScalePageTile {
    id?: string;
    visual: string;
    bindings?: Record<string, unknown>;
    scale?: { group: string | null; unit?: string | null; dir?: string | null } | null;
}

const bound = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v !== "");

/**
 * Gruppen einer Seite aus dem Feld `scale` (applyNotation): gleiches `group`, nicht null, in Seitenreihenfolge.
 * Kacheln ohne id kommen in keine Gruppe (die Injektion braucht die id). Small Multiples (ChartKitchen mit Rolle
 * `multiples`) bleiben in ihrer eigenen Gruppe, auch mit benanntem scaleGroup: ihre Achse ist die Zelle, und die
 * Zellen teilen die Skala im Visual (4.2).
 */
export function groupTiles<T extends ScalePageTile>(tiles: T[]): { group: string; tiles: T[] }[] {
    const out = new Map<string, T[]>();
    for (const t of tiles ?? []) {
        let g = t?.scale?.group;
        if (typeof g !== "string" || !g || !t.id) { continue; }
        if (t.visual === "chartkitchen" && bound(t.bindings?.multiples)) {
            const [unit, dir] = g.split("|");
            g = `${t.scale?.unit ?? unit}|${t.scale?.dir ?? dir}|multiples:${t.id}`;
        }
        if (!out.has(g)) { out.set(g, []); }
        out.get(g)!.push(t);
    }
    return [...out].map(([group, list]) => ({ group, tiles: list }));
}
