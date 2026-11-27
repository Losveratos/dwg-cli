// CHART_TYPE: Kreis, Ring, Tacho, Trichter und Radar sind keine geeigneten Diagrammtypen (docs/notation.md, 3.2).
// In der Spec unmöglich (nur ChartKitchen und P&L), darum aus den Scans: Bericht (--report) und App (--app), beide
// unter einem Code (scope als Liste).

const KIND = { pie: "Kreisdiagramm", donut: "Ringdiagramm", gauge: "Tachodiagramm", funnel: "Trichterdiagramm", radar: "Netzdiagramm" };
/** Alternative je Typ: Template und Kommando */
const ALT = {
    pie: "sortierte Balken (Template C02) oder, wenn es um Struktur geht, ein Struktur-Stapel (C21)",
    donut: "sortierte Balken (Template C02) oder, wenn es um Struktur geht, ein Struktur-Stapel (C21)",
    gauge: "eine Kennzahlenkarte mit Abweichung (cards) oder Balken gegen Plan (C02)",
    funnel: "sortierte Balken (Template C02), die Stufen als Kategorien",
    radar: "sortierte Balken (Template C02), eine Zeile je Achse",
};
const ADD = "node dwg.mjs tile add --template C02 …";
const SUFFIX = ` Ausnahmen (kleiner Kreis auf einer Karte, Echtzeit-Monitoring) nur über notation.waive mit Begründung.`;

export const RULE = "an IBCS EX 2 angelehnt";

/** Befunde aus Bericht-Scan */
export function reportFindings(charts) {
    return charts.map(c => ({
        page: c.page ?? null,
        tile: c.visual ?? null,
        text: `Seite „${c.page}“, Visual ${c.visual}: ${KIND[c.kind] ?? c.kind} (${c.visualType}). Winkel und Flächen lassen sich schlecht vergleichen.`,
        hint: `Ersetzen durch ${ALT[c.kind] ?? "sortierte Balken (Template C02)"}, z. B. mit ${ADD}.${SUFFIX}`,
        patch: null,
    }));
}

/** Befunde aus App-Scan */
export function appFindings(charts) {
    return charts.map(c => ({
        page: null,
        tile: null,
        text: `${c.file}, Zeile ${c.line}: ${KIND[c.kind] ?? c.kind} (${c.component}, ${c.library}). Winkel und Flächen lassen sich schlecht vergleichen.`,
        hint: `Ersetzen durch ${ALT[c.kind] ?? "sortierte Balken (Template C02)"}, z. B. mit ${ADD}.${SUFFIX}`,
        patch: null,
    }));
}

export default {
    code: "CHART_TYPE",
    level: "error",
    rule: RULE,
    summary: "Kreis, Ring, Tacho, Trichter und Radar werden nicht verwendet (Bericht und App); Balken oder Stapel zeigen dasselbe lesbarer.",
    scope: ["report", "app"],
    check(ctx) {
        return [...reportFindings(ctx.report?.charts ?? []), ...appFindings(ctx.app?.charts ?? [])];
    },
};
