// DIGITS: höchstens 3 Ziffern je Zahl in Diagrammen, 4 in Tabellen (docs/notation.md, 3.2; Grenzen aus notation.numbers.maxDigits).
// ChartKitchen kürzt Beschriftungen in Diagrammen seit 1.52.1 selbst auf 3 Ziffern, aber nur die Nachkommastellen, nicht die
// Größenordnung; in orientation table und pnl (und im P&L-Visual) gilt die Tabellenregel ohne Kürzung (visual.ts digitCap).
// Statisch geprüft werden: Berichtseinheit "none" (labels.displayUnits bzw. numbers.scaling) und, wo das Visual nicht selbst
// kürzt, decimals so hoch, dass die Tabellengrenze schon bei einstelligen Werten reißt.
// Offen: --data (ctx.data), die größte Beschriftung je Kachel nach Skalierung, ist noch nicht umgesetzt.
import { effectiveObjects, templateOwns } from "../../../notation/lib/apply.mjs";
import { isObj, pageName, tileId } from "./_util.mjs";

/** Einheiten, bei denen "none" richtig ist: Quoten haben keine Größenordnung (Anteile und Indizes erkennt die Kachel selbst) */
const NO_MAGNITUDE = new Set(["%", "pp"]);

export default {
    code: "DIGITS",
    level: "warn",
    rule: "an IBCS UN 1 angelehnt",
    summary: "Zahlen zeigen höchstens 3 Ziffern im Diagramm und 4 in der Tabelle: keine Berichtseinheit \"none\" und keine zu hohen Nachkommastellen.",
    scope: "spec",
    check(ctx) {
        const out = [];
        const appliedPages = Array.isArray(ctx.applied?.spec?.pages) ? ctx.applied.spec.pages : [];
        const pages = Array.isArray(ctx.spec?.pages) ? ctx.spec.pages : [];
        pages.forEach((page, pi) => (Array.isArray(page?.tiles) ? page.tiles : []).forEach((tile, ti) => {
            if (!isObj(tile) || (tile.visual !== "chartkitchen" && tile.visual !== "pnl")) { return; }
            const where = { page: pageName(page), tile: tileId(tile) };
            const name = `Kachel ${tileId(tile) ?? ti + 1}`;
            const row = (ctx.applied?.tiles ?? []).find(r => r.page === pi && r.tile === ti);
            // wirksam: Template, Notation und tile.objects (Notation ist in applied.spec schon eingemischt)
            const eff = effectiveObjects(ctx.catalog, appliedPages[pi]?.tiles?.[ti] ?? tile);
            const maxDigits = ctx.notation?.(pi)?.numbers?.maxDigits ?? {};
            const chartMax = maxDigits.chart ?? 3, tableMax = maxDigits.table ?? 4;

            const isPnl = tile.visual === "pnl";
            const orient = isPnl ? "pnl" : eff.chart?.orientation;
            const tableLike = isPnl || orient === "table" || orient === "pnl";
            const [obj, unitProp, what] = isPnl ? ["numbers", "scaling", "numbers.scaling"] : ["labels", "displayUnits", "labels.displayUnits"];
            const limit = tableLike ? tableMax : chartMax;
            const kind = isPnl ? "das P&L" : tableLike ? "die Tabelle" : "das Diagramm";

            /** Patch: ausdrücklich gesetzten Wert entfernen, wenn danach nichts Schlechteres gilt (Template oder Notation) */
            const dropPatch = (prop, stillBad) => {
                if (!isObj(tile.objects?.[obj]) || tile.objects[obj][prop] === undefined) { return null; }
                if (templateOwns(ctx.catalog, tile, obj, prop)) { return null; }
                const rest = { ...tile, objects: { ...tile.objects, [obj]: { ...tile.objects[obj] } } };
                delete rest.objects[obj][prop];
                const after = row?.derived?.[obj]?.[prop] ?? effectiveObjects(ctx.catalog, rest)[obj]?.[prop];
                if (stillBad(after)) { return null; }
                return [{ op: "remove", path: ctx.ptr.tile(pi, ti, "objects", obj, prop) }];
            };

            const tplNote = prop => (templateOwns(ctx.catalog, tile, obj, prop)
                ? " Das Template ist noch nicht angewandt (templateApplied fehlt oder weicht ab) und überschreibt die Eigenschaft beim Laden: Template ausschreiben (templateApplied setzen) oder Eigenschaft nach dem Template setzen." : "");

            // Berichtseinheit "none": keine Größenordnung, große Werte zeigen alle Ziffern
            const unitValue = eff[obj]?.[unitProp];
            // Quoten (Einheit % oder pp, nach applyNotation in scale.unit), 100-%-Anteile und Indizes: keine Größenordnung
            const ratio = row?.measure?.kind === "ratio" || NO_MAGNITUDE.has(row?.measure?.unit) || NO_MAGNITUDE.has(row?.scale?.unit)
                || eff.chart?.stackNormalize === "pct100" || eff.chart?.lineIndex === "base100";
            if (unitValue === "none" && !ratio) {
                out.push({ ...where, text: `${name}: ${what} steht auf none, Werte erscheinen ungekürzt und überschreiten schnell ${limit} Ziffern (Grenze für ${kind}).`,
                    hint: `${what} entfernen, dann gilt die Berichtseinheit aus der Notation oder auto (k, m, b). Oder ${what} fest auf k, m oder b setzen.${tplNote(unitProp)}`,
                    patch: dropPatch(unitProp, v => v === "none") });
            }

            // Nachkommastellen: nur wo das Visual nicht selbst auf 3 Ziffern kürzt (Tabelle und P&L)
            const decimals = eff[obj]?.decimals;
            if (tableLike && typeof decimals === "number" && decimals >= tableMax - 1) {
                out.push({ ...where, text: `${name}: ${obj}.decimals = ${decimals} in ${kind}: schon ein zweistelliger Wert hat dann mehr als ${tableMax} Ziffern, und ${kind} kürzt nicht selbst.`,
                    hint: `${obj}.decimals entfernen (Standard 1) oder auf höchstens ${Math.max(0, tableMax - 2)} setzen.${tplNote("decimals")}`,
                    patch: dropPatch("decimals", v => typeof v === "number" && v >= tableMax - 1) });
            }
        }));
        return out;
    },
};
