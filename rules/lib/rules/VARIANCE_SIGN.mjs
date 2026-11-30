// VARIANCE_SIGN: Kosten werden wie Erlöse gewertet (docs/notation.md, 3.2).
// ChartKitchen: Kennzahl mit Kostentoken im Namen, aber weder measure.good noch chart.invert noch invertList.
// P&L: ohne gebundene Rolle varianceInvert wertet das Visual jede Zeile gleich (nur die Rolle kehrt um, keine
// Eigenschaft), außer measure.good ist ausdrücklich up oder neutral. Kacheln ohne Vergleich (nur actual gebunden)
// haben keine Abweichung und bleiben ohne Befund. Ein ausdrückliches chart.invert: false gilt als
// gewollt und gehört zu NOTATION_OVERRIDE. Mit ausdrücklichem measure.good setzt applyNotation invert selbst.
import { effectiveObjects } from "../../../notation/lib/apply.mjs";

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

export default {
    code: "VARIANCE_SIGN",
    level: "info",
    rule: "an IBCS UN 4.1 angelehnt",
    summary: "Kosten brauchen eine umgekehrte Wertung, sonst färbt ein Kostenanstieg grün.",
    scope: "spec",
    check(ctx) {
        const out = [];
        for (const row of ctx.applied.tiles) {
            const tile = ctx.spec.pages[row.page].tiles[row.tile];
            const where = { page: row.pageName, tile: row.id };
            const name = row.measure.name ?? "die Kennzahl";
            if (row.visual === "chartkitchen") {
                if (row.measure.source?.good !== "name" || row.measure.good !== "down") { continue; }
                const b = isObj(tile.bindings) ? tile.bindings : {};
                if (!b.previousYear && !b.plan && !b.forecast) { continue; }
                // Template, Notation und explizite Objekte zusammen: invert und invertList aus jeder Quelle zählen
                const eff = effectiveObjects(ctx.catalog, ctx.applied.spec.pages[row.page].tiles[row.tile]);
                const chart = isObj(eff.chart) ? eff.chart : {};
                if (chart.invert !== undefined) { continue; }
                if (typeof chart.invertList === "string" && chart.invertList.trim()) { continue; }
                const hasMeasure = isObj(tile.measure);
                out.push({
                    ...where,
                    text: `„${name}“ sieht nach einer Kostenkennzahl aus, ist aber nicht als solche markiert: Ein Anstieg würde als gut gefärbt.`,
                    hint: `measure.good auf "down" setzen (dann kehrt die Notation die Wertung um) oder chart.invert bzw. chart.invertList setzen. ` +
                        `Gehört die Kennzahl nicht zu den Kosten, "good": "up" ausdrücklich angeben.`,
                    patch: hasMeasure
                        ? [{ op: "add", path: ctx.ptr.tile(row.page, row.tile, "measure", "good"), value: "down" }]
                        : [{ op: "add", path: ctx.ptr.tile(row.page, row.tile, "measure"), value: { good: "down" } }],
                });
            } else if (row.visual === "pnl") {
                if (tile.bindings?.varianceInvert) { continue; }
                if (row.measure.source?.good === "measure" && row.measure.good !== "down") { continue; }
                out.push({
                    ...where,
                    text: `Die GuV-Kachel hat keine Rolle varianceInvert gebunden: Alle Zeilen werden gleich gewertet, Kostenzeilen färben bei einem Anstieg grün.`,
                    hint: `Im Kontenplan die Spalte VarianceInvert pflegen und sie in bindings.varianceInvert binden. Das P&L-Visual kennt keine Eigenschaft dafür, ein Patch ist nicht möglich. Enthält die Kachel keine Kosten, measure.good ausdrücklich auf "up" oder "neutral" setzen.`,
                    patch: null,
                });
            }
        }
        return out;
    },
};
