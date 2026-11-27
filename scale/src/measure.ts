// Messung des Maßstabs einer Kachel (docs/notation.md, 4.3): liest die Skalenwerte, die ChartKitchen und P&L nach
// jedem Rendern an `data-icd="scale"` schreiben (Kitchen-Punkt K3, 4.7). Bis K3 als Visual-Release da ist, gibt es
// diese Elemente nicht und `readScale` liefert eine leere Liste; die Rechnung in solve.ts ist trotzdem testbar.
//
// Attribute je Element (eins je Wertachse bzw. Panel, bei Small Multiples und P&L-Blöcken eins je Zelle):
//   data-axis   base (Basis-Panel) oder var (Δ-Panel absolut; Δ% hat kein Element, es skaliert immer selbst)
//   data-dir    v (Wertachse senkrecht) oder h (waagrecht), wie gezeichnet
//   data-min, data-max   Domain der Achse in Dateneinheiten, wie gezeichnet (nach Rundung, mit fixedMax)
//   data-len    Länge der Achse in CSS-px für [min, max]
//   data-zero   Lage der Nulllinie in px vom Achsenanfang
//   data-px     px je Dateneinheit, wie gezeichnet (Gegenprobe)
//   data-fixed  1, wenn fixedMax/fixedVarMax oder capOverflow den Maßstab festlegt, sonst 0
//   data-path   gewählter Panel-Pfad (combined, separate, reduced …)
//   data-cell   Index der Zelle bzw. des Blocks, leer bei einer Skala für die ganze Kachel
//   data-zoom   Lupenfaktor des Δ-Panels (ChartKitchen, 1 = Basismaßstab, 4 = „×4“, 0.5 = Reduktion)
//   data-kind   Art der Darstellung (ChartKitchen, z. B. columns, waterfall), nur zur Auskunft
//   data-cap    1, wenn capOverflow die Achse kappt, sonst 0 (ChartKitchen)
//
// Ohne DOM-Abhängigkeit: benutzt nur `querySelectorAll` und `getAttribute`, Tests laufen mit einem Fake-Element.

import type { ScaleDir } from "./groups";

/** Was readScale von einem Element braucht */
export interface ScaleElement {
    getAttribute(name: string): string | null;
}

/** Was readScale vom Kachel-Element braucht */
export interface ScaleRoot {
    querySelectorAll(selector: string): ArrayLike<ScaleElement> | Iterable<ScaleElement>;
}

export type ScaleAxis = "base" | "var";

/** Messwert einer Wertachse; fehlende oder unlesbare Attribute ergeben null */
export interface ScaleMeasure {
    axis: ScaleAxis | null;
    dir: ScaleDir | null;
    min: number | null;
    max: number | null;
    len: number | null;
    zero: number | null;
    px: number | null;
    fixed: boolean | null;
    path: string | null;
    cell: number | null;
    zoom: number | null;
    kind: string | null;
    cap: boolean | null;
}

export const SCALE_SELECTOR = '[data-icd="scale"]';

/** Nur Dezimalzahlen mit Punkt (auch mit Exponent wie aus Number#toString); Komma, 0x…, 0b…, Infinity ergeben null */
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const num = (s: string | null): number | null => {
    const t = s?.trim() ?? "";
    if (!DECIMAL.test(t)) { return null; }
    const v = Number(t);
    return Number.isFinite(v) ? v : null;
};
const text = (s: string | null): string | null => (s == null || s.trim() === "" ? null : s.trim());
const flag = (s: string | null): boolean | null => {
    const t = text(s);
    return t === "1" ? true : t === "0" ? false : null;
};

/** Ein Element in einen Messwert */
export function parseScale(el: ScaleElement): ScaleMeasure {
    const axis = text(el.getAttribute("data-axis"));
    const dir = text(el.getAttribute("data-dir"));
    return {
        axis: axis === "base" || axis === "var" ? axis : null,
        dir: dir === "v" || dir === "h" ? dir : null,
        min: num(el.getAttribute("data-min")),
        max: num(el.getAttribute("data-max")),
        len: num(el.getAttribute("data-len")),
        zero: num(el.getAttribute("data-zero")),
        px: num(el.getAttribute("data-px")),
        fixed: flag(el.getAttribute("data-fixed")),
        path: text(el.getAttribute("data-path")),
        cell: num(el.getAttribute("data-cell")),
        zoom: num(el.getAttribute("data-zoom")),
        kind: text(el.getAttribute("data-kind")),
        cap: flag(el.getAttribute("data-cap")),
    };
}

/** Alle Skalenelemente einer Kachel in Messwerte, in DOM-Reihenfolge; ohne Elemente (Stand vor K3) leer */
export function readScale(root: ScaleRoot | null | undefined): ScaleMeasure[] {
    if (!root || typeof root.querySelectorAll !== "function") { return []; }
    return Array.from(root.querySelectorAll(SCALE_SELECTOR) as ArrayLike<ScaleElement>, parseScale);
}

/**
 * Basis- und Δ-Achse einer Kachel aus readScale, je Achse das erste Element ohne Zelle, sonst das erste mit Zelle.
 * Zellen von Small Multiples teilen die Skala im Visual, und Small Multiples bilden ihre eigene Gruppe (groupTiles),
 * darum genügt eine Zelle.
 */
export function tileAxes(list: ScaleMeasure[]): { base: ScaleMeasure | null; var: ScaleMeasure | null } {
    const pick = (axis: ScaleAxis) => list.find(m => m.axis === axis && m.cell == null) ?? list.find(m => m.axis === axis) ?? null;
    return { base: pick("base"), var: pick("var") };
}
