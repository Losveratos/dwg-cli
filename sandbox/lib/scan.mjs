// dwg sandbox scan: was Metadaten verraten könnten, bevor sie einer KI oder einem Repo gezeigt werden. Prüft
// schema.json (Namen, Pflichtwerte) und, mit --model, das TMDL-Modell selbst: Literale in Measures, M-Ausdrücke
// (Server, URLs, Pfade, IDs, Datenbanken), Beschreibungen, Annotations, RLS-Rollen, Spalten mit personenbezogenen
// Namen und Namen, die selbst Werte tragen.
//
// Ampel wie dwg model check: rot (verrät etwas, vor dem Teilen entfernen), gelb (prüfen), Hinweis (info).
// Gefundene Werte erscheinen nur gekürzt (erste 3 Zeichen + …), damit der Bericht selbst nichts verrät.
import fs from "node:fs";
import path from "node:path";
import { parseTmdl, readModelTree } from "../../model/lib/read.mjs";
import { tokenizeDax, readSchemaFromTmdl } from "./schema.mjs";

export const LEVELS = ["red", "yellow", "info"];

/** gekürzter Wert: erste 3 Zeichen + … */
export const short = v => {
    const s = String(v ?? "").trim();
    return s.length <= 3 ? `${s}…` : `${[...s].slice(0, 3).join("")}…`;
};

// ---- Muster

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_ONE = new RegExp(EMAIL.source);
const SAFE_MAIL = /@(?:[a-z0-9-]+\.)*example\.(?:com|org|net)$/i;
const URL_RX = /\bhttps?:\/\/[^\s"'<>)\]]+/gi;
const GUID_RX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const NULL_GUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const UNC = /\\\\[A-Za-z0-9._$-]+\\[^\s"]*/g;
const LOCAL_PATH = /(?:\b[A-Za-z]:\\[^\s"]*|(?:^|[\s"'(])\/(?:Users|home|mnt|var|srv|data)\/[^\s"']+)/g;
const SERVER_DOMAIN = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:database\.windows\.net|database\.azure\.com|datawarehouse\.fabric\.microsoft\.com|pbidedicated\.windows\.net|sql\.azuresynapse\.net|snowflakecomputing\.com|azuredatabricks\.net|dfs\.core\.windows\.net|blob\.core\.windows\.net|sharepoint\.com|analysis\.windows\.net|asazure\.windows\.net|documents\.azure\.com|redshift\.amazonaws\.com|rds\.amazonaws\.com)\b/gi;
const CONN_SERVER = /\b(?:Server|Data Source|Host|Address)\s*=\s*([^;"]+)/gi;
const CONN_DB = /\b(?:Database|Initial Catalog)\s*=\s*([^;"\]]+)/gi;
/** Quellfunktionen in M: erstes Argument Server bzw. Adresse, zweites Datenbank */
const CONNECTOR = /\b([A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)+)\s*\(\s*(?:"((?:[^"]|"")*)"|[A-Za-z_#][^,()"]*)\s*(?:,\s*"((?:[^"]|"")*)")?/g;
const DB_FN = /\.(Database|Databases|DataSource|Catalogs|Warehouses|Contents)$/;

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

/** String-Literale in M ("" maskiert), ohne Bezeichner #"…" */
export function mStrings(text) {
    const s = String(text ?? ""), out = [];
    for (let i = 0; i < s.length; i++) {
        if (s[i] !== '"') { continue; }
        const ident = s[i - 1] === "#";
        let j = i + 1, v = "";
        for (; j < s.length; j++) {
            if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j++; continue; } break; }
            v += s[j];
        }
        if (!ident) { out.push(v); }
        i = j;
    }
    return out;
}

// ---- Befunde

/**
 * @param {object} o
 * @param {object} [o.schema]    schema.json-Objekt (fehlt es, wird es aus modelDir gelesen)
 * @param {string} [o.modelDir]  *.SemanticModel; ohne nur schema.json
 * @returns {{ name, findings: {level, code, where, text, fix}[], counts: {red, yellow, info, total} }}
 */
export function scanMetadata({ schema = null, modelDir = null } = {}) {
    if (!schema && !modelDir) { throw new Error("scan braucht --schema oder --model."); }
    const findings = [];
    const seen = new Set();
    const add = (level, code, where, text, fix) => {
        const key = `${level}\u0000${code}\u0000${where}\u0000${text}`;
        if (seen.has(key)) { return; }
        seen.add(key);
        findings.push({ level, code, where, text, fix });
    };
    const sch = schema ?? readSchemaFromTmdl(modelDir);
    scanNames(sch, add);
    scanSchemaStrings(sch, add);
    if (modelDir) { scanModel(modelDir, add); }
    const order = f => LEVELS.indexOf(f.level);
    findings.sort((a, b) => order(a) - order(b));
    const counts = { red: 0, yellow: 0, info: 0, total: findings.length };
    for (const f of findings) { counts[f.level]++; }
    return { name: sch?.source?.name ?? (modelDir ? path.basename(modelDir).replace(/\.SemanticModel$/i, "") : null),
        tables: sch?.tables?.length ?? 0, measures: sch?.measures?.length ?? 0, findings, counts };
}

const FIX = {
    server: "Servernamen durch Platzhalter ersetzen (<sql-endpoint>), Verbindung erst beim Tausch setzen (dwg sandbox swap).",
    url: "URL entfernen oder auf einen Parameter legen, der nicht ins Repo geht.",
    path: "Pfad auf einen Parameter legen (z. B. SandboxFolder) und im Repo nur einen Platzhalter führen.",
    guid: "ID durch Null-GUID oder Platzhalter ersetzen; die echte ID nur beim Tausch eintragen.",
    database: "Datenbanknamen durch Platzhalter ersetzen.",
    email: "E-Mail-Adresse entfernen; in Beispielen nur example.com/example.org.",
    literal: "Wert durch eine Eigenschaft ersetzen (Spalte, Kennzeichen) statt Namen im DAX, oder vor dem Teilen anonymisieren.",
    description: "Beschreibungen gehen nicht in schema.json, aber mit dem Modell ins Repo: vor dem Teilen lesen.",
    pii: "In der Sandbox nur synthetisch erzeugen (Rolle email, phone, name); echte Werte nie in Sandbox, Repo oder KI-Kontext.",
    rls: "Rollen und Mitglieder nicht in die Sandbox übernehmen; RLS erst im echten Workspace pflegen.",
    name: "Namen neutral wählen (Eigenschaft statt Wert, z. B. 'Umsatz Top-Kunde' statt Firmenname).",
};

/**
 * Text nach Mustern prüfen. mode "m": Verbindungen, Pfade, IDs; mode "dax": Literale als Werte; mode "text": freier Text.
 * @param {string} where  Ort für den Bericht
 */
function scanText(text, mode, where, add, { literals = null } = {}) {
    const s = String(text ?? "");
    for (const m of s.matchAll(EMAIL)) {
        if (!SAFE_MAIL.test(m[0])) { add("red", "META_EMAIL", where, `E-Mail-Adresse (${short(m[0])}).`, FIX.email); }
    }
    for (const m of s.matchAll(URL_RX)) {
        const host = /^https?:\/\/([^/:?#]+)/i.exec(m[0])?.[1] ?? "";
        if (!host || placeholder(host) || /(^|\.)example\.(com|org|net)$/i.test(host)) { continue; }
        if (new RegExp(SERVER_DOMAIN.source, "i").test(host)) { add("red", "META_SERVER", where, `Servername in URL (${short(host)}).`, FIX.server); }
        else { add("yellow", "META_URL", where, `URL (${short(m[0])}).`, FIX.url); }
    }
    for (const m of s.matchAll(UNC)) { add("red", "META_SERVER", where, `Netzwerkpfad mit Servername (${short(m[0])}).`, FIX.server); }
    for (const m of s.matchAll(LOCAL_PATH)) {
        const p = m[0].replace(/^[\s"'(]/, "");
        add(/\\Users\\|^\/(Users|home)\//i.test(p) ? "red" : "yellow", "META_PATH", where, `Dateipfad (${short(p)}).`, FIX.path);
    }
    for (const m of s.matchAll(SERVER_DOMAIN)) {
        const before = s[m.index - 1] ?? "";
        if (before === ">" || before === "<" || before === "/" || before === ".") { continue; }
        add("red", "META_SERVER", where, `Servername (${short(m[0])}).`, FIX.server);
    }
    if (mode === "m" || mode === "text") {
        for (const m of s.matchAll(GUID_RX)) {
            if (!NULL_GUID.test(m[0])) { add(mode === "m" ? "yellow" : "info", "META_GUID", where, `ID (GUID ${short(m[0])}).`, FIX.guid); }
        }
    }
    if (mode === "m") {
        // Verbindungszeichenfolgen nur in M-Strings ("Server=…;Database=…"), nicht in let-Schritten
        const strs = mStrings(s).join("\n");
        for (const m of strs.matchAll(CONN_SERVER)) {
            const v = m[1].trim();
            if (!placeholder(v)) { add("red", "META_SERVER", where, `Server in Verbindungszeichenfolge (${short(v)}).`, FIX.server); }
        }
        for (const m of strs.matchAll(CONN_DB)) {
            const v = m[1].trim();
            if (!placeholder(v) && !NULL_GUID.test(v)) { add("yellow", "META_DATABASE", where, `Datenbank in Verbindungszeichenfolge (${short(v)}).`, FIX.database); }
        }
        for (const m of s.matchAll(CONNECTOR)) {
            const fn = m[1], a1 = m[2]?.replace(/""/g, '"'), a2 = m[3]?.replace(/""/g, '"');
            if (!DB_FN.test(fn) || fn === "File.Contents" || fn === "Web.Contents") { continue; }
            // Server als String (ein Parameter als erstes Argument wird bei seinem Ausdruck geprüft)
            if (a1 != null && !placeholder(a1) && !/^https?:|^[A-Za-z]:\\|^\\\\|^\//i.test(a1) && !new RegExp(SERVER_DOMAIN.source, "i").test(a1)) {
                add("red", "META_SERVER", where, `Servername in ${fn} (${short(a1)}).`, FIX.server);
            }
            if (a2 != null && !placeholder(a2) && !NULL_GUID.test(a2)) {
                if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a2)) { add("yellow", "META_GUID", where, `ID (GUID ${short(a2)}).`, FIX.guid); }
                else { add("yellow", "META_DATABASE", where, `Datenbankname in ${fn} (${short(a2)}).`, FIX.database); }
            }
        }
    }
    const values = literals ?? (mode === "text" ? [s] : []);
    for (const v of values) { scanValue(v, where, add, mode === "text"); }
}

/** ein Wert (Literal, Name, freier Text): Firmen-, Personennamen, IBAN, Kundennummern */
function scanValue(v, where, add, freeText = false, code = "META_LITERAL") {
    const s = String(v ?? "");
    if (!s.trim()) { return; }
    if (COMPANY.test(s)) { add("red", code, where, `Firmenname-Verdacht (${short(COMPANY.exec(s)[0])}).`, code === "META_LITERAL" ? FIX.literal : FIX.name); }
    if (PERSON.test(s)) { add("yellow", code, where, `Personenname-Verdacht (${short(PERSON.exec(s)[0].replace(/^[^\p{L}]/u, ""))}).`, code === "META_LITERAL" ? FIX.literal : FIX.name); }
    if (IBAN.test(s)) { add("red", code, where, `IBAN-Verdacht (${short(IBAN.exec(s)[0])}).`, FIX.literal); }
    if (!freeText && CUSTOMER_NO.test(s.trim()) && !/^(19|20)\d\d$/.test(s.trim())) {
        add("yellow", code, where, `Kundennummer-Verdacht (${short(s)}).`, code === "META_LITERAL" ? FIX.literal : FIX.name);
    }
}

// ---- Namen und schema.json

const PII = [
    { re: /iban/, label: "IBAN", level: "red" },
    { re: /passw|kennwort|secret/, tok: ["pwd", "pin"], label: "Passwort", level: "red" },
    { re: /sozialversicherung|socialsecurity/, tok: ["svn", "ssn", "svnr"], label: "Sozialversicherungsnummer", level: "red" },
    { re: /steuerid|steuernummer|steuernr|steueridentifikation|taxid|vatid|ustid|tin$/, label: "Steuer-ID", level: "red" },
    { re: /email|mailadresse|mail$/, tok: ["mail"], label: "E-Mail", level: "yellow" },
    { re: /telefon|phone|mobil|handy|telefax/, tok: ["tel", "fax"], label: "Telefon", level: "yellow" },
    { re: /swift/, tok: ["bic"], label: "BIC", level: "yellow" },
    { re: /geburt|birth/, tok: ["dob"], label: "Geburtsdatum", level: "yellow" },
    { re: /steuer|tax/, label: "Steuer", level: "yellow" },
    { re: /adresse|address|anschrift/, label: "Adresse", level: "yellow" },
    { re: /strasse|street|hausnummer/, label: "Straße", level: "yellow" },
    { re: /postleitzahl|zipcode|postalcode|postcode/, tok: ["plz", "zip"], label: "PLZ", level: "yellow" },
    { re: /gehalt|salary|lohn|wage/, label: "Gehalt", level: "yellow" },
    { re: /vorname|nachname|firstname|lastname|surname|familienname|geburtsname/, label: "Personenname", level: "yellow" },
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

function scanNames(sch, add) {
    for (const t of sch?.tables ?? []) {
        scanValue(t.name, `Tabellenname ${short(t.name)}`, add, false, "META_VALUE_NAME");
        for (const c of t.columns ?? []) {
            const p = piiOf(c.name);
            if (p) { add(p.level, "META_PII_COLUMN", q(t.name, c.name), `Spaltenname deutet auf personenbezogene Daten (${p.label}).`, FIX.pii); }
            scanValue(c.name, `Spaltenname in '${safe(t.name)}': ${short(c.name)}`, add, false, "META_VALUE_NAME");
            for (const m of String(c.name).matchAll(EMAIL)) { add("red", "META_EMAIL", `Spaltenname in '${safe(t.name)}'`, `E-Mail-Adresse im Namen (${short(m[0])}).`, FIX.name); }
        }
    }
    for (const m of sch?.measures ?? []) {
        scanValue(m.name, `Measure-Name in '${safe(m.table)}': ${short(m.name)}`, add, false, "META_VALUE_NAME");
    }
    for (const r of sch?.usage?.requiredValues ?? []) {
        for (const v of r.values ?? []) {
            const where = `schema.json Pflichtwerte ${q(r.table, r.column)}`;
            scanValue(v, where, add);
            for (const m of String(v).matchAll(EMAIL)) { if (!SAFE_MAIL.test(m[0])) { add("red", "META_EMAIL", where, `E-Mail-Adresse (${short(m[0])}).`, FIX.email); } }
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

function tmdlFiles(dir) {
    const out = [];
    const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) { walk(f); } else if (e.name.endsWith(".tmdl")) { out.push(f); }
        }
    };
    walk(dir);
    return out;
}

const daxStrings = expr => tokenizeDax(expr).filter(t => t.t === "str").map(t => t.v);

function scanModel(modelDir, add) {
    const def = path.join(modelDir, "definition");
    if (!fs.existsSync(def)) { throw new Error(`Kein TMDL-Modell unter ${def}`); }
    const model = readModelTree(modelDir);

    // Measures, Calculation Items, berechnete Spalten: Literale
    for (const t of model.tables.values()) {
        for (const m of t.measures.values()) { scanText(m.expr, "dax", `Measure ${q(t.name, m.name)}`, add, { literals: daxStrings(m.expr) }); }
        for (const i of t.calculationGroup?.items ?? []) { scanText(i.expr, "dax", `Berechnungselement '${safe(t.name)}'/${safe(i.name)}`, add, { literals: daxStrings(i.expr) }); }
        for (const c of t.columns.values()) { if (c.calculated) { scanText(c.expr, "dax", `berechnete Spalte ${q(t.name, c.name)}`, add, { literals: daxStrings(c.expr) }); } }
    }
    // Partitionen: M (Verbindung) oder DAX (berechnete Tabelle)
    const tablesDir = path.join(def, "tables");
    for (const file of fs.existsSync(tablesDir) ? fs.readdirSync(tablesDir).filter(f => f.endsWith(".tmdl")).sort() : []) {
        for (const t of kids(parseTmdl(fs.readFileSync(path.join(tablesDir, file), "utf8")), "table")) {
            for (const p of kids(t, "partition")) {
                const kind = String(p.value ?? "").split(/\s/)[0];
                const src = p.props.source ?? "";
                const where = `Partition '${safe(p.name || t.name)}'`;
                if (kind === "calculated") { scanText(src, "dax", where, add, { literals: daxStrings(src) }); }
                else { scanText(src, "m", where, add, { literals: [] }); }
            }
        }
    }
    // gemeinsame Ausdrücke (M) und Datenquellen
    const exprFile = path.join(def, "expressions.tmdl");
    if (fs.existsSync(exprFile)) {
        for (const e of kids(parseTmdl(fs.readFileSync(exprFile, "utf8")), "expression")) { scanText(e.value, "m", `Ausdruck ${safe(e.name)} (expressions.tmdl)`, add, { literals: [] }); }
    }
    const files = tmdlFiles(def);
    let descriptions = 0;
    for (const f of files) {
        const rel = path.relative(def, f).split(path.sep).join("/");
        const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
        if (rel === "functions.tmdl") {
            const body = lines.filter(l => !/^\s*(lineageTag|sourceLineageTag)\s*:/.test(l) && !/^\s*\/\/\//.test(l)).join("\n");
            scanText(body, "dax", "Funktionen (functions.tmdl)", add, { literals: daxStrings(body) });
        }
        let role = null;
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i], s = l.trim(), d = DEPTH(l);
            if (!s) { continue; }
            if (role && d <= role.d) { role = null; }
            // Beschreibungen
            if (s.startsWith("///")) {
                descriptions++;
                scanText(s.slice(3), "text", `Beschreibung ${rel}:${i + 1}`, add);
                continue;
            }
            // Annotations und erweiterte Eigenschaften
            const an = /^(annotation|extendedProperty)\s+('(?:[^']|'')*'|[^\s=]+)\s*=\s*(.*)$/.exec(s);
            if (an) { scanText(an[3], "text", `Annotation ${safe(an[2].replace(/^'|'$/g, ""))} (${rel}:${i + 1})`, add); continue; }
            // Datenquellen (Legacy) mit Verbindungszeichenfolge
            if (/^(connectionString|connectionDetails)\s*:/.test(s)) { scanText(s, "m", `Datenquelle ${rel}:${i + 1}`, add, { literals: [] }); continue; }
            // Rollen
            const ro = /^role\s+(.+?)\s*$/.exec(s);
            if (ro && d === 0) {
                role = { name: safe(ro[1].replace(/^'|'$/g, "").replace(/''/g, "'")), d };
                add("yellow", "META_RLS", `Rolle ${role.name}`, "Rolle mit Sicherheitsregeln (RLS): Filter und Mitglieder verraten Organisation und Nutzer.", FIX.rls);
                continue;
            }
            if (!role) { continue; }
            const mem = /^member\s+(.+?)\s*$/.exec(s);
            if (mem) {
                const who = mem[1].replace(/^'|'$/g, "");
                if (EMAIL_ONE.test(who) && !SAFE_MAIL.test(who)) { add("red", "META_EMAIL", `Rolle ${role.name}, Mitglied`, `E-Mail-Adresse (${short(who)}).`, FIX.rls); }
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
                const lits = daxStrings(expr);
                if (lits.length) { add("yellow", "META_RLS", where, `Feste Werte im Filter (${lits.slice(0, 3).map(short).join(", ")}).`, FIX.rls); }
                scanText(expr, "dax", where, add, { literals: lits });
            }
        }
    }
    if (descriptions) {
        add("info", "META_DESCRIPTION", "Beschreibungen (///)", `${descriptions} Beschreibungen im Modell. Sie gehen nicht in schema.json, aber mit dem Modell ins Repo und in den KI-Kontext.`, FIX.description);
    }
}

// ---- Ausgabe

const LABEL = { red: "rot ", yellow: "gelb", info: "info" };
const COLOR = { red: "\x1b[31m", yellow: "\x1b[33m", info: "\x1b[36m", green: "\x1b[32m" };

/** Bericht als Text, Ampel wie dwg model check */
export function formatScan(r, { color = false } = {}) {
    const c = (st, s) => (color ? `${COLOR[st]}${s}\x1b[0m` : s);
    const L = [`dwg sandbox scan · ${r.name ?? "Schema"} (${r.tables} Tabellen, ${r.measures} Measures)`, ""];
    if (!r.findings.length) { L.push(`  ${c("green", "grün")}  Keine Befunde: Metadaten verraten nach diesen Regeln nichts.`); }
    const w = Math.max(0, ...r.findings.map(f => f.code.length));
    for (const f of r.findings) {
        L.push(`  ${c(f.level, LABEL[f.level])}  ${f.code.padEnd(w)}  ${f.where}: ${f.text}`);
        if (f.fix) { L.push(`  ${" ".repeat(w + 8)}→ ${f.fix}`); }
    }
    L.push("", `Ergebnis: ${r.counts.red} rot, ${r.counts.yellow} gelb, ${r.counts.info} ${r.counts.info === 1 ? "Hinweis" : "Hinweise"}.`);
    if (r.counts.red) { L.push("Vor dem Teilen (KI, Repo) die roten Befunde beheben."); }
    return L.join("\n");
}
