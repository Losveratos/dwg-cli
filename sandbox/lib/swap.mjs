// dwg sandbox swap: Verbindung eines Semantikmodells (TMDL) zwischen Sandbox und echter Quelle tauschen. Daten
// bleiben, wo sie sind; getauscht wird nur, woher das Modell liest.
//
//   Direct Lake: nur die Zeile Sql.Database(...) in expressions.tmdl (bzw. die OneLake-URL in AzureStorage.DataLake).
//   Import:      bei sandbox werden die Partitionen in <Modell>/.dwg-sandbox.json gesichert und durch CSV-Partitionen
//                (Parameter SandboxFolder) ersetzt; bei real kommen genau diese Texte zurück.
//   Beide:       Tabelle _Sandbox (mit ref table in model.tmdl) solange sandbox.
//
// .dwg-sandbox.json gibt es nur im Zustand sandbox; swap --to real entfernt sie. Endpunkte stehen nie darin (Import:
// die gesicherten Partitionen können Servernamen enthalten, deshalb gehört die Datei in .gitignore). Idempotent: ein
// zweiter Aufruf mit denselben Werten ändert nichts.
import fs from "node:fs";
import path from "node:path";
import { parseTmdl } from "../../model/lib/read.mjs";
import { unquote } from "../../pbip/lib/tmdl.mjs";
import { csvPartition, folderExpression, sandboxTable, uuid5, q, mStr, fileOf, SANDBOX_TABLE, FOLDER_PARAM } from "./model.mjs";

export const STATE_FILE = ".dwg-sandbox.json";
const SQL_RX = /Sql\.Database\(\s*"((?:[^"]|"")*)"\s*,\s*"((?:[^"]|"")*)"\s*(?:,[^)]*)?\)/g;
const ONELAKE_RX = /AzureStorage\.DataLake\(\s*"((?:[^"]|"")*)"/g;

/** Endpunkt oder ID gekürzt (nie vollständig ausgeben) */
export function mask(s) {
    const v = String(s ?? "");
    if (!v) { return "(leer)"; }
    if (/^<[^>]*>$/.test(v)) { return v; }
    if (v.length <= 10) { return `${v.slice(0, 2)}…`; }
    return `${v.slice(0, 4)}…${v.slice(-4)}`;
}

/** Zeilen mit Zeilenende (für byte-gleiches Zurückschreiben) */
const linesOf = text => (text ? text.split(/(?<=\n)/) : []);
const depth = line => /^\t*/.exec(line)[0].length;
const blank = line => !line.trim();
const eolOf = text => (/\r\n/.test(text) ? "\r\n" : "\n");

/** Partitionen einer Tabellen-Datei: [{ start, end, name, kind, text }] (Zeilenindizes, end exklusiv, ohne Leerzeilen am Ende) */
function partitionBlocks(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const m = /^\tpartition\s+('(?:[^']|'')*'|[^\s=]+)\s*=\s*(\w+)/.exec(lines[i]);
        if (!m) { continue; }
        let end = i + 1;
        while (end < lines.length && (blank(lines[end]) || depth(lines[end]) >= 2)) { end++; }
        while (end > i + 1 && blank(lines[end - 1])) { end--; }
        out.push({ start: i, end, name: unquote(m[1]), kind: m[2], text: lines.slice(i, end).join("") });
        i = end - 1;
    }
    return out;
}

/** Bereich aller Daten-Partitionen; null, wenn zwischen ihnen etwas anderes steht */
function dataRegion(lines, blocks) {
    if (!blocks.length) { return null; }
    const start = blocks[0].start, end = blocks[blocks.length - 1].end;
    for (let i = start; i < end; i++) {
        if (!blank(lines[i]) && !blocks.some(b => i >= b.start && i < b.end)) { return null; }
    }
    return { start, end };
}

const isCsvBlock = b => b.text.includes(`${FOLDER_PARAM} &`);
const DATA_KINDS = new Set(["m", "query", "entity", "policyRange"]);

/** Tabellen-Dateien: [{ file (relativ), abs, text, table (Name), node }] */
function tableFiles(modelDir) {
    const dir = path.join(modelDir, "definition", "tables");
    return fs.readdirSync(dir).filter(f => f.endsWith(".tmdl")).sort().map(f => {
        const abs = path.join(dir, f);
        const text = fs.readFileSync(abs, "utf8");
        const node = parseTmdl(text).children.find(c => c.type === "table") ?? null;
        return { file: `definition/tables/${f}`, abs, text, table: node?.name ?? null, node };
    });
}

/** Modus des Modells aus den Partitionen */
function modeOf(files) {
    return files.some(f => /^\t\tmode:\s*directLake\s*$/m.test(f.text) || /^\t\t\texpressionSource:/m.test(f.text)) ? "directlake" : "import";
}

/** Anzeigename des Modells (.platform, sonst Ordner) */
function modelNameOf(modelDir) {
    try { const n = JSON.parse(fs.readFileSync(path.join(modelDir, ".platform"), "utf8")).metadata?.displayName; if (n) { return n; } } catch { /* Ordnername */ }
    return path.basename(path.resolve(modelDir)).replace(/\.SemanticModel$/i, "");
}

/** Spalten einer Tabelle für die CSV-Partition: Quellspalte und Datentyp, ohne berechnete */
function csvColumns(node) {
    return node.children.filter(c => c.type === "column" && c.value == null && c.props.sourceColumn)
        .map(c => ({ source: c.props.sourceColumn.replace(/^"(.*)"$/, "$1"), dataType: c.props.dataType ?? "string" }));
}

/** ref table _Sandbox in model.tmdl einfügen bzw. entfernen; gibt neuen Text oder null (unverändert) */
function withRef(text, add) {
    const lines = linesOf(text);
    const own = new RegExp(`^ref table ${q(SANDBOX_TABLE)}\\r?\\n?$`);
    const at = lines.findIndex(l => own.test(l));
    if (add) {
        if (at >= 0) { return null; }
        let last = -1;
        lines.forEach((l, i) => { if (/^ref table /.test(l)) { last = i; } });
        if (last < 0) { return null; }
        const eol = eolOf(text);
        if (!/\n$/.test(lines[last])) { lines[last] += eol; lines.splice(last + 1, 0, `ref table ${q(SANDBOX_TABLE)}`); }
        else { lines.splice(last + 1, 0, `ref table ${q(SANDBOX_TABLE)}${eol}`); }
        return lines.join("");
    }
    if (at < 0) { return null; }
    const noEol = !/\n$/.test(lines[at]);
    lines.splice(at, 1);
    if (noEol && at > 0) { lines[at - 1] = lines[at - 1].replace(/\r?\n$/, ""); }
    return lines.join("");
}

/** Ausdruck SandboxFolder aus expressions.tmdl entfernen (Zeilen bis zum nächsten Objekt auf Ebene 0) */
function withoutFolderExpression(text) {
    const lines = linesOf(text);
    const at = lines.findIndex(l => new RegExp(`^expression ${FOLDER_PARAM}\\s*=`).test(l));
    if (at < 0) { return null; }
    let end = at + 1;
    while (end < lines.length && (blank(lines[end]) || depth(lines[end]) >= 1)) { end++; }
    let start = at;
    while (start > 0 && blank(lines[start - 1])) { start--; }
    lines.splice(start, end - start);
    return lines.join("");
}

/**
 * Verbindung tauschen.
 * @param {object} o
 * @param {string} o.modelDir   X.SemanticModel
 * @param {"sandbox"|"real"} o.to
 * @param {string} [o.endpoint]  Direct Lake: SQL-Endpunkt (Host) oder OneLake-URL (https://onelake.dfs.fabric.microsoft.com/<ws>/<lh>)
 * @param {string} [o.database]  Direct Lake: ID im Sql.Database (SQL-Endpunkt bzw. Lakehouse)
 * @param {string} [o.workspaceId] Direct Lake auf OneLake: Workspace-ID für die URL (wenn endpoint keine URL ist)
 * @param {string} [o.folder]    Import: Ordner mit tables/*.csv (Ausgabe von generate), nur bei sandbox
 * @returns {{ changed: string[], notes: string[], mode: "directlake"|"import" }}
 */
export function swap({ modelDir, to, endpoint, database, workspaceId, folder } = {}) {
    if (!modelDir) { throw new Error("--model fehlt."); }
    if (to !== "sandbox" && to !== "real") { throw new Error(`--to ${to ?? ""}: erlaubt sind sandbox und real.`); }
    const dir = path.resolve(modelDir);
    if (!fs.existsSync(path.join(dir, "definition", "tables"))) { throw new Error(`Kein TMDL-Modell unter ${modelDir} (definition/tables fehlt).`); }
    const changed = [], notes = [];
    const writes = new Map(); // relativer Pfad → Text oder null (löschen)
    const read = rel => { const p = path.join(dir, ...rel.split("/")); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; };
    const stateFile = path.join(dir, STATE_FILE);
    let state = null;
    if (fs.existsSync(stateFile)) {
        try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch (e) { throw new Error(`${STATE_FILE} ist kein gültiges JSON (${e.message}).`); }
    }
    const files = tableFiles(dir);
    const mode = state?.mode ?? modeOf(files);
    const modelName = modelNameOf(dir);

    if (mode === "directlake") {
        const rel = "definition/expressions.tmdl";
        const text = read(rel);
        if (text == null) { throw new Error("expressions.tmdl fehlt: kein Direct-Lake-Ausdruck zum Tauschen."); }
        const sql = [...text.matchAll(SQL_RX)], lake = [...text.matchAll(ONELAKE_RX)];
        const current = (sql[0] ?? lake[0])?.[0];
        let next;
        if (to === "real" && !endpoint && state?.original && current) {
            // Ursprüngliche Verbindung aus der lokalen Sicherung, ohne Angaben auf der Kommandozeile
            next = text.replace(current, state.original);
            if (next !== text) { notes.push(`Ursprüngliche Verbindung wiederhergestellt (${STATE_FILE}).`); }
        } else {
        if (!endpoint) { throw new Error(`Direct Lake: --endpoint fehlt (${lake.length ? "OneLake-URL" : "SQL-Endpunkt"} des ${to === "sandbox" ? "Sandbox-" : "echten "}Lakehouse).`); }
        if (sql.length) {
            if (sql.length > 1) { throw new Error(`expressions.tmdl hat ${sql.length} Sql.Database-Aufrufe; dwg tauscht nur einen.`); }
            if (!database) { throw new Error("Direct Lake: --database fehlt (ID im Sql.Database, siehe fab get \"<ws>.Workspace/<lh>.Lakehouse\" -q properties.sqlEndpointProperties)."); }
            if (/^https?:/i.test(endpoint)) { throw new Error("Direct Lake über SQL: --endpoint ist der Host des SQL-Endpunkts, keine URL."); }
            const [whole, oldHost, oldId] = sql[0];
            next = text.replace(whole, whole.replace(`"${oldHost}"`, mStr(endpoint)).replace(`"${oldId}"`, mStr(database)));
            if (next !== text) { notes.push(`Sql.Database: ${mask(oldHost)}, ${mask(oldId)} → ${mask(endpoint)}, ${mask(database)}`); }
        } else if (lake.length) {
            if (lake.length > 1) { throw new Error(`expressions.tmdl hat ${lake.length} AzureStorage.DataLake-Aufrufe; dwg tauscht nur einen.`); }
            const url = /^https:\/\//i.test(endpoint) ? endpoint.replace(/\/+$/, "")
                : workspaceId && database ? `https://onelake.dfs.fabric.microsoft.com/${workspaceId}/${database}` : null;
            if (!url) { throw new Error("Direct Lake auf OneLake (AzureStorage.DataLake): --endpoint als OneLake-URL https://onelake.dfs.fabric.microsoft.com/<Workspace-ID>/<Lakehouse-ID> angeben."); }
            const [whole, oldUrl] = lake[0];
            next = text.replace(whole, whole.replace(`"${oldUrl}"`, mStr(url)));
            if (next !== text) { notes.push(`AzureStorage.DataLake: ${mask(oldUrl)} → ${mask(url)}`); }
        } else {
            // nur die Funktionsnamen nennen, keine Argumente (Servernamen)
            const fns = [...new Set([...text.matchAll(/\b([A-Z][A-Za-z]*\.[A-Z][A-Za-z]*)\s*\(/g)].map(m => m[1]))];
            throw new Error(`Unbekannte Verbindung in expressions.tmdl (weder Sql.Database noch AzureStorage.DataLake${fns.length ? `, gefunden: ${fns.join(", ")}` : ""}). Nicht getauscht.`);
        }
        }
        if (next !== text) { writes.set(rel, next); }
        if (to === "sandbox") {
            // Original nur beim ersten Wechsel sichern; lokal, gehört nicht ins Repo
            const original = state?.original ?? (current && !state ? current : undefined);
            const s = `${JSON.stringify({ version: 1, target: "sandbox", mode, ...(original ? { original } : {}) }, null, 2)}\n`;
            if (read(STATE_FILE) !== s) { writes.set(STATE_FILE, s); }
            if (original) { notes.push(`${STATE_FILE} sichert die ursprüngliche Verbindung für swap --to real: in .gitignore aufnehmen.`); }
        }
    } else if (to === "sandbox") {
        // Import → CSV
        const backups = [...(state?.partitions ?? [])];
        const exprRel = "definition/expressions.tmdl";
        const exprText = read(exprRel);
        const hasParam = exprText != null && new RegExp(`^expression ${FOLDER_PARAM}\\s*=`, "m").test(exprText);
        if (!folder && !hasParam) { throw new Error(`Import: --folder fehlt (Ordner mit tables/*.csv, Ausgabe von dwg sandbox generate).`); }
        const lost = [];
        for (const f of files) {
            if (!f.node || f.table === SANDBOX_TABLE || f.node.children.some(c => c.type === "calculationGroup")) { continue; }
            const lines = linesOf(f.text);
            const blocks = partitionBlocks(lines);
            const data = blocks.filter(b => DATA_KINDS.has(b.kind));
            if (!data.length || data.every(isCsvBlock)) { continue; }
            if (data.length !== blocks.length) { lost.push(`'${f.table}': Partitionen gemischt (berechnet und Daten), nicht getauscht.`); continue; }
            const region = dataRegion(lines, data);
            if (!region) { lost.push(`'${f.table}': zwischen den Partitionen steht anderes, nicht getauscht.`); continue; }
            const entity = /^\t\t\tentityName:\s*(.+?)\s*$/m.exec(data[0].text)?.[1];
            const cols = csvColumns(f.node);
            const original = lines.slice(region.start, region.end).join("");
            const csv = csvPartition(f.table, entity ?? f.table, cols).replace(/\n$/, "").replace(/\n/g, eolOf(f.text)) + (/\n$/.test(original) ? eolOf(f.text) : "");
            lines.splice(region.start, region.end - region.start, csv);
            writes.set(f.file, lines.join(""));
            backups.push({ file: f.file, table: f.table, original });
            if (data.length > 1) { notes.push(`'${f.table}': ${data.length} Partitionen durch eine CSV-Partition ersetzt (gesichert).`); }
        }
        notes.push(...lost);
        // Parameter SandboxFolder
        const tag = uuid5(`${modelName}/${FOLDER_PARAM}`);
        let expressions = state?.expressions;
        if (!hasParam) {
            const block = folderExpression(folder, tag);
            const base = exprText ?? "";
            writes.set(exprRel, base ? `${base}${/\n$/.test(base) ? "" : "\n"}\n${block}` : block);
            if (!state || !("expressions" in state)) { expressions = exprText; }
        } else if (folder) {
            const rx = new RegExp(`^(expression ${FOLDER_PARAM}\\s*=\\s*)"(?:[^"]|"")*"`, "m");
            const next = exprText.replace(rx, `$1${mStr(String(folder).replace(/[\\/]+$/, ""))}`);
            if (next !== exprText) { writes.set(exprRel, next); }
        }
        const s = { version: 1, target: "sandbox", mode, ...(expressions !== undefined ? { expressions } : {}), partitions: backups };
        const sText = `${JSON.stringify(s, null, 2)}\n`;
        if (read(STATE_FILE) !== sText) { writes.set(STATE_FILE, sText); }
        if (!backups.length) { notes.push("Keine Originalpartitionen gesichert (Modell liest schon aus CSV): swap --to real kann keine echte Verbindung herstellen."); }
        notes.push(`${STATE_FILE} enthält die Originalpartitionen (mit Servernamen): in .gitignore aufnehmen.`);
    } else {
        // Import → zurück
        if (!state) {
            if (files.some(f => partitionBlocks(linesOf(f.text)).some(isCsvBlock))) {
                throw new Error(`Import: ${STATE_FILE} fehlt, die Originalpartitionen sind nicht gesichert. Echte Partitionen selbst einsetzen (Power BI Desktop) oder aus Git holen.`);
            }
        } else {
            const missing = files.filter(f => f.table !== SANDBOX_TABLE && partitionBlocks(linesOf(f.text)).some(isCsvBlock) && !state.partitions.some(p => p.table === f.table));
            if (missing.length) { throw new Error(`Import: für ${missing.map(f => `'${f.table}'`).join(", ")} ist keine Originalpartition gesichert. Nichts getauscht.`); }
            for (const p of state.partitions) {
                const f = files.find(x => x.table === p.table) ?? files.find(x => x.file === p.file);
                if (!f) { notes.push(`'${p.table}' gibt es nicht mehr: Originalpartition nicht zurückgeschrieben.`); continue; }
                const lines = linesOf(f.text);
                const csv = partitionBlocks(lines).filter(isCsvBlock);
                if (!csv.length) { notes.push(`'${p.table}' liest nicht aus CSV: unverändert.`); continue; }
                const region = dataRegion(lines, csv);
                if (!region) { notes.push(`'${p.table}': CSV-Partition nicht eindeutig, unverändert.`); continue; }
                lines.splice(region.start, region.end - region.start, p.original);
                writes.set(f.file, lines.join(""));
            }
            if ("expressions" in state) {
                const rel = "definition/expressions.tmdl";
                const cur = read(rel);
                if (cur != null) {
                    const without = withoutFolderExpression(cur);
                    if (without != null) {
                        const orig = state.expressions;
                        if (orig == null && !without.trim()) { writes.set(rel, null); }
                        else if (orig != null && without.trimEnd() === orig.trimEnd()) { writes.set(rel, orig); }
                        else { writes.set(rel, without); }
                    }
                }
            }
        }
    }

    // Kennzeichnung _Sandbox
    const sbFile = files.find(f => f.table === SANDBOX_TABLE);
    const sbRel = sbFile?.file ?? `definition/tables/${fileOf(SANDBOX_TABLE)}`;
    const modelRel = "definition/model.tmdl";
    const modelText = read(modelRel);
    if (to === "sandbox") {
        if (!sbFile) { writes.set(sbRel, sandboxTable(modelName)); }
        const m = modelText != null ? withRef(modelText, true) : null;
        if (m != null) { writes.set(modelRel, m); }
    } else {
        if (sbFile) { writes.set(sbRel, null); }
        const m = modelText != null ? withRef(modelText, false) : null;
        if (m != null) { writes.set(modelRel, m); }
        if (fs.existsSync(stateFile)) { writes.set(STATE_FILE, null); }
    }

    for (const [rel, text] of writes) {
        const p = path.join(dir, ...rel.split("/"));
        if (text == null) { fs.rmSync(p, { force: true }); }
        else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
        changed.push(rel);
    }
    if (changed.length) { notes.push(`Modell zeigt jetzt auf ${to === "sandbox" ? "die Sandbox" : "die echte Quelle"}: im Dienst neu laden (Refresh), in Power BI Desktop vorher schließen oder „Apply external changes“.`); }
    else { notes.push(`Schon auf ${to}: nichts geändert.`); }
    return { changed, notes, mode };
}

/** Kennt das Modell die Sandbox-Kennzeichnung? (für up und Anzeige) */
export function sandboxState(modelDir) {
    const dir = path.resolve(modelDir);
    const f = path.join(dir, STATE_FILE);
    let state = null;
    if (fs.existsSync(f)) { try { state = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* kaputt */ } }
    const tables = path.join(dir, "definition", "tables");
    const marked = fs.existsSync(tables) && tableFiles(dir).some(x => x.table === SANDBOX_TABLE);
    return { target: state?.target ?? (marked ? "sandbox" : "real"), marked, mode: state?.mode ?? (fs.existsSync(tables) ? modeOf(tableFiles(dir)) : null) };
}

export const _test = { partitionBlocks, linesOf, withRef, withoutFolderExpression };
