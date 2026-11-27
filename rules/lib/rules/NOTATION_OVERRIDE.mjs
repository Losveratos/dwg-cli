// NOTATION_OVERRIDE: ein ausdrücklicher Wert in tile.objects widerspricht der Notation, ohne dass eine andere Regel
// greift (docs/notation.md, 2.6 und 3.2). Hinweis ohne Patch, damit gewollte Abweichungen stehen bleiben.
// Quelle sind die overrides aus applyNotation (der explizite Wert gewann). Nicht gemeldet werden:
//   - Titelzeilen (ibcsTitle.kpi, period, titleBlock.*Line): Inhalt, keine Notation (TITLE_LINES prüft sie);
//   - Begriffe und Szenariofarben, für die SCENARIO warnt (zwei Schreibweisen auf der Seite, abweichende Farbe);
//   - displayUnits bzw. numbers.scaling "none" (meldet DIGITS) und eine feste Berichtseinheit, wenn die Notation "auto"
//     sagt (dann legt sie keine fest).
//   - Farben, die nur in der Schreibweise abweichen (#1f4e79 gegen #1F4E79, { solid: { color } } gegen Text).
// Dazu kommt ein ausdrückliches chart.invert: false bei einer Kostenkennzahl (good down, auch nur aus dem Namen):
// VARIANCE_SIGN nimmt es als gewollt, hier steht es als Abweichung. Mit nichtleerer chart.invertList wertet die
// Kachel Kosten je Kategorie, dann zählt invert nicht.
import { effectiveObjects } from "../../../notation/lib/apply.mjs";
import { scenarioClaims, colorOf } from "./SCENARIO.mjs";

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
const sameColor = o => { const a = colorOf(o.explicit), b = colorOf(o.notation); return Boolean(a && b && a.toLowerCase() === b.toLowerCase()); };
const SKIP = [
    o => isUnits(o) && o.explicit === "none",
    o => isUnits(o) && o.notation === "auto",
    sameColor,
];
const shown = v => (colorOf(v) && typeof v !== "string" ? q(colorOf(v)) : q(v));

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
            const applied = ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile] ?? tile;
            const list = effectiveObjects(ctx.catalog, applied).chart?.invertList;
            const byCategory = typeof list === "string" ? list.trim() !== "" : Array.isArray(list) && list.length > 0;
            const isInvert = o => o.object === "chart" && o.prop === "invert";
            const items = (row.overrides ?? []).filter(o => {
                const k = `${o.object}.${o.prop}`;
                return !TITLE_PROPS.has(k) && !claimed.has(`${row.page}|${row.tile}|${k}`) && !SKIP.some(f => f(o)) && !(byCategory && isInvert(o));
            });
            // Kostenkennzahl mit ausdrücklich nicht umgekehrter Wertung (ohne Wertung je Kategorie)
            const cost = row.visual === "chartkitchen" && row.measure?.good === "down" && !byCategory && isObj(tile?.objects?.chart) && tile.objects.chart.invert === false;
            const byName = cost && row.measure.source?.good !== "measure";
            if (cost && !items.some(isInvert)) { items.push({ object: "chart", prop: "invert", explicit: false, notation: true }); }
            if (!items.length) { continue; }
            const parts = items.map(o => (cost && isInvert(o)
                ? `chart.invert ist false, ${byName ? "der Name deutet auf Kosten" : `measure.good "down" sagt Kosten`}`
                : `${o.object}.${o.prop} ist ${shown(o.explicit)}, die Notation ergibt ${shown(o.notation)}`));
            const hints = [];
            if (cost) {
                const name = row.measure.name ? `„${row.measure.name}“` : "der Kennzahl";
                hints.push(!byName
                    ? `measure.good "down" sagt Kosten, chart.invert false wertet einen Anstieg aber als gut. Eins von beiden streichen.`
                    : `Der Name ${name} deutet auf Kosten, chart.invert false wertet einen Anstieg als gut. ` +
                      `Ist das so gewollt, measure.good "up" angeben; sonst invert streichen und measure.good "down" setzen.`);
            }
            if (items.some(o => !(cost && isInvert(o)))) {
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
