// TIME_VERTICAL: Zeit gehört auf die waagerechte Achse (docs/notation.md, 3.2).
// Senkrecht steht die Zeit bei ChartKitchen bars, catbridge mit Balken-Brücke (bridgeOrientation bars oder auto; auto
// zeichnet bisher horizontal), table, pnl und dumbbell (Kategorien untereinander), beim P&L in den Zeilenebenen (levels).
// Die Zeitspalte erkennt timeKind (app/lib/check.mjs), mit Modell zusätzlich dataType dateTime.
import { effectiveObjects, templateOwns } from "../../../notation/lib/apply.mjs";
import { isObj, pageName, tileId, setProp } from "./_util.mjs";
import { timeKind } from "../../../app/lib/check.mjs";
import { parseRef, resolveField } from "../../../pbip/lib/tmdl.mjs";

const TIME_TABLE = /^(calendar|calender|kalender|date|dates|datum|zeit|time|periode|period)$/i;
const TIME_WORDS = new Set(["jahr", "quartal", "monat", "woche", "datum", "tag", "year", "quarter", "qtr", "month", "week", "kw", "date", "day", "fy", "periode", "period"]);
/** Namensteile in Kleinbuchstaben (Trennzeichen und camelCase) */
const tokens = name => name.replace(/([a-zäöüß])([A-ZÄÖÜ])/g, "$1 $2").toLowerCase().split(/[^a-zäöüß]+/).filter(Boolean);
/** Namensteil ist ein Zeitwort: ganz ("Monat"), als Kopf eines Kompositums ("Geschäftsjahr") oder mit Genitiv und Zusatz ("Monatsname") */
const timeToken = t => TIME_WORDS.has(t) || /(jahr|quartal|monat|woche|datum)$/.test(t) || /^(jahr|monat|quartal|woche|datum)(s|es)?(name|nummer|nr|kurz|text|start|ende)$/.test(t);

/**
 * Zeitspalten unter den Feldreferenzen (Text oder Liste). `sure`: eindeutig Zeit (Datumsspalte im Modell, Kalendertabelle oder
 * ein Zeitwort als ganzes Namensteil); sonst kann timeKind auch ein Kompositum wie "Jahresumsatzklasse" getroffen haben.
 */
function timeColumns(refs, model) {
    const out = [];
    for (const ref of [refs].flat()) {
        if (typeof ref !== "string") { continue; }
        let p;
        try { p = parseRef(ref); } catch { continue; }
        let dataType;
        if (model) { try { dataType = resolveField(model, ref, "Grouping").dataType; } catch { /* meldet die Feldprüfung */ } }
        const kind = timeKind(p.table, p.name, dataType);
        if (kind) { out.push({ ref, kind, sure: dataType === "dateTime" || TIME_TABLE.test(p.table ?? "") || tokens(p.name).some(timeToken) }); }
    }
    return out;
}
const list = cols => cols.map(c => `${c.ref} (${c.kind})`).join(", ");
const TEMPLATE_HINT = " Das Template ist noch nicht angewandt (templateApplied fehlt oder weicht ab) und überschreibt die Eigenschaft beim Laden: Template ausschreiben (templateApplied setzen) oder Eigenschaft nach dem Template setzen.";
const UNSURE_HINT = " Ob die Spalte eine Zeitspalte ist, ist nicht sicher (nur der Name deutet darauf hin): prüfen, deshalb kein automatischer Patch.";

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
            const sure = cols.every(c => c.sure);
            /** Patch nur bei sicherer Zeitspalte und wenn kein noch nicht angewandtes Template die Eigenschaft setzt */
            const fix = (prop, value, hint) => {
                if (!sure) { return { patch: null, hint: hint + UNSURE_HINT }; }
                if (templateOwns(ctx.catalog, tile, "chart", prop)) { return { patch: null, hint: hint + TEMPLATE_HINT }; }
                return { patch: setProp(ctx, pi, ti, tile, "chart", prop, value), hint };
            };
            if (orient === "bars") {
                out.push({ ...where, text: `${name}: Balken mit Zeitspalte als Kategorie: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    ...fix("orientation", "columns", "chart.orientation auf columns setzen, dann läuft die Zeit waagerecht. Balken eignen sich für Strukturspalten wie Region oder Produkt.") });
            } else if (orient === "catbridge" && eff.chart?.bridgeOrientation !== "columns") {
                out.push({ ...where, text: `${name}: Kategorie-Brücke als Balken mit Zeitspalte als Kategorie: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    ...fix("bridgeOrientation", "columns", "chart.bridgeOrientation auf columns setzen: Die Brücke bleibt eine Brücke, die Zeit läuft waagerecht.") });
            } else if (orient === "table") {
                out.push({ ...where, text: `${name}: Tabelle mit Zeitspalte in den Zeilen: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    hint: "Die Zeit in die Spalten legen (Spaltengruppe der Tabelle) oder ein Säulendiagramm nehmen (Template C03). Kein automatischer Patch.", patch: null });
            } else if (orient === "pnl") {
                out.push({ ...where, text: `${name}: P&L-Ansicht von ChartKitchen mit Zeitspalte in den Zeilen: ${list(cols)}. Die Zeit steht damit senkrecht.`,
                    hint: "Zeilen aus der Kontenstruktur bilden und den Zeitraum über Filter oder Slicer wählen. Kein automatischer Patch.", patch: null });
            } else if (orient === "dumbbell") {
                out.push({ ...where, text: `${name}: Hantel-Diagramm mit Zeitspalte als Kategorie: ${list(cols)}. Die Kategorien stehen untereinander, die Zeit damit senkrecht.`,
                    hint: "Für Zeitverläufe Säulen (Template C03) oder eine Linie (C08) nehmen; die Hantel zeigt Strukturen. Kein automatischer Patch.", patch: null });
            }
        }));
        return out;
    },
};
