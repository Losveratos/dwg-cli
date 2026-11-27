// NOTATION_OVERRIDE: ein ausdrücklicher Wert in tile.objects widerspricht der Notation, ohne dass eine andere Regel
// greift (docs/notation.md, 2.6 und 3.2). Hinweis ohne Patch, damit gewollte Abweichungen stehen bleiben.
// Quelle sind die overrides aus applyNotation (der explizite Wert gewann). Nicht gemeldet werden:
//   - Titelzeilen (ibcsTitle.kpi, period, titleBlock.*Line): Inhalt, keine Notation (TITLE_LINES prüft sie);
//   - Begriffe und Szenariofarben, für die SCENARIO warnt (zwei Schreibweisen auf der Seite, abweichende Farbe);
//   - displayUnits bzw. numbers.scaling "none" (meldet DIGITS) und eine feste Berichtseinheit, wenn die Notation "auto"
//     sagt (dann legt sie keine fest).
// Dazu kommt ein ausdrückliches chart.invert: false bei einer Kostenkennzahl (good down, auch nur aus dem Namen):
// VARIANCE_SIGN nimmt es als gewollt, hier steht es als Abweichung.
import { scenarioClaims } from "./SCENARIO.mjs";

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const q = v => (typeof v === "string" ? `„${v}“` : JSON.stringify(v));

/** Titelzeilen der Visuals: Inhalt, keine Notationsabweichung */
const TITLE_PROPS = new Set(["ibcsTitle.kpi", "ibcsTitle.period", "ibcsTitle.message", "titleBlock.unitLine", "titleBlock.measureLine",
    "titleBlock.periodLine", "titleBlock.message"]);
const isUnits = o => (o.object === "labels" && o.prop === "displayUnits") || (o.object === "numbers" && o.prop === "scaling");
/**
 * Abweichungen, die hier nicht zählen: "none" bei der Berichtseinheit meldet DIGITS; eine feste Berichtseinheit (k, m)
 * gegen "auto" widerspricht nichts, "auto" heißt, die Notation legt keine Einheit fest.
 */
const SKIP = [
    o => isUnits(o) && o.explicit === "none",
    o => isUnits(o) && o.notation === "auto",
];

export default {
    code: "NOTATION_OVERRIDE",
    level: "info",
    rule: null,
    summary: "Ein ausdrücklicher Wert der Kachel weicht von der Notation ab; das ist erlaubt, steht aber im Bericht.",
    scope: "spec",
    check(ctx) {
        const rows = ctx.applied.tiles ?? [];
        if (!rows.length) { return []; }
        const claimed = new Set(scenarioClaims(ctx).flatMap(({ row, items }) => items.map(i => `${row.page}|${row.tile}|${i.object}.${i.prop}`)));
        const out = [];
        for (const row of rows) {
            const tile = ctx.spec.pages[row.page]?.tiles?.[row.tile];
            const items = (row.overrides ?? []).filter(o => {
                const k = `${o.object}.${o.prop}`;
                return !TITLE_PROPS.has(k) && !claimed.has(`${row.page}|${row.tile}|${k}`) && !SKIP.some(f => f(o));
            });
            // Kostenkennzahl mit ausdrücklich nicht umgekehrter Wertung
            const cost = row.visual === "chartkitchen" && row.measure?.good === "down" && isObj(tile?.objects?.chart) && tile.objects.chart.invert === false;
            if (cost && !items.some(o => o.object === "chart" && o.prop === "invert")) {
                items.push({ object: "chart", prop: "invert", explicit: false, notation: true });
            }
            if (!items.length) { continue; }
            const parts = items.map(o => `${o.object}.${o.prop} ist ${q(o.explicit)}, die Notation ergibt ${q(o.notation)}`);
            const hints = [];
            if (cost) {
                const name = row.measure.name ? `„${row.measure.name}“` : "Die Kennzahl";
                hints.push(row.measure.source?.good === "measure"
                    ? `measure.good "down" sagt Kosten, chart.invert false wertet einen Anstieg aber als gut. Eins von beiden streichen.`
                    : `${name} gilt dem Namen nach als Kosten, chart.invert false wertet einen Anstieg als gut. ` +
                      `Ist das so gewollt, measure.good "up" angeben; sonst invert streichen und measure.good "down" setzen.`);
            }
            if (items.some(o => !(cost && o.object === "chart" && o.prop === "invert"))) {
                hints.push("Gewollte Abweichungen stehen lassen. Sonst die Eigenschaft aus objects streichen, dann gilt die Notation der Spec.");
            }
            out.push({
                page: row.pageName, tile: row.id,
                text: `Kachel ${row.id ?? row.tile + 1}: ${parts.join("; ")}.`,
                hint: hints.join(" "),
                patch: null,
            });
        }
        return out;
    },
};
