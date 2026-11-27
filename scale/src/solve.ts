// Seitenweite Skala, reine Rechnung (docs/notation.md, 4.3 bis 4.5): aus den Messwerten der Kacheln einer Gruppe
// (measure.ts, Kitchen-Punkt K3) den Zielmaßstab s(G) in px je Einheit und je Kachel die Skalen-Objekte, die ihn
// herstellen. Ohne DOM, gebündelt im Adapter (visuals/src/index.ts).
//
// So soll DwgPage es in Paket 2.5a benutzen (wartet auf K3, ChartKitchen 1.60 und die nächste P&L-Runde):
//   1. groupTiles(page.tiles) bildet die Gruppen aus dem Feld `scale` der Seiten-Spec; Gruppen mit einer Kachel
//      (auch Small Multiples, die immer eine eigene Gruppe sind) brauchen nichts.
//   2. Durchgang 1: jede Kachel einer Gruppe rendert mit ihren expliziten Objekten, aber unsichtbar
//      (`visibility: hidden`), und meldet nach `onRendered` tileAxes(readScale(el)) samt explicitScale(...).
//   3. Haben alle gemeldet (höchstens 1,5 s), rechnet die Seite solveGroup(members) und gibt jeder Kachel
//      scaleObjects(visual, fixedMax, fixedVarMax, explicit) über `handle.update({ objects })`; mount.ts legt das
//      Protokoll mit rebaseObjects darüber, die App-Werte gewinnen nach dropOverridden gegen Gespeichertes.
//   4. Durchgang 2 sichtbar, danach neu messen und checkGroup(members, s). Gibt es Abweichungen, einmal
//      solveGroup(members, { s, previous }) mit dem Ergebnis von Durchgang 2 (Durchgang 3), dann checkGroup erneut;
//      was bleibt, ist Fall 6 (Konsolenwarnung, Fußnote „Skala nicht gleich“).
//   5. Einfrieren bei Klick-Auswahl (Entscheidung 3) und neu rechnen bei Slicer, Filter, Seite, Fenstergröße und
//      Leser-Schaltern bleibt Sache von DwgPage.
//
// Grundsätze:
//   - Beide Visuals lesen fixedMax/fixedVarMax als Mindest-Maximum. Jede freie Kachel bekommt
//     fixedMax_k = min_k + L_k / s(G); weil s(G) <= s_k, ist das nie kleiner als ihr Maximum, es kappt keine Daten.
//   - Feste Kacheln (explizites fixedMax oder capOverflow) bekommen nichts, auch kein fixedVarMax: in ChartKitchen
//     verschiebt fixedVarMax die Aufteilung der Panels und damit L_k, in P&L gilt die kleinere der beiden Skalen
//     für beide. Ist ihr s_k größer als s(G), braucht eine andere Kachel mehr Platz: Fall 5.
//   - `member.fixed` kommt aus den expliziten Objekten (explicitScale), nicht aus `data-fixed`: nach einer
//     Injektion meldet jede Kachel `data-fixed="1"`.
//   - Δ-Panel ChartKitchen: seit 1.52 zeichnet es im Basismaßstab mal Lupenfaktor (splitPanelsSameScale im Visual).
//     Basis und Δ teilen sich den freien Platz im Verhältnis ihrer Spannen (sameScaleSplit: basePlot =
//     free / (1 + f · spanΔ / spanBasis)), fixedVarMax steuert also nur die Aufteilung. Darum kein eigener
//     Δ-Maßstab: fixedVarMax wird im selben Verhältnis r = s_k / s(G) gestreckt wie die Basis. Dann bleibt das
//     Verhältnis der Spannen gleich, also L_k, L∆_k und die Wahl der Lupe (sie hängt nur an der Länge des
//     Δ-Panels), und die Basis trifft s(G) in einem Durchgang. Im Rückfall ohne gemeinsamen Maßstab (feste
//     Anteile, splitPanels) bleibt L_k ohnehin gleich. fixedVarMax wirkt symmetrisch (Domain mindestens
//     [-F, F]), symSpan rechnet F für die gewünschte Spanne. Gleiche Δ-Darstellung heißt dann gleicher
//     Basismaßstab, gleiche Lupe und gleicher Panel-Pfad; checkGroup prüft das.
//   - Δ-Spalten P&L: sie folgen dem Wertmaßstab (12A/12G/12H, „die kleinere der beiden Skalen für beide“), die
//     Domain ist mindestens ±fixedVarMax. Eine P&L-Kachel braucht darum s_k = min(L / Spanne, L∆ / (2 · max |Δ|)),
//     und fixedVarMax_k = L∆_k / (2 · s(G)), also die halbe Δ-Länge im Gruppenmaßstab (4.3: fixedVarMax = L∆ / s(G)
//     mit L∆ von der Nulllinie aus).
//   - Δ-Kacheln ohne Basis (ChartKitchen varianceOnly, P&L nur mit Δ-Spalten) nehmen ihre Δ-Achse als Wertachse.

import type { ScaleMeasure } from "./measure";

export interface ScaleMember {
    id: string;
    visual: string;
    /** Basis-Achse aus tileAxes, null = keine Domain (leere Kachel) */
    base: ScaleMeasure | null;
    /** Δ-Achse (absolut), falls gezeichnet */
    var?: ScaleMeasure | null;
    /** explizites fixedMax oder capOverflow: Maßstab fest, keine Injektion */
    fixed: boolean;
    /** explizites fixedVarMax: kein fixedVarMax injizieren */
    fixedVar?: boolean;
}

export interface ScaleInjection {
    fixedMax: number | null;
    fixedVarMax: number | null;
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
    /** je Kachel die Werte für Durchgang 2, null = nichts setzen */
    tiles: Record<string, ScaleInjection>;
    problems: ScaleProblem[];
}

export interface SolveOptions {
    /** Toleranz für Fall 5 in px über die Achse (Standard 1) */
    tolerancePx?: number;
    /** Zielmaßstab vorgeben (Durchgang 3: der Maßstab aus Durchgang 2 bleibt) */
    s?: number | null;
    /** Werte aus dem vorigen Durchgang; dann wird die Injektion im Verhältnis s_k / s nachgeführt */
    previous?: Record<string, Partial<ScaleInjection> | undefined>;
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

/** px je Einheit, die eine Kachel von sich aus höchstens erreicht, und die Achse, an der es hängt */
function ownScale(m: ScaleMember): { s: number; axis: Axis; via: "base" | "var" } | null {
    const b = axisOf(m.base);
    const v = axisOf(m.var);
    const pnl = m.visual === "pnl";
    const sv = v ? (pnl ? v.len / (2 * absMax(v)) : v.len / v.span) : null;
    if (b) {
        const sb = b.len / b.span;
        return { s: pnl && sv != null ? Math.min(sb, sv) : sb, axis: b, via: "base" };
    }
    return v && sv != null ? { s: sv, axis: v, via: "var" } : null;
}

/**
 * fixedVarMax F für ChartKitchen, so dass die Δ-Domain [min(lo, -F), max(hi, F)] die Spanne `target` hat.
 * Liegt target nicht über der heutigen Spanne, ändert sich nichts (F = kleinere Seite, null wenn sie 0 ist).
 */
export function symSpan(lo: number, hi: number, target: number): number | null {
    const a = Math.max(0, -lo);
    const b = Math.max(0, hi);
    const small = Math.min(a, b);
    const big = Math.max(a, b);
    if (!(target > a + b)) { return small > 0 ? small : null; }
    return target <= 2 * big ? target - big : target / 2;
}

/**
 * Zielmaßstab und Injektion einer Gruppe (Durchgang 2, mit `opts.s` und `opts.previous` auch Durchgang 3).
 *   s_k = L_k / (max_k - min_k) (bei min 0 also L_k / max_k), P&L zusätzlich begrenzt durch die Δ-Spalten;
 *   s(G) = min über alle Kacheln mit Domain, feste eingeschlossen (eine feste Kachel mit kleinerem Maßstab gibt ihn
 *   vor, die freien strecken sich); feste Kachel mit s_k > s(G): Fall 5.
 * Leere Kacheln (keine Domain) tragen nichts bei und bekommen nichts. Mit weniger als zwei Kacheln mit Domain ist
 * nichts anzugleichen, es gibt keine Injektion.
 *
 * Negative Minima: ohne fixedMin (K2) bestimmt das Visual das Minimum selbst (min(0, Daten), nach eigener Rundung),
 * es wandert mit jedem Filter, auch während der Maßstab eingefroren ist (Klick-Auswahl). Gemeldet wird darum immer
 * Fall 6 „negative Werte“. Injiziert wird trotzdem fixedMax = min + L / s(G): das ist nie kleiner als das Maximum
 * (s(G) <= s_k), kappt also nichts, und trifft s(G), solange das Visual sein Minimum behält; ein Minimum setzen oder
 * kappen, was Schaden anrichten könnte, tut die Rechnung nicht.
 */
export function solveGroup(members: ScaleMember[], opts: SolveOptions = {}): ScaleSolution {
    const tol = opts.tolerancePx ?? 1;
    const tiles: Record<string, ScaleInjection> = {};
    const problems: ScaleProblem[] = [];
    const own = new Map<string, ReturnType<typeof ownScale>>();
    for (const m of members) {
        tiles[m.id] = { fixedMax: null, fixedVarMax: null };
        own.set(m.id, ownScale(m));
    }
    const contributing = members.filter(m => own.get(m.id));
    const measured = contributing.map(m => own.get(m.id)!.s);
    const s = opts.s != null && opts.s > 0 ? opts.s : measured.length ? Math.min(...measured) : null;
    if (s == null || (contributing.length < 2 && opts.s == null)) { return { s, tiles, problems }; }

    for (const m of contributing) {
        const o = own.get(m.id)!;
        const b = axisOf(m.base);
        if (b && b.lo < 0) {
            problems.push({ case: 6, tile: m.id, axis: "base",
                text: "Skala nicht gleich (negative Werte): ohne fixedMin legt das Visual das Minimum selbst fest" });
        }
        if (m.fixed) {
            const dev = (o.s - s) * o.axis.span;
            if (dev > tol) {
                problems.push({ case: 5, tile: m.id, axis: o.via,
                    text: `Skala nicht gleich: der feste Maßstab (fixedMax oder capOverflow) zeichnet ${pxText(dev)} px länger als die Gruppe, eine andere Kachel braucht mehr Platz` });
            }
            continue;
        }
        const prev = opts.previous?.[m.id];
        const v = axisOf(m.var);
        if (b) {
            const r = (b.len / b.span) / s;
            const from = prev?.fixedMax != null ? prev.fixedMax : b.hi;
            tiles[m.id].fixedMax = b.lo + (from - b.lo) * r;
        }
        if (v && !m.fixedVar) {
            if (m.visual === "pnl") {
                const r = (v.len / (2 * absMax(v))) / s;
                tiles[m.id].fixedVarMax = (prev?.fixedVarMax != null ? prev.fixedVarMax : absMax(v)) * r;
            } else {
                // ChartKitchen: Δ im selben Verhältnis wie die Basis (bzw. als eigene Wertachse ohne Basis)
                const r = (b ? b.len / b.span : v.len / v.span) / s;
                tiles[m.id].fixedVarMax = prev?.fixedVarMax != null ? prev.fixedVarMax * r : symSpan(v.lo, v.hi, v.span * r);
            }
        }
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
 * Prüfung nach Durchgang 2 (und 3): je freie Kachel |L_k - (max_k - min_k) · s| <= tolerancePx, Δ-Achsen mit ihrem
 * Lupenfaktor (`data-zoom`, sonst 1); dazu gleicher Panel-Pfad und gleiche Lupe in der Gruppe. Gemessen wird über
 * die ganze Achse, sie ist mindestens so lang wie die längste Marke. Feste Kacheln prüft nur solveGroup (Fall 5).
 */
export function checkGroup(members: ScaleMember[], s: number | null | { s: number | null }, tolerancePx = 1): ScaleProblem[] {
    const target = typeof s === "number" ? s : s?.s ?? null;
    const problems: ScaleProblem[] = [];
    if (target != null && target > 0) {
        for (const m of members) {
            if (m.fixed) { continue; }
            const b = axisOf(m.base);
            if (b) {
                const dev = Math.abs(b.len - b.span * target);
                if (dev > tolerancePx) {
                    problems.push({ case: 6, tile: m.id, axis: "base",
                        text: `Skala nicht gleich: ${pxText(dev)} px Abweichung über die Achse (Toleranz ${pxText(tolerancePx)} px)` });
                }
            }
            const v = axisOf(m.var);
            if (v && !m.fixedVar) {
                const zoom = m.var?.zoom != null && m.var.zoom > 0 ? m.var.zoom : 1;
                const dev = Math.abs(v.len - v.span * target * zoom);
                if (dev > tolerancePx) {
                    problems.push({ case: 6, tile: m.id, axis: "var",
                        text: `Skala nicht gleich: Δ-Achse ${pxText(dev)} px neben dem Gruppenmaßstab (Toleranz ${pxText(tolerancePx)} px)` });
                }
            }
        }
    }
    const pathOf = (m: ScaleMember) => m.base?.path ?? m.var?.path ?? null;
    const withPath = members.filter(m => pathOf(m) != null);
    const path = majority(withPath.map(pathOf));
    for (const m of withPath) {
        if (pathOf(m) !== path) {
            problems.push({ case: 6, tile: m.id, axis: null,
                text: `Skala nicht gleich: Panel-Pfad „${pathOf(m)}“ statt „${path}“ wie in der Gruppe` });
        }
    }
    const withZoom = members.filter(m => m.var?.zoom != null);
    const zoom = majority(withZoom.map(m => m.var!.zoom));
    for (const m of withZoom) {
        if (m.var!.zoom !== zoom) {
            problems.push({ case: 6, tile: m.id, axis: "var",
                text: `Skala nicht gleich: Lupe ×${String(m.var!.zoom).replace(".", ",")} statt ×${String(zoom).replace(".", ",")} wie in der Gruppe` });
        }
    }
    return problems;
}

/** Objekt und Eigenschaften der Skala je Visual */
const SCALE_OBJECT: Record<string, string> = { chartkitchen: "scale", pnl: "numbers" };

type Objects = Record<string, Record<string, unknown> | undefined> | null | undefined;

const isSet = (v: unknown): boolean => v != null && v !== "" && v !== 0 && v !== "0";

/** Explizite Skalenwerte einer Kachel: fixed (fixedMax oder ChartKitchen capOverflow), fixedVar (fixedVarMax) */
export function explicitScale(visual: string, objects: Objects): { fixed: boolean; fixedVar: boolean } {
    const o = objects?.[SCALE_OBJECT[visual] ?? ""];
    const capped = visual === "chartkitchen" && o?.capOverflow === true;
    return { fixed: isSet(o?.fixedMax) || capped, fixedVar: isSet(o?.fixedVarMax) };
}

/** Signifikante Stellen beim Aufrunden: höchstens 1e-5 relativ, unter 0,01 px auf 1000 px */
const DIGITS = 6;

/**
 * Wert aufgerundet auf DIGITS signifikante Stellen, als Text ohne Tausendertrenner mit Punkt als Dezimaltrenner
 * (P&L parseAmount liest reine Ziffern unabhängig vom Gebietsschema). Nie kleiner als der Wert; null bei <= 0.
 */
export function roundUpAmount(v: number | null | undefined): string | null {
    if (v == null || !Number.isFinite(v) || !(v > 0)) { return null; }
    const exp = Math.floor(Math.log10(v)) - (DIGITS - 1);
    if (exp >= 0) {
        const step = 10 ** exp;
        return (Math.ceil(v / step - 1e-9) * step).toFixed(0);
    }
    const dec = -exp;
    const q = Math.ceil(v * 10 ** dec - 1e-9);
    const t = (q / 10 ** dec).toFixed(dec);
    return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
}

/**
 * Skalen-Objekte einer Kachel für Durchgang 2: ChartKitchen `scale.fixedMax`/`fixedVarMax` als Zahl, P&L
 * `numbers.fixedMax`/`fixedVarMax` als Text, beide aufgerundet (roundUpAmount). Was `explicit` schon setzt, bleibt
 * (docs/notation.md 2.6); ohne Wert ein leeres Objekt.
 */
export function scaleObjects(visual: string, fixedMax: number | null | undefined, fixedVarMax: number | null | undefined,
    explicit?: Objects): Record<string, Record<string, unknown>> {
    const obj = SCALE_OBJECT[visual];
    if (!obj) { return {}; }
    const own = explicit?.[obj];
    const props: Record<string, unknown> = {};
    for (const [key, value] of [["fixedMax", fixedMax], ["fixedVarMax", fixedVarMax]] as const) {
        if (isSet(own?.[key])) { continue; }
        const text = roundUpAmount(value);
        if (text == null) { continue; }
        props[key] = visual === "pnl" ? text : Number(text);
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
 * Small Multiples (ChartKitchen mit Rolle `multiples`) bleiben in ihrer eigenen Gruppe, auch mit benanntem
 * scaleGroup: ihre Achse ist die Zelle, und die Zellen teilen die Skala im Visual (4.2). Ohne id keine Gruppe.
 */
export function groupTiles<T extends ScalePageTile>(tiles: T[]): { group: string; tiles: T[] }[] {
    const out = new Map<string, T[]>();
    for (const t of tiles ?? []) {
        let g = t?.scale?.group;
        if (typeof g !== "string" || !g) { continue; }
        if (t.visual === "chartkitchen" && bound(t.bindings?.multiples)) {
            if (!t.id) { continue; }
            const [unit, dir] = g.split("|");
            g = `${t.scale?.unit ?? unit}|${t.scale?.dir ?? dir}|multiples:${t.id}`;
        }
        if (!out.has(g)) { out.set(g, []); }
        out.get(g)!.push(t);
    }
    return [...out].map(([group, list]) => ({ group, tiles: list }));
}
