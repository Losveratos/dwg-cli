// SCALE_MIXED, statischer Teil (docs/notation.md, 3.2 Fälle 1 bis 4, 4.2 Gruppen, Entscheidung 4): die gemeinsame
// Skala stellt die CLI selbst her, ein Befund entsteht nur, wo sie das nicht kann.
//   1. ChartKitchen-Kombi-Linie (lineMeasure) in derselben Einheit wie actual: die Linie hat eine eigene Skala. Fehler.
//      Nur wo die Kombi-Linie gezeichnet wird: orientation columns ohne Stapel (series). In line ist lineMeasure die
//      R12-Quelle in der gemeinsamen Domain, in stockflow der Bestand (visual.ts 1.58, hasLine).
//   2. Gleiche Einheit und Gruppe auf einer Seite senkrecht und waagrecht (Säulen und Balken). Warnung.
//   3. Einheit unbekannt bei einer Kachel, die sonst einer Gruppe angehörte (Richtung bekannt, nicht ausgenommen).
//      Hinweis, einmal je Kachel; cards, scatter, slope und P&L ohne Balken haben ohnehin keine Gruppe.
//   4. notation.scale "off" (Spec oder Seite), obwohl mehrere Kacheln derselben Einheit eine Gruppe bildeten. Warnung
//      mit Patch: remove von /pages/<i>/notation/scale bzw. /notation/scale. Nimmt eine Ausnahme (waive) eine Seite
//      aus, die am "off" der Spec hängt, setzt der Patch für die übrigen Seiten "page", statt das "off" der Spec zu
//      streichen.
// Die Fälle 2 bis 4 rechnen mit den Gruppen, die ohne "off" entstünden, damit der Patch von Fall 4 keinen neuen Befund
// aufdeckt. Fälle 5 und 6 (Messung zur Laufzeit bzw. im Snapshot) gehören zu Paket 2.5.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { effectiveObjects } from "../../../notation/lib/apply.mjs";
import { acMeasure, unitFromFormat, unitFromName } from "../../../notation/lib/unit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let groups = null;
try { groups = await import(pathToFileURL(path.resolve(HERE, "../../../visuals/dist/dwg-visuals.js")).href); } catch { groups = null; }

const CODE = "SCALE_MIXED";
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const bound = v => (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim() !== "");
const ids = list => list.map(r => r.id ?? String(r.tile + 1)).join(", ");
const DIR = { v: "senkrecht (Säulen, Linien, Wasserfall)", h: "waagrecht (Balken, Tabellen mit Δ-Balken)" };

/** Einheit lesbar: die Schlüssel aus scale/src/groups.ts sind sprachneutral */
function unitLabel(u) {
    if (u === "share%") { return "100-%-Anteile"; }
    if (u === "index") { return "Index"; }
    if (typeof u === "string" && u.startsWith("mean:")) { return `Mittelwert in ${u.slice(5)}`; }
    return u;
}

/** Einheit der Kombi-Linie: Formatstring (Kachel-formats unter [lineMeasure] oder dem Measure, dann Modell), sonst Name */
function lineUnit(tile, model, currency) {
    const ref = [].concat(tile.bindings?.lineMeasure ?? [])[0];
    if (typeof ref !== "string") { return null; }
    const own = isObj(tile.formats) ? tile.formats : {};
    // acMeasure liest die Ist-Rolle; die Linie als Ist einer Hilfskachel gelesen, mit ihrem Rollenschlüssel
    const formats = Object.fromEntries(Object.entries(own).filter(([k]) => k !== "[actual]"));
    if (typeof own["[lineMeasure]"] === "string") { formats["[actual]"] = own["[lineMeasure]"]; }
    const m = acMeasure({ visual: "chartkitchen", bindings: { actual: ref }, formats }, model);
    return { ref, unit: unitFromFormat(m.format, currency).unit ?? unitFromName(m.name) };
}

/** Gruppen ohne "off": Schlüssel wie in applyNotation, nur mit scaleGroup aus measure statt false */
function wouldBeKey(ctx, row, notation) {
    if (notation.scale !== "off") { return row.scale?.group ?? null; }
    if (row.measure?.scaleGroup === false || typeof groups?.scaleGroup !== "function") { return null; }
    const applied = ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile];
    const tile = ctx.spec.pages[row.page].tiles[row.tile];
    return groups.scaleGroup({
        visual: row.visual, objects: effectiveObjects(ctx.catalog, applied ?? tile), bindings: tile.bindings,
        unit: row.measure?.unit ?? null, scaleGroup: row.measure?.scaleGroup ?? null, id: row.id ?? undefined,
    }).group ?? null;
}

/** Greift eine Ausnahme für diese Regel auf der ganzen Seite? (dann bekommt sie keinen Patch, der anderes ändert) */
function pageWaived(notation, page) {
    return (notation.waive ?? []).some(w => isObj(w) && w.rule === CODE && typeof w.reason === "string" && w.reason.trim() &&
        w.tile == null && (w.page == null || w.page === page.name || (page.id != null && w.page === page.id)));
}

export default {
    code: CODE,
    level: "warn",
    rule: "an IBCS CH 4.1 bis 4.5 angelehnt",
    summary: "Gleiche Einheit heißt gleicher Maßstab; gemeldet wird, wo die CLI die gemeinsame Skala nicht herstellen kann.",
    scope: "spec",
    check(ctx) {
        const rows = ctx.applied.tiles ?? [];
        if (!rows.length) { return []; }
        const out = [];
        const byPage = new Map();
        for (const row of rows) {
            if (!byPage.has(row.page)) { byPage.set(row.page, []); }
            byPage.get(row.page).push(row);
        }

        // Fall 1: Kombi-Linie in derselben Einheit wie actual
        for (const row of rows) {
            if (row.visual !== "chartkitchen" || !row.measure?.unit) { continue; }
            const tile = ctx.spec.pages[row.page].tiles[row.tile];
            if (!bound(tile.bindings?.lineMeasure) || bound(tile.bindings?.series)) { continue; }
            const eff = effectiveObjects(ctx.catalog, ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile] ?? tile);
            if ((eff.chart?.orientation ?? "columns") !== "columns") { continue; }
            const line = lineUnit(tile, ctx.model, ctx.notation(row.page).currency);
            if (!line?.unit || line.unit !== row.measure.unit) { continue; }
            const ac = [].concat(tile.bindings.actual ?? [])[0] ?? "actual";
            out.push({
                level: "error", page: row.pageName, tile: row.id,
                text: `Kachel ${row.id ?? row.tile + 1}: ${ac} und die Kombi-Linie ${line.ref} zeigen beide ${line.unit}, die Linie hat aber eine eigene Skala. ` +
                    `Dieselbe Einheit steht so auf zwei Maßstäben in einem Diagramm.`,
                hint: `Die Linie in eine zweite Kachel legen (actual = ${line.ref}, gleiche Kategorie), dann gleicht die CLI beide Kacheln an. ` +
                    `lineMeasure nur für eine Kennzahl in anderer Einheit nutzen, etwa eine Quote in %.`,
                patch: null,
            });
        }

        for (const [pi, list] of byPage) {
            const page = ctx.spec.pages[pi];
            const notation = ctx.notation(pi);
            const keyed = list.map(row => ({ row, key: wouldBeKey(ctx, row, notation) }));

            // Fall 2: dieselbe Einheit und Gruppe in beiden Richtungen
            const byUnit = new Map();
            for (const { row, key } of keyed) {
                if (!key || !row.scale?.dir) { continue; }
                const [unit, dir, ...name] = key.split("|");
                const k = `${unit}|${name.join("|")}`;
                if (!byUnit.has(k)) { byUnit.set(k, { unit, v: [], h: [] }); }
                byUnit.get(k)[dir]?.push(row);
            }
            for (const g of byUnit.values()) {
                if (!g.v.length || !g.h.length) { continue; }
                out.push({
                    page: list[0].pageName, tile: null,
                    text: `${unitLabel(g.unit)} steht auf dieser Seite ${DIR.v} in ${ids(g.v)} und ${DIR.h} in ${ids(g.h)}. ` +
                        `Höhe und Breite der Kacheln sind unabhängig, die beiden Richtungen lassen sich nicht auf einen Maßstab bringen.`,
                    hint: `Die Kacheln einer Einheit in dieselbe Richtung bringen (chart.orientation, bei Brücken chart.bridgeOrientation) ` +
                        `oder eine Richtung mit measure.scaleGroup in eine eigene Gruppe legen. Gewollt: notation.waive mit Begründung.`,
                    patch: null,
                });
            }

            // Fall 3: Einheit unbekannt, obwohl die Kachel einer Gruppe angehören könnte
            for (const row of list) {
                if (row.measure?.unit != null || !row.scale?.dir || row.measure?.scaleGroup === false) { continue; }
                const what = row.measure?.name ? `Die Einheit von „${row.measure.name}“` : "Die Einheit der Ist-Kennzahl";
                out.push({
                    level: "info", page: row.pageName, tile: row.id,
                    text: `Kachel ${row.id ?? row.tile + 1}: ${what} ist unbekannt${row.measure?.ambiguous ? " (der Formatstring zeigt nur ein mehrdeutiges $ oder ¥)" : ""}, ` +
                        `die Kachel bleibt außerhalb der gemeinsamen Skala der Seite.`,
                    hint: row.measure?.ambiguous
                        ? `notation.currency setzen (z. B. "USD") oder measure.unit an der Kachel angeben.`
                        : `measure.unit angeben (z. B. "EUR", "%", "Stk") oder im Modell einen Formatstring mit Einheit pflegen (#,##0 "EUR").`,
                    patch: null,
                });
            }

            // Fall 4: scale "off", obwohl Kacheln eine Gruppe bildeten
            if (notation.scale !== "off") { continue; }
            const groupsOf = new Map();
            for (const { row, key } of keyed) {
                if (!key) { continue; }
                if (!groupsOf.has(key)) { groupsOf.set(key, []); }
                groupsOf.get(key).push(row);
            }
            const shared = [...groupsOf].filter(([, rs]) => rs.length > 1);
            if (!shared.length) { continue; }
            out.push({
                page: list[0].pageName, tile: null, pi,
                text: `Die Seite schaltet die gemeinsame Skala ab (notation.scale "off"), obwohl mehrere Kacheln dieselbe Einheit zeigen: ` +
                    `${shared.map(([key, rs]) => { const [u, d] = key.split("|"); return `${unitLabel(u)} ${d === "v" ? "senkrecht" : "waagrecht"} in ${ids(rs)}`; }).join("; ")}. ` +
                    `Gleiche Werte erscheinen so in verschiedener Größe.`,
                hint: `scale "off" streichen, dann gleicht die CLI den Maßstab je Einheit an. Ist eine Skala je Kachel gewollt, ` +
                    `notation.waive mit rule "${CODE}", der Seite und einer Begründung setzen; einzelne Kacheln nimmt measure.scaleGroup false aus.`,
                patch: null,
            });
        }

        // Patches für Fall 4: woher das "off" kommt
        const off = out.filter(f => f.pi != null);
        const specOff = isObj(ctx.spec.notation) && ctx.spec.notation.scale === "off";
        const sources = off.map(f => {
            const page = ctx.spec.pages[f.pi];
            const pn = isObj(page.notation) ? page.notation : null;
            return { f, page, pn, pageOff: pn?.scale === "off", needsSpec: specOff && (pn?.scale === undefined || pn?.scale === "off"), waived: pageWaived(ctx.notation(f.pi), page) };
        });
        // Seiten mit Ausnahme, die am "off" der Spec hängen: das "off" der Spec bleibt, die anderen Seiten setzen "page"
        const keepSpec = specOff && ctx.spec.pages.some((page, pi) => isObj(page) && pageWaived(ctx.notation(pi), page) &&
            !(isObj(page.notation) && page.notation.scale !== undefined));
        let specRemoved = false;
        for (const s of sources) {
            const at = (...rest) => ctx.ptr.page(s.f.pi, "notation", ...rest);
            const ops = [];
            if (s.waived) {
                // greift nicht (Ausnahme), zeigt nur den naheliegenden Weg
                ops.push(s.pageOff ? { op: "remove", path: at("scale") } : { op: "remove", path: ctx.ptr.spec("notation", "scale") });
            } else if (s.needsSpec && keepSpec) {
                ops.push(s.pageOff ? { op: "replace", path: at("scale"), value: "page" }
                    : s.pn ? { op: "add", path: at("scale"), value: "page" } : { op: "add", path: ctx.ptr.page(s.f.pi, "notation"), value: { scale: "page" } });
            } else {
                if (s.pageOff) { ops.push({ op: "remove", path: at("scale") }); }
                if (s.needsSpec && !specRemoved) { ops.push({ op: "remove", path: ctx.ptr.spec("notation", "scale") }); specRemoved = true; }
            }
            s.f.patch = ops.length ? ops : null;
            if (!ops.length) { s.f.hint += ` Das "off" steht in notation der Spec; der Patch einer anderen Seite streicht es.`; }
            delete s.f.pi;
        }
        return out;
    },
};
