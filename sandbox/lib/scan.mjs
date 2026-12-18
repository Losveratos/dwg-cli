// dwg sandbox scan: was Metadaten verraten könnten, bevor sie einer KI oder einem Repo gezeigt werden. Prüft
// schema.json (Namen, Pflichtwerte) und, mit --model, alle Dateien im Modellordner: Literale in DAX (Measures,
// Berechnungselemente, berechnete Spalten und Tabellen, Funktionen, Format- und Detailzeilen-Ausdrücke), M (alle
// Konnektoren, Parameter, Filter, Native Queries), Beschreibungen, Annotations (auch mehrzeilig), Ordner- und
// Hierarchienamen, RLS-Rollen, cultures (Übersetzungen, linguisticMetadata), diagramLayout.json, .platform, sonstige
// Textdateien, Datenkopien auf Platte (.pbi/cache.abf, *.pbix daneben). Mit --report auch ein PBIR-Bericht
// (Filterwerte, Bookmarks, Texte in visual.json/page.json).
//
// Logik für Literale: jedes String-Literal aus DAX, M, Berichtsfiltern und requiredValues ist gelb („n Werte in
// 'T'[C], bitte freigeben“), außer es steht auf einer Erlaubt-Liste: Szenario-Codes, Wahrheitswerte, kurze Zahlen,
// Formatmuster, Namen des Modells, scan.allowValues und die Freigabe (scan.approved). Was der Scan nicht kennt, sieht
// er nicht: grün heißt „nach diesen Regeln keine Befunde“, nicht „verrät nichts“.
//
// Ampel wie dwg model check: rot (verrät etwas, vor dem Teilen entfernen), gelb (prüfen, freigeben), Hinweis (info).
// Gefundene Werte erscheinen nur gekürzt (erste 3 Zeichen + …), damit der Bericht selbst nichts verrät.
import fs from "node:fs";
import path from "node:path";
import { parseTmdl, readModelTree } from "../../model/lib/read.mjs";
import { analyzeDax, tokenizeDax, readSchemaFromTmdl } from "./schema.mjs";
import { UsageError } from "./errors.mjs";

export const LEVELS = ["red", "yellow", "info"];
const RANK = { red: 0, yellow: 1, info: 2 };

/** gekürzter Wert: erste 3 Zeichen + … */
export const short = v => {
    const s = String(v ?? "").trim();
    return s.length <= 3 ? `${s}…` : `${[...s].slice(0, 3).join("")}…`;
};
const lower = s => String(s ?? "").toLowerCase();

// ---- Muster

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_ONE = new RegExp(EMAIL.source);
const SAFE_MAIL = /@(?:[a-z0-9-]+\.)*example\.(?:com|org|net)$/i;
const URL_RX = /\bhttps?:\/\/[^\s"'<>)\]]+/gi;
const GUID_RX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const GUID_ONE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NULL_GUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const UNC = /\\\\[A-Za-z0-9._$-]+\\[^\s"]*/g;
const LOCAL_PATH = /(?:\b[A-Za-z]:\\[^\s"]*|(?:^|[\s"'(])\/(?:Users|home|mnt|var|srv|data)\/[^\s"']+)/g;
const SERVER_DOMAIN = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:database\.windows\.net|database\.azure\.com|datawarehouse\.fabric\.microsoft\.com|pbidedicated\.windows\.net|sql\.azuresynapse\.net|snowflakecomputing\.com|azuredatabricks\.net|dfs\.core\.windows\.net|blob\.core\.windows\.net|sharepoint\.com|analysis\.windows\.net|asazure\.windows\.net|documents\.azure\.com|redshift\.amazonaws\.com|rds\.amazonaws\.com|kusto\.windows\.net|dynamics\.com|crm\d*\.dynamics\.com|salesforce\.com|force\.com|cloud\.databricks\.com|gcp\.databricks\.com)\b/gi;
const isServerHost = h => new RegExp(SERVER_DOMAIN.source, "i").test(h);
const CONN_SERVER = /\b(?:Server|Data Source|Host|Address|Hostname)\s*=\s*([^;"]+)/gi;
const CONN_DB = /\b(?:Database|Initial Catalog)\s*=\s*([^;"\]]+)/gi;
const CONN_DSN = /\bDSN\s*=\s*([^;"]+)/gi;

const COMPANY = /[A-ZÄÖÜ0-9][\p{L}\p{N}&.'-]*\s+(?:[\p{L}&.'-]+\s+)*?(?:GmbH|AG|KG|KGaA|OHG|UG|mbH|SE|Inc\.?|Ltd\.?|LLC|Corp\.?|PLC|S\.A\.|B\.V\.|N\.V\.|e\.\s?V\.)(?=$|[\s,.;:)&])/u;
const FIRST_NAMES = ["Anna", "Andreas", "Alexander", "Christian", "Christina", "Claudia", "Daniel", "David", "Elena", "Emma", "Felix", "Florian",
    "Hans", "Heinz", "Helga", "Johannes", "Jonas", "Julia", "Jürgen", "Karin", "Katharina", "Klaus", "Laura", "Lena", "Lukas", "Maria", "Markus",
    "Martin", "Matthias", "Michael", "Monika", "Nicole", "Paul", "Peter", "Petra", "Sabine", "Sandra", "Sarah", "Sebastian", "Stefan", "Stephan",
    "Susanne", "Thomas", "Tobias", "Ursula", "Uwe", "Werner", "Wolfgang", "John", "James", "Robert", "Mary", "Jennifer", "Linda", "Elizabeth",
    "William", "Richard", "Joseph", "Charles", "Jessica", "Emily", "Olivia", "Sophia", "Liam", "Noah"];
const PERSON = new RegExp(`(?:^|[^\\p{L}])(?:${FIRST_NAMES.join("|")})\\s+(?:[A-ZÄÖÜ]\\.\\s*)?[A-ZÄÖÜ][a-zäöüß]+(?:-[A-ZÄÖÜ][a-zäöüß]+)?(?![\\p{L}])`, "u");
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?\b/;
const CUSTOMER_NO = /^(?:[A-Z]{1,4}[-_ ]?\d{4,}|\d{5,})$/;

const placeholder = s => /<[^<>]*>|\{\{[^{}]*\}\}|^\s*$|^localhost$/i.test(s);

// ---- Erlaubt-Liste für Literale

const SCENARIO_WORDS = new Set(["ac", "py", "pl", "fc", "bu", "fy", "cy", "act", "bud", "plan", "fcst", "ist", "vj", "vorjahr", "forecast", "budget",
    "actual", "actuals", "prior year", "previous year", "target", "ziel", "soll", "hochrechnung", "prognose", "ist-wert", "planwert"]);
const BOOL_WORDS = new Set(["true", "false", "wahr", "falsch", "ja", "nein", "yes", "no"]);
const DATE_FORMAT = /^(?:[dmyhsfDMYHSF]{1,4}|ddd|dddd|mmm|mmmm|MMM|MMMM|tt|AM\/PM|[\s.,:/\-'"%#0\\])+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/;
/** M: Werte in Optionen und Navigation, die nichts verraten */
const M_WORDS = new Set(["dbo", "table", "view", "sheet", "definedname", "function", "data", "name", "kind", "item", "schema", "csv", "text",
    "number", "date", "datetime", "logical", "any", "record", "list", "binary", "en-us", "de-de"]);

/**
 * Literal, das ohne Freigabe nichts verrät: Szenario-Code, Wahrheitswert, kurze Zahl, Formatmuster, Datum, ohne
 * Buchstaben und ohne lange Ziffernfolge, Kulturcode (de-DE).
 */
export function builtinAllowed(v) {
    const s = String(v ?? "").trim();
    if ([...s].length <= 1) { return true; }
    const l = s.toLowerCase();
    if (SCENARIO_WORDS.has(l) || BOOL_WORDS.has(l)) { return true; }
    if (/^[+-]?\d{1,4}(?:[.,]\d{1,4})?$/.test(s)) { return true; }
    if (!/\p{L}/u.test(s) && !/\d{5,}/.test(s)) { return true; }
    if (DATE_FORMAT.test(s) || ISO_DATE.test(s)) { return true; }
    if (/^[a-z]{2}-[A-Z]{2}$/.test(s)) { return true; }
    return false;
}

/**
 * Freigabe (scan.approved) in eine Form bringen. Erlaubt: Liste von Werten (gilt überall) oder Objekt
 * { values: { "'T'[C]": [...], "*": [...] } } bzw. dasselbe ohne values.
 * @returns {{ global: Set<string>, cols: Map<string, Set<string>> }}  Spalten-Schlüssel klein: "t\u0000c"
 */
export function normalizeApproved(raw) {
    const out = { global: new Set(), cols: new Map() };
    const addList = (key, list, where) => {
        if (!Array.isArray(list)) { throw new UsageError(`Freigabe ${where}: Liste von Werten erwartet.`); }
        const vals = list.map(String);
        if (key === "*") { for (const v of vals) { out.global.add(v); } return; }
        const m = /^'?(.*?)'?\[(.+)\]$/.exec(String(key).trim());
        if (!m) { throw new UsageError(`Freigabe: Schlüssel „${key}“ hat nicht die Form 'Tabelle'[Spalte] oder *.`); }
        const k = `${lower(m[1].replace(/''/g, "'"))}\u0000${lower(m[2])}`;
        if (!out.cols.has(k)) { out.cols.set(k, new Set()); }
        for (const v of vals) { out.cols.get(k).add(v); }
    };
    const one = (x, where) => {
        if (x == null) { return; }
        if (Array.isArray(x)) { addList("*", x, where); return; }
        if (typeof x !== "object") { throw new UsageError(`Freigabe ${where}: Liste oder Objekt erwartet.`); }
        const map = x.values ?? x;
        if (Array.isArray(map)) { addList("*", map, where); return; }
        for (const [k, v] of Object.entries(map)) { if (!["approvedVersion", "hinweis", "note"].includes(k)) { addList(k, v, where); } }
    };
    for (const [i, x] of (Array.isArray(raw) && raw.some(e => e && typeof e === "object") ? raw : [raw]).entries()) { one(x, `#${i + 1}`); }
    return out;
}

/** Freigabedatei lesen (JSON); Fehler → UsageError */
export function readApproved(file) {
    if (!fs.existsSync(file)) { throw new UsageError(`Freigabe ${file} nicht gefunden (scan.approved).`); }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new UsageError(`Freigabe ${file}: kein gültiges JSON (${e.message}).`); }
}

/**
 * Inhalt einer Freigabedatei aus einem Scan: alle noch nicht freigegebenen Literale, je Spalte (sonst "*"), dazu was
 * in existing schon steht. Der Mensch liest die Datei, streicht, was nicht geteilt werden darf, und trägt sie als
 * scan.approved ein.
 */
export function approvalFile(r, existing = null) {
    const values = {};
    const put = (k, vs) => { values[k] = [...new Set([...(values[k] ?? []), ...vs])].sort((a, b) => a.localeCompare(b)); };
    const ex = existing?.values ?? (existing && !Array.isArray(existing) ? existing : null);
    if (Array.isArray(existing)) { put("*", existing.map(String)); }
    if (ex && typeof ex === "object" && !Array.isArray(ex)) { for (const [k, v] of Object.entries(ex)) { if (Array.isArray(v)) { put(k, v.map(String)); } } }
    for (const u of r.unapproved ?? []) { put(u.key, u.values); }
    return {
        approvedVersion: 1,
        hinweis: "Freigabe für dwg sandbox scan: nur Werte stehen lassen, die mit dem Modell geteilt werden dürfen (KI, Repo). Eintragen als scan.approved.",
        values: Object.fromEntries(Object.keys(values).sort((a, b) => (a === "*" ? 1 : b === "*" ? -1 : a.localeCompare(b))).map(k => [k, values[k]])),
    };
}

// ---- M

/** M in Tokens: Strings ("" maskiert), #"Bezeichner", Namen (mit Punkt), Zahlen, Operatoren; Kommentare fallen weg */
export function mTokens(text) {
    const s = String(text ?? ""), out = [];
    let i = 0;
    while (i < s.length) {
        const c = s[i], d = s[i + 1];
        if (/\s/.test(c)) { i++; continue; }
        if (c === "/" && d === "/") { const j = s.indexOf("\n", i); i = j < 0 ? s.length : j; continue; }
        if (c === "/" && d === "*") { const j = s.indexOf("*/", i + 2); i = j < 0 ? s.length : j + 2; continue; }
        if (c === '"' || (c === "#" && d === '"')) {
            const ident = c === "#";
            let j = i + (ident ? 2 : 1), v = "";
            for (; j < s.length; j++) {
                if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j++; continue; } break; }
                v += s[j];
            }
            out.push({ t: ident ? "qid" : "str", v, start: i, end: j + 1 });
            i = j + 1;
            continue;
        }
        const id = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*/u.exec(s.slice(i, i + 200));
        if (id) { out.push({ t: "id", v: id[0], start: i, end: i + id[0].length }); i += id[0].length; continue; }
        const num = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
        if (num) { out.push({ t: "num", v: num[0], start: i, end: i + num[0].length }); i += num[0].length; continue; }
        const two = s.slice(i, i + 2);
        if (["=>", "<>", "<=", ">=", "..", "??"].includes(two)) { out.push({ t: "op", v: two, start: i, end: i + 2 }); i += 2; continue; }
        out.push({ t: "op", v: c, start: i, end: i + 1 });
        i++;
    }
    return out;
}

/** String-Literale in M ("" maskiert), ohne Bezeichner #"…" und ohne Kommentare */
export function mStrings(text) { return mTokens(text).filter(t => t.t === "str").map(t => t.v); }

/**
 * Konnektoren in M: Rolle je Argument. server/database/account/domain/mailbox → rot, url → Server-Domain rot sonst
 * gelb, path → Netzwerk- und Benutzerpfad rot sonst gelb, connection → Verbindungszeichenfolge, query → Native
 * Query, id → gelb, skip → nichts.
 */
const CONNECTORS = {
    "Sql.Database": ["server", "database"], "Sql.Databases": ["server"],
    "Oracle.Database": ["server"], "PostgreSQL.Database": ["server", "database"], "MySQL.Database": ["server", "database"],
    "Teradata.Database": ["server"], "DB2.Database": ["server", "database"], "Informix.Database": ["server", "database"],
    "Sybase.Database": ["server", "database"], "SapHana.Database": ["server"], "Vertica.Database": ["server", "database"],
    "SapBusinessWarehouse.Cubes": ["server", "skip", "skip"], "SapBusinessWarehouseExecutionMode.Cubes": ["server", "skip", "skip"],
    "AnalysisServices.Database": ["server", "database"], "AnalysisServices.Databases": ["server"],
    "AzureDataExplorer.Contents": ["server", "database"], "AzureDataExplorer.Databases": ["server"], "Kusto.Contents": ["server", "database"],
    "Snowflake.Databases": ["server", "database"], "Databricks.Catalogs": ["server", "id"], "Databricks.Query": ["server", "id"],
    "DatabricksMultiCloud.Catalogs": ["server", "id"], "DatabricksMultiCloud.Query": ["server", "id"],
    "AmazonRedshift.Database": ["server", "database"], "GoogleBigQuery.Database": [], "Impala.Database": ["server"], "Exasol.Database": ["server"],
    "Odbc.DataSource": ["connection"], "Odbc.Query": ["connection", "query"], "OleDb.DataSource": ["connection"], "OleDb.Query": ["connection", "query"],
    "AdoDotNet.DataSource": ["skip", "connection"], "AdoDotNet.Query": ["skip", "connection", "query"],
    "OData.Feed": ["url"], "Web.Contents": ["url"], "Web.Page": ["url"], "Web.BrowserContents": ["url"],
    "SharePoint.Files": ["url"], "SharePoint.Contents": ["url"], "SharePoint.Tables": ["url"],
    "AzureStorage.DataLake": ["url"], "AzureStorage.DataLakeContents": ["url"], "AzureStorage.Blobs": ["account"], "AzureStorage.BlobContents": ["url"],
    "AzureStorage.Tables": ["account"], "File.Contents": ["path"], "Folder.Files": ["path"], "Folder.Contents": ["path"],
    "Exchange.Contents": ["mailbox"], "ActiveDirectory.Domains": ["domain"], "Salesforce.Data": ["url"], "Salesforce.Reports": ["url"],
    "CommonDataService.Database": ["url"], "Dataverse.Contents": ["url"], "Dynamics365BusinessCentral.ApiContentsWithOptions": ["id", "id"],
    "Value.NativeQuery": ["skip", "query"],
};
/** Quellfunktionen ohne Eintrag oben: erstes Argument Server, zweites Datenbank */
const GENERIC_SOURCE = /\.(Database|Databases|DataSource|Catalogs|Warehouses|Cubes)$/;
const SQL_TEXT = /^\s*(?:select|with|exec|execute)\s/i;

// ---- Befunde

const FIX = {
    server: "Servernamen durch Platzhalter ersetzen (<sql-endpoint>), Verbindung erst beim Tausch setzen (dwg sandbox swap).",
    url: "URL entfernen oder auf einen Parameter legen, der nicht ins Repo geht.",
    path: "Pfad auf einen Parameter legen (z. B. SandboxFolder) und im Repo nur einen Platzhalter führen.",
    guid: "ID durch Null-GUID oder Platzhalter ersetzen; die echte ID nur beim Tausch eintragen.",
    database: "Datenbanknamen durch Platzhalter ersetzen; den echten Namen erst beim Tausch setzen.",
    email: "E-Mail-Adresse entfernen; in Beispielen nur example.com/example.org.",
    literal: "Wert durch eine Eigenschaft ersetzen (Spalte, Kennzeichen) statt Namen im DAX, oder vor dem Teilen anonymisieren.",
    values: "Werte prüfen; was geteilt werden darf, freigeben (dwg sandbox scan --write-approval <datei>, dann scan.approved).",
    native: "Native Query verrät Quelltabellen und Filter: in eine Sicht der Quelle verlegen oder freigeben.",
    description: "Beschreibungen gehen nicht in schema.json, aber mit dem Modell ins Repo: vor dem Teilen lesen.",
    pii: "In der Sandbox nur synthetisch erzeugen (Rolle email, phone, name) oder per neverGenerateFrom sperren; echte Werte nie in Sandbox, Repo oder KI-Kontext.",
    rls: "Rollen und Mitglieder nicht in die Sandbox übernehmen; RLS erst im echten Workspace pflegen.",
    name: "Namen neutral wählen (Eigenschaft statt Wert, z. B. 'Umsatz Top-Kunde' statt Firmenname).",
    data: "Datei mit echten Daten nicht neben dem Modell liegen lassen (cache.abf, *.pbix): löschen oder außerhalb von Repo und KI-Kontext ablegen.",
    state: "Lokale Sicherung der echten Verbindung: nicht teilen, gehört in .gitignore.",
};

/**
 * @param {object} o
 * @param {object} [o.schema]       schema.json-Objekt (fehlt es, wird es aus modelDir gelesen)
 * @param {string} [o.modelDir]     *.SemanticModel; ohne nur schema.json
 * @param {string} [o.reportDir]    *.Report (PBIR), optional
 * @param {*} [o.approved]          Freigabe (Liste, Objekt oder schon normalisiert, siehe normalizeApproved)
 * @param {string[]} [o.allowValues] weitere erlaubte Werte (scan.allowValues)
 * @param {{table, column}[]} [o.never] gesperrte Spalten (neverGenerateFrom, aufgelöst): PII-Spalten nur Hinweis
 * @returns {{ name, tables, measures, findings: {level, code, where, text, fix}[], counts: {red, yellow, info, total}, literals }}
 *   unapproved (nicht aufzählbar, nicht im JSON): [{ key, values }] für approvalFile
 */
export function scanMetadata({ schema = null, modelDir = null, reportDir = null, approved = null, allowValues = [], never = [] } = {}) {
    if (!schema && !modelDir) { throw new UsageError("scan braucht --schema oder --model."); }
    const findings = [];
    const byKey = new Map();
    /** Befund; key fasst gleiche Werte am selben Ort zusammen (der schwerere gewinnt) */
    const add = (level, code, where, text, fix, key = null) => {
        const k = `${code}\u0000${where}\u0000${key ?? text}`;
        const old = byKey.get(k);
        if (old) { if (RANK[level] < RANK[old.level]) { Object.assign(old, { level, text, fix }); } return; }
        const f = { level, code, where, text, fix };
        byKey.set(k, f);
        findings.push(f);
    };
    const sch = schema ?? readSchemaFromTmdl(modelDir);
    const ctx = {
        add, sch, lits: new Map(), never: never ?? [],
        names: new Set(), find: resolver(sch),
    };
    for (const t of sch?.tables ?? []) {
        ctx.names.add(lower(t.name));
        for (const c of t.columns ?? []) { ctx.names.add(lower(c.name)); if (c.sourceColumn) { ctx.names.add(lower(c.sourceColumn)); } }
    }
    for (const m of sch?.measures ?? []) { ctx.names.add(lower(m.name)); }

    scanNames(sch, ctx);
    scanSchemaStrings(sch, add);
    for (const r of sch?.usage?.requiredValues ?? []) {
        for (const v of r.values ?? []) { addLit(ctx, v, { table: r.table, column: r.column, source: "schema.json" }); }
    }
    if (modelDir) { scanModel(modelDir, ctx); }
    if (reportDir) { scanReport(reportDir, ctx); }
    const unapproved = literalFindings(ctx, approved, allowValues);

    findings.sort((a, b) => RANK[a.level] - RANK[b.level]);
    const counts = { red: 0, yellow: 0, info: 0, total: findings.length };
    for (const f of findings) { counts[f.level]++; }
    const r = { name: sch?.source?.name ?? (modelDir ? path.basename(modelDir).replace(/\.SemanticModel$/i, "") : null),
        tables: sch?.tables?.length ?? 0, measures: sch?.measures?.length ?? 0, findings, counts,
        literals: { total: unapproved.total, approved: unapproved.approvedCount, allowed: unapproved.allowedCount, open: unapproved.list.reduce((a, u) => a + u.values.length, 0) } };
    Object.defineProperty(r, "unapproved", { value: unapproved.list, enumerable: false });
    return r;
}

/** Verweis 'T'[C] → kanonische Namen aus dem Schema (Groß-/Kleinschreibung egal) oder null */
function resolver(sch) {
    const tables = new Map((sch?.tables ?? []).map(t => [lower(t.name), t]));
    return (table, column) => {
        const t = tables.get(lower(table));
        const c = t?.columns?.find(x => lower(x.name) === lower(column)) ?? t?.columns?.find(x => lower(x.sourceColumn) === lower(column));
        return c ? { table: t.name, column: c.name } : null;
    };
}

/** Literal sammeln: an eine Spalte gebunden (table/column) oder an einen Ort (where) */
function addLit(ctx, value, { table = null, column = null, where = null, source }) {
    if (value == null) { return; }
    let key, display;
    if (table != null && column != null) {
        const hit = ctx.find(table, column) ?? { table, column };
        key = `col\u0000${lower(hit.table)}\u0000${lower(hit.column)}`;
        display = `'${safe(hit.table)}'[${safe(hit.column)}]`;
        ctx.lits.get(key) ?? ctx.lits.set(key, { display, approvalKey: `'${hit.table}'[${hit.column}]`, col: `${lower(hit.table)}\u0000${lower(hit.column)}`, values: new Map() });
    } else {
        key = `at\u0000${where}`;
        ctx.lits.get(key) ?? ctx.lits.set(key, { display: where, approvalKey: "*", col: null, values: new Map() });
    }
    const g = ctx.lits.get(key);
    const v = String(value);
    if (!g.values.has(v)) { g.values.set(v, new Set()); }
    g.values.get(v).add(source);
}

/** gesammelte Literale gegen Erlaubt-Liste und Freigabe → gelbe Befunde je Spalte bzw. Ort */
function literalFindings(ctx, approvedRaw, allowValues) {
    const ap = approvedRaw && approvedRaw.global instanceof Set ? approvedRaw : normalizeApproved(approvedRaw ?? []);
    const allow = new Set((allowValues ?? []).map(String));
    const list = [];
    let total = 0, approvedCount = 0, allowedCount = 0;
    for (const g of ctx.lits.values()) {
        const open = [], sources = new Set();
        for (const [v, src] of g.values) {
            total++;
            if (builtinAllowed(v) || ctx.names.has(lower(v)) || allow.has(v)) { allowedCount++; continue; }
            if (ap.global.has(v) || (g.col && ap.cols.get(g.col)?.has(v))) { approvedCount++; continue; }
            open.push(v);
            for (const s of src) { sources.add(s); }
        }
        if (!open.length) { continue; }
        list.push({ key: g.approvalKey, values: open });
        const n = open.length;
        ctx.add("yellow", "META_VALUES", g.display, `${n} ${n === 1 ? "Wert" : "Werte"}${g.col ? ` in ${g.display}` : ""}, bitte freigeben (aus ${[...sources].sort().join(", ")}: ${open.slice(0, 3).map(short).join(", ")}${n > 3 ? " …" : ""}).`, FIX.values);
    }
    if (approvedCount || allowedCount) {
        ctx.add("info", "META_APPROVED", "Literale", `${total} Literale: ${approvedCount} per Freigabe, ${allowedCount} per Erlaubt-Liste (Szenario-Codes, Wahrheitswerte, kurze Zahlen, Formate, Namen des Modells, scan.allowValues).`, null);
    }
    return { list, total, approvedCount, allowedCount };
}

/**
 * Text nach Mustern prüfen. mode "m": Verbindungen, Pfade, IDs; mode "dax": Literale als Werte; mode "text": freier
 * Text; mode "json": wie text, aber ohne IDs und ohne den ganzen Text als Wert.
 * @param {string} where  Ort für den Bericht
 */
function scanText(text, mode, where, add, { literals = null } = {}) {
    const s = String(text ?? "");
    for (const m of s.matchAll(EMAIL)) {
        if (!SAFE_MAIL.test(m[0])) { add("red", "META_EMAIL", where, `E-Mail-Adresse (${short(m[0])}).`, FIX.email, m[0]); }
    }
    for (const m of s.matchAll(URL_RX)) {
        const host = /^https?:\/\/([^/:?#]+)/i.exec(m[0])?.[1] ?? "";
        if (!host || placeholder(host) || /(^|\.)example\.(com|org|net)$/i.test(host)) { continue; }
        if (isServerHost(host)) { add("red", "META_SERVER", where, `Servername in URL (${short(host)}).`, FIX.server, host); }
        else { add("yellow", "META_URL", where, `URL (${short(m[0])}).`, FIX.url, m[0]); }
    }
    for (const m of s.matchAll(UNC)) { add("red", "META_SERVER", where, `Netzwerkpfad mit Servername (${short(m[0])}).`, FIX.server, m[0]); }
    for (const m of s.matchAll(LOCAL_PATH)) {
        const p = m[0].replace(/^[\s"'(]/, "");
        add(/\\Users\\|^\/(Users|home)\//i.test(p) ? "red" : "yellow", "META_PATH", where, `Dateipfad (${short(p)}).`, FIX.path, p);
    }
    for (const m of s.matchAll(SERVER_DOMAIN)) {
        const before = s[m.index - 1] ?? "";
        if (before === ">" || before === "<" || before === "/" || before === ".") { continue; }
        add("red", "META_SERVER", where, `Servername (${short(m[0])}).`, FIX.server, m[0]);
    }
    if (mode === "m" || mode === "text") {
        for (const m of s.matchAll(GUID_RX)) {
            if (!NULL_GUID.test(m[0])) { add(mode === "m" ? "yellow" : "info", "META_GUID", where, `ID (GUID ${short(m[0])}).`, FIX.guid, m[0]); }
        }
    }
    if (mode === "m") {
        // Verbindungszeichenfolgen nur in M-Strings ("Server=…;Database=…"), nicht in let-Schritten
        scanConnString(mStrings(s).join("\n"), where, add);
    }
    const values = literals ?? (mode === "text" ? [s] : []);
    for (const v of values) { scanValue(v, where, add, mode === "text"); }
}

/** Verbindungszeichenfolge: Server und Datenbank rot, DSN gelb */
function scanConnString(strs, where, add) {
    for (const m of strs.matchAll(CONN_SERVER)) {
        const v = m[1].trim();
        if (!placeholder(v)) { add("red", "META_SERVER", where, `Server in Verbindungszeichenfolge (${short(v)}).`, FIX.server, v); }
    }
    for (const m of strs.matchAll(CONN_DB)) {
        const v = m[1].trim();
        if (!placeholder(v) && !NULL_GUID.test(v)) { add("red", "META_DATABASE", where, `Datenbank in Verbindungszeichenfolge (${short(v)}).`, FIX.database, v); }
    }
    for (const m of strs.matchAll(CONN_DSN)) {
        const v = m[1].trim();
        if (!placeholder(v)) { add("yellow", "META_DATABASE", where, `ODBC-Datenquelle (DSN ${short(v)}).`, FIX.database, v); }
    }
}

/** ein Wert (Literal, Name, freier Text): Firmen-, Personennamen, IBAN, Kundennummern */
function scanValue(v, where, add, freeText = false, code = "META_LITERAL") {
    const s = String(v ?? "");
    if (!s.trim()) { return; }
    const fix = code === "META_LITERAL" ? FIX.literal : FIX.name;
    if (COMPANY.test(s)) { add("red", code, where, `Firmenname-Verdacht (${short(COMPANY.exec(s)[0])}).`, fix); }
    if (PERSON.test(s)) { add("yellow", code, where, `Personenname-Verdacht (${short(PERSON.exec(s)[0].replace(/^[^\p{L}]/u, ""))}).`, fix); }
    if (IBAN.test(s)) { add("red", code, where, `IBAN-Verdacht (${short(IBAN.exec(s)[0])}).`, FIX.literal); }
    if (!freeText && CUSTOMER_NO.test(s.trim()) && !/^(19|20)\d\d$/.test(s.trim())) {
        add("yellow", code, where, `Kundennummer-Verdacht (${short(s)}).`, fix);
    }
}

// ---- Namen und schema.json

const PII = [
    { re: /iban|bankverbindung|bankaccount/, label: "IBAN", level: "red" },
    { re: /kreditkarte|creditcard|cardnumber|kartennummer|kartennr/, tok: ["cvv", "cvc", "pan"], label: "Kreditkarte", level: "red" },
    { re: /passw|kennwort|secret/, tok: ["pwd", "pin"], label: "Passwort", level: "red" },
    { re: /sozialversicherung|socialsecurity|versicherungsnummer|krankenversichertennummer/, tok: ["svn", "ssn", "svnr", "kvnr"], label: "Sozialversicherungsnummer", level: "red" },
    { re: /steuerid|steuernummer|steuernr|steueridentifikation|taxid|vatid|ustid|tin$/, label: "Steuer-ID", level: "red" },
    { re: /personalausweis|ausweisnummer|reisepass|passport|idcard/, label: "Ausweisnummer", level: "red" },
    { re: /diagnose|diagnosis|gesundheit|health|krankheit|disease|medizin|medical|befund|behinderung|disability|schwerbehindert/, tok: ["icd"], label: "Gesundheit", level: "red" },
    { re: /religion|konfession|confession|glaube/, label: "Religion", level: "red" },
    { re: /ethni|herkunft/, tok: ["race", "rasse"], label: "Herkunft", level: "red" },
    { re: /sexuell|sexualorient|orientierung/, label: "sexuelle Orientierung", level: "red" },
    { re: /gewerkschaft|tradeunion|politisch|political|partei/, label: "Gewerkschaft oder Politik", level: "red" },
    { re: /biometr|fingerabdruck|fingerprint|genetisch|genetic/, label: "Biometrie oder Genetik", level: "red" },
    { re: /email|mailadresse|mail$/, tok: ["mail"], label: "E-Mail", level: "yellow" },
    { re: /telefon|phone|mobil|handy|telefax/, tok: ["tel", "fax"], label: "Telefon", level: "yellow" },
    { re: /swift/, tok: ["bic"], label: "BIC", level: "yellow" },
    { re: /kontonummer|accountnumber|accountno|kontonr/, label: "Kontonummer", level: "yellow" },
    { re: /geburt|birth/, tok: ["dob"], label: "Geburtsdatum", level: "yellow" },
    { re: /geschlecht|gender/, tok: ["sex"], label: "Geschlecht", level: "yellow" },
    { re: /nationalit|staatsangehoerig|staatsangehorig|citizenship/, label: "Nationalität", level: "yellow" },
    { re: /familienstand|maritalstatus/, label: "Familienstand", level: "yellow" },
    { re: /personalnummer|personalnr|mitarbeiternummer|mitarbeiternr|employeeid|employeenumber|employeeno|staffid|staffnumber/, label: "Personalnummer", level: "yellow" },
    { re: /steuer|tax/, label: "Steuer", level: "yellow" },
    { re: /adresse|address|anschrift/, label: "Adresse", level: "yellow" },
    { re: /strasse|street|hausnummer/, label: "Straße", level: "yellow" },
    { re: /postleitzahl|zipcode|postalcode|postcode/, tok: ["plz", "zip"], label: "PLZ", level: "yellow" },
    { re: /gehalt|salary|lohn|wage|verguetung|bonus/, label: "Gehalt", level: "yellow" },
    { re: /vorname|nachname|firstname|lastname|surname|familienname|geburtsname|customername|clientname|kundenname|patientname|mitarbeitername|employeename|fullname|vollername/, label: "Personenname", level: "yellow" },
];
const normName = s => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");
const tokens = s => String(s).replace(/([a-zäöüß])([A-ZÄÖÜ])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Spaltenname mit personenbezogener Bedeutung → erster passender Eintrag aus PII oder null */
export function piiOf(name) {
    const n = normName(name), toks = tokens(name);
    return PII.find(p => p.re.test(n) || (p.tok ?? []).some(t => toks.includes(t))) ?? null;
}

/** Name, der selbst einen Wert trägt, erscheint im Ort nur gekürzt */
const leaks = v => { const x = String(v ?? ""); return COMPANY.test(x) || PERSON.test(x) || IBAN.test(x) || EMAIL_ONE.test(x) || (CUSTOMER_NO.test(x.trim()) && !/^(19|20)\d\d$/.test(x.trim())); };
const safe = v => (leaks(v) ? short(v) : v);
const q = (t, c) => `'${safe(t)}'[${safe(c)}]`;

function scanNames(sch, ctx) {
    const { add } = ctx;
    const blocked = new Set((ctx.never ?? []).map(r => `${lower(r.table)}\u0000${lower(r.column)}`));
    for (const t of sch?.tables ?? []) {
        scanValue(t.name, `Tabellenname ${short(t.name)}`, add, false, "META_VALUE_NAME");
        for (const c of t.columns ?? []) {
            const p = piiOf(c.name);
            if (p) {
                const locked = blocked.has(`${lower(t.name)}\u0000${lower(c.name)}`);
                add(locked ? "info" : p.level, "META_PII_COLUMN", q(t.name, c.name), `Spaltenname deutet auf personenbezogene Daten (${p.label})${locked ? ", gesperrt per neverGenerateFrom" : ""}.`, FIX.pii);
            }
            scanValue(c.name, `Spaltenname in '${safe(t.name)}': ${short(c.name)}`, add, false, "META_VALUE_NAME");
            for (const m of String(c.name).matchAll(EMAIL)) { add("red", "META_EMAIL", `Spaltenname in '${safe(t.name)}'`, `E-Mail-Adresse im Namen (${short(m[0])}).`, FIX.name, m[0]); }
        }
    }
    for (const m of sch?.measures ?? []) {
        scanValue(m.name, `Measure-Name in '${safe(m.table)}': ${short(m.name)}`, add, false, "META_VALUE_NAME");
    }
    for (const r of sch?.usage?.requiredValues ?? []) {
        for (const v of r.values ?? []) {
            const where = `schema.json Pflichtwerte ${q(r.table, r.column)}`;
            scanValue(v, where, add);
            for (const m of String(v).matchAll(EMAIL)) { if (!SAFE_MAIL.test(m[0])) { add("red", "META_EMAIL", where, `E-Mail-Adresse (${short(m[0])}).`, FIX.email, m[0]); } }
        }
    }
}

const SKIP_KEYS = new Set(["name", "table", "column", "values", "from", "to"]);
/** alle übrigen Texte in schema.json (falls von Hand ergänzt): E-Mails, URLs, Server, Pfade */
function scanSchemaStrings(sch, add) {
    const walk = (v, p) => {
        if (typeof v === "string") { scanText(v, "dax", `schema.json ${p}`, add, { literals: [] }); return; }
        if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${p}[${i}]`)); return; }
        if (v && typeof v === "object") { for (const k of Object.keys(v)) { if (!SKIP_KEYS.has(k)) { walk(v[k], p ? `${p}.${k}` : k); } } }
    };
    walk(sch, "");
}

// ---- Modell

const DEPTH = l => /^\t*/.exec(l)[0].length;
const kids = (n, type) => n.children.filter(c => c.type === type);
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** alle Dateien unter dir (sortiert), relativ, ohne node_modules */
function allFiles(dir) {
    const out = [];
    const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort(byName)) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) { if (e.name !== "node_modules") { walk(f); } }
            else if (e.isFile()) { out.push(path.relative(dir, f).split(path.sep).join("/")); }
        }
    };
    walk(dir);
    return out;
}

/** DAX-Ausdruck: Muster und Literale (gebunden an Spalten, sonst an den Ort) */
function scanDax(ctx, expr, where) {
    const a = analyzeDax(expr);
    scanText(expr, "dax", where, ctx.add, { literals: a.strings });
    for (const l of a.literals) {
        const hit = l.table != null ? ctx.find(l.table, l.column) : null;
        addLit(ctx, l.value, hit ? { ...hit, source: "DAX" } : { where, source: "DAX" });
    }
}

function scanModel(modelDir, ctx) {
    const { add } = ctx;
    const def = path.join(modelDir, "definition");
    if (!fs.existsSync(def)) { throw new UsageError(`Kein TMDL-Modell unter ${def}`); }
    const model = readModelTree(modelDir);

    // Measures, Calculation Items, berechnete Spalten: Literale
    for (const t of model.tables.values()) {
        for (const m of t.measures.values()) { scanDax(ctx, m.expr, `Measure ${q(t.name, m.name)}`); }
        for (const i of t.calculationGroup?.items ?? []) { scanDax(ctx, i.expr, `Berechnungselement '${safe(t.name)}'/${safe(i.name)}`); }
        for (const c of t.columns.values()) { if (c.calculated) { scanDax(ctx, c.expr, `berechnete Spalte ${q(t.name, c.name)}`); } }
    }

    // gemeinsame Ausdrücke: Parameter (Wert als String mit meta IsParameterQuery) und M
    const exprFile = path.join(def, "expressions.tmdl");
    const exprs = fs.existsSync(exprFile) ? kids(parseTmdl(fs.readFileSync(exprFile, "utf8")), "expression") : [];
    const params = new Map();
    for (const e of exprs) {
        const p = /^\s*"((?:[^"]|"")*)"\s*meta\s*\[[^\]]*IsParameterQuery\s*=\s*true/i.exec(String(e.value ?? ""));
        if (p) { params.set(e.name, { value: p[1].replace(/""/g, '"'), where: `Ausdruck ${safe(e.name)} (expressions.tmdl)`, used: false }); }
    }
    const mSources = [];
    for (const e of exprs) { mSources.push({ text: e.value, where: `Ausdruck ${safe(e.name)} (expressions.tmdl)`, table: null, param: params.has(e.name) }); }
    // Partitionen: M (Verbindung) oder DAX (berechnete Tabelle)
    const tablesDir = path.join(def, "tables");
    for (const file of fs.existsSync(tablesDir) ? fs.readdirSync(tablesDir).filter(f => f.endsWith(".tmdl")).sort() : []) {
        for (const t of kids(parseTmdl(fs.readFileSync(path.join(tablesDir, file), "utf8")), "table")) {
            for (const p of kids(t, "partition")) {
                const kind = String(p.value ?? "").split(/\s/)[0];
                const src = p.props.source ?? "";
                const where = `Partition '${safe(p.name || t.name)}'`;
                if (kind === "calculated") { scanDax(ctx, src, where); }
                else { mSources.push({ text: src, where, table: t.name, param: false }); }
            }
        }
    }
    for (const m of mSources) { scanM(ctx, m, params); }
    for (const p of params.values()) { if (!p.used) { addLit(ctx, p.value, { where: p.where, source: "M" }); } }

    // alle TMDL-Dateien: Beschreibungen, Annotations, Rollen, Ordner, Hierarchien, Format- und Detailzeilen-Ausdrücke,
    // Funktionen, cultures
    let descriptions = 0;
    for (const rel of allFiles(def).filter(f => f.endsWith(".tmdl"))) {
        const text = fs.readFileSync(path.join(def, rel), "utf8");
        const lines = text.split(/\r?\n/);
        if (rel === "functions.tmdl") {
            const body = lines.filter(l => !/^\s*(lineageTag|sourceLineageTag)\s*:/.test(l) && !/^\s*\/\/\//.test(l)).join("\n");
            scanDax(ctx, body, "Funktionen (functions.tmdl)");
        }
        descriptions += scanTmdlLines(ctx, rel, lines);
        scanTmdlTree(ctx, rel, parseTmdl(text));
    }
    if (descriptions) {
        add("info", "META_DESCRIPTION", "Beschreibungen (///)", `${descriptions} Beschreibungen im Modell. Sie gehen nicht in schema.json, aber mit dem Modell ins Repo und in den KI-Kontext.`, FIX.description);
    }
    scanOtherFiles(ctx, modelDir);
}

/** Beschreibungen (///) und RLS-Rollen zeilenweise; Rückgabe: Anzahl Beschreibungen */
function scanTmdlLines(ctx, rel, lines) {
    const { add } = ctx;
    let descriptions = 0, role = null;
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i], s = l.trim(), d = DEPTH(l);
        if (!s) { continue; }
        if (role && d <= role.d) { role = null; }
        if (s.startsWith("///")) { descriptions++; scanText(s.slice(3), "text", `Beschreibung ${rel}:${i + 1}`, add); continue; }
        const lm = /^linguisticMetadata\s*=\s*(.*)$/.exec(s);
        if (lm) {
            // Wert: folgende tiefere Zeilen oder ``` … ```
            const fenced = lm[1].trim() === "```", more = [];
            let j = i + 1;
            for (; j < lines.length; j++) {
                if (fenced) { if (lines[j].trim() === "```") { break; } more.push(lines[j]); continue; }
                if (lines[j].trim() && DEPTH(lines[j]) <= d + 1 && !/^[{}\]\[]/.test(lines[j].trim())) { break; }
                if (lines[j].trim() && DEPTH(lines[j]) <= d) { break; }
                more.push(lines[j]);
            }
            scanLinguistic(ctx, [fenced ? "" : lm[1], ...more].join("\n"), `Synonyme (${rel})`);
            i = j;
            continue;
        }
        if (/^(connectionString|connectionDetails)\s*:/.test(s)) { scanText(s, "m", `Datenquelle ${rel}:${i + 1}`, add, { literals: [] }); scanConnString(s, `Datenquelle ${rel}:${i + 1}`, add); continue; }
        const ro = /^role\s+(.+?)\s*$/.exec(s);
        if (ro && d === 0) {
            role = { name: safe(ro[1].replace(/^'|'$/g, "").replace(/''/g, "'")), d };
            add("yellow", "META_RLS", `Rolle ${role.name}`, "Rolle mit Sicherheitsregeln (RLS): Filter und Mitglieder verraten Organisation und Nutzer.", FIX.rls);
            scanValue(ro[1].replace(/^'|'$/g, ""), `Rolle ${role.name}`, add, false, "META_VALUE_NAME");
            continue;
        }
        if (!role) { continue; }
        const mem = /^member\s+(.+?)\s*$/.exec(s);
        if (mem) {
            const who = mem[1].replace(/^'|'$/g, "");
            if (EMAIL_ONE.test(who) && !SAFE_MAIL.test(who)) { add("red", "META_EMAIL", `Rolle ${role.name}, Mitglied`, `E-Mail-Adresse (${short(who)}).`, FIX.rls, who); }
            else { add("yellow", "META_RLS", `Rolle ${role.name}, Mitglied`, `Mitglied eingetragen (${short(who)}).`, FIX.rls); }
            continue;
        }
        const tp = /^tablePermission\s+('(?:[^']|'')*'|[^\s=]+)\s*=\s*(.*)$/.exec(s);
        if (tp) {
            const more = [];
            for (let j = i + 1; j < lines.length && (!lines[j].trim() || DEPTH(lines[j]) > d); j++) { more.push(lines[j].trim()); i = j; }
            const expr = [tp[2], ...more].join("\n");
            const table = tp[1].replace(/^'|'$/g, "").replace(/''/g, "'");
            const where = `Rolle ${role.name}, Filter auf '${safe(table)}'`;
            if (/\b(USERPRINCIPALNAME|USERNAME|USEROBJECTID|CUSTOMDATA)\s*\(/i.test(expr)) {
                add("yellow", "META_RLS", where, "Dynamische RLS (USERPRINCIPALNAME): die Zuordnungstabelle enthält echte Benutzer, die Spalte E-Mails.", FIX.rls);
            }
            const lits = tokenizeDax(expr).filter(t => t.t === "str").map(t => t.v);
            if (lits.length) { add("yellow", "META_RLS", where, `Feste Werte im Filter (${lits.slice(0, 3).map(short).join(", ")}).`, FIX.rls); }
            scanText(expr, "dax", where, add, { literals: lits });
        }
    }
    return descriptions;
}

/** TMDL-Baum: Annotations (auch mehrzeilig), Ordner, Hierarchien, Format- und Detailzeilen-Ausdrücke, cultures */
function scanTmdlTree(ctx, rel, root) {
    const { add } = ctx;
    const culture = rel.startsWith("cultures/");
    const walk = (n, owner) => {
        for (const c of n.children) {
            const label = c.type === "measure" || c.type === "column" || c.type === "table" ? `${c.type === "table" ? "Tabelle" : c.type === "measure" ? "Measure" : "Spalte"} ${safe(c.name)}` : owner;
            if (c.type === "annotation" || c.type === "extendedProperty") {
                scanText(c.value ?? "", "text", `Annotation ${safe(c.name)} (${rel}${owner ? `, ${owner}` : ""})`, add);
            }
            if (c.type === "hierarchy") { scanValue(c.name, `Hierarchie ${short(c.name)} (${rel})`, add, false, "META_VALUE_NAME"); }
            if (c.type === "level") { scanValue(c.name, `Ebene ${short(c.name)} (${rel})`, add, false, "META_VALUE_NAME"); }
            if (c.type === "calculationItem") { scanValue(c.name, `Berechnungselement ${short(c.name)} (${rel})`, add, false, "META_VALUE_NAME"); }
            if (c.type === "perspective") { scanValue(c.name, `Perspektive ${short(c.name)} (${rel})`, add, false, "META_VALUE_NAME"); }
            for (const [k, v] of Object.entries(c.props ?? {})) {
                if (k === "displayFolder") { for (const part of String(v).split(/[\\;]/)) { scanValue(unq(part), `Ordnername (${rel}${label ? `, ${label}` : ""})`, add, false, "META_VALUE_NAME"); } }
                if (/^(formatStringDefinition|detailRowsDefinition|defaultDetailRowsDefinition)$/.test(k)) {
                    scanDax(ctx, v, `${k === "formatStringDefinition" ? "Formatausdruck" : "Detailzeilen"} (${rel}${label ? `, ${label}` : ""})`);
                }
                if (culture && /^translated(Caption|Description|DisplayFolder)$/.test(k)) {
                    scanText(unq(v), "text", `Übersetzung (${rel}${label ? `, ${label}` : ""})`, add);
                }
                if (/^(description|translatedDescription)$/.test(k) && !culture) { scanText(unq(v), "text", `Beschreibung (${rel}${label ? `, ${label}` : ""})`, add); }
            }
            walk(c, label);
        }
    };
    walk(root, "");
}
const unq = v => { const s = String(v ?? "").trim(); return /^'.*'$/.test(s) ? s.slice(1, -1).replace(/''/g, "'") : /^".*"$/.test(s) ? s.slice(1, -1).replace(/""/g, '"') : s; };

/** linguisticMetadata: E-Mails, URLs im ganzen JSON; Begriffe, die ein Mensch eingetragen hat, als Werte nach Mustern */
function scanLinguistic(ctx, text, where) {
    scanText(text, "json", where, ctx.add);
    let j;
    try { j = JSON.parse(text); } catch { return; }
    for (const ent of Object.values(j?.Entities ?? {})) {
        for (const term of ent?.Terms ?? []) {
            for (const [k, v] of Object.entries(term ?? {})) {
                if (v && typeof v === "object" && /^(Generated|Suggested|Deleted)$/i.test(String(v.State ?? ""))) { continue; }
                scanValue(k, where, ctx.add, false, "META_VALUE_NAME");
            }
        }
    }
}

/** M-Quelle: Konnektoren, Parameter als Argument, Native Queries, Filterwerte, übrige String-Literale */
function scanM(ctx, { text, where, table, param }, params) {
    const { add } = ctx;
    scanText(text, "m", where, add, { literals: [] });
    if (param) { return; }
    const toks = mTokens(text);
    const close = new Map(), stack = [];
    toks.forEach((t, k) => {
        if (t.t !== "op") { return; }
        if ("([{".includes(t.v)) { stack.push(k); } else if (")]}".includes(t.v) && stack.length) { close.set(stack.pop(), k); }
    });
    const consumed = new Set();      // Token-Indizes, die schon bewertet sind
    const argRanges = (o, c) => {
        const out = [];
        let from = o + 1, lvl = 0;
        for (let k = o + 1; k < c; k++) {
            const t = toks[k];
            if (t.t === "op" && "([{".includes(t.v)) { lvl++; }
            if (t.t === "op" && ")]}".includes(t.v)) { lvl--; }
            if (lvl === 0 && t.t === "op" && t.v === ",") { out.push([from, k]); from = k + 1; }
        }
        if (from < c) { out.push([from, c]); }
        return out;
    };
    /** Wert mit Rolle prüfen (lit: Text, at: Ort, viaParam: Name des Parameters oder null) */
    const judge = (role, v, fn, at) => {
        if (v == null || placeholder(v)) { return; }
        if (role === "server" || role === "account" || role === "domain") {
            if (/^https?:/i.test(v)) { return judge("url", v, fn, at); }
            if (/^\\\\/.test(v)) { add("red", "META_SERVER", at, `Netzwerkpfad mit Servername in ${fn} (${short(v)}).`, FIX.server, v); return; }
            const label = role === "account" ? "Speicherkonto" : role === "domain" ? "Domäne" : "Servername";
            add("red", "META_SERVER", at, `${label} in ${fn} (${short(v)}).`, FIX.server, v);
        } else if (role === "database") {
            if (NULL_GUID.test(v)) { return; }
            if (GUID_ONE.test(v)) { add("yellow", "META_GUID", at, `ID (GUID ${short(v)}) in ${fn}.`, FIX.guid, v); return; }
            add("red", "META_DATABASE", at, `Datenbankname in ${fn} (${short(v)}).`, FIX.database, v);
        } else if (role === "url") {
            const host = /^[a-z]+:\/\/([^/:?#]+)/i.exec(v)?.[1] ?? (/^[^/\s]+\.[a-z]{2,}$/i.test(v) ? v : "");
            if (!host || placeholder(host) || /(^|\.)example\.(com|org|net)$/i.test(host)) { return; }
            if (isServerHost(host)) { add("red", "META_SERVER", at, `Servername in URL (${short(host)}).`, FIX.server, host); }
            else { add("yellow", "META_URL", at, `URL in ${fn} (${short(v)}).`, FIX.url, v); }
        } else if (role === "path") {
            if (/^\\\\/.test(v)) { add("red", "META_SERVER", at, `Netzwerkpfad mit Servername (${short(v)}).`, FIX.server, v); }
            else if (/\\Users\\|^\/(Users|home)\//i.test(v)) { add("red", "META_PATH", at, `Dateipfad (${short(v)}).`, FIX.path, v); }
            else if (/^[A-Za-z]:\\|^\//.test(v)) { add("yellow", "META_PATH", at, `Dateipfad (${short(v)}).`, FIX.path, v); }
        } else if (role === "mailbox") {
            if (!SAFE_MAIL.test(v)) { add("red", "META_EMAIL", at, `Postfach in ${fn} (${short(v)}).`, FIX.email, v); }
        } else if (role === "connection") {
            scanConnString(v, at, add);
        } else if (role === "id") {
            add("yellow", "META_DATABASE", at, `Kennung in ${fn} (${short(v)}).`, FIX.database, v);
        } else if (role === "query") {
            nativeQuery(v, at);
        }
    };
    const nativeQuery = (sql, at) => {
        add("yellow", "META_NATIVE_QUERY", at, "Native Query (SQL): verrät Quelltabellen, Spalten und Filter der Quelle.", FIX.native);
        for (const m of String(sql).matchAll(/N?'((?:[^']|'')*)'/g)) { addLit(ctx, m[1].replace(/''/g, "'"), { where: at, source: "SQL" }); }
    };
    for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        if (t.t !== "id" || !(toks[k + 1]?.t === "op" && toks[k + 1].v === "(") || !close.has(k + 1)) { continue; }
        const fn = t.v;
        const roles = CONNECTORS[fn] ?? (GENERIC_SOURCE.test(fn) ? ["server", "database"] : null);
        if (!roles) { continue; }
        const ranges = argRanges(k + 1, close.get(k + 1));
        ranges.forEach(([a, b], i) => {
            const role = roles[i] ?? "skip";
            for (let j = a; j < b; j++) {
                const x = toks[j];
                if (x.t === "op" && x.v === "[" && close.has(j)) {
                    // Optionen als Record: [Query="…"] ist eine Native Query, übrige Texte sind Einstellungen
                    const end = close.get(j);
                    for (let r = j + 1; r < end; r++) {
                        if (toks[r].t !== "str") { continue; }
                        consumed.add(r);
                        if (toks[r - 1]?.v === "=" && toks[r - 2]?.t === "id" && toks[r - 2].v === "Query") { nativeQuery(toks[r].v, where); }
                    }
                    j = end;
                    continue;
                }
                if (x.t === "str") { consumed.add(j); if (role !== "skip") { judge(role, x.v, fn, where); } }
                if ((x.t === "id" || x.t === "qid") && params.has(x.v)) {
                    const p = params.get(x.v);
                    p.used = true;
                    if (role !== "skip") { judge(role, p.value, fn, p.where); }
                }
            }
        });
    }
    // Filter: [Spalte] = "x", "x" = [Spalte], List.Contains({…}, [Spalte]), Text.Contains([Spalte], "x")
    const field = j => {
        if (!(toks[j]?.t === "op" && toks[j].v === "[") || !close.has(j)) { return null; }
        const c = close.get(j);
        const inner = toks.slice(j + 1, c);
        if (!inner.length || inner.some(x => x.t === "op" && (x.v === "=" || x.v === ",")) || inner.some(x => x.t === "str")) { return null; }
        return { name: text.slice(toks[j + 1].start, toks[c - 1].end).replace(/^#"|"$/g, ""), end: c };
    };
    const bindAt = (j, col) => { consumed.add(j); addLit(ctx, toks[j].v, table ? { table, column: col, source: "M" } : { where, source: "M" }); };
    for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        if (t.t === "op" && (t.v === "=" || t.v === "<>")) {
            if (toks[k + 1]?.t === "str") {
                // links ein Feld [Spalte]: schließende ] direkt vor dem Vergleich
                const o = toks[k - 1]?.t === "op" && toks[k - 1].v === "]" ? [...close].find(([, c]) => c === k - 1)?.[0] : null;
                const f = o != null ? field(o) : null;
                if (f) { bindAt(k + 1, f.name); }
            }
            if (toks[k - 1]?.t === "str") { const f = field(k + 1); if (f) { bindAt(k - 1, f.name); } }
        }
        if (t.t === "id" && /^(List\.Contains|List\.ContainsAny|Text\.Contains|Text\.StartsWith|Text\.EndsWith)$/.test(t.v) && toks[k + 1]?.v === "(" && close.has(k + 1)) {
            const ranges = argRanges(k + 1, close.get(k + 1));
            const f = ranges.map(([a]) => field(a)).find(Boolean);
            if (!f) { continue; }
            for (const [a, b] of ranges) { for (let j = a; j < b; j++) { if (toks[j].t === "str") { bindAt(j, f.name); } } }
        }
    }
    // übrige String-Literale: SQL als Native Query, sonst Wert am Ort
    toks.forEach((x, j) => {
        if (x.t !== "str" || consumed.has(j)) { return; }
        if (SQL_TEXT.test(x.v) && x.v.length > 15) { nativeQuery(x.v, where); return; }
        if (M_WORDS.has(lower(x.v)) || /\.(csv|txt|xlsx?|json|parquet)$/i.test(x.v)) { return; }
        addLit(ctx, x.v, { where, source: "M" });
    });
}

/** übrige Dateien im Modellordner: Datenkopien, .platform, diagramLayout.json, lokale Sicherung, Textdateien */
function scanOtherFiles(ctx, modelDir) {
    const { add } = ctx;
    for (const rel of allFiles(modelDir)) {
        const file = path.join(modelDir, rel);
        const base = path.basename(rel).toLowerCase();
        if (/\.(abf|pbix)$/i.test(rel)) { add("red", "META_DATA_FILE", rel, `Datenkopie auf Platte (${base}): enthält echte Daten.`, FIX.data); continue; }
        if (/\.(csv|xlsx|xls|parquet)$/i.test(rel)) { add("yellow", "META_DATA_FILE", rel, "Datendatei im Modellordner: echte Daten?", FIX.data); continue; }
        if (rel.startsWith("definition/") && rel.endsWith(".tmdl")) { continue; }
        if (base === ".dwg-sandbox.json") { add("yellow", "META_STATE_FILE", rel, "Lokale Sicherung der echten Verbindung (dwg sandbox swap).", FIX.state); continue; }
        if (!/\.(json|pbism|platform|bim|tmdl|md|txt|xml|pq|m)$/i.test(rel) && base !== ".platform") { continue; }
        let text;
        try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
        if (/\.(json|pbism|bim)$/i.test(rel) || base === ".platform") {
            let j = null;
            try { j = JSON.parse(text); } catch { /* als Text */ }
            if (j != null) {
                if (base === ".platform") {
                    for (const k of ["displayName", "description"]) {
                        const v = j?.metadata?.[k];
                        if (typeof v === "string") { scanValue(v, `.platform ${k}`, add, false, "META_VALUE_NAME"); scanText(v, "json", `.platform ${k}`, add); }
                    }
                }
                walkJson(j, (v, keyPath) => {
                    if (keyPath.endsWith("$schema")) { return; }
                    scanText(v, "json", `${rel} ${keyPath}`.trim(), add);
                    if (base === "diagramlayout.json" && /name$/i.test(keyPath)) { scanValue(v, `${rel} ${keyPath}`, add, false, "META_VALUE_NAME"); }
                });
                continue;
            }
        }
        scanText(text, "json", rel, add);
    }
    // Datenkopien neben dem Modell (*.pbix im selben Ordner)
    const parent = path.dirname(path.resolve(modelDir));
    try {
        for (const e of fs.readdirSync(parent, { withFileTypes: true }).sort(byName)) {
            if (e.isFile() && /\.pbix$/i.test(e.name)) { add("red", "META_DATA_FILE", `neben dem Modell: ${e.name}`, "Power-BI-Datei mit Daten (.pbix) im selben Ordner.", FIX.data); }
        }
    } catch { /* Ordner nicht lesbar */ }
}

/** alle Strings eines JSON-Werts mit Pfad (a.b[0].c) */
function walkJson(v, fn, p = "") {
    if (typeof v === "string") { fn(v, p); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walkJson(x, fn, `${p}[${i}]`)); return; }
    if (v && typeof v === "object") { for (const k of Object.keys(v)) { walkJson(v[k], fn, p ? `${p}.${k}` : k); } }
}

// ---- Bericht (PBIR)

/** Literal im PBIR ("'Nord'", "2026L", "1D", "true", "datetime'…'") → { text, string } */
function pbirLiteral(v) {
    const s = String(v ?? "");
    const m = /^'((?:[^']|'')*)'$/.exec(s);
    if (m) { return { text: m[1].replace(/''/g, "'"), string: true }; }
    const n = /^(-?\d+(?:\.\d+)?)[LDM]?$/.exec(s);
    if (n) { return { text: n[1], string: false }; }
    return { text: s, string: false };
}

/**
 * PBIR-Bericht: Filterwerte (filterConfig, Where, Bookmarks) als Literale je Spalte, sonst Werte am Ort; Texte (Titel,
 * Textfelder, Seitennamen) nach Mustern. CustomVisuals und StaticResources bleiben außen vor.
 */
function scanReport(reportDir, ctx) {
    const { add } = ctx;
    if (!fs.existsSync(reportDir)) { throw new UsageError(`Bericht ${reportDir} nicht gefunden.`); }
    for (const rel of allFiles(reportDir)) {
        if (/^(CustomVisuals|StaticResources)\//.test(rel) || !/\.(json|pbir|platform)$/i.test(rel) && path.basename(rel) !== ".platform") { continue; }
        let j;
        try { j = JSON.parse(fs.readFileSync(path.join(reportDir, rel), "utf8")); } catch { continue; }
        const where = `Bericht ${rel}`;
        const visit = (v, inFilter, aliases, key) => {
            if (typeof v === "string") {
                if (key === "$schema") { return; }
                scanText(v, "json", where, add);
                if (/^(displayName|title|text|value|name)$/i.test(key ?? "") && !/^[0-9a-f]{20}$/i.test(v)) { scanValue(v, where, add, true, "META_VALUE_NAME"); }
                return;
            }
            if (Array.isArray(v)) { for (const x of v) { visit(x, inFilter, aliases, key); } return; }
            if (!v || typeof v !== "object") { return; }
            const al = new Map(aliases);
            for (const f of Array.isArray(v.From) ? v.From : []) { if (f?.Name && f?.Entity) { al.set(f.Name, f.Entity); } }
            const colOf = e => {
                const c = e?.Column ?? e?.Measure ?? null;
                const src = c?.Expression?.SourceRef;
                const ent = src?.Entity ?? (src?.Source ? al.get(src.Source) : null);
                return c?.Property && ent ? { table: ent, column: c.Property } : null;
            };
            const lit = (e, col) => {
                const val = e?.Literal?.Value;
                if (val == null) { return; }
                const l = pbirLiteral(val);
                if (!l.string && /^(true|false|null)$|^datetime'/.test(String(val))) { return; }
                if (col) { addLit(ctx, l.text, { ...col, source: "Bericht" }); } else if (inFilter) { addLit(ctx, l.text, { where, source: "Bericht" }); }
                if (l.string) { scanValue(l.text, where, add, true, "META_LITERAL"); }
            };
            if (v.Comparison) { const col = colOf(v.Comparison.Left) ?? colOf(v.Comparison.Right); lit(v.Comparison.Right, col); lit(v.Comparison.Left, col); }
            if (v.In) {
                const col = colOf((v.In.Expressions ?? [])[0]);
                for (const row of v.In.Values ?? []) { for (const e of row ?? []) { lit(e, col); } }
            }
            if (v.Literal && !v.Comparison && !v.In) {
                const l = pbirLiteral(v.Literal.Value);
                if (inFilter && l.string) { addLit(ctx, l.text, { where, source: "Bericht" }); }
                if (l.string && !/^#[0-9a-f]{3,8}$/i.test(l.text)) { scanValue(l.text, where, add, true, "META_LITERAL"); }
            }
            for (const [k, x] of Object.entries(v)) {
                if (k === "Comparison" || k === "In" || k === "Literal") { continue; }
                visit(x, inFilter || /filter|where|bookmark/i.test(k), al, k);
            }
        };
        visit(j, /bookmark/i.test(rel), new Map(), null);
    }
}

// ---- Einstellungen

/**
 * scan.allow anwenden: erlaubte Codes werden Hinweise. Rote Codes nur mit allowRed, sonst bleiben sie rot (mit Hinweis).
 * @param {{ allow?: string[], allowRed?: boolean }} o
 */
export function applyScanSettings(r, { allow = [], allowRed = false } = {}) {
    const set = new Set(allow ?? []);
    if (!set.size) { return r; }
    const findings = r.findings.map(f => {
        if (!set.has(f.code) || f.level === "info") { return f; }
        if (f.level === "red" && !allowRed) { return { ...f, text: `${f.text} (scan.allow stuft Rot nur mit scan.allowRed herab)` }; }
        return { ...f, level: "info", text: `${f.text} (erlaubt per Einstellung)` };
    });
    findings.sort((a, b) => RANK[a.level] - RANK[b.level]);
    const counts = { ...r.counts, red: 0, yellow: 0, info: 0 };
    for (const f of findings) { counts[f.level]++; }
    const out = { ...r, findings, counts };
    Object.defineProperty(out, "unapproved", { value: r.unapproved ?? [], enumerable: false });
    return out;
}

// ---- Ausgabe

const LABEL = { red: "rot ", yellow: "gelb", info: "info" };
const COLOR = { red: "\x1b[31m", yellow: "\x1b[33m", info: "\x1b[36m", green: "\x1b[32m" };

/** Bericht als Text, Ampel wie dwg model check */
export function formatScan(r, { color = false } = {}) {
    const c = (st, s) => (color ? `${COLOR[st]}${s}\x1b[0m` : s);
    const L = [`dwg sandbox scan · ${r.name ?? "Schema"} (${r.tables} Tabellen, ${r.measures} Measures)`, ""];
    if (!r.counts.red && !r.counts.yellow) {
        L.push(`  ${c("green", "grün")}  Nach diesen Regeln keine Befunde. Literale prüft der Scan gegen Erlaubt-Liste und Freigabe; was die Regeln nicht kennen, sieht er nicht.`);
        if (r.findings.length) { L.push(""); }
    }
    const w = Math.max(0, ...r.findings.map(f => f.code.length));
    for (const f of r.findings) {
        L.push(`  ${c(f.level, LABEL[f.level])}  ${f.code.padEnd(w)}  ${f.where}: ${f.text}`);
        if (f.fix) { L.push(`  ${" ".repeat(w + 8)}→ ${f.fix}`); }
    }
    L.push("", `Ergebnis: ${r.counts.red} rot, ${r.counts.yellow} gelb, ${r.counts.info} ${r.counts.info === 1 ? "Hinweis" : "Hinweise"}.`);
    if (r.counts.red) { L.push("Vor dem Teilen (KI, Repo) die roten Befunde beheben."); }
    if (r.findings.some(f => f.code === "META_VALUES" && f.level === "yellow")) { L.push("Literale bitte freigeben: dwg sandbox scan … --write-approval <datei>, Datei lesen und kürzen, dann als scan.approved eintragen."); }
    return L.join("\n");
}
