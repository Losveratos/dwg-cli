export type ScaleVisual = "chartkitchen" | "pnl";
/** Richtung der Wertachse: v senkrecht (Säulen), h waagrecht (Balken) */
export type ScaleDir = "v" | "h";
export type ScaleObjects = Record<string, Record<string, unknown> | undefined>;
export interface ScaleInput {
    visual: ScaleVisual | string;
    /** wirksame Objekte (Template plus tile.objects) */
    objects?: ScaleObjects;
    /** Bindungen der Kachel; `multiples` gebunden heißt Small Multiples */
    bindings?: Record<string, unknown>;
    /** Einheit der Kennzahl (measure.unit oder abgeleitet), null = unbekannt */
    unit: string | null;
    /** measure.scaleGroup: Name erzwingt eine Gruppe, false nimmt die Kachel aus, sonst „page“ */
    scaleGroup?: string | false | null;
    /** Kachel-id, für die eigene Gruppe von Small Multiples */
    id?: string;
}
export interface ScaleKey {
    /** `unit|dir|scaleGroup`, null = keine Gruppe (Einheit unbekannt, keine Richtung, ausgenommen) */
    group: string | null;
    /** angezeigte Einheit als Schlüssel (share%, index, mean:<Einheit> weichen von der Kennzahl ab) */
    unit: string | null;
    dir: ScaleDir | null;
}
/**
 * Angezeigte Einheit als sprachneutraler Schlüssel (die Beschriftung kommt mit dem Seitenkopf, Paket 2.6):
 *   `chart.stackNormalize = pct100` → `share%`, `chart.lineIndex = base100` → `index`, `chart.multiplesAgg = mean` bei
 *   gebundenen Small Multiples → `mean:<Einheit>`; sonst die Einheit der Kennzahl.
 * 100 %-Anteile bilden bewusst eine eigene Gruppe, auch neben Quoten in %: ihre Achse reicht je Kategorie immer bis
 * 100 %, sie zeigt Anteile und keine Größe der Kennzahl; mit einer Margen-Kachel in einer Gruppe bekäme die Marge eine
 * 100 %-Achse (oder die Anteile eine gestauchte), beides verfälscht.
 */
export declare function scaleUnit(visual: string, objects: ScaleObjects | undefined, unit: string | null, bindings?: Record<string, unknown>): string | null;
/**
 * Richtung der Wertachse aus den wirksamen Objekten, null = keine Gruppe.
 *   v: columns (Standard), line, waterfall, intwaterfall, stockflow, pareto, catbridge mit Säulen
 *   h: bars, dumbbell, catbridge mit Balken, ChartKitchen table/pnl mit Δ-Balken, P&L 12A/12G/12H und P&L mit Δ-Balken
 *   null: cards (eigene Skala über cardSameScale), scatter (zwei Achsen), slope, P&L ohne Balken und die Baumansicht
 * catbridge ohne bridgeOrientation oder mit `auto` zeichnet das Visual waagrecht (settings.ts Standard auto,
 * visual.ts 1.58: auto ergibt Balken).
 */
export declare function scaleDir(visual: string, objects?: ScaleObjects): ScaleDir | null;
/**
 * Gruppenschlüssel einer Kachel. Small Multiples (ChartKitchen mit Rolle `multiples`) teilen die Skala intern, ihre
 * Achse ist die Zelle, nicht die Kachel: ohne Messung eine eigene Gruppe je Kachel.
 */
export declare function scaleGroup(input: ScaleInput): ScaleKey;
