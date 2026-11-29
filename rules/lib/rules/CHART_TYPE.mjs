// CHART_TYPE: Kreis, Ring, Tacho, Trichter und Radar sind keine geeigneten Diagrammtypen (docs/notation.md, 3.2).
// In der Spec unmöglich (nur ChartKitchen und P&L), darum aus den Scans: Bericht (--report) und App (--app), beide
// unter einem Code (scope als Liste).
// Ohne Notation: Die Scans betreffen nicht die Spec, die Regel läuft mit --notation und --report bzw. --app auch für
// Specs ohne Notation. Eine Ausnahme (notation.waive) gibt es dort nicht, weil ohne notation-Block nichts zum
// Eintragen da ist; wer eine Ausnahme braucht, legt den Block an (offen für Paket 2.7, Entscheidung 1).

const KIND = { pie: "Kreisdiagramm", donut: "Ringdiagramm", gauge: "Tachodiagramm", funnel: "Trichterdiagramm", radar: "Netzdiagramm" };
/** Alternative je Typ: Templates aus dem Katalog (node dwg.mjs templates) und das erste als Beispielkommando */
export const ALT = {
    pie: { ids: ["C02", "C16"], text: "Balken gestapelt nach Segment (C02) für Anteile oder eine Balkentabelle nach AC (C16) für eine Rangfolge" },
    donut: { ids: ["C02", "C16"], text: "Balken gestapelt nach Segment (C02) für Anteile oder eine Balkentabelle nach AC (C16) für eine Rangfolge" },
    gauge: { ids: ["C04"], text: "Balken mit Plan-Abweichung (C04), der Wert steht dann gegen Plan statt auf einem Zeiger" },
    funnel: { ids: ["C16"], text: "eine Balkentabelle nach AC (C16), die Stufen als Kategorien" },
    radar: { ids: ["C04"], text: "Balken mit Plan-Abweichung (C04), eine Zeile je Achse" },
};
const FALLBACK = ALT.pie;
const SUFFIX = ` Ausnahmen (kleiner Kreis auf einer Karte, Echtzeit-Monitoring) nur über notation.waive mit Begründung.`;

export const RULE = "an IBCS EX 2 angelehnt";

const hint = kind => {
    const a = ALT[kind] ?? FALLBACK;
    return `Ersetzen durch ${a.text}. Beispiel: node dwg.mjs tile add --spec <Spec> --template ${a.ids[0]} (weitere Optionen: tile add --help).${SUFFIX}`;
};

/** Befunde aus Bericht-Scan */
export function reportFindings(charts) {
    return charts.map(c => ({
        page: c.page ?? null,
        tile: c.visual ?? null,
        text: `Seite „${c.page}“, Visual ${c.visual}: ${KIND[c.kind] ?? c.kind} (${c.visualType}). Winkel und Flächen lassen sich schlecht vergleichen.`,
        hint: hint(c.kind),
        patch: null,
    }));
}

/** Befunde aus App-Scan */
export function appFindings(charts) {
    return charts.map(c => ({
        page: null,
        tile: null,
        text: `${c.file}, Zeile ${c.line}: ${KIND[c.kind] ?? c.kind} (${c.component}, ${c.library}). Winkel und Flächen lassen sich schlecht vergleichen.`,
        hint: hint(c.kind),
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
