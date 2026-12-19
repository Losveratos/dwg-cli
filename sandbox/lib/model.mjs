// dwg sandbox model: PBIP-Semantikmodell (TMDL) aus schema.json für den Fall ohne Modell (Gold-Lakehouse).
//
//   buildModel(schema, o)        → { files: { "<relativer Pfad>": "<Inhalt>" }, notes }   (schreibt nichts)
//   writeModel(outDir, files, o) → geschriebene Pfade
//
// Format wie das Showcase-Modell (examples/showcase/model/gen_model.py): Tabs, lineageTag als UUID v5 aus Modell,
// Tabelle und Name, sourceColumn je Spalte. Direct Lake: Partition entity auf DatabaseQuery (Sql.Database mit
// Platzhaltern, `dwg sandbox swap` oder `up` setzt die Verbindung). Import: Parameter SandboxFolder und je Tabelle
// eine CSV-Partition. Nur Basis-Measures (SUM je Betragsspalte); alles Weitere macht `dwg model scaffold`.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { scenarioAliases } from "../../notation/lib/source.mjs";

const NS_URL = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";

/** UUID v5 (SHA-1) wie Pythons uuid.uuid5(uuid.NAMESPACE_URL, name) */
export function uuid5(name, ns = NS_URL) {
    const b = crypto.createHash("sha1").update(Buffer.from(ns.replace(/-/g, ""), "hex")).update(Buffer.from(name, "utf8")).digest().subarray(0, 16);
    b[6] = (b[6] & 0x0f) | 0x50;
    b[8] = (b[8] & 0x3f) | 0x80;
    const x = b.toString("hex");
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** TMDL-Name: einfache Namen ohne, alle anderen in Hochkommas */
export const q = n => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `'${String(n).replace(/'/g, "''")}'`);
/** M-Textliteral */
export const mStr = s => `"${String(s).replace(/"/g, '""')}"`;
/** DAX-Referenz 'Tabelle'[Spalte] */
const dref = (t, c) => `'${t.replace(/'/g, "''")}'[${c.replace(/\]/g, "]]")}]`;

/** Datentyp im Modell → Typ in M */
export const M_TYPE = { string: "type text", int64: "Int64.Type", double: "type number", decimal: "Currency.Type", dateTime: "type date", boolean: "type logical" };

/** Name der Sandbox-Kennzeichnung im Modell */
export const SANDBOX_TABLE = "_Sandbox";
export const SANDBOX_TEXT = "Synthetische Daten (dwg sandbox). Echte Verbindung: dwg sandbox swap --to real.";
/** Parameter für den CSV-Ordner (Import) */
export const FOLDER_PARAM = "SandboxFolder";

/** Delta-Spaltennamen: keine Leerzeichen und keine Zeichen ,;{}()=, keine Zeilenumbrüche */
export const BAD_DELTA = /[\s,;{}()=]/;

const ALIASES = scenarioAliases();
const SCEN_WORDS = new Set([...Object.entries(ALIASES).filter(([k]) => k !== "BM").flatMap(([, v]) => v), "fy"]);
const NUMERIC = new Set(["int64", "double", "decimal"]);

/** Spalte mit Szenario-Suffix (` AC`, `_PY`, `Plan`, `UmsatzAC` …) */
export function scenarioSuffix(name) {
    const words = name.split(/[\s_\-/()]+/).filter(Boolean);
    const last = words[words.length - 1]?.toLowerCase();
    if (last && SCEN_WORDS.has(last)) { return words[words.length - 1]; }
    const camel = /[a-z0-9](AC|PY|PL|FC|BU|FY)$/.exec(name);
    return camel ? camel[1] : null;
}

/** Anzeigename eines Measures aus dem Spaltennamen: Unterstrich → Leerzeichen, UmsatzAC → Umsatz AC */
function measureBase(col) {
    return col.replace(/_/g, " ").replace(/([a-z0-9])(AC|PY|PL|FC|BU|FY)$/, "$1 $2").replace(/\s{2,}/g, " ").trim();
}

/** Tabellenname als Dateiname (TMDL legt je Tabelle eine Datei an) */
export const fileOf = n => `${String(n).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")}.tmdl`;

/** Datei der CSV einer Tabelle (wie generate: tables/<entity oder name>.csv) */
export const csvOf = t => t.entity ?? t.name;

/**
 * Import-Partition, die die CSV der Tabelle aus SandboxFolder liest. Leere Zellen werden null (BLANK).
 * @param table  Name im Modell
 * @param csv    Dateiname ohne .csv
 * @param cols   [{ source, dataType }]
 */
export function csvPartition(table, csv, cols) {
    const types = cols.filter(c => M_TYPE[c.dataType]).map(c => `{${mStr(c.source)}, ${M_TYPE[c.dataType]}}`).join(", ");
    return [
        `\tpartition ${q(table)} = m`,
        "\t\tmode: import",
        "\t\tsource =",
        "\t\t\t\tlet",
        `\t\t\t\t    Quelle = Csv.Document(File.Contents(${FOLDER_PARAM} & ${mStr(`\\tables\\${csv}.csv`)}), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),`,
        "\t\t\t\t    Kopf = Table.PromoteHeaders(Quelle, [PromoteAllScalars=true]),",
        "\t\t\t\t    Leer = Table.ReplaceValue(Kopf, \"\", null, Replacer.ReplaceValue, Table.ColumnNames(Kopf)),",
        `\t\t\t\t    Typen = Table.TransformColumnTypes(Leer, {${types}}, "en-US")`,
        "\t\t\t\tin",
        "\t\t\t\t    Typen",
        "",
    ].join("\n");
}

/** Direct-Lake-Partition auf eine Lakehouse-Tabelle (schema: Schema im Lakehouse, Vorgabe dbo) */
export function entityPartition(table, entity, schema = "dbo") {
    return [`\tpartition ${q(table)} = entity`, "\t\tmode: directLake", "\t\tsource", `\t\t\tentityName: ${entity}`, `\t\t\tschemaName: ${schema || "dbo"}`, "\t\t\texpressionSource: DatabaseQuery", ""].join("\n");
}

/** Parameter-Ausdruck SandboxFolder (Ordner von dwg sandbox generate) */
export function folderExpression(folder, tag) {
    return [`expression ${FOLDER_PARAM} = ${mStr(String(folder).replace(/[\\/]+$/, ""))} meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]`,
        `\tlineageTag: ${tag}`, "", "\tannotation PBI_ResultType = Text", ""].join("\n");
}

/** Tabelle _Sandbox: ausgeblendet, eine Zeile Hinweis, berechnete Partition (braucht keine Daten und keine Quelle) */
export function sandboxTable(modelName) {
    const tag = s => uuid5(`${modelName}/${SANDBOX_TABLE}/${s}`);
    return [
        `table ${SANDBOX_TABLE}`,
        "\tisHidden",
        `\tlineageTag: ${tag("")}`,
        "",
        "\tcolumn Hinweis",
        "\t\tdataType: string",
        "\t\tisHidden",
        "\t\tisNameInferred",
        `\t\tlineageTag: ${tag("Hinweis")}`,
        "\t\tsummarizeBy: none",
        "\t\tsourceColumn: [Hinweis]",
        "",
        `\tpartition ${SANDBOX_TABLE} = calculated`,
        "\t\tmode: import",
        `\t\tsource = DATATABLE ( "Hinweis", STRING, { { "${SANDBOX_TEXT.replace(/"/g, '""')}" } } )`,
        "",
    ].join("\n");
}

/** Sortierspalte ableiten, wenn schema.json keine nennt: X → X Sort/XSort/X_Sort, Monatsname → Monat */
function inferSortBy(col, cols, isDate) {
    if (col.dataType !== "string") { return null; }
    const byName = new Map(cols.map(c => [c.name.toLowerCase(), c]));
    for (const cand of [`${col.name} Sort`, `${col.name}Sort`, `${col.name}_Sort`, `${col.name}_sort`, `${col.name} Sortierung`, `${col.name}SortOrder`]) {
        const hit = byName.get(cand.toLowerCase());
        if (hit && NUMERIC.has(hit.dataType)) { return hit.name; }
    }
    if (isDate && /^(monatsname|month[\s_]*name|monat[\s_]*name)$/i.test(col.name)) {
        const m = cols.find(c => /^(monat|month|monatsnummer|month[\s_]*(no|nr|number))$/i.test(c.name) && NUMERIC.has(c.dataType));
        if (m) { return m.name; }
    }
    return null;
}

/**
 * Modell als Dateien.
 * @param {object} schema  schema.json (Version 1)
 * @param {object} [o]
 * @param {string} [o.name]     Modellname (Vorgabe: schema.source.name)
 * @param {"directlake"|"import"} [o.mode]
 * @param {string} [o.folder]   Import: Wert von SandboxFolder (Ausgabeordner von generate)
 * @param {string} [o.culture]  Kultur des Modells (Vorgabe de-DE)
 * @returns {{ files: Record<string, string>, notes: string[], measures: {table, name, column}[] }}
 */
export function buildModel(schema, { name, mode = "directlake", folder, culture = "de-DE" } = {}) {
    if (schema?.schemaVersion !== 1) { throw new Error(`schema.json Version ${schema?.schemaVersion ?? "?"}: erwartet wird 1.`); }
    if (!["directlake", "import"].includes(mode)) { throw new Error(`--mode ${mode}: erlaubt sind directlake und import.`); }
    const modelName = name ?? schema.source?.name;
    if (!modelName) { throw new Error("Modellname fehlt (--name oder source.name in schema.json)."); }
    const dl = mode === "directlake";
    const notes = [];
    const files = {};
    const tag = (t, s = "") => uuid5(`${modelName}/${t}/${s}`);

    const skippedTables = (schema.tables ?? []).filter(t => t.kind === "calculated" || t.kind === "parameter" || t.name === SANDBOX_TABLE);
    for (const t of skippedTables.filter(t => t.name !== SANDBOX_TABLE)) { notes.push(`Tabelle '${t.name}' (${t.kind}) nicht angelegt: berechnete Tabellen und Parameter kommen nicht aus Daten.`); }
    const tables = (schema.tables ?? []).filter(t => !skippedTables.includes(t));
    if (!tables.length) { throw new Error("schema.json hat keine Tabellen mit Daten."); }
    const tableNames = new Set(tables.map(t => t.name));
    const rels = (schema.relationships ?? []).filter(r => tableNames.has(r.from[0]) && tableNames.has(r.to[0]));

    // Spalten, die eine Beziehung auf der n-Seite trägt (Fremdschlüssel), und Sortierspalten
    const fk = new Set(rels.map(r => `${r.from[0]}\u0000${r.from[1]}`));
    const aggregated = new Set((schema.usage?.aggregated ?? []).map(a => `${a.table}\u0000${a.column}`));
    const allColumnNames = new Set(tables.flatMap(t => t.columns.map(c => c.name.toLowerCase())));
    const measureNames = new Set();
    const measures = [];

    for (const t of tables) {
        const isDate = t.kind === "date" || !!t.isDateTable;
        const cols = t.columns.filter(c => {
            if (c.calculated) { notes.push(`Spalte '${t.name}'[${c.name}] ist berechnet und fehlt im Modell (Direct Lake kennt keine berechneten Spalten; in der Quelle anlegen).`); return false; }
            return true;
        });
        const sortBy = new Map();
        for (const c of cols) {
            const by = c.sortBy ?? inferSortBy(c, cols, isDate);
            if (by && cols.some(x => x.name === by)) {
                sortBy.set(c.name, by);
                if (!c.sortBy) { notes.push(`'${t.name}'[${c.name}] sortiert nach ${by} (abgeleitet aus dem Namen).`); }
            } else if (c.sortBy) { notes.push(`'${t.name}'[${c.name}]: Sortierspalte ${c.sortBy} fehlt, Sortierung weggelassen.`); }
        }
        const sortTargets = new Set(sortBy.values());
        let dateKey = isDate ? (cols.find(c => c.isKey && c.dataType === "dateTime") ?? cols.find(c => c.dataType === "dateTime")) : null;
        if (isDate && !dateKey) { notes.push(`'${t.name}' ist Datumstabelle ohne Spalte vom Typ dateTime: nicht als Datumstabelle markiert.`); }

        // Basis-Measures: usage.aggregated und Spalten mit Szenario-Suffix
        const withMeasure = new Map();
        for (const c of cols) {
            if (!NUMERIC.has(c.dataType) || c.isKey || fk.has(`${t.name}\u0000${c.name}`)) { continue; }
            if (!aggregated.has(`${t.name}\u0000${c.name}`) && !scenarioSuffix(c.name)) { continue; }
            let m = measureBase(c.name);
            if (allColumnNames.has(m.toLowerCase()) || measureNames.has(m.toLowerCase())) {
                m = scenarioSuffix(m) && m.split(/\s+/).length === 1 ? `${t.name} ${m}` : `Summe ${m}`;
            }
            if (allColumnNames.has(m.toLowerCase()) || measureNames.has(m.toLowerCase())) { notes.push(`Kein Measure für '${t.name}'[${c.name}]: Name ${m} schon vergeben.`); continue; }
            measureNames.add(m.toLowerCase());
            withMeasure.set(c.name, m);
            measures.push({ table: t.name, name: m, column: c.name });
        }

        const entity = t.entity ?? t.name;
        const lines = [`table ${q(t.name)}`];
        if (t.hidden) { lines.push("\tisHidden"); }
        lines.push(`\tlineageTag: ${tag(t.name)}`);
        const schemaName = t.schema || "dbo";
        if (dl) { lines.push(`\tsourceLineageTag: [${schemaName}].[${entity}]`); }
        if (isDate && dateKey) { lines.push("\tdataCategory: Time"); }
        lines.push("");

        for (const c of cols) {
            const src = c.sourceColumn ?? c.name;
            const isFk = fk.has(`${t.name}\u0000${c.name}`);
            const isKey = !!c.isKey || c === dateKey;
            const amount = NUMERIC.has(c.dataType) && !isKey && !isFk && !sortTargets.has(c.name)
                && (withMeasure.has(c.name) || aggregated.has(`${t.name}\u0000${c.name}`)
                    || (t.kind === "fact" && !(c.dataType === "int64" && /(id|key|nr|no|sort|jahr|year|monat|month|quartal|quarter)$/i.test(c.name))));
            // ausgeblendet: Fremdschlüssel, Sortierspalten (außer in der Datumstabelle), Spalten mit Basis-Measure
            const hidden = !!c.hidden || isFk || (sortTargets.has(c.name) && !isDate) || withMeasure.has(c.name);
            const fmt = c.formatString ?? (c.dataType === "dateTime" ? (/^de/i.test(culture) ? "dd.MM.yyyy" : "yyyy-MM-dd")
                : amount ? "#,##0" : c.dataType === "int64" ? "0" : null);
            if (dl && BAD_DELTA.test(src)) { notes.push(`'${t.name}'[${c.name}]: Quellspalte „${src}“ hat Leerzeichen oder Sonderzeichen; Delta (Direct Lake) braucht Namen ohne.`); }
            lines.push(`\tcolumn ${q(c.name)}`, `\t\tdataType: ${c.dataType}`);
            if (isKey) { lines.push("\t\tisKey"); }
            if (hidden) { lines.push("\t\tisHidden"); }
            if (fmt) { lines.push(`\t\tformatString: ${fmt}`); }
            lines.push(`\t\tlineageTag: ${tag(t.name, c.name)}`);
            if (dl) { lines.push(`\t\tsourceLineageTag: ${src}`); }
            lines.push(`\t\tsummarizeBy: ${amount ? "sum" : "none"}`, `\t\tsourceColumn: ${src}`);
            if (sortBy.has(c.name)) { lines.push(`\t\tsortByColumn: ${q(sortBy.get(c.name))}`); }
            lines.push("");
        }
        for (const [col, m] of withMeasure) {
            const c = cols.find(x => x.name === col);
            lines.push(`\tmeasure ${q(m)} = SUM ( ${dref(t.name, col)} )`, `\t\tformatString: ${c.formatString ?? "#,##0"}`, "\t\tdisplayFolder: Basis", `\t\tlineageTag: ${tag(t.name, m)}`, "");
        }
        if (dl && BAD_DELTA.test(entity)) { notes.push(`Tabelle '${t.name}': Lakehouse-Tabelle „${entity}“ hat Leerzeichen oder Sonderzeichen; Delta braucht Namen ohne.`); }
        if (dl && schemaName.toLowerCase() !== "dbo") { notes.push(`Tabelle '${t.name}' liegt im Schema „${schemaName}“: Lakehouse mit Schemas; dwg sandbox up lädt dorthin nicht (fab table load), dann per Notebook.`); }
        lines.push(dl ? entityPartition(t.name, entity, schemaName) : csvPartition(t.name, csvOf(t), cols.map(c => ({ source: c.sourceColumn ?? c.name, dataType: c.dataType }))));
        files[`definition/tables/${fileOf(t.name)}`] = lines.join("\n");
    }
    files[`definition/tables/${fileOf(SANDBOX_TABLE)}`] = sandboxTable(modelName);

    // Beziehungen
    const relLines = [];
    for (const r of rels) {
        relLines.push(`relationship ${uuid5(`${modelName}/rel/${r.from[0]}/${r.from[1]}/${r.to[0]}/${r.to[1]}`)}`);
        if (r.active === false) { relLines.push("\tisActive: false"); }
        if (r.cardinality === "oneToOne") { relLines.push("\tfromCardinality: one", "\tcrossFilteringBehavior: bothDirections"); }
        if (r.cardinality === "manyToMany") { relLines.push("\ttoCardinality: many"); }
        relLines.push(`\tfromColumn: ${q(r.from[0])}.${q(r.from[1])}`, `\ttoColumn: ${q(r.to[0])}.${q(r.to[1])}`, "");
        if (r.inferred) { notes.push(`Beziehung ${r.from.join(".")} → ${r.to.join(".")} ist abgeleitet (Schlüsselname): prüfen.`); }
    }
    const lost = (schema.relationships ?? []).length - rels.length;
    if (lost) { notes.push(`${lost} Beziehungen weggelassen (Tabelle nicht angelegt).`); }
    if (relLines.length) { files["definition/relationships.tmdl"] = relLines.join("\n"); }

    files["definition/database.tmdl"] = "database\n\tcompatibilityLevel: 1604\n\tcompatibilityMode: powerBI\n";
    files["definition/model.tmdl"] = [`model Model`, `\tculture: ${culture}`, "\tdefaultPowerBIDataSourceVersion: powerBI_V3", "\tdiscourageImplicitMeasures", "",
        ...[...tables.map(t => t.name), SANDBOX_TABLE].map(t => `ref table ${q(t)}`), ""].join("\n");
    files["definition/expressions.tmdl"] = dl
        ? `expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = Sql.Database("<sql-endpoint>", "<lakehouse-id>")\n\t\tin\n\t\t\tdatabase\n\tlineageTag: ${uuid5(`${modelName}/DatabaseQuery`)}\n`
        : folderExpression(folder ?? "<ordner>", uuid5(`${modelName}/${FOLDER_PARAM}`));
    files["definition.pbism"] = `${JSON.stringify({ $schema: "https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/definitionProperties/1.0.0/schema.json", version: "4.2", settings: {} }, null, 2)}\n`;
    files[".platform"] = `${JSON.stringify({ $schema: "https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json",
        metadata: { type: "SemanticModel", displayName: modelName }, config: { version: "2.0", logicalId: uuid5(`${modelName}/logicalId`) } }, null, 2)}\n`;

    if (!tables.some(t => t.kind === "date" || t.isDateTable)) { notes.push("Keine Datumstabelle in schema.json: Zeitintelligenz braucht eine (Kalender im Lakehouse anlegen)."); }
    if (dl) { notes.push("Verbindung ist ein Platzhalter (Sql.Database(\"<sql-endpoint>\", \"<lakehouse-id>\")): dwg sandbox up setzt das Sandbox-Lakehouse, dwg sandbox swap --to real das echte."); }
    else if (!folder) { notes.push(`${FOLDER_PARAM} ist ein Platzhalter: dwg sandbox swap --to sandbox --folder <ordner> oder in Power BI Desktop unter Parameter setzen.`); }
    notes.push(`${measures.length} Basis-Measures (SUM, Ordner Basis). Vorjahr, Abweichungen, bis Ist, Sortierung prüfen: node dwg.mjs model check, dann model scaffold.`);
    return { files, notes, measures };
}

/**
 * Dateien schreiben. Ohne force nur in einen leeren oder neuen Ordner; mit force werden die Dateien überschrieben
 * und Tabellen-Dateien, die nicht mehr vorkommen, entfernt.
 * @returns {string[]} geschriebene Pfade (absolut)
 */
export function writeModel(outDir, files, { force = false } = {}) {
    const dir = path.resolve(outDir);
    if (!/\.SemanticModel$/i.test(dir)) { throw new Error(`${outDir}: der Ordner muss auf .SemanticModel enden.`); }
    if (fs.existsSync(dir) && fs.readdirSync(dir).length && !force) { throw new Error(`${outDir} ist nicht leer. Überschreiben mit --force.`); }
    const tablesDir = path.join(dir, "definition", "tables");
    if (force && fs.existsSync(tablesDir)) {
        const keep = new Set(Object.keys(files).filter(f => f.startsWith("definition/tables/")).map(f => path.basename(f)));
        for (const f of fs.readdirSync(tablesDir)) { if (f.endsWith(".tmdl") && !keep.has(f)) { fs.rmSync(path.join(tablesDir, f)); } }
    }
    const out = [];
    for (const [rel, text] of Object.entries(files)) {
        const p = path.join(dir, ...rel.split("/"));
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
        out.push(p);
    }
    return out;
}
