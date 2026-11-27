// SCALE_MIXED, statischer Teil (docs/notation.md, 3.2 Fälle 1 bis 4, 4.2 Gruppen, Entscheidung 4): die gemeinsame
// Skala stellt die CLI selbst her, ein Befund entsteht nur, wo sie das nicht kann.
//   1. ChartKitchen-Kombi-Linie (lineMeasure) in derselben Einheit wie actual: die Linie hat eine eigene Skala. Fehler.
//      Nur wo die Kombi-Linie gezeichnet wird: orientation columns ohne Stapel (series) und ohne chart.varianceOnly.
//      In line ist lineMeasure die R12-Quelle in der gemeinsamen Domain, in stockflow der Bestand (visual.ts 1.58,
//      hasLine und Zeile 21844). Ist die Einheit der Linie unbekannt, ein Hinweis.
//   2. Gleiche Einheit und Gruppe auf einer Seite senkrecht und waagrecht (Säulen und Balken). Warnung.
//   3. Einheit unbekannt bei einer Kachel, die sonst einer Gruppe angehörte (Richtung bekannt, nicht ausgenommen), und
//      nur, wenn die Seite mindestens zwei solche Kacheln hat (sonst gäbe es nichts anzugleichen). Hinweis je Kachel;
//      cards, scatter, slope und P&L ohne Balken haben ohnehin keine Gruppe.
//   4. notation.scale "off" (Spec oder Seite), obwohl mehrere Kacheln derselben Einheit eine Gruppe bildeten. Warnung
//      mit Patch: remove von /pages/<i>/notation/scale bzw. /notation/scale (ein dann leerer notation-Block der Seite
//      geht mit, der der Spec nur bei specVersion 2). Hängt eine Seite, deren Befund eine Ausnahme (waive) trifft, am
//      "off" der Spec, setzt der Patch für die übrigen Seiten "page", statt das "off" der Spec zu streichen. Befunde
//      mit Ausnahme haben keinen Patch.
// Die Fälle 2 bis 4 rechnen mit den Gruppen, die ohne "off" entstünden, damit der Patch von Fall 4 keinen neuen Befund
// aufdeckt. Gruppen werden nicht am Text des Schlüssels zerlegt, Einheit und Richtung kommen aus scale.unit und
// scale.dir. Fälle 5 und 6 (Messung zur Laufzeit bzw. im Snapshot) gehören zu Paket 2.5.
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

/** Gruppenschlüssel ohne "off" ({ group, unit, dir } oder null): wie in applyNotation, nur mit scaleGroup aus measure statt false */
function wouldBeKey(ctx, row, notation) {
    if (notation.scale !== "off") { return row.scale?.group ? row.scale : null; }
    if (row.measure?.scaleGroup === false || typeof groups?.scaleGroup !== "function") { return null; }
    const applied = ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile];
    const tile = ctx.spec.pages[row.page].tiles[row.tile];
    const key = groups.scaleGroup({
        visual: row.visual, objects: effectiveObjects(ctx.catalog, applied ?? tile), bindings: tile.bindings,
        unit: row.measure?.unit ?? null, scaleGroup: row.measure?.scaleGroup ?? null, id: row.id ?? undefined,
    });
    return key?.group ? key : null;
}

/** Name der Gruppe ohne Einheit und Richtung (der Schlüssel ist `unit|dir|name`, die Einheit darf selbst | enthalten) */
const groupName = key => key.group.slice(`${key.unit}|${key.dir}|`.length);

/** Trifft eine Ausnahme dieser Regel den Seitenbefund (ohne Kachel)? */
function pageWaived(notation, page) {
    return (notation.waive ?? []).some(w => isObj(w) && w.rule === CODE && typeof w.reason === "string" && w.reason.trim() &&
        w.tile == null && (w.page == null || w.page === page.name || (page.id != null && w.page === page.id)));
}

/** Op, die scale aus einem notation-Block streicht; ein dann leerer Block geht mit, wenn canDrop */
function dropScale(block, at, canDrop = true) {
    const rest = Object.keys(block).filter(k => k !== "scale");
    return !rest.length && canDrop ? { op: "remove", path: at() } : { op: "remove", path: at("scale") };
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

        // Fall 1: Kombi-Linie in derselben Einheit wie actual (oder Einheit der Linie unbekannt)
        for (const row of rows) {
            if (row.visual !== "chartkitchen") { continue; }
            const tile = ctx.spec.pages[row.page].tiles[row.tile];
            if (!bound(tile.bindings?.lineMeasure) || bound(tile.bindings?.series)) { continue; }
            const eff = effectiveObjects(ctx.catalog, ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile] ?? tile);
            if ((eff.chart?.orientation ?? "columns") !== "columns" || eff.chart?.varianceOnly === true) { continue; }
            const line = lineUnit(tile, ctx.model, ctx.notation(row.page).currency);
            const kachel = `Kachel ${row.id ?? row.tile + 1}`;
            if (!line?.unit) {
                out.push({
                    level: "info", page: row.pageName, tile: row.id,
                    text: `${kachel}: Einheit der Kombi-Linie ${line?.ref ?? "lineMeasure"} unbekannt. Ob sie dieselbe Einheit wie actual zeigt ` +
                        `(dann zwei Maßstäbe in einem Diagramm), lässt sich nicht prüfen.`,
                    hint: `Die Einheit der Linie angeben: formats["[lineMeasure]"] der Kachel mit Einheit (z. B. "#,##0 \\"EUR\\"" oder "0.0 %") ` +
                        `oder ein Formatstring mit Einheit im Modell.`,
                    patch: null,
                });
                continue;
            }
            if (!row.measure?.unit || line.unit !== row.measure.unit) { continue; }
            const ac = [].concat(tile.bindings.actual ?? [])[0] ?? "actual";
            out.push({
                level: "error", page: row.pageName, tile: row.id,
                text: `${kachel}: ${ac} und die Kombi-Linie ${line.ref} zeigen beide ${line.unit}, die Linie hat aber eine eigene Skala. ` +
                    `Dieselbe Einheit steht so auf zwei Maßstäben in einem Diagramm.`,
                hint: `Die Linie in eine zweite Kachel legen (actual = ${line.ref}, gleiche Kategorie), dann gleicht die CLI beide Kacheln an. ` +
                    `lineMeasure nur für eine Kennzahl in anderer Einheit nutzen, etwa eine Quote in %.`,
                patch: null,
            });
        }

        const fall4 = [];
        for (const [pi, list] of byPage) {
            const notation = ctx.notation(pi);
            const keyed = list.map(row => ({ row, key: wouldBeKey(ctx, row, notation) }));

            // Fall 2: dieselbe Einheit und Gruppe in beiden Richtungen
            const byUnit = new Map();
            for (const { row, key } of keyed) {
                if (!key || (key.dir !== "v" && key.dir !== "h")) { continue; }
                const k = JSON.stringify([key.unit, groupName(key)]);
                if (!byUnit.has(k)) { byUnit.set(k, { unit: key.unit, v: [], h: [] }); }
                byUnit.get(k)[key.dir].push(row);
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

            // Fall 3: Einheit unbekannt, obwohl die Kachel einer Gruppe angehören könnte und es etwas anzugleichen gäbe
            const directed = list.filter(r => r.scale?.dir && r.measure?.scaleGroup !== false);
            if (directed.length >= 2) {
                for (const row of directed.filter(r => r.measure?.unit == null)) {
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
            }

            // Fall 4: scale "off", obwohl Kacheln eine Gruppe bildeten
            if (notation.scale !== "off") { continue; }
            const groupsOf = new Map();
            for (const { row, key } of keyed) {
                if (!key) { continue; }
                if (!groupsOf.has(key.group)) { groupsOf.set(key.group, { key, rows: [] }); }
                groupsOf.get(key.group).rows.push(row);
            }
            const shared = [...groupsOf.values()].filter(g => g.rows.length > 1);
            if (!shared.length) { continue; }
            const f = {
                page: list[0].pageName, tile: null,
                text: `Die Seite schaltet die gemeinsame Skala ab (notation.scale "off"), obwohl mehrere Kacheln dieselbe Einheit zeigen: ` +
                    `${shared.map(g => `${unitLabel(g.key.unit)} ${g.key.dir === "v" ? "senkrecht" : "waagrecht"} in ${ids(g.rows)}`).join("; ")}. ` +
                    `Gleiche Werte erscheinen so in verschiedener Größe.`,
                hint: `scale "off" streichen, dann gleicht die CLI den Maßstab je Einheit an. Ist eine Skala je Kachel gewollt, ` +
                    `notation.waive mit rule "${CODE}", der Seite und einer Begründung setzen; einzelne Kacheln nimmt measure.scaleGroup false aus.`,
                patch: null,
            };
            out.push(f);
            fall4.push({ f, pi, waived: pageWaived(notation, ctx.spec.pages[pi]) });
        }

        // Patches für Fall 4: woher das "off" kommt
        const specN = isObj(ctx.spec.notation) ? ctx.spec.notation : null;
        const specOff = specN?.scale === "off";
        const sources = fall4.map(s => {
            const pn = isObj(ctx.spec.pages[s.pi].notation) ? ctx.spec.pages[s.pi].notation : null;
            return { ...s, pn, pageOff: pn?.scale === "off", needsSpec: specOff && (pn?.scale === undefined || pn?.scale === "off") };
        });
        // nur Seiten, deren Befund die Ausnahme trifft und die am "off" der Spec hängen, halten das "off" der Spec
        const keepSpec = sources.some(s => s.waived && specOff && s.pn?.scale === undefined);
        let specRemoved = false;
        for (const s of sources) {
            if (s.waived) { continue; }
            const at = (...rest) => ctx.ptr.page(s.pi, "notation", ...rest);
            const ops = [];
            if (s.needsSpec && keepSpec) {
                ops.push(s.pageOff ? { op: "replace", path: at("scale"), value: "page" }
                    : s.pn ? { op: "add", path: at("scale"), value: "page" } : { op: "add", path: at(), value: { scale: "page" } });
            } else {
                if (s.pageOff) { ops.push(dropScale(s.pn, at)); }
                if (s.needsSpec && !specRemoved) {
                    ops.push(dropScale(specN, (...rest) => ctx.ptr.spec("notation", ...rest), ctx.spec.specVersion === 2));
                    specRemoved = true;
                }
            }
            s.f.patch = ops.length ? ops : null;
            if (!ops.length) { s.f.hint += ` Das "off" steht in notation der Spec; der Patch einer anderen Seite streicht es.`; }
        }
        return out;
    },
};
