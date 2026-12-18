// dwg sandbox swap: Verbindung eines Semantikmodells (TMDL) zwischen Sandbox und echter Quelle tauschen. Daten
// bleiben, wo sie sind; getauscht wird nur, woher das Modell liest.
//
//   Direct Lake: nur der Aufruf Sql.Database(...) in expressions.tmdl (bzw. die OneLake-URL in AzureStorage.DataLake).
//   Import:      bei sandbox werden die Partitionen im Zustand gesichert und durch CSV-Partitionen (Parameter
//                SandboxFolder) ersetzt; bei real kommen genau diese Texte zurück.
//   Beide:       Tabelle _Sandbox (mit ref table in model.tmdl) solange sandbox.
//
// Zustand: die echte Verbindung (Direct Lake: der ursprüngliche Aufruf; Import: die Originalpartitionen) steht NIE im
// Modellordner, sondern in <Zustandsordner>/<sha256 des Modellpfads>.json (Vorgabe ~/.dwg/sandbox, DWG_STATE_DIR
// ändert ihn). Im Modellordner liegt nur die Markierung .dwg-sandbox.json { version, target, mode, state } ohne
// Verbindung; sie darf ins Repo. swap --to real löscht Markierung und Zustand erst, wenn die Verbindung gewechselt hat.
// Idempotent: ein zweiter Aufruf mit denselben Werten ändert nichts.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseTmdl } from "../../model/lib/read.mjs";
import { unquote } from "../../pbip/lib/tmdl.mjs";
import { csvPartition, folderExpression, sandboxTable, uuid5, q, mStr, fileOf, SANDBOX_TABLE, FOLDER_PARAM } from "./model.mjs";
import { UsageError } from "./errors.mjs";

/** Markierung im Modellordner (ohne Verbindung) */
export const STATE_FILE = ".dwg-sandbox.json";
const STATE_VERSION = 2;

/** Endpunkt oder ID gekürzt (nie vollständig ausgeben) */
export function mask(s) {
    const v = String(s ?? "");
    if (!v) { return "(leer)"; }
    if (/^<[^>]*>$/.test(v)) { return v; }
    if (v.length <= 10) { return `${v.slice(0, 2)}…`; }
    return `${v.slice(0, 4)}…${v.slice(-4)}`;
}

const HOSTS = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:datawarehouse\.fabric\.microsoft\.com|pbidedicated\.windows\.net|database\.windows\.net|sql\.azuresynapse\.net|dfs\.core\.windows\.net|blob\.core\.windows\.net)\b/gi;
const CONN_KEYS = /\b((?:Server|Data Source|Address|Network Address|Initial Catalog|User ID|UID|Password|PWD)\s*=\s*)([^;"'\n]+)/gi;

/** Text (z. B. Ausgabe von fab) mit gekürzten Hosts, OneLake-URLs und Werten aus Connection-Strings */
export function maskText(s) {
    return String(s ?? "")
        .replace(/https:\/\/onelake\.dfs\.fabric\.microsoft\.com\/[^\s"',;)]+/gi, m => mask(m))
        .replace(CONN_KEYS, (m, k, v) => `${k}${mask(v.trim())}`)
        .replace(HOSTS, m => mask(m));
}

// ---- Zustand außerhalb des Modellordners

/** Zustandsordner: DWG_STATE_DIR, sonst ~/.dwg/sandbox */
export function stateDir(env = process.env) {
    return env.DWG_STATE_DIR ? path.resolve(env.DWG_STATE_DIR) : path.join(os.homedir(), ".dwg", "sandbox");
}
/** Schlüssel des Zustands: sha256 des absoluten Modellpfads */
export function stateKey(modelDir) {
    const p = path.resolve(modelDir);
    return crypto.createHash("sha256").update(process.platform === "win32" ? p.toLowerCase() : p).digest("hex");
}
const stateFileOf = key => path.join(stateDir(), `${key}.json`);
const LEGACY_KEYS = ["original", "partitions", "expressions"];

/**
 * Markierung und Zustand lesen.
 * @returns {{ marker: object|null, state: object|null, key: string|null, file: string|null, legacy: boolean, missing: boolean }}
 */
function loadState(dir) {
    const mf = path.join(dir, STATE_FILE);
    if (!fs.existsSync(mf)) {
        // Zustand ohne Markierung (Markierung gelöscht): über den Pfad finden
        const key = stateKey(dir), file = stateFileOf(key);
        if (fs.existsSync(file)) { return { marker: null, state: readJson(file, "Zustand"), key, file, legacy: false, missing: false }; }
        return { marker: null, state: null, key: null, file: null, legacy: false, missing: false };
    }
    const marker = readJson(mf, STATE_FILE);
    if (LEGACY_KEYS.some(k => k in marker)) {
        // alte Fassung: Verbindung in der Datei im Modellordner
        return { marker, state: marker, key: null, file: null, legacy: true, missing: false };
    }
    const key = /^[0-9a-f]{64}$/.test(String(marker.state ?? "")) ? marker.state : stateKey(dir);
    const file = stateFileOf(key);
    if (!fs.existsSync(file)) { return { marker, state: null, key, file, legacy: false, missing: true }; }
    return { marker, state: readJson(file, "Zustand"), key, file, legacy: false, missing: false };
}
function readJson(file, what) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`${what} (${file}) ist kein gültiges JSON (${e.message}).`); }
}
function writeState(file, obj) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const text = `${JSON.stringify(obj, null, 2)}\n`;
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) { return false; }
    fs.writeFileSync(file, text, { mode: 0o600 });
    return true;
}

// ---- M lesen: Textliterale, Kommentare, Aufrufe

/** M-Text gleicher Länge: Inhalt von Textliteralen und Kommentare durch Leerzeichen ersetzt */
export function maskM(text) {
    const s = String(text ?? "");
    let out = "", i = 0;
    while (i < s.length) {
        const c = s[i], d = s[i + 1];
        if (c === '"') {
            let j = i + 1;
            while (j < s.length) { if (s[j] === '"') { if (s[j + 1] === '"') { j += 2; continue; } break; } j++; }
            out += `"${s.slice(i + 1, j).replace(/[^\n]/g, " ")}${j < s.length ? '"' : ""}`;
            i = j + 1;
            continue;
        }
        if (c === "/" && d === "/") { let j = s.indexOf("\n", i); if (j < 0) { j = s.length; } out += " ".repeat(j - i); i = j; continue; }
        if (c === "/" && d === "*") { let j = s.indexOf("*/", i + 2); j = j < 0 ? s.length : j + 2; out += s.slice(i, j).replace(/[^\n]/g, " "); i = j; continue; }
        out += c; i++;
    }
    return out;
}

/** Namensräume der M-Bibliothek, die nichts von außen lesen (alles andere zählt als Quelle) */
const LIBRARY = new Set(["Table", "List", "Record", "Text", "Number", "Date", "DateTime", "DateTimeZone", "Duration", "Time", "Value",
    "Splitter", "Combiner", "Replacer", "Comparer", "Culture", "Function", "Logical", "Binary", "BinaryFormat", "Byte", "Character",
    "Uri", "Json", "Xml", "Csv", "Lines", "Type", "Error", "Diagnostics", "Precision", "Int8", "Int16", "Int32", "Int64", "Single",
    "Double", "Decimal", "Currency", "Percentage", "Guid", "Cube", "Variable", "Parquet", "Excel", "Pdf", "Html", "Geography",
    "Geometry", "Expression", "Compression", "Embedded"]);
/** Aufrufe, die trotz Bibliothek als Quelle zählen */
const SOURCE_FNS = new Set(["Expression.Evaluate", "Excel.CurrentWorkbook", "Value.Web"]);
const CALL_RX = /(?<![\w.#])([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+)\s*\(/g;
const LITERAL = /^"(?:[^"]|"")*"$/;
const lit = a => (LITERAL.test(a) ? a.slice(1, -1).replace(/""/g, '"') : null);

/** Argumente ab der öffnenden Klammer: { args: [Text], end } */
function argsAt(raw, masked, open) {
    const args = [];
    let depth = 0, start = open + 1;
    for (let i = open + 1; i < masked.length; i++) {
        const c = masked[i];
        if (c === "(" || c === "[" || c === "{") { depth++; }
        else if (c === ")" || c === "]" || c === "}") {
            if (depth === 0) { args.push(raw.slice(start, i).trim()); return { args: args.length === 1 && !args[0] ? [] : args, end: i + 1 }; }
            depth--;
        } else if (c === "," && depth === 0) { args.push(raw.slice(start, i).trim()); start = i + 1; }
    }
    return { args, end: masked.length };
}

/** Aufrufe von Quellen (Konnektoren) in M: [{ fn, start, end, args }] */
export function sourceCalls(text) {
    const raw = String(text ?? ""), masked = maskM(raw);
    const out = [];
    for (const m of masked.matchAll(CALL_RX)) {
        const fn = m[1], ns = fn.split(".")[0];
        if (LIBRARY.has(ns) && !SOURCE_FNS.has(fn)) { continue; }
        const open = m.index + m[0].length - 1;
        const { args, end } = argsAt(raw, masked, open);
        out.push({ fn, start: m.index, end, args });
    }
    return out;
}

const SWAP_FNS = new Set(["Sql.Database", "AzureStorage.DataLake"]);
const isCsvFile = c => c.fn === "File.Contents" && new RegExp(`^${FOLDER_PARAM}\\s*&`).test(c.args[0] ?? "");

/**
 * Verbindungen in expressions.tmdl.
 * @returns {{ calls: {fn, start, end, args, expression}[], swappable: object[], params: Set<string> }}
 */
export function connectionOf(exprText) {
    const raw = String(exprText ?? "");
    const heads = [...raw.matchAll(/^expression\s+('(?:[^']|'')*'|[^\s=]+)\s*=(.*)$/gm)].map(m => ({ at: m.index, name: unquote(m[1]), line: m[2] }));
    const params = new Set(heads.filter(h => /IsParameterQuery\s*=\s*true/i.test(h.line)).map(h => h.name));
    const calls = sourceCalls(raw).map(c => ({ ...c, expression: heads.filter(h => h.at <= c.start).pop()?.name ?? null }));
    return { calls, swappable: calls.filter(c => SWAP_FNS.has(c.fn)), params };
}

/** Argument zur Anzeige: Namen (Parameter) ja, Textwerte gekürzt, Ausdrücke nicht */
const showArg = a => (lit(a) != null ? mask(lit(a)) : /^(#"[^"]*"|[A-Za-z_][\w.]*)$/.test(a) ? a : "(Ausdruck)");

/** Platzhalter aus dwg sandbox model oder Vorlagen: <...>, Null-GUID, leer */
export const isPlaceholder = v => !String(v ?? "").trim() || /<[^>]*>/.test(String(v)) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/i.test(String(v).trim());

/** Werte des tauschbaren Aufrufs: { fn, host, id } bzw. { fn, url } (Textwerte, sonst null) */
function valuesOf(call) {
    if (call.fn === "Sql.Database") { return { fn: call.fn, host: lit(call.args[0] ?? ""), id: lit(call.args[1] ?? "") }; }
    return { fn: call.fn, url: lit(call.args[0] ?? "") };
}
const norm = v => String(v ?? "").trim().toLowerCase().replace(/\/+$/, "");
/** gleiche Verbindung (Groß-/Kleinschreibung egal) */
function sameConn(a, b) {
    if (!a || !b || a.fn !== b.fn) { return false; }
    return a.fn === "Sql.Database" ? norm(a.host) === norm(b.host) && norm(a.id) === norm(b.id) : norm(a.url) === norm(b.url);
}
const placeholderIn = v => (v.fn === "Sql.Database" ? isPlaceholder(v.host) || isPlaceholder(v.id) : isPlaceholder(v.url));

/** der eine tauschbare Aufruf; sonst Fehler mit Grund (ohne Servernamen) */
function swapTarget(conn) {
    const { swappable, calls } = conn;
    if (!swappable.length) {
        const fns = [...new Set(calls.map(c => c.fn))];
        throw new Error(`Unbekannte Verbindung in expressions.tmdl (weder Sql.Database noch AzureStorage.DataLake${fns.length ? `, gefunden: ${fns.join(", ")}` : ""}). Nicht getauscht.`);
    }
    if (swappable.length > 1) { throw new Error(`expressions.tmdl hat ${swappable.length} Aufrufe von Sql.Database/AzureStorage.DataLake; dwg tauscht nur einen.`); }
    const c = swappable[0];
    const need = c.fn === "Sql.Database" ? c.args.slice(0, 2) : c.args.slice(0, 1);
    const bad = need.filter(a => lit(a) == null);
    if (bad.length || need.length < (c.fn === "Sql.Database" ? 2 : 1)) {
        throw new Error(`${c.fn} liest ${c.fn === "Sql.Database" ? "Server und Datenbank" : "die URL"} aus Ausdrücken (${bad.map(showArg).join(", ") || "fehlt"}), nicht aus Textwerten: dwg tauscht nur Textwerte. Parameter zählen als echte Quelle; Werte direkt in ${c.expression ?? "den Ausdruck"} eintragen.`);
    }
    return c;
}

// ---- TMDL-Zeilen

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
export function modelNameOf(modelDir) {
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

/** Text des Aufrufs mit neuen Werten (Stellen statt String.replace: $& im Endpunkt bleibt Text) */
function callWith(text, call, values) {
    const vals = call.fn === "Sql.Database" ? [values.host, values.id] : [values.url];
    const raw = text.slice(call.start, call.end);
    const masked = maskM(raw);
    const open = raw.indexOf("(");
    // Stellen der ersten Argumente im Aufruf
    const spans = [];
    let d = 0, start = open + 1;
    for (let i = open + 1; i < masked.length && spans.length < vals.length; i++) {
        const c = masked[i];
        if ("([{".includes(c)) { d++; } else if (")]}".includes(c)) { if (d === 0) { spans.push([start, i]); break; } d--; } else if (c === "," && d === 0) { spans.push([start, i]); start = i + 1; }
    }
    let out = raw;
    for (let k = Math.min(spans.length, vals.length) - 1; k >= 0; k--) {
        const [a, b] = spans[k];
        const seg = out.slice(a, b);
        const lead = /^\s*/.exec(seg)[0], tail = /\s*$/.exec(seg)[0];
        out = out.slice(0, a) + lead + mStr(vals[k]) + tail + out.slice(b);
    }
    return out;
}
const splice = (text, call, by) => text.slice(0, call.start) + by + text.slice(call.end);
/** Werte aus einem gesicherten Aufruf (Text) */
function valuesOfText(callText) {
    const c = sourceCalls(callText).find(x => SWAP_FNS.has(x.fn));
    return c ? valuesOf(c) : null;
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
 * @param {boolean} [o.noState]  ohne Markierung und Zustand (Kopien, z. B. in up)
 * @returns {{ changed: string[], notes: string[], mode: "directlake"|"import", already: boolean, stateFile: string|null, verify?: object }}
 */
export function swap({ modelDir, to, endpoint, database, workspaceId, folder, noState = false } = {}) {
    if (!modelDir) { throw new UsageError("--model fehlt."); }
    if (to !== "sandbox" && to !== "real") { throw new UsageError(`--to ${to ?? ""}: erlaubt sind sandbox und real.`); }
    const dir = path.resolve(modelDir);
    if (!fs.existsSync(path.join(dir, "definition", "tables"))) { throw new UsageError(`Kein TMDL-Modell unter ${modelDir} (definition/tables fehlt).`); }
    const changed = [], notes = [];
    const writes = new Map(); // relativer Pfad → Text oder null (löschen)
    const read = rel => { const p = path.join(dir, ...rel.split("/")); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; };
    const loaded = noState ? { marker: null, state: null, key: null, file: null, legacy: false, missing: false } : loadState(dir);
    const state = loaded.state;
    const files = tableFiles(dir);
    const sbFile = files.find(f => f.table === SANDBOX_TABLE);
    const csvNow = files.some(f => partitionBlocks(linesOf(f.text)).some(isCsvBlock));
    const marked = !!loaded.marker || !!sbFile || csvNow;
    const mode = state?.mode ?? loaded.marker?.mode ?? modeOf(files);
    const modelName = modelNameOf(dir);
    let next = null; // neuer Zustand (nur sandbox)

    // schon echt: nichts zu tun, kein Fehler
    if (to === "real" && !marked && !state) {
        notes.push(`Steht schon auf real: nichts geändert.${endpoint ? " --endpoint/--database nicht verwendet (keine Sandbox-Kennzeichnung)." : ""}`);
        return { changed, notes, mode, already: true, stateFile: null };
    }
    if (loaded.missing && to === "real") { notes.push(`Zustand zur Markierung fehlt (${loaded.file}; anderer Rechner oder gelöscht).`); }
    if (loaded.legacy) { notes.push(`${STATE_FILE} in alter Form (mit Verbindung im Modellordner): wird durch eine Markierung ohne Verbindung ersetzt.`); }

    if (mode === "directlake") {
        const rel = "definition/expressions.tmdl";
        const text = read(rel);
        if (text == null) { throw new UsageError("expressions.tmdl fehlt: kein Direct-Lake-Ausdruck zum Tauschen."); }
        const call = swapTarget(connectionOf(text));
        const current = valuesOf(call);
        const currentText = text.slice(call.start, call.end);
        let wanted;
        if (endpoint) {
            if (call.fn === "Sql.Database") {
                if (!database) { throw new UsageError("Direct Lake: --database fehlt (ID im Sql.Database, siehe fab get \"<ws>.Workspace/<lh>.Lakehouse\" -q properties.sqlEndpointProperties)."); }
                if (/^https?:/i.test(endpoint)) { throw new UsageError("Direct Lake über SQL: --endpoint ist der Host des SQL-Endpunkts, keine URL."); }
                wanted = { fn: call.fn, host: endpoint, id: database };
            } else {
                const url = /^https:\/\//i.test(endpoint) ? endpoint.replace(/\/+$/, "")
                    : workspaceId && database ? `https://onelake.dfs.fabric.microsoft.com/${workspaceId}/${database}` : null;
                if (!url) { throw new UsageError("Direct Lake auf OneLake (AzureStorage.DataLake): --endpoint als OneLake-URL https://onelake.dfs.fabric.microsoft.com/<Workspace-ID>/<Lakehouse-ID> angeben."); }
                wanted = { fn: call.fn, url };
            }
        } else if (to === "real" && state?.original) {
            wanted = valuesOfText(state.original);
            if (!wanted) { throw new Error(`Gesicherte Verbindung im Zustand ist unlesbar (${loaded.file ?? STATE_FILE}): --endpoint und --database angeben.`); }
        } else if (to === "real") {
            throw new UsageError(`Direct Lake: --endpoint fehlt (${call.fn === "AzureStorage.DataLake" ? "OneLake-URL" : "SQL-Endpunkt"} des echten Lakehouse${loaded.missing ? "; der gesicherte Zustand fehlt" : ", keine gesicherte Verbindung"}).`);
        } else {
            throw new UsageError(`Direct Lake: --endpoint fehlt (${call.fn === "AzureStorage.DataLake" ? "OneLake-URL" : "SQL-Endpunkt"} des Sandbox-Lakehouse).`);
        }
        if (wanted.fn !== call.fn) { throw new Error(`Gesicherte Verbindung (${wanted.fn}) passt nicht zum Modell (${call.fn}). --endpoint angeben.`); }
        const show = v => (v.fn === "Sql.Database" ? `${mask(v.host)}, ${mask(v.id)}` : mask(v.url));

        if (to === "real") {
            // nie eine Sandbox oder einen Platzhalter für echt erklären
            if (placeholderIn(wanted)) {
                throw new Error(`swap --to real ergäbe einen Platzhalter (${show(wanted)}): das ist keine echte Verbindung. Echte Werte mit --endpoint und --database angeben.`);
            }
            const sandboxConn = state?.sandbox ?? (marked ? current : null);
            if (sameConn(wanted, sandboxConn)) {
                throw new Error(`Die Verbindung für real (${show(wanted)}) ist die Sandbox-Verbindung: das Modell bliebe auf synthetischen Daten. Echte Werte mit --endpoint und --database angeben.`);
            }
        } else {
            const orig = state?.original ? valuesOfText(state.original) : (!marked ? current : null);
            if (sameConn(wanted, orig)) {
                throw new Error(`Der Sandbox-Endpunkt (${show(wanted)}) ist die echte Verbindung des Modells. Abbruch: Sandbox-Lakehouse angeben.`);
            }
        }
        const nextCall = endpoint ? callWith(text, call, wanted) : state.original;
        const nextText = splice(text, call, nextCall);
        if (nextText !== text) {
            writes.set(rel, nextText);
            notes.push(to === "real" && !endpoint ? `Ursprüngliche Verbindung wiederhergestellt (Zustand ${mask(loaded.key ?? "")}).` : `${call.fn}: ${show(current)} → ${show(wanted)}`);
        }
        if (to === "sandbox" && !noState) {
            // Original nur beim ersten Wechsel sichern, und nur, wenn das Modell vorher echt war
            let original = state?.original;
            if (!original && !marked) {
                if (placeholderIn(current)) { notes.push("Ursprüngliche Verbindung ist ein Platzhalter: swap --to real braucht später --endpoint und --database."); }
                else { original = currentText; }
            } else if (!original && marked) { notes.push("Modell war schon als Sandbox gekennzeichnet: keine ursprüngliche Verbindung gesichert; swap --to real braucht --endpoint und --database."); }
            next = { version: STATE_VERSION, target: "sandbox", mode, model: dir, ...(original ? { original } : {}),
                sandbox: wanted.fn === "Sql.Database" ? { fn: wanted.fn, host: wanted.host, id: wanted.id } : { fn: wanted.fn, url: wanted.url } };
        }
    } else if (to === "sandbox") {
        // Import → CSV
        const backups = [...(state?.partitions ?? [])];
        const exprRel = "definition/expressions.tmdl";
        const exprText = read(exprRel);
        const hasParam = exprText != null && new RegExp(`^expression ${FOLDER_PARAM}\\s*=`, "m").test(exprText);
        if (!folder && !hasParam) { throw new UsageError(`Import: --folder fehlt (Ordner mit tables/*.csv, Ausgabe von dwg sandbox generate).`); }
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
        // Parameter SandboxFolder (Power BI braucht einen absoluten Pfad; File.Contents kennt keine relativen)
        const tag = uuid5(`${modelName}/${FOLDER_PARAM}`);
        const value = folder != null ? String(folder).replace(/[\\/]+$/, "") : null;
        let expressions = state?.expressions;
        if (!hasParam) {
            const block = folderExpression(value, tag);
            const base = exprText ?? "";
            writes.set(exprRel, base ? `${base}${/\n$/.test(base) ? "" : "\n"}\n${block}` : block);
            if (!state || !("expressions" in state)) { expressions = exprText; }
        } else if (value != null) {
            const rx = new RegExp(`^(expression ${FOLDER_PARAM}\\s*=\\s*)"(?:[^"]|"")*"`, "m");
            const nextExpr = exprText.replace(rx, (m, head) => `${head}${mStr(value)}`);
            if (nextExpr !== exprText) { writes.set(exprRel, nextExpr); }
        }
        if (value != null && writes.has(exprRel) && isUserPath(value)) {
            notes.push(`${FOLDER_PARAM} enthält einen lokalen Pfad mit Benutzerordner. Nur im Sandbox-Stand; swap --to real entfernt den Parameter. So nicht einchecken.`);
        }
        if (!noState) { next = { version: STATE_VERSION, target: "sandbox", mode, model: dir, ...(expressions !== undefined ? { expressions } : {}), partitions: backups }; }
        if (!backups.length) { notes.push("Keine Originalpartitionen gesichert (Modell liest schon aus CSV): swap --to real kann keine echte Verbindung herstellen."); }
    } else {
        // Import → zurück
        if (!state?.partitions?.length) {
            if (csvNow) {
                throw new Error(`Import: ${loaded.missing ? "Zustand zur Markierung fehlt" : "kein gesicherter Zustand"}, die Originalpartitionen sind nicht gesichert. Echte Partitionen selbst einsetzen (Power BI Desktop) oder aus Git holen.`);
            }
        } else {
            const parts = state.partitions ?? [];
            const missing = files.filter(f => f.table !== SANDBOX_TABLE && partitionBlocks(linesOf(f.text)).some(isCsvBlock) && !parts.some(p => p.table === f.table));
            if (missing.length) { throw new Error(`Import: für ${missing.map(f => `'${f.table}'`).join(", ")} ist keine Originalpartition gesichert. Nichts getauscht.`); }
            for (const p of parts) {
                const f = files.find(x => x.table === p.table) ?? files.find(x => x.file === p.file);
                if (!f) { notes.push(`'${p.table}' gibt es nicht mehr: Originalpartition nicht zurückgeschrieben.`); continue; }
                const lines = linesOf(f.text);
                const csv = partitionBlocks(lines).filter(isCsvBlock);
                if (!csv.length) { notes.push(`'${p.table}' liest nicht aus CSV: unverändert.`); continue; }
                const region = dataRegion(lines, csv);
                if (!region) { throw new Error(`Import: '${p.table}': CSV-Partition nicht eindeutig. Nichts getauscht.`); }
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
        if (loaded.marker) { writes.set(STATE_FILE, null); }
    }

    // Import → real: danach darf keine CSV-Partition mehr übrig sein, sonst bleibt alles, wie es ist
    if (to === "real" && mode === "import") {
        const rest = files.filter(f => f.table !== SANDBOX_TABLE && partitionBlocks(linesOf(writes.has(f.file) ? writes.get(f.file) ?? "" : f.text)).some(isCsvBlock));
        if (rest.length) { throw new Error(`Import: ${rest.map(f => `'${f.table}'`).join(", ")} läse weiter aus CSV. Nichts getauscht.`); }
    }

    // Reihenfolge: Zustand vor dem Modell sichern; beim Rücktausch Zustand erst nach dem Modell löschen
    let stateFile = loaded.file;
    if (to === "sandbox" && next) {
        const key = loaded.key ?? stateKey(dir);
        stateFile = stateFileOf(key);
        writeState(stateFile, next);
        const markerText = `${JSON.stringify({ version: STATE_VERSION, target: "sandbox", mode, state: key }, null, 2)}\n`;
        if (read(STATE_FILE) !== markerText) { writes.set(STATE_FILE, markerText); }
    }
    for (const [rel, text] of writes) {
        const p = path.join(dir, ...rel.split("/"));
        if (text == null) { fs.rmSync(p, { force: true }); }
        else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
        changed.push(rel);
    }
    if (to === "real" && !noState) {
        if (loaded.file) { fs.rmSync(loaded.file, { force: true }); }
        const own = stateFileOf(stateKey(dir));
        if (own !== loaded.file && fs.existsSync(own)) { fs.rmSync(own, { force: true }); }
        stateFile = null;
    }
    if (to === "sandbox" && next && (next.original || next.partitions?.length)) { notes.push(`Echte Verbindung gesichert außerhalb des Repos (${stateDir() === path.join(os.homedir(), ".dwg", "sandbox") ? "~/.dwg/sandbox" : "DWG_STATE_DIR"}); im Modellordner nur ${STATE_FILE} ohne Verbindung.`); }
    if (changed.length) { notes.push(`Modell zeigt jetzt auf ${to === "sandbox" ? "die Sandbox" : "die echte Quelle"}: im Dienst neu laden (Refresh), in Power BI Desktop vorher schließen oder „Apply external changes“.`); }
    else { notes.push(`Schon auf ${to}: nichts geändert.`); }
    const out = { changed, notes, mode, already: !changed.length, stateFile };
    if (to === "sandbox") {
        const v = verifySandboxCopy(dir);
        out.verify = { ok: v.ok, problems: v.problems };
        for (const p of v.problems) { notes.push(`Achtung, liest nicht nur aus der Sandbox: ${p}`); }
    }
    return out;
}

/** Pfad mit Benutzerordner (C:\Users\…, /Users/…, /home/…) */
function isUserPath(p) {
    const v = String(p);
    const home = os.homedir();
    return (home && v.toLowerCase().startsWith(home.toLowerCase())) || /^[A-Za-z]:[\\/]+(Users|Benutzer)[\\/]/i.test(v) || /^\/(Users|home)\//.test(v);
}

/** Stand der Sandbox-Kennzeichnung (für up, status, doctor) */
export function sandboxState(modelDir) {
    const dir = path.resolve(modelDir);
    let loaded = { marker: null, state: null, legacy: false, missing: false, file: null };
    try { loaded = loadState(dir); } catch { /* kaputt: wie ohne */ }
    const tables = path.join(dir, "definition", "tables");
    const marked = fs.existsSync(tables) && tableFiles(dir).some(x => x.table === SANDBOX_TABLE);
    return {
        target: loaded.marker?.target ?? loaded.state?.target ?? (marked ? "sandbox" : "real"),
        marked,
        mode: loaded.marker?.mode ?? loaded.state?.mode ?? (fs.existsSync(tables) ? modeOf(tableFiles(dir)) : null),
        marker: !!loaded.marker,
        state: loaded.legacy ? "alt" : loaded.missing ? "fehlt" : loaded.state ? "extern" : null,
    };
}

/**
 * Liest das Modell nur aus der Sandbox? Positive Prüfung: genau eine Verbindung (Sql.Database oder AzureStorage.DataLake
 * mit Textwerten), jede Datenpartition ist entity auf diesen Ausdruck, CSV aus SandboxFolder oder calculated, sonst
 * keine Quelle in expressions.tmdl oder Partitionen.
 * @param {string} modelDir
 * @param {object} [o]
 * @param {{host?: string, id?: string, url?: string}} [o.expect]  erwartete Sandbox-Verbindung
 * @returns {{ ok: boolean, sandbox: boolean, marked: boolean, marker: boolean, mode: string|null, placeholder: boolean,
 *   connection: {fn, expression, args: string[]}|null, roles: number, members: number, problems: string[], notes: string[] }}
 */
export function verifySandboxCopy(modelDir, { expect } = {}) {
    const dir = path.resolve(modelDir);
    if (!fs.existsSync(path.join(dir, "definition", "tables"))) { throw new UsageError(`Kein TMDL-Modell unter ${modelDir} (definition/tables fehlt).`); }
    const problems = [], notes = [];
    const exprFile = path.join(dir, "definition", "expressions.tmdl");
    const exprText = fs.existsSync(exprFile) ? fs.readFileSync(exprFile, "utf8") : "";
    const conn = connectionOf(exprText);
    const files = tableFiles(dir);
    const marker = fs.existsSync(path.join(dir, STATE_FILE));
    const sbTable = files.some(f => f.table === SANDBOX_TABLE);
    let source = null, placeholder = false;

    if (conn.swappable.length > 1) { problems.push(`expressions.tmdl: ${conn.swappable.length} Verbindungen (${conn.swappable.map(c => c.fn).join(", ")}); erlaubt ist eine.`); }
    else if (conn.swappable.length === 1) {
        source = conn.swappable[0];
        try { swapTarget({ swappable: [source], calls: [source] }); } catch (e) { problems.push(e.message); }
        const v = valuesOf(source);
        placeholder = placeholderIn(v);
        if (expect && !sameConn(v, { fn: source.fn, ...expect })) { problems.push(`${source.fn} zeigt nicht auf die Sandbox (${source.fn === "Sql.Database" ? `${mask(v.host)}, ${mask(v.id)}` : mask(v.url)}).`); }
    }
    for (const c of conn.calls) {
        if (c === source || isCsvFile(c)) { continue; }
        if (SWAP_FNS.has(c.fn) && conn.swappable.length > 1) { continue; }
        problems.push(`expressions.tmdl: ${c.expression ? `Ausdruck „${c.expression}“` : "Ausdruck"} liest aus ${c.fn}.`);
    }
    if (fs.existsSync(path.join(dir, "definition", "dataSources.tmdl"))) { problems.push("definition/dataSources.tmdl: Datenquellen (Legacy) im Modell."); }

    let csvParts = 0, entityParts = 0;
    for (const f of files) {
        if (!f.node) { continue; }
        for (const p of f.node.children.filter(c => c.type === "partition")) {
            const kind = String(p.value ?? "").trim().split(/\s/)[0];
            const where = `'${f.table}'${p.name && p.name !== f.table ? ` (Partition ${p.name})` : ""}`;
            if (kind === "calculated" || kind === "calculationGroup") { continue; }
            if (kind === "entity") {
                entityParts++;
                const es = p.props.expressionSource ? unquote(String(p.props.expressionSource).trim()) : null;
                if (!source) { problems.push(`${where}: Direct-Lake-Partition ohne tauschbare Verbindung.`); }
                else if (es !== source.expression) { problems.push(`${where}: liest aus Ausdruck „${es ?? "?"}“, nicht aus „${source.expression}“.`); }
                continue;
            }
            if (kind === "m") {
                const m = String(p.props.source ?? "");
                const calls = sourceCalls(m);
                if (m.includes(`${FOLDER_PARAM} &`) && calls.every(isCsvFile)) { csvParts++; continue; }
                const fns = [...new Set(calls.filter(c => !isCsvFile(c)).map(c => c.fn))];
                problems.push(`${where}: Import-Partition (M) ${fns.length ? `liest aus ${fns.join(", ")}` : "mit eigener Abfrage"}.`);
                continue;
            }
            problems.push(`${where}: Partition der Art ${kind || "?"} liest aus eigener Quelle.`);
        }
    }
    if (!entityParts && !csvParts) { problems.push("Keine Datenpartition aus der Sandbox (weder entity noch CSV aus SandboxFolder)."); }
    if (csvParts && !conn.params.has(FOLDER_PARAM)) { problems.push(`CSV-Partitionen ohne Parameter ${FOLDER_PARAM} in expressions.tmdl.`); }

    // Rollen: Mitglieder sind echte Identitäten
    const rolesDir = path.join(dir, "definition", "roles");
    let roles = 0, members = 0;
    if (fs.existsSync(rolesDir)) {
        for (const f of fs.readdirSync(rolesDir).filter(x => x.endsWith(".tmdl"))) {
            roles++;
            members += (fs.readFileSync(path.join(rolesDir, f), "utf8").match(/^\tmember\s/gm) ?? []).length;
        }
        if (roles) { notes.push(`${roles} Rollen${members ? ` mit ${members} Mitgliedern` : ""} im Modell (definition/roles).`); }
    }
    const sandbox = marker || sbTable || csvParts > 0 || conn.params.has(FOLDER_PARAM);
    return { ok: !problems.length, sandbox, marked: marker || sbTable, marker, mode: entityParts ? "directlake" : csvParts ? "import" : null, placeholder,
        connection: source ? { fn: source.fn, expression: source.expression, args: source.args.map(showArg) } : null, roles, members, problems, notes };
}

export const _test = { partitionBlocks, linesOf, withRef, withoutFolderExpression, maskM, argsAt, loadState };
