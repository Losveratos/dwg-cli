// TITLE_LINES: Titel mit drei Zeilen wer, was, wann; Wertung gehört in die Botschaft (docs/notation.md, 3.2 und 2.5).
// Geprüft wird nach applyNotation (ctx.applied.spec): was die Notation oder die Kachel an Titelfeldern setzt, zählt.
//   wer:  notation.entity der Seite oder der Spec, oder titleBlock.unitLine einer P&L-Kachel der Seite. ChartKitchen hat
//         keine eigene Zeile, der Übergang läuft über Seitenkopf oder Textbox (Entscheidung 8). Fehlt es überall, ein
//         Befund ohne Seite, sonst einer je Seite, auf der es fehlt, nie je Kachel.
//   Kacheln mit ibcsTitle.show bzw. titleBlock.show false sind bewusst ohne Titel und fallen aus der Prüfung.
//   was:  ibcsTitle.kpi (ChartKitchen). Das P&L-Visual setzt die Zeile aus den Daten, dort nicht geprüft.
//   wann: ibcsTitle.period (ChartKitchen); applyNotation füllt es aus festen Filtern. Zusätzlich gilt ein Zeit-Slicer
//         mit Startauswahl (spec.slicers[].default) als Zeitangabe. Das P&L-Visual setzt die Zeile aus den Daten.
// Wertende Wörter stehen in notation.json (title.evaluative); sie in einer Titelzeile gehören in die Botschaft.
import { timeKind } from "../../../app/lib/check.mjs";
import { parseRef, resolveField } from "../../../pbip/lib/tmdl.mjs";

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const text = v => (typeof v === "string" ? v.trim() : "");

/** Zeit-Slicer mit Startauswahl: die Spalte muss nach timeKind eine Zeitspalte sein ('Mandate'[Mandant] ist keine) */
const hasTimeSlicer = (spec, model) => (Array.isArray(spec?.slicers) ? spec.slicers : []).some(s => {
    if (!isObj(s) || typeof s.column !== "string" || !Array.isArray(s.default) || !s.default.length) { return false; }
    try {
        const ref = parseRef(s.column);
        let dataType;
        if (model) { try { dataType = resolveField(model, s.column, "Grouping").dataType; } catch { /* meldet die Feldprüfung */ } }
        return timeKind(ref.table, ref.name, dataType) !== null;
    } catch { return false; }
});

/** Wörter, bei denen schon der Wortanfang wertet (Rekordumsatz, Rekordjahr); alle anderen nur als ganzes Wort mit Flexionsendung */
const PREFIX_OK = new Set(["rekord"]);
const ENDING = /^(e|er|es|en|em)?$/;
/** erstes wertendes Wort des Titels oder null: Wortgrenzen, „stark“ trifft „starke“, aber nicht „Starkbier“ oder „Schwachstellen“ */
function evaluative(value, words) {
    const tokens = value.toLowerCase().split(/[^a-zäöüß]+/).filter(Boolean);
    for (const w of words) {
        const key = String(w).toLowerCase();
        if (!/^[a-zäöüß]+$/.test(key)) { continue; }
        const hit = tokens.find(t => t === key || (t.startsWith(key) && (PREFIX_OK.has(key) || ENDING.test(t.slice(key.length)))));
        if (hit) { return w; }
    }
    return null;
}

export default {
    code: "TITLE_LINES",
    level: "warn",
    rule: "an IBCS UN 2.2 angelehnt",
    summary: "Der Titel hat drei Zeilen (wer, was, wann) und bleibt neutral; Wertendes gehört in die Botschaft.",
    scope: "spec",
    check(ctx) {
        const out = [];
        const slicerTime = hasTimeSlicer(ctx.spec, ctx.model);
        const byPage = new Map();
        const objOf = row => ctx.applied.spec.pages[row.page].tiles[row.tile].objects ?? {};
        for (const row of ctx.applied.tiles) {
            const o = objOf(row);
            // bewusst ausgeblendeter Titel: keine Prüfung für diese Kachel
            if ((row.visual === "chartkitchen" ? o.ibcsTitle?.show : o.titleBlock?.show) === false) { continue; }
            if (!byPage.has(row.page)) { byPage.set(row.page, []); }
            byPage.get(row.page).push(row);
        }

        // wer: ein Befund ohne Seite, wenn es überall fehlt, sonst je Seite, auf der es fehlt
        const lackingWho = [];
        for (const [pi, rows] of byPage) {
            const unitLine = rows.some(r => r.visual === "pnl" && text(objOf(r).titleBlock?.unitLine));
            if (!ctx.notation(pi).entity && !unitLine) { lackingWho.push(pi); }
        }
        const whoHint = `notation.entity in der Spec oder auf der Seite setzen, z. B. "entity": "Muster AG". ChartKitchen zeigt sie im Seitenkopf bzw. in einer Textbox, das P&L-Visual in der Zeile unitLine.`;
        if (lackingWho.length && lackingWho.length === byPage.size && !ctx.notation(null).entity) {
            out.push({
                page: null, tile: null,
                text: `Die Titelzeile „wer“ fehlt: In der Spec ist keine berichtende Einheit (notation.entity) genannt${byPage.size > 1 ? `, auf keiner der ${byPage.size} Seiten` : ""}.`,
                hint: whoHint, patch: null,
            });
        } else {
            for (const pi of lackingWho) {
                const pageName = ctx.applied.tiles.find(r => r.page === pi).pageName;
                out.push({
                    page: pageName, tile: null,
                    text: `Seite „${pageName}“: Die Titelzeile „wer“ fehlt, die berichtende Einheit ist auf dieser Seite nirgends genannt.`,
                    hint: whoHint, patch: null,
                });
            }
        }

        for (const [pi, rows] of byPage) {
            const n = ctx.notation(pi);
            const page = ctx.spec.pages[pi];
            const pageName = rows[0].pageName;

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
                const tile = page.tiles[r.tile];
                const orig = isObj(tile.objects) ? tile.objects : {};
                const fields = r.visual === "chartkitchen"
                    ? [["ibcsTitle", "kpi", true], ["ibcsTitle", "period", false]]
                    : [["titleBlock", "measureLine", false], ["titleBlock", "periodLine", false], ["titleBlock", "unitLine", false]];
                for (const [group, prop, movable] of fields) {
                    const value = text(o[group]?.[prop]);
                    if (!value) { continue; }
                    const hit = value.includes("!") ? "!" : evaluative(value, n.title.evaluative);
                    if (!hit) { continue; }
                    const messageFree = !text(o[group]?.message);
                    // Patch nur bei einem Ausrufezeichen (ein reiner Worttreffer kann falsch liegen), wenn die Zeile ausdrücklich in
                    // objects steht, die Botschaft frei ist und die Notation einen neutralen Ersatz kennt (mit Einheit, aus row.derived).
                    // Ohne tile.title leitet applyNotation den Ersatz („Stamm in Einheit“) selbst ab, dann genügt das move.
                    const neutral = text(r.derived?.[group]?.[prop]);
                    let patch = null;
                    if (movable && hit === "!" && messageFree && text(orig[group]?.[prop]) === value && neutral && !evaluative(neutral, n.title.evaluative) && !neutral.includes("!")) {
                        patch = [{ op: "move", from: ctx.ptr.tile(pi, r.tile, "objects", group, prop), path: ctx.ptr.tile(pi, r.tile, "objects", group, "message") }];
                        if (text(tile.title)) { patch.push({ op: "add", path: ctx.ptr.tile(pi, r.tile, "objects", group, prop), value: neutral }); }
                    }
                    out.push({
                        page: pageName, tile: r.id,
                        text: `Kachel ${r.id}: Die Titelzeile ${group}.${prop} („${value}“) wertet (${hit === "!" ? "Ausrufezeichen" : `Wort „${hit}“`}).`,
                        hint: patch
                            ? `Die Wertung wandert in ${group}.message, die Titelzeile bleibt neutral („${neutral}“).`
                            : `Die Titelzeile neutral halten und die Wertung in ${group}.message schreiben${messageFree ? "" : " (dort steht schon eine Botschaft, die Zeile also nur neutral umformulieren)"}.`,
                        patch,
                    });
                }
            }
        }
        return out;
    },
};
