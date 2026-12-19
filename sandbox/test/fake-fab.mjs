// Attrappe für fab bei dwg sandbox up, promote und doctor (Muster: deploy/test/fake-runner.mjs): kein Fabric-Zugriff.
// Zustand je Runner: Lakehouse, Ordner und Kennzeichnung _Sandbox.csv da oder nicht, Schemas, SQL-Endpunkt erst nach n
// Abfragen bereit, ein Befehl scheitert. fab table schema liefert die Spalten der geladenen CSV mit Typen aus o.types
// (sonst aus den Werten geschätzt). fab import prüft die Kopie: absoluter Pfad, Sandbox-Endpunkt in expressions.tmdl,
// _Sandbox, keine .dwg-sandbox.json, keine Rollen (bei realImport umgekehrt: kein _Sandbox, keine Markierung).
import fs from "node:fs";
import path from "node:path";

export const IDS = {
    workspace: "11111111-1111-4111-8111-111111111111",
    model: "22222222-2222-4222-8222-222222222222",
    lakehouse: "55555555-5555-4555-8555-555555555555",
    sql: "66666666-6666-4666-8666-666666666666",
};
export const HOST = "abcdefghijklmnop-sbx01.datawarehouse.fabric.microsoft.com";

/** Typ aus Werten schätzen (wie ein CSV-Import mit Typerkennung) */
function guess(values) {
    const v = values.filter(x => x !== "");
    if (!v.length) { return "string"; }
    if (v.every(x => /^-?\d+$/.test(x))) { return "long"; }
    if (v.every(x => /^-?\d+(\.\d+)?$/.test(x))) { return "double"; }
    if (v.every(x => /^\d{4}-\d{2}-\d{2}/.test(x))) { return "timestamp"; }
    if (v.every(x => /^(true|false)$/i.test(x))) { return "boolean"; }
    return "string";
}

/**
 * @param {object} [o]
 * @param {object[]} [o.calls]      sammelt { tool, args }
 * @param {boolean} [o.lakehouse]   Lakehouse schon da
 * @param {boolean} [o.folder]      Files/sandbox schon da
 * @param {boolean} [o.marker]      Files/sandbox/_Sandbox.csv schon da
 * @param {boolean} [o.schemas]     Lakehouse mit Schemas (defaultSchema)
 * @param {number} [o.readyAfter]   SQL-Endpunkt ab der n-ten Abfrage bereit (1 = sofort)
 * @param {{match: string, out?: string}} [o.fail] Befehl, dessen Zeile match enthält, scheitert (Ausgabe out)
 * @param {object[]} [o.imports]    sammelt geprüfte Importe { src, expressions, sandbox, state, roles, args }
 * @param {Function} [o.types]      (entity, spalte) => Typ im Lakehouse (Spark), sonst geschätzt
 * @param {boolean} [o.realImport]  Import eines echten Modells erwartet (promote)
 * @param {string[]} [o.workspaces] Ausgabe von fab ls
 */
export function fakeFab({ calls = [], lakehouse = false, folder = false, marker = false, schemas = false, readyAfter = 1, fail, imports = [], types, realImport = false, workspaces = [] } = {}) {
    const st = { lakehouse, folder: folder || marker, marker, endpointCalls: 0, files: new Map(), tables: new Map() };
    return async ({ tool, args }) => {
        calls.push({ tool, args });
        const line = args.join(" ");
        if (tool !== "fab") { return { code: 127, stdout: "", stderr: `Attrappe kennt ${tool} nicht` }; }
        if (fail && line.includes(fail.match)) {
            return { code: 1, stdout: fail.out ?? `x [${fail.match}] Fehler der Attrappe: Tabelle kann nicht geladen werden\n  Ursache: DeltaTableLoadFailed\n  Request Id: 00000000-dead-beef-0000-000000000000\n`, stderr: "" };
        }
        const [cmd, p] = args;
        if (cmd === "ls") { return { code: 0, stdout: workspaces.map(w => `${w}\n`).join(""), stderr: "" }; }
        if (cmd === "exists") {
            const there = p.endsWith("/Files/sandbox/_Sandbox.csv") ? st.marker : p.endsWith("/Files/sandbox") ? st.folder : p.endsWith(".Lakehouse") ? st.lakehouse : true;
            return { code: 0, stdout: `* ${there}\n`, stderr: "" };
        }
        if (cmd === "mkdir") {
            if (p.endsWith("/Files/sandbox")) { if (!st.lakehouse) { return { code: 1, stdout: "", stderr: "Lakehouse fehlt" }; } st.folder = true; }
            else { st.lakehouse = true; }
            return { code: 0, stdout: `* '${p}' created\n`, stderr: "" };
        }
        if (cmd === "cp") {
            if (!path.isAbsolute(p) || !fs.existsSync(p)) { return { code: 1, stdout: "", stderr: `Only supported for Lakehouse/Files (Pfad nicht absolut oder fehlt: ${p})` }; }
            if (!st.folder) { return { code: 1, stdout: "", stderr: "Zielordner fehlt" }; }
            st.files.set(args[2], p);
            if (args[2].endsWith("/Files/sandbox/_Sandbox.csv")) { st.marker = true; }
            return { code: 0, stdout: "* Files copied successfully\n", stderr: "" };
        }
        if (cmd === "table" && args[1] === "load") {
            const fmt = args[args.indexOf("--format") + 1];
            if (fmt !== "format=csv,header=true" || args[args.indexOf("--mode") + 1] !== "overwrite") { return { code: 1, stdout: "", stderr: `unerwartete Optionen: ${line}` }; }
            const file = args[args.indexOf("--file") + 1];
            if (!st.files.has(file)) { return { code: 1, stdout: "", stderr: `Datei fehlt im Lakehouse: ${file}` }; }
            st.tables.set(args[2], st.files.get(file));
            return { code: 0, stdout: `* Data loaded into '${args[2]}'\n`, stderr: "" };
        }
        if (cmd === "table" && args[1] === "schema") {
            const local = st.tables.get(args[2]);
            if (!local) { return { code: 1, stdout: "", stderr: `Tabelle fehlt: ${args[2]}` }; }
            const rows = fs.readFileSync(local, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map(l => l.split(","));
            const entity = args[2].split("/").pop();
            const lines = rows[0].map((c, i) => `${c}: ${types ? types(entity, c) : guess(rows.slice(1).map(r => r[i] ?? ""))}`);
            return { code: 0, stdout: `root\n${lines.map(l => ` |-- ${l} (nullable = true)`).join("\n")}\n`, stderr: "" };
        }
        if (cmd === "get" && args[3] === "properties") {
            return { code: 0, stdout: `${JSON.stringify({ oneLakeTablesPath: "https://onelake.dfs.fabric.microsoft.com/x/y/Tables", ...(schemas ? { defaultSchema: "dbo" } : {}) }, null, 2)}\n`, stderr: "" };
        }
        if (cmd === "get" && args[3] === "properties.sqlEndpointProperties") {
            st.endpointCalls++;
            const ready = st.endpointCalls >= readyAfter;
            return { code: 0, stdout: `${JSON.stringify(ready ? { connectionString: HOST, id: IDS.sql, provisioningStatus: "Success" } : { connectionString: null, id: null, provisioningStatus: "InProgress" }, null, 2)}\n`, stderr: "" };
        }
        if (cmd === "get" && args[3] === "id") {
            const id = p.endsWith(".SemanticModel") ? IDS.model : p.endsWith(".Lakehouse") ? IDS.lakehouse : IDS.workspace;
            return { code: 0, stdout: `${id}\n`, stderr: "" };
        }
        if (cmd === "import") {
            const src = args[args.indexOf("-i") + 1];
            if (!path.isAbsolute(src)) { return { code: 1, stdout: "", stderr: `Pfad nicht absolut: ${src}` }; }
            const ef = path.join(src, "definition", "expressions.tmdl");
            const expressions = fs.existsSync(ef) ? fs.readFileSync(ef, "utf8") : "";
            const sandbox = fs.existsSync(path.join(src, "definition", "tables", "_Sandbox.tmdl"));
            const state = fs.existsSync(path.join(src, ".dwg-sandbox.json"));
            const roles = fs.existsSync(path.join(src, "definition", "roles"));
            const pbi = fs.existsSync(path.join(src, ".pbi"));
            imports.push({ src, expressions, sandbox, state, roles, pbi, args });
            const good = realImport ? !sandbox && !state && !pbi
                : expressions.includes(`Sql.Database("${HOST}", "${IDS.sql}")`) && sandbox && !state && !roles && !pbi;
            return good ? { code: 0, stdout: `* '${args[1]}' imported\n`, stderr: "" } : { code: 1, stdout: "", stderr: `Kopie nicht wie erwartet: ${expressions}` };
        }
        return { code: 1, stdout: "", stderr: `Attrappe: unbekannter Aufruf fab ${line}` };
    };
}

/** für DWG_DEPLOY_RUNNER (CLI im Test): ein Zustand je Prozess, Lakehouse fehlt anfangs, Endpunkt sofort bereit */
let shared = null;
export default async function runner(req) {
    shared ??= fakeFab({ workspaces: (process.env.DWG_FAKE_WORKSPACES ?? "").split(",").filter(Boolean) });
    const r = await shared(req);
    if (process.env.DWG_FAKE_LOG) { fs.appendFileSync(process.env.DWG_FAKE_LOG, JSON.stringify({ tool: req.tool, args: req.args }) + "\n"); }
    return r;
}
