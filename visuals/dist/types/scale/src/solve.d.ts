import type { ScaleMeasure } from "./measure";
/** Höchstzahl der Messungen je Kontext: Messung 1 plus bis zu drei Nachführungen */
export declare const MAX_MEASURES = 4;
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
    first?: Record<string, {
        base?: ScaleMeasure | null;
        var?: ScaleMeasure | null;
    } | undefined>;
}
/**
 * fixedVarMax F für ChartKitchen, so dass die Δ-Domain [min(lo, -F), max(hi, F)] die Spanne `target` hat. lo/hi
 * sind die Daten (Messung 1), `current` das F, mit dem gerade gerendert wurde (0 = keins).
 *   target nicht über der Datenspanne: null (nichts zu strecken);
 *   target bis 2 · große Seite: target - große Seite, aber nur, wenn die Gegenseite schon offen ist (Daten auf
 *   beiden Seiten oder schon ein F); bei einseitiger Domain null, sonst bekäme die neue Seite Beschriftungsraum;
 *   darüber: target / 2 (symmetrisch, öffnet die Gegenseite).
 */
export declare function symSpan(lo: number, hi: number, target: number, current?: number): number | null;
/**
 * Ungepolsterte Domain aus einer Marke: ChartKitchen zeichnet [min - p·S, max + p·S] (p = 0,02, S = max - min, je
 * Seite nur, wenn sie belegt ist: min < 0 bzw. max > 0; `both`: an beiden Enden, wie das Δ-Panel des Wasserfalls).
 * `kind` ist `data-kind` der Marke; Darstellungen ohne Polster und P&L kommen unverändert zurück, ebenso eine Marke ohne
 * `kind` (ältere Visuals) nur bei P&L.
 */
export declare function unpadded(visual: string, a: {
    lo: number;
    hi: number;
}, kind?: string | null, both?: boolean): {
    lo: number;
    hi: number;
};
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
export declare function solveGroup(members: ScaleMember[], opts?: SolveOptions): ScaleSolution;
/**
 * Prüfung nach jeder Messung ab Messung 2: je Kachel |L_k - (max_k - min_k) · s| <= tolerancePx, Δ-Achsen mit ihrem
 * Lupenfaktor (`data-zoom`, sonst 1); feste Kacheln ebenso, ihre Abweichung ist Fall 5. Dazu gleicher Panel-Pfad
 * und gleiche Lupe in der Gruppe und die Gegenprobe data-px. Gemessen wird über die ganze Achse, sie ist mindestens
 * so lang wie die längste Marke.
 */
export declare function checkGroup(members: ScaleMember[], s: number | null | {
    s: number | null;
}, tolerancePx?: number): ScaleProblem[];
type Objects = Record<string, Record<string, unknown> | undefined> | null | undefined;
/**
 * Explizite Skalenwerte einer Kachel: fixed (fixedMax wirksam; ChartKitchen capOverflow kappt nur mit fixedMax > 0,
 * allein ändert es nichts), fixedVar (fixedVarMax wirksam).
 */
export declare function explicitScale(visual: string, objects: Objects): {
    fixed: boolean;
    fixedVar: boolean;
    fixedMin: boolean;
};
/**
 * Wert aufgerundet, als Text ohne Tausendertrenner mit Punkt als Dezimaltrenner (P&L parseAmount liest reine
 * Ziffern unabhängig vom Gebietsschema). Die Schrittweite folgt `ref` (Standard: der Wert selbst) auf DIGITS
 * signifikante Stellen; für fixedMax ist ref die Spanne der Achse, sonst wäre bei einer Domain weit weg von 0
 * (Minimum 1000000, Spanne 10) der Schritt größer als die Spanne. Nie kleiner als der Wert; null bei <= 0.
 */
export declare function roundUpAmount(v: number | null | undefined, ref?: number | null): string | null;
/**
 * Skalen-Objekte einer Kachel: ChartKitchen `scale.fixedMax`/`fixedVarMax`/`fixedMin` als Zahl, P&L
 * `numbers.fixedMax`/`fixedVarMax`/`fixedMin` als Text, Maxima aufgerundet, das Minimum abgerundet (roundUpAmount auf
 * den Betrag, mit `spanMax` aus solveGroup als Bezug). Was `explicit` schon wirksam setzt, bleibt (docs/notation.md
 * 2.6); ohne Wert ein leeres Objekt.
 */
export declare function scaleObjects(visual: string, fixedMax: number | null | undefined, fixedVarMax: number | null | undefined, explicit?: Objects, spanMax?: number | null, fixedMin?: number | null): Record<string, Record<string, unknown>>;
export interface ScalePageTile {
    id?: string;
    visual: string;
    bindings?: Record<string, unknown>;
    scale?: {
        group: string | null;
        unit?: string | null;
        dir?: string | null;
    } | null;
}
/**
 * Gruppen einer Seite aus dem Feld `scale` (applyNotation): gleiches `group`, nicht null, in Seitenreihenfolge.
 * Kacheln ohne id kommen in keine Gruppe (die Injektion braucht die id). Small Multiples (ChartKitchen mit Rolle
 * `multiples`) bleiben in ihrer eigenen Gruppe, auch mit benanntem scaleGroup: ihre Achse ist die Zelle, und die
 * Zellen teilen die Skala im Visual (4.2).
 */
export declare function groupTiles<T extends ScalePageTile>(tiles: T[]): {
    group: string;
    tiles: T[];
}[];
export {};
