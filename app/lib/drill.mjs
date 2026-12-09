// Drill-through in der App-Spec: Zielseite mit `pages[].drillthrough`, Kachel mit `tiles[].link`.
//
//   { "name": "Kundendetail", "drillthrough": { "fields": ["'Kunde'[Kunde]"] }, "tiles": [ … ] }
//   { "id": "kunden", "visual": "chartkitchen", …, "link": { "page": "Kundendetail" } }
//
// App: Rechtsklick (Kontextmenü des Visuals) auf einen Datenpunkt der Kachel bzw. der Knopf neben dem Filter-Chip öffnet die
// Zielseite, gefiltert auf die Werte der Drill-Felder (TREATAS), mit Chip und „Zurück“. Zielseiten stehen nicht in Menü
// und Tab-Leiste. Power BI: die Zielseite bekommt pageBinding Drillthrough mit den Feldern und einen Zurück-Knopf, ist
// ausgeblendet; den Drill bietet Power BI im Kontextmenü jedes Visuals an, das die Felder enthält.
// Gemeinsam für specProblems (Aufbau), dwg check (Felder, Auswahl der Visuals), dwg app page und dwg pbip pages.
import { resolveField } from "../../pbip/lib/tmdl.mjs";

const COLUMN_RX = /^\s*'(?:[^']|'')+'\s*\[(?:[^\]]|\]\])+\]\s*$/;
const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);
const slugOf = name => String(name).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "seite";
/** Kennung einer Seite wie pageId() in dwg-page.ts (id, sonst Template-Kennung, sonst Name) */
export const pageKey = page => slugOf(page.id ?? page.template ?? page.name ?? "");

/** 'Tabelle'[Spalte] in einer Schreibweise (Vergleich) */
export function normRef(ref) {
    const m = /^\s*(?:'((?:[^']|'')+)'|([^'[\]]+?))\s*\[((?:[^\]]|\]\])+)\]\s*$/.exec(String(ref));
    if (!m) { return String(ref).trim(); }
    const table = m[1] != null ? m[1].replace(/''/g, "'") : m[2].trim();
    return `'${table.replace(/'/g, "''")}'[${m[3].replace(/\]\]/g, "]").replace(/\]/g, "]]")}]`;
}

/** Zielseite eines Links: Name, id oder Kennung der Seite; undefined, wenn es sie nicht gibt */
export function linkTarget(spec, link) {
    const want = typeof link === "string" ? link : link?.page;
    if (typeof want !== "string" || !want) { return undefined; }
    const pages = Array.isArray(spec?.pages) ? spec.pages.filter(isObject) : [];
    return pages.find(p => p.name === want) ?? pages.find(p => p.id === want) ?? pages.find(p => pageKey(p) === slugOf(want));
}

/** Felder einer Drill-through-Seite, normiert; leer ohne drillthrough */
export const drillFieldsOf = page => (Array.isArray(page?.drillthrough?.fields) ? page.drillthrough.fields.filter(f => typeof f === "string").map(normRef) : []);

/** Spalten, die eine Kachel gruppierend bindet (alle Rollen; Measures fallen beim Vergleich mit Spalten von selbst heraus) */
const boundRefs = tile => new Set(Object.values(isObject(tile?.bindings) ? tile.bindings : {}).flat().filter(r => typeof r === "string" && COLUMN_RX.test(r)).map(normRef));

/**
 * Spalten, die das Visual in die Auswahl-ID eines Datenpunkts legt (ChartKitchen 1.61, P&L 1.11): ChartKitchen alle Ebenen
 * der Rolle category und die Rolle multiples, P&L die Rolle account, sonst die erste Spalte von levels. Nur diese Werte kommen
 * beim Rechtsklick in der App an (und in Power BI als Identität des Datenpunkts).
 */
export function selectionColumns(tile) {
    const b = isObject(tile?.bindings) ? tile.bindings : {};
    const list = role => [].concat(b[role] ?? []).filter(r => typeof r === "string").map(normRef);
    if (tile?.visual === "pnl") { return list("account").length ? list("account").slice(0, 1) : list("levels").slice(0, 1); }
    return [...list("category"), ...list("multiples")];
}

/** Aufbau (für specProblems): drillthrough an Seiten, link an Kacheln, Ziel vorhanden und Drill-through-Seite */
export function drillProblems(spec) {
    const problems = [];
    const pages = Array.isArray(spec?.pages) ? spec.pages : [];
    for (const [pi, page] of pages.entries()) {
        if (!isObject(page)) { continue; }
        const at = typeof page.name === "string" && page.name ? `Seite „${page.name}“` : `Seite ${pi + 1}`;
        if (page.drillthrough != null) {
            const d = page.drillthrough;
            if (!isObject(d) || !Array.isArray(d.fields) || !d.fields.length) {
                problems.push(`${at}: drillthrough braucht fields, eine Liste von Spalten ({ "fields": ["'Tabelle'[Spalte]"] }).`);
            } else {
                for (const f of d.fields) { if (typeof f !== "string" || !COLUMN_RX.test(f)) { problems.push(`${at}: drillthrough.fields: ${JSON.stringify(f)} ist keine Spalte mit Tabelle ('Tabelle'[Spalte]).`); } }
                const extra = Object.keys(d).filter(k => k !== "fields" && k !== "keepFilters");
                if (extra.length) { problems.push(`${at}: drillthrough kennt „${extra.join(", ")}“ nicht (fields, keepFilters).`); }
                if (d.keepFilters != null && typeof d.keepFilters !== "boolean") { problems.push(`${at}: drillthrough.keepFilters muss true oder false sein.`); }
            }
            if (page.tab === true) { problems.push(`${at}: Drill-through-Seiten stehen nicht in der Tab-Leiste (tab: true weglassen).`); }
            if (page.viewGroup != null) { problems.push(`${at}: eine Drill-through-Seite kann keine Ansicht (viewGroup) sein.`); }
        }
        for (const [ti, t] of (Array.isArray(page.tiles) ? page.tiles : []).entries()) {
            if (!isObject(t)) { continue; }
            const tat = `${at}, Kachel ${typeof t.id === "string" && t.id ? t.id : ti + 1}`;
            for (const a of Array.isArray(t.alternatives) ? t.alternatives : []) {
                if (isObject(a) && a.link != null) { problems.push(`${tat}: link gilt für die ganze Kachel, nicht je Fassung (alternatives[].link weglassen).`); }
            }
            if (t.link == null) { continue; }
            if (!isObject(t.link) || typeof t.link.page !== "string" || !t.link.page) { problems.push(`${tat}: link braucht page, den Namen der Zielseite ({ "page": "Kundendetail" }).`); continue; }
            const extra = Object.keys(t.link).filter(k => k !== "page");
            if (extra.length) { problems.push(`${tat}: link kennt „${extra.join(", ")}“ nicht (page; die Felder stehen an der Zielseite unter drillthrough.fields).`); }
            const target = linkTarget(spec, t.link);
            if (!target) { problems.push(`${tat}: link.page „${t.link.page}“: diese Seite gibt es nicht.`); continue; }
            if (target === page) { problems.push(`${tat}: link zeigt auf die eigene Seite.`); continue; }
            if (!isObject(target.drillthrough)) { problems.push(`${tat}: Zielseite „${target.name}“ hat kein drillthrough (dort { "drillthrough": { "fields": ["'Tabelle'[Spalte]"] } } setzen).`); }
        }
    }
    return problems;
}

/**
 * Befunde für dwg check (Format wie check.mjs finding): DRILL_FIELD (Fehler) die Kachel bindet ein Drill-Feld der Zielseite
 * nicht, in Power BI fehlt dann der Eintrag im Kontextmenü und die App hat keinen Wert; DRILL_SELECTION (Warnung) das Feld
 * ist gebunden, aber das Visual legt es nicht in die Auswahl-ID; DRILL_NO_SOURCE (Hinweis) keine Kachel springt auf die
 * Seite; mit Modell FIELD für Felder, die es nicht gibt.
 */
export function drillFindings(spec, finding, model = null) {
    const out = [];
    const pages = Array.isArray(spec?.pages) ? spec.pages.filter(isObject) : [];
    const linked = new Set();
    for (const page of pages) {
        for (const t of Array.isArray(page.tiles) ? page.tiles.filter(isObject) : []) {
            if (!isObject(t.link)) { continue; }
            const target = linkTarget(spec, t.link);
            if (!target || target === page || !isObject(target.drillthrough)) { continue; }
            linked.add(target);
            const tat = `Seite „${page.name}“, Kachel ${t.id}`;
            const bound = boundRefs(t), sel = selectionColumns(t);
            for (const f of drillFieldsOf(target)) {
                if (!bound.has(f)) {
                    out.push(finding("error", "DRILL_FIELD", page.name, t.id ?? null, `${tat}: Drill auf „${target.name}“ braucht ${f}, die Kachel bindet das Feld nicht.`,
                        "Feld als Kategorie bzw. Ebene binden oder drillthrough.fields der Zielseite ändern. Power BI bietet den Drill nur Visuals mit dem Feld an."));
                } else if (!sel.includes(f)) {
                    const where = t.visual === "pnl" ? "P&L legt nur account bzw. die erste Ebene (levels) in die Auswahl" : "ChartKitchen legt nur category und multiples in die Auswahl, nicht series";
                    out.push(finding("warn", "DRILL_SELECTION", page.name, t.id ?? null, `${tat}: ${f} ist gebunden, aber ${where}; ein Rechtsklick liefert dafür keinen Wert.`,
                        t.visual === "pnl" ? "Drill-Feld auf die erste Ebene legen oder als account binden." : "Drill-Feld als category binden."));
                }
            }
        }
    }
    for (const page of pages) {
        if (!isObject(page.drillthrough)) { continue; }
        if (!linked.has(page)) {
            out.push(finding("info", "DRILL_NO_SOURCE", page.name, null, `Seite „${page.name}“ ist eine Drill-through-Seite, aber keine Kachel springt dorthin (tiles[].link).`,
                "In der App ist sie dann nicht erreichbar; in Power BI bieten Visuals mit dem Feld den Drill trotzdem an."));
        }
        if (model) {
            for (const f of drillFieldsOf(page)) {
                try { resolveField(model, f, "Grouping"); } catch (e) { out.push(finding("error", "FIELD", page.name, null, `Seite „${page.name}“, drillthrough: ${e.message}`)); }
            }
        }
    }
    return out;
}

/** Ziel eines Links für die App: Kennung der Zielseite (pageId) und ihre Felder */
export function appLink(spec, tile) {
    const target = isObject(tile?.link) ? linkTarget(spec, tile.link) : undefined;
    return target ? { page: pageKey(target) } : undefined;
}
