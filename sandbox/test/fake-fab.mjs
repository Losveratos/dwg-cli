// Attrappe für fab bei dwg sandbox up (Muster: deploy/test/fake-runner.mjs): kein Fabric-Zugriff.
// Zustand je Runner: Lakehouse und Ordner da oder nicht, SQL-Endpunkt erst nach n Abfragen bereit, ein Befehl scheitert.
// fab import prüft die Kopie: absoluter Pfad, Sandbox-Endpunkt in expressions.tmdl, _Sandbox, keine .dwg-sandbox.json.
import fs from "node:fs";
import path from "node:path";

export const IDS = {
    workspace: "11111111-1111-4111-8111-111111111111",
    model: "22222222-2222-4222-8222-222222222222",
    lakehouse: "55555555-5555-4555-8555-555555555555",
    sql: "66666666-6666-4666-8666-666666666666",
};
export const HOST = "abcdefghijklmnop-sbx01.datawarehouse.fabric.microsoft.com";

/**
 * @param {object} [o]
 * @param {object[]} [o.calls]      sammelt { tool, args }
 * @param {boolean} [o.lakehouse]   Lakehouse schon da
 * @param {boolean} [o.folder]      Files/sandbox schon da
 * @param {number} [o.readyAfter]   SQL-Endpunkt ab der n-ten Abfrage bereit (1 = sofort)
 * @param {{match: string}} [o.fail] Befehl, dessen Zeile match enthält, scheitert
 * @param {object[]} [o.imports]    sammelt geprüfte Importe { src, expressions, sandbox }
 */
export function fakeFab({ calls = [], lakehouse = false, folder = false, readyAfter = 1, fail, imports = [] } = {}) {
    const st = { lakehouse, folder, endpointCalls: 0 };
    return async ({ tool, args }) => {
        calls.push({ tool, args });
        const line = args.join(" ");
        if (tool !== "fab") { return { code: 127, stdout: "", stderr: `Attrappe kennt ${tool} nicht` }; }
        if (fail && line.includes(fail.match)) {
            return { code: 1, stdout: `x [${fail.match}] Fehler der Attrappe: Tabelle kann nicht geladen werden\n  Ursache: DeltaTableLoadFailed\n  Request Id: 00000000-dead-beef-0000-000000000000\n`, stderr: "" };
        }
        const [cmd, p] = args;
        if (cmd === "exists") {
            const there = p.endsWith("/Files/sandbox") ? st.folder : p.endsWith(".Lakehouse") ? st.lakehouse : true;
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
            return { code: 0, stdout: "* Files copied successfully\n", stderr: "" };
        }
        if (cmd === "table" && args[1] === "load") {
            const fmt = args[args.indexOf("--format") + 1];
            if (fmt !== "format=csv,header=true" || args[args.indexOf("--mode") + 1] !== "overwrite") { return { code: 1, stdout: "", stderr: `unerwartete Optionen: ${line}` }; }
            return { code: 0, stdout: `* Data loaded into '${args[2]}'\n`, stderr: "" };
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
            const expressions = fs.readFileSync(path.join(src, "definition", "expressions.tmdl"), "utf8");
            const sandbox = fs.existsSync(path.join(src, "definition", "tables", "_Sandbox.tmdl"));
            const state = fs.existsSync(path.join(src, ".dwg-sandbox.json"));
            imports.push({ src, expressions, sandbox, state, args });
            const good = expressions.includes(`Sql.Database("${HOST}", "${IDS.sql}")`) && sandbox && !state;
            return good ? { code: 0, stdout: `* '${args[1]}' imported\n`, stderr: "" } : { code: 1, stdout: "", stderr: `Kopie nicht auf Sandbox: ${expressions}` };
        }
        return { code: 1, stdout: "", stderr: `Attrappe: unbekannter Aufruf fab ${line}` };
    };
}

/** für DWG_DEPLOY_RUNNER (CLI im Test): ein Zustand je Prozess, Lakehouse fehlt anfangs, Endpunkt sofort bereit */
let shared = null;
export default async function runner(req) {
    shared ??= fakeFab();
    const r = await shared(req);
    if (process.env.DWG_FAKE_LOG) { fs.appendFileSync(process.env.DWG_FAKE_LOG, JSON.stringify({ tool: req.tool, args: req.args }) + "\n"); }
    return r;
}
