// TITLE_LINES: Titel mit drei Zeilen wer, was, wann; Wertung gehört in die Botschaft (docs/notation.md, 3.2 und 2.5).
// Geprüft wird nach applyNotation (ctx.applied.spec): was die Notation oder die Kachel an Titelfeldern setzt, zählt.
//   wer:  notation.entity der Seite oder der Spec, oder titleBlock.unitLine einer P&L-Kachel der Seite. ChartKitchen hat
//         keine eigene Zeile, der Übergang läuft über Seitenkopf oder Textbox (Entscheidung 8); darum einmal je Seite.
//   was:  ibcsTitle.kpi (ChartKitchen). Das P&L-Visual setzt die Zeile aus den Daten, dort nicht geprüft.
//   wann: ibcsTitle.period (ChartKitchen); applyNotation füllt es aus festen Filtern. Zusätzlich gilt ein Zeit-Slicer
//         mit Startauswahl (spec.slicers[].default) als Zeitangabe. Das P&L-Visual setzt die Zeile aus den Daten.
// Wertende Wörter stehen in notation.json (title.evaluative); sie in einer Titelzeile gehören in die Botschaft.
import { measureStem } from "../../../notation/lib/unit.mjs";

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const text = v => (typeof v === "string" ? v.trim() : "");
const TIME_COL = /(year|jahr|month|monat|quarter|quartal|period|periode|date|datum)/i;

/** Zeit-Slicer mit Startauswahl */
const hasTimeSlicer = spec => (Array.isArray(spec?.slicers) ? spec.slicers : []).some(s =>
    isObj(s) && typeof s.column === "string" && TIME_COL.test(s.column) && Array.isArray(s.default) && s.default.length > 0);

/** erstes wertendes Wort (Teilwort, ohne Groß/klein) oder null */
const evaluative = (s, words) => words.find(w => s.toLowerCase().includes(String(w).toLowerCase())) ?? null;

export default {
    code: "TITLE_LINES",
    level: "warn",
    rule: "an IBCS UN 2.2 angelehnt",
    summary: "Der Titel hat drei Zeilen (wer, was, wann) und bleibt neutral; Wertendes gehört in die Botschaft.",
    scope: "spec",
    check(ctx) {
        const out = [];
        const slicerTime = hasTimeSlicer(ctx.spec);
        const byPage = new Map();
        for (const row of ctx.applied.tiles) {
            if (!byPage.has(row.page)) { byPage.set(row.page, []); }
            byPage.get(row.page).push(row);
        }

        for (const [pi, rows] of byPage) {
            const n = ctx.notation(pi);
            const page = ctx.spec.pages[pi];
            const pageName = rows[0].pageName;
            const objOf = row => ctx.applied.spec.pages[pi].tiles[row.tile].objects ?? {};

            // wer: einmal je Seite
            const unitLine = rows.some(r => r.visual === "pnl" && text(objOf(r).titleBlock?.unitLine));
            if (!n.entity && !unitLine) {
                out.push({
                    page: pageName, tile: null,
                    text: `Seite „${pageName}“: Die Titelzeile „wer“ fehlt, die berichtende Einheit ist nirgends genannt.`,
                    hint: `notation.entity in der Spec oder auf der Seite setzen, z. B. "entity": "Muster AG". ChartKitchen zeigt sie im Seitenkopf bzw. in einer Textbox, das P&L-Visual in der Zeile unitLine.`,
                    patch: null,
                });
            }

            // was und wann (ChartKitchen): je Seite eine Meldung je Zeile
            const ck = rows.filter(r => r.visual === "chartkitchen");
            const noWhat = ck.filter(r => !text(objOf(r).ibcsTitle?.kpi));
            const noWhen = slicerTime ? [] : ck.filter(r => !text(objOf(r).ibcsTitle?.period));
            for (const [list, label, field, hint] of [
                [noWhat, "was", "ibcsTitle.kpi", `tile.title oder objects.ibcsTitle.kpi setzen, z. B. "Umsatz in EUR".`],
                [noWhen, "wann", "ibcsTitle.period", `objects.ibcsTitle.period setzen (z. B. "2026"), einen festen Zeitfilter auf Seite oder Kachel ergänzen oder einen Zeit-Slicer mit Startauswahl (slicers[].default) anlegen.`],
            ]) {
                if (!list.length) { continue; }
                out.push({
                    page: pageName, tile: list.length === 1 ? list[0].id : null,
                    text: `Seite „${pageName}“: Die Titelzeile „${label}“ (${field}) fehlt bei ${list.map(r => r.id ?? `Kachel ${r.tile + 1}`).join(", ")}.`,
                    hint, patch: null,
                });
            }

            // Wertung in Titelzeilen
            for (const r of rows) {
                const o = objOf(r);
                const orig = isObj(page.tiles[r.tile].objects) ? page.tiles[r.tile].objects : {};
                const fields = r.visual === "chartkitchen"
                    ? [["ibcsTitle", "kpi", true], ["ibcsTitle", "period", false]]
                    : [["titleBlock", "measureLine", true], ["titleBlock", "periodLine", false], ["titleBlock", "unitLine", false]];
                for (const [group, prop, movable] of fields) {
                    const value = text(o[group]?.[prop]);
                    if (!value) { continue; }
                    const hit = value.includes("!") ? "!" : evaluative(value, n.title.evaluative);
                    if (!hit) { continue; }
                    const messageFree = !text(o[group]?.message);
                    // Patch nur, wenn die Zeile ausdrücklich in objects steht, die Botschaft frei ist und ein neutraler Ersatz existiert
                    const stem = r.visual === "chartkitchen" ? measureStem(r.measure.name ?? "", n) : "";
                    let patch = null;
                    if (movable && messageFree && text(orig[group]?.[prop]) === value && stem) {
                        patch = [
                            { op: "move", from: ctx.ptr.tile(pi, r.tile, "objects", group, prop), path: ctx.ptr.tile(pi, r.tile, "objects", group, "message") },
                            { op: "add", path: ctx.ptr.tile(pi, r.tile, "objects", group, prop), value: stem },
                        ];
                    }
                    out.push({
                        page: pageName, tile: r.id,
                        text: `Kachel ${r.id}: Die Titelzeile ${group}.${prop} („${value}“) wertet (${hit === "!" ? "Ausrufezeichen" : `Wort „${hit}“`}).`,
                        hint: patch
                            ? `Die Wertung wandert in ${group}.message, die Titelzeile bleibt neutral („${stem}“).`
                            : `Die Titelzeile neutral halten und die Wertung in ${group}.message schreiben${messageFree ? "" : " (dort steht schon eine Botschaft, die Zeile also nur neutral umformulieren)"}.`,
                        patch,
                    });
                }
            }
        }
        return out;
    },
};
