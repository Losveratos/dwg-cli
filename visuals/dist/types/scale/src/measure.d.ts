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
export declare const SCALE_SELECTOR = "[data-icd=\"scale\"]";
/** Ein Element in einen Messwert */
export declare function parseScale(el: ScaleElement): ScaleMeasure;
/** Alle Skalenelemente einer Kachel in Messwerte, in DOM-Reihenfolge; ohne Elemente (Stand vor K3) leer */
export declare function readScale(root: ScaleRoot | null | undefined): ScaleMeasure[];
/**
 * Basis- und Δ-Achse einer Kachel aus readScale, je Achse das erste Element ohne Zelle, sonst das erste mit Zelle.
 * Zellen von Small Multiples teilen die Skala im Visual, und Small Multiples bilden ihre eigene Gruppe (groupTiles),
 * darum genügt eine Zelle.
 */
export declare function tileAxes(list: ScaleMeasure[]): {
    base: ScaleMeasure | null;
    var: ScaleMeasure | null;
};
