// TIME_VERTICAL: Zeit gehört auf die waagerechte Achse (docs/notation.md, 3.2).
// Senkrecht steht die Zeit bei ChartKitchen bars, catbridge mit Balken-Brücke (bridgeOrientation bars oder auto; auto
// zeichnet bisher horizontal), table und dumbbell (Kategorien untereinander), beim P&L in den Zeilenebenen (levels).
// Die Zeitspalte erkennt timeKind (app/lib/check.mjs), mit Modell zusätzlich dataType dateTime.
import { effectiveObjects } from "../../../notation/lib/apply.mjs";
import { isObj, pageName, tileId, setProp } from "./_util.mjs";
import { timeKind } from "../../../app/lib/check.mjs";
import { parseRef, resolveField } from "../../../pbip/lib/tmdl.mjs";

/** Zeitspalten unter den Feldreferenzen (Text oder Liste) */
function timeColumns(refs, model) {
    const out = [];
    for (const ref of [refs].flat()) {
        if (typeof ref !== "string") { continue; }
        let p;
        try { p = parseRef(ref); } catch { continue; }
        let dataType;
        if (model) { try { dataType = resolveField(model, ref, "Grouping").dataType; } catch { /* meldet die Feldprüfung */ } }
        const kind = timeKind(p.table, p.name, dataType);
        if (kind) { out.push({ ref, kind }); }
    }
    return out;
}
const list = cols => cols.map(c => `${c.ref} (${c.kind})`).join(", ");

export default {
    code: "TIME_VERTICAL",
    level: "warn",
    rule: "an IBCS UN 3.3 angelehnt",
    summary: "Die Zeit läuft waagerecht: Balken, Balken-Brücken, Tabellen und P&L-Zeilen mit einer Zeitspalte werden gemeldet.",
    scope: "spec",
    check(ctx) {
        const out = [];
        const pages = Array.isArray(ctx.spec?.pages) ? ctx.spec.pages : [];
        pages.forEach((page, pi) => (Array.isArray(page?.tiles) ? page.tiles : []).forEach((tile, ti) => {
            if (!isObj(tile)) { return; }
            const where = { page: pageName(page), tile: tileId(tile) };
            const name = `Kachel ${tileId(tile) ?? ti + 1}`;
            const b = isObj(tile.bindings) ? tile.bindings : {};
            if (tile.visual === "pnl") {
                const cols = timeColumns(b.levels, ctx.model);
                if (cols.length) {
                    out.push({ ...where, text: `${name}: Die Zeilenebenen (levels) des P&L enthalten eine Zeitspalte: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                        hint: "Ebenen aus der Kontenstruktur bilden und den Zeitraum über Filter oder Slicer wählen; Perioden als Spalten zeigt das P&L selbst. Kein automatischer Patch.", patch: null });
                }
                return;
            }
            if (tile.visual !== "chartkitchen") { return; }
            const eff = effectiveObjects(ctx.catalog, tile);
            const orient = eff.chart?.orientation;
            const cols = timeColumns(b.category, ctx.model);
            if (!cols.length) { return; }
            if (orient === "bars") {
                out.push({ ...where, text: `${name}: Balken mit Zeitspalte als Kategorie: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    hint: "chart.orientation auf columns setzen, dann läuft die Zeit waagerecht. Balken eignen sich für Strukturspalten wie Region oder Produkt.",
                    patch: setProp(ctx, pi, ti, tile, "chart", "orientation", "columns") });
            } else if (orient === "catbridge" && eff.chart?.bridgeOrientation !== "columns") {
                out.push({ ...where, text: `${name}: Kategorie-Brücke als Balken mit Zeitspalte als Kategorie: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    hint: "chart.bridgeOrientation auf columns setzen: Die Brücke bleibt eine Brücke, die Zeit läuft waagerecht.",
                    patch: setProp(ctx, pi, ti, tile, "chart", "bridgeOrientation", "columns") });
            } else if (orient === "table") {
                out.push({ ...where, text: `${name}: Tabelle mit Zeitspalte in den Zeilen: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    hint: "Die Zeit in die Spalten legen (Spaltengruppe der Tabelle) oder ein Säulendiagramm nehmen (Template C03). Kein automatischer Patch.", patch: null });
            } else if (orient === "dumbbell") {
                out.push({ ...where, text: `${name}: Hantel-Diagramm mit Zeitspalte als Kategorie: ${list(cols)}. Die Kategorien stehen untereinander, die Zeit damit senkrecht.`,
                    hint: "Für Zeitverläufe Säulen (Template C03) oder eine Linie (C08) nehmen; die Hantel zeigt Strukturen. Kein automatischer Patch.", patch: null });
            }
        }));
        return out;
    },
};
