// Kontenplan (CSV) → Zeilen der P&L-Kontendimension mit allen Spalten, die das P&L-Visual braucht.
// Erkannte Spalten (Groß-/Kleinschreibung, Leerzeichen, _ und - egal): KontoID, Konto (Name), ParentID, L1..Ln
// (auch Ebene1, Level1), SortOrder, RowType, FormulaDef, SignConvention, DisplayInvert, VarianceInvert, Kommentar.
// Fehlt etwas, setzt dwg Vorgaben wie im Showcase-Modell und sagt es: Ebenen aus ParentID (Konto: L1 = Eltern, L2 =
// eigener Name; Formel und KPI: L1 = eigener Name), RowType aus Formel und Kindern, SortOrder in Zehnern.
import fs from "node:fs";

const ALIAS = {
    account: ["kontoid", "kontonr", "kontonummer", "accountid", "accountno", "accountnumber", "konto-id", "id", "nr", "account"],
    accountName: ["konto", "kontoname", "name", "bezeichnung", "accountname", "kontobezeichnung", "text"],
    parent: ["parentid", "parent", "parentaccountid", "eltern", "elternid", "oberkonto", "parentaccount"],
    sortOrder: ["sortorder", "sortierung", "sort", "reihenfolge", "order"],
    rowType: ["rowtype", "zeilentyp", "typ", "type"],
    formulaDef: ["formuladef", "formuladefinition", "formel", "formula"],
    signConvention: ["signconvention", "vorzeichen", "sign"],
    displayInvert: ["displayinvert", "anzeigeumkehren"],
    varianceInvert: ["varianceinvert", "abweichungumkehren"],
    comment: ["kommentar", "comment", "bemerkung", "notiz"],
};
const norm = h => h.toLowerCase().replace(/[\s_\-.]+/g, "");
const LEVEL = /^(?:l|ebene|level)(\d+)$/;
export const ROW_TYPES = ["Account", "Subtotal", "Formula", "KPI"];

/** CSV mit ; , oder Tab, Anführungszeichen wie in Excel */
export function parseCsv(text) {
    text = text.replace(/^﻿/, "");
    const first = text.split(/\r?\n/, 1)[0];
    const sep = [";", "\t", ","].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
            if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (ch === '"') { q = false; }
            else { cell += ch; }
        } else if (ch === '"') { q = true; }
        else if (ch === sep) { row.push(cell); cell = ""; }
        else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") { i++; }
            row.push(cell); cell = "";
            if (row.some(c => c.trim())) { rows.push(row); }
            row = [];
        } else { cell += ch; }
    }
    row.push(cell);
    if (row.some(c => c.trim())) { rows.push(row); }
    const [head, ...body] = rows;
    if (!head) { throw new Error("Kontenplan ist leer."); }
    return { header: head.map(h => h.trim()), rows: body.map(r => head.map((_, i) => (r[i] ?? "").trim())) };
}

const blank = v => v == null || v === "";
const bool = v => (blank(v) ? null : /^(true|wahr|1|ja|yes|x)$/i.test(String(v)) ? "true" : "false");

/**
 * @returns {{ columns: {name, type: "text"|"int", hidden?: boolean}[], rows: object[], levels: string[], notes: string[] }}
 */
export function normalizeAccounts(text) {
    const { header, rows } = parseCsv(text);
    const col = {}, levels = [];
    header.forEach((h, i) => {
        const n = norm(h);
        const lv = LEVEL.exec(n);
        if (lv) { levels[Number(lv[1]) - 1] = i; return; }
        for (const [role, names] of Object.entries(ALIAS)) { if (col[role] == null && names.includes(n)) { col[role] = i; return; } }
    });
    // „Konto“ allein ist der Name; ist keine ID-Spalte da, aber eine Nummer in „Konto“, bleibt es der Name
    if (col.account == null) { throw new Error(`Kontenplan ohne Konto-ID (Spalte KontoID, AccountID oder Kontonummer). Gefunden: ${header.join(", ")}.`); }
    const notes = [];
    const get = (r, role) => (col[role] == null ? null : (r[col[role]] === "" ? null : r[col[role]]));
    const lvIdx = levels.filter(x => x != null);
    const recs = rows.map((r, i) => ({
        KontoID: get(r, "account"), Konto: get(r, "accountName") ?? get(r, "account"), ParentID: get(r, "parent"),
        levels: lvIdx.map(x => (r[x] === "" ? null : r[x])), SortOrder: get(r, "sortOrder"), RowType: get(r, "rowType"),
        FormulaDef: get(r, "formulaDef"), SignConvention: get(r, "signConvention"), DisplayInvert: bool(get(r, "displayInvert")),
        VarianceInvert: bool(get(r, "varianceInvert")), Kommentar: get(r, "comment"), line: i + 2,
    }));
    const ids = new Set();
    for (const r of recs) {
        if (blank(r.KontoID)) { throw new Error(`Kontenplan Zeile ${r.line}: Konto-ID fehlt.`); }
        if (ids.has(r.KontoID)) { throw new Error(`Kontenplan Zeile ${r.line}: Konto-ID „${r.KontoID}“ doppelt.`); }
        ids.add(r.KontoID);
    }
    const byId = new Map(recs.map(r => [r.KontoID, r]));
    const hasKids = new Set(recs.map(r => r.ParentID).filter(Boolean));
    for (const r of recs) {
        if (r.ParentID && !byId.has(r.ParentID)) { throw new Error(`Kontenplan Zeile ${r.line}: ParentID „${r.ParentID}“ gibt es nicht als Konto-ID.`); }
        if (blank(r.RowType)) { r.RowType = r.FormulaDef ? "Formula" : hasKids.has(r.KontoID) ? "Subtotal" : "Account"; r.defaultType = true; }
        const t = ROW_TYPES.find(x => x.toLowerCase() === String(r.RowType).toLowerCase());
        r.RowType = t ?? r.RowType;
    }
    if (recs.some(r => r.defaultType)) { notes.push(col.rowType == null ? "RowType fehlt im Kontenplan: aus Formel und Unterkonten gesetzt (Formula, Subtotal, Account)." : "RowType teils leer: aus Formel und Unterkonten ergänzt."); }
    const odd = [...new Set(recs.map(r => r.RowType).filter(t => !ROW_TYPES.includes(t) && !/stock|opening/i.test(t)))];
    if (odd.length) { notes.push(`RowType ${odd.join(", ")} kennt das P&L-Visual nicht (Account, Subtotal, Formula, KPI, für Bestände mit stock/opening).`); }
    // Ebenen
    let nLevels = lvIdx.length;
    if (!nLevels) {
        if (col.parent != null) {
            nLevels = 2;
            for (const r of recs) {
                r.levels = r.RowType === "Account" && r.ParentID ? [byId.get(r.ParentID).Konto, r.Konto]
                    : r.RowType === "Subtotal" ? [null, null] : [r.Konto, null];
            }
            notes.push("Ebenen aus ParentID: Konto L1 = Eltern, L2 = eigener Name; Formel und KPI L1 = eigener Name; Zwischensummen ohne Ebene (wie das Showcase-Modell).");
        } else {
            nLevels = 1;
            for (const r of recs) { r.levels = [r.Konto]; }
            notes.push("Keine Ebenen im Kontenplan: L1 = Kontoname.");
        }
    }
    recs.forEach((r, i) => {
        if (blank(r.SortOrder)) { r.SortOrder = (i + 1) * 10; r.defaultSort = true; }
        r.SortOrder = Number(r.SortOrder);
        if (!Number.isFinite(r.SortOrder)) { throw new Error(`Kontenplan Zeile ${r.line}: SortOrder „${r.SortOrder}“ ist keine Zahl.`); }
        if (blank(r.SignConvention)) { r.SignConvention = 1; r.defaultSign = true; }
        r.SignConvention = Number(String(r.SignConvention).replace(",", "."));
        if (![1, -1].includes(r.SignConvention)) { throw new Error(`Kontenplan Zeile ${r.line}: SignConvention muss 1 oder -1 sein.`); }
        if (r.DisplayInvert == null) { r.DisplayInvert = "false"; r.defaultDisplay = true; }
        if (r.VarianceInvert == null) { r.VarianceInvert = "false"; }
    });
    if (recs.some(r => r.defaultSort)) { notes.push("SortOrder fehlt: Reihenfolge der Zeilen in Zehnern."); }
    if (recs.some(r => r.defaultSign)) { notes.push("SignConvention fehlt: alle 1. Aufwand und Erlösminderungen mit -1 im Kontenplan pflegen, sonst rechnen Zwischensummen falsch."); }
    if (recs.some(r => r.defaultDisplay)) { notes.push("DisplayInvert fehlt: überall false (Werte wie gebucht)."); }
    const levelNames = Array.from({ length: nLevels }, (_, i) => `L${i + 1}`);
    // Sortierung je Ebene: kleinste SortOrder der Konten mit diesem Wert (eine Sortierspalte je Ebene, nicht aus L berechnet)
    const out = recs.map(r => {
        const o = { KontoID: r.KontoID };
        if (col.parent != null) { o.ParentID = r.ParentID; }
        o.Konto = r.Konto;
        levelNames.forEach((l, i) => { o[l] = r.levels[i] ?? null; });
        return o;
    });
    levelNames.forEach((l, i) => {
        const min = new Map();
        recs.forEach(r => { const v = r.levels[i]; if (v != null) { min.set(v, Math.min(min.get(v) ?? Infinity, r.SortOrder)); } });
        out.forEach((o, k) => { o[`${l} Sort`] = recs[k].levels[i] != null ? min.get(recs[k].levels[i]) : null; });
    });
    out.forEach((o, k) => {
        const r = recs[k];
        Object.assign(o, { SortOrder: r.SortOrder, RowType: r.RowType, FormulaDef: r.FormulaDef, SignConvention: r.SignConvention,
            DisplayInvert: r.DisplayInvert, VarianceInvert: r.VarianceInvert });
        if (col.comment != null) { o.Kommentar = r.Kommentar; }
    });
    const columns = Object.keys(out[0] ?? { KontoID: 1 }).map(name => ({
        name, type: /Sort$|^SortOrder$|^SignConvention$/.test(name) ? "int" : "text", hidden: / Sort$/.test(name),
    }));
    return { columns, rows: out, levels: levelNames, notes };
}

export function readAccounts(file) {
    if (!fs.existsSync(file)) { throw new Error(`Kontenplan ${file} nicht gefunden.`); }
    return normalizeAccounts(fs.readFileSync(file, "utf8"));
}

/** Zeilen als M-Ausdruck (#table), Zahlen als Int64, Text als text */
export function toM(columns, rows) {
    const id = n => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `#"${n.replace(/"/g, '""')}"`);
    const val = (v, t) => (v == null ? "null" : t === "int" ? String(Number(v)) : `"${String(v).replace(/"/g, '""')}"`);
    const type = `type table [${columns.map(c => `${id(c.name)} = ${c.type === "int" ? "Int64.Type" : "text"}`).join(", ")}]`;
    const body = rows.map(r => `            {${columns.map(c => val(r[c.name], c.type)).join(", ")}}`).join(",\n");
    return `let\n    Quelle = #table(\n        ${type},\n        {\n${body}\n        })\nin\n    Quelle`;
}

/** Zeilen als CSV (Komma, UTF-8) für den Lakehouse-Weg */
export function toCsv(columns, rows) {
    const q = v => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    return [columns.map(c => q(c.name.replace(/\s+/g, ""))).join(","), ...rows.map(r => columns.map(c => q(r[c.name])).join(","))].join("\n") + "\n";
}
