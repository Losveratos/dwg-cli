// Skalengruppen einer Seite (docs/notation.md, 4.2): Kacheln mit gleichem Schlüssel `unit | dir | scaleGroup` sollen
// denselben Maßstab (px je Einheit) zeigen. Reines Modul ohne DOM: die CLI (applyNotation) schreibt den Schlüssel in
// die Seiten-Spec, die App (Paket 2.5a) gleicht zur Laufzeit danach an. Gebündelt im Adapter (visuals/src/index.ts).
//
// Eingabe sind die wirksamen Objekte einer Kachel: Template-Objekte aus dem Katalog plus tile.objects.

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
    /** angezeigte Einheit (100 %-Anteile, Index und Mittelwert weichen von der Kennzahl ab) */
    unit: string | null;
    dir: ScaleDir | null;
}

/** Templates der P&L-Berichtsreihe 12 mit Δ-Balken je Zeile */
const PNL_BAR_TEMPLATES = new Set(["12A", "12G", "12H"]);

const get = (o: ScaleObjects | undefined, obj: string, prop: string): unknown => o?.[obj]?.[prop];

/**
 * Angezeigte Einheit: `chart.stackNormalize = pct100` zeigt Anteile, `chart.lineIndex = base100` einen Index,
 * `chart.multiplesAgg = mean` den Mittelwert; diese Kacheln bilden keine Gruppe mit der Kennzahl selbst.
 */
export function scaleUnit(visual: string, objects: ScaleObjects | undefined, unit: string | null): string | null {
    if (!unit) { return null; }
    if (visual !== "chartkitchen") { return unit; }
    if (get(objects, "chart", "stackNormalize") === "pct100") { return "Anteil %"; }
    if (get(objects, "chart", "lineIndex") === "base100") { return "Index"; }
    if (get(objects, "chart", "multiplesAgg") === "mean") { return `Ø ${unit}`; }
    return unit;
}

/**
 * Richtung der Wertachse aus den wirksamen Objekten, null = keine Gruppe.
 *   v: columns (Standard), line, waterfall, intwaterfall, stockflow, pareto, catbridge mit Säulen
 *   h: bars, dumbbell, catbridge mit Balken, ChartKitchen table/pnl mit Δ-Balken, P&L 12A/12G/12H und P&L mit Δ-Balken
 *   null: cards (eigene Skala über cardSameScale), scatter (zwei Achsen), slope, catbridge mit bridgeOrientation auto
 *   (das Visual wählt erst beim Zeichnen), P&L ohne Balken und die Baumansicht
 */
export function scaleDir(visual: string, objects?: ScaleObjects): ScaleDir | null {
    if (visual === "pnl") {
        const tpl = String(get(objects, "columns", "template") ?? "");
        const ui = get(objects, "state", "uiState");
        if (typeof ui === "string" && /"view"\s*:\s*"tree"/.test(ui)) { return null; }
        if (PNL_BAR_TEMPLATES.has(tpl)) { return "h"; }
        const bars = ["dPyBar", "dPlBar", "dPyWaterfall", "dPlWaterfall"].some(p => get(objects, "columns", p) === true);
        return bars ? "h" : null;
    }
    if (visual !== "chartkitchen") { return null; }
    const o = String(get(objects, "chart", "orientation") ?? "columns");
    switch (o) {
        case "columns": case "line": case "waterfall": case "intwaterfall": case "stockflow": case "pareto":
            return "v";
        case "bars": case "dumbbell":
            return "h";
        case "catbridge": {
            const b = get(objects, "chart", "bridgeOrientation");
            return b === "columns" ? "v" : b === "bars" ? "h" : null;
        }
        case "table": case "pnl":
            // Δ-Balken der Tabelle (Standard an), ohne Abweichungen bleibt nur Text
            return get(objects, "chart", "showAbsoluteVariance") === false && get(objects, "chart", "showRelativeVariance") === false ? null : "h";
        default:
            return null;
    }
}

const bound = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v !== "");

/**
 * Gruppenschlüssel einer Kachel. Small Multiples (ChartKitchen mit Rolle `multiples`) teilen die Skala intern, ihre
 * Achse ist die Zelle, nicht die Kachel: ohne Messung eine eigene Gruppe je Kachel.
 */
export function scaleGroup(input: ScaleInput): ScaleKey {
    const unit = scaleUnit(input.visual, input.objects, input.unit);
    const dir = scaleDir(input.visual, input.objects);
    let name: string | null = typeof input.scaleGroup === "string" && input.scaleGroup ? input.scaleGroup : "page";
    if (input.scaleGroup === false) { name = null; }
    else if (input.visual === "chartkitchen" && bound(input.bindings?.multiples) && !(typeof input.scaleGroup === "string" && input.scaleGroup)) {
        name = `multiples:${input.id ?? ""}`;
    }
    const group = unit && dir && name ? `${unit}|${dir}|${name}` : null;
    return { group, unit, dir };
}
