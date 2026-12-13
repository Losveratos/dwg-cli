// dwg fabric serve: kleiner MCP-Server über stdio (JSON-RPC 2.0, eine Nachricht je Zeile, ohne SDK) für StoryKitchen
// und andere Agenten. Er fragt Semantikmodelle mit der vorhandenen Anmeldung der Fabric CLI ab (`fab auth login`):
// jede Anfrage läuft als `fab api -A powerbi …`, ein Token sieht dieser Server nie. Nur lesend:
//   find_models  Semantikmodelle der Arbeitsbereiche, auf die man Zugriff hat (optional nach Name und Arbeitsbereich)
//   execute_dax  DAX über die REST-API executeQueries (geht auch ohne Kapazität, also mit Pro)
//   fab_status   Anmeldung prüfen
// In Claude Desktop als lokaler Server „dwg-fabric“ eintragen (command node, args [<dwg>/dwg.mjs, fabric, serve]).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { defaultRunner, jsonOf, toolCmd } from "../deploy/lib/deploy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };

export const TOOLS = [
    { name: "find_models", title: "Semantikmodelle finden", annotations: ro,
        description: "Listet Semantikmodelle aus den Arbeitsbereichen, auf die die angemeldete Fabric CLI Zugriff hat. query filtert nach Teil des Modellnamens, workspace nach Name oder ID des Arbeitsbereichs. Lists semantic models the signed-in Fabric CLI can access.",
        inputSchema: { type: "object", additionalProperties: false, properties: { query: { type: "string", description: "Teil des Modellnamens, leer oder * für alle" }, workspace: { type: "string", description: "Optional: Name oder ID des Arbeitsbereichs" } } } },
    { name: "execute_dax", title: "DAX abfragen", annotations: ro,
        description: "Führt eine DAX-Abfrage (EVALUATE …) gegen ein Semantikmodell aus, über die Power-BI-REST-API executeQueries mit der Anmeldung der Fabric CLI. Antwort: columns und rows. Runs a DAX query via executeQueries.",
        inputSchema: { type: "object", additionalProperties: false, required: ["semanticModelId", "query"], properties: {
            semanticModelId: { type: "string", description: "ID des Semantikmodells (GUID)" }, workspaceId: { type: "string", description: "Optional: ID des Arbeitsbereichs" },
            query: { type: "string", description: "DAX-Abfrage, beginnt mit EVALUATE" }, maxRows: { type: "integer", description: "Optional: höchstens so viele Zeilen zurückgeben" } } } },
    { name: "fab_status", title: "Anmeldung prüfen", annotations: ro,
        description: "Prüft, ob die Fabric CLI angemeldet ist und die Power-BI-API erreicht. Checks the Fabric CLI sign-in.",
        inputSchema: { type: "object", additionalProperties: false, properties: {} } },
];

/** Antwort von fab api: {status_code, text} oder direkt JSON */
export function apiBody(stdout) {
    const j = jsonOf(stdout ?? "");
    if (!j) { return { status: 0, body: null }; }
    const status = Number(j.status_code ?? j.statusCode ?? 200);
    let body = "text" in j ? j.text : j;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* Text bleibt */ } }
    return { status, body };
}

/** Ergebnis von executeQueries als columns + rows; Spaltennamen ohne Tabellen-Präfix und Klammern, wie bei INFO-Abfragen üblich */
export function tableOf(body, maxRows) {
    const err = body?.error ?? body?.results?.[0]?.error ?? body?.results?.[0]?.tables?.[0]?.error;
    if (err) { throw new Error("Power BI meldet: " + (err.pbi?.error?.details?.map(d => d.detail?.value).filter(Boolean).join(" ") || err.message || JSON.stringify(err).slice(0, 400))); }
    const rows = body?.results?.[0]?.tables?.[0]?.rows;
    if (!Array.isArray(rows)) { throw new Error("Unerwartete Antwort von executeQueries: " + JSON.stringify(body).slice(0, 300)); }
    const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const nice = keys.map(k => { const m = /\[([^\]]+)\]$/.exec(k); return m ? m[1] : k; });
    const columns = nice.map((n, i) => (nice.indexOf(n) === i ? n : keys[i]));
    const take = maxRows > 0 ? rows.slice(0, maxRows) : rows;
    return { columns, rows: take.map(r => keys.map(k => (k in r ? r[k] : null))), rowCount: rows.length, truncated: take.length < rows.length };
}

export function createServer({ runner = defaultRunner, env = process.env, log = () => {} } = {}) {
    const fab = toolCmd("fab", env);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-fabric-"));
    let n = 0;
    const api = async (endpoint, { method = "get", body } = {}) => {
        const args = ["api", "-A", "powerbi", endpoint, "-X", method];
        if (body !== undefined) {
            const file = path.join(tmp, `q${++n}.json`);
            // fab api -i liest nicht als UTF-8: ASCII-sicher schreiben
            fs.writeFileSync(file, JSON.stringify(body).replace(/[\u007f-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
            args.push("-i", file);
        }
        log(`> fab ${args.slice(0, 4).join(" ")}`);
        const r = await runner({ tool: "fab", cmd: fab, args, cwd: tmp });
        if (r.code === 127) { throw new Error(`Die Fabric CLI („${fab}“) wurde nicht gefunden. Installieren: pip install ms-fabric-cli, dann fab auth login.`); }
        const out = [r.stdout, r.stderr].filter(Boolean).join("\n");
        if (r.code !== 0) {
            if (/login|auth|token|unauthori/i.test(out)) { throw new Error("Die Fabric CLI ist nicht angemeldet. Im Terminal: fab auth login. " + out.trim().slice(0, 300)); }
            throw new Error(`fab api ${endpoint} gescheitert (Exit ${r.code}): ${out.trim().slice(0, 500)}`);
        }
        const { status, body: b } = apiBody(r.stdout);
        if (status >= 400) {
            if (status === 401) { throw new Error("Power BI lehnt die Anmeldung ab (401). Im Terminal: fab auth login, dann noch einmal."); }
            if (status === 403) { throw new Error("Kein Zugriff (403). Für DAX braucht es Build-Recht auf dem Modell, und die Mandanteneinstellung „Dataset Execute Queries REST API“ muss an sein."); }
            throw new Error(`Power BI antwortet mit HTTP ${status}: ${JSON.stringify(b).slice(0, 400)}`);
        }
        return b;
    };
    const text = (obj, isError) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj) }], ...(typeof obj === "object" && !isError ? { structuredContent: Array.isArray(obj) ? { items: obj } : obj } : {}), ...(isError ? { isError: true } : {}) });

    const tools = {
        async fab_status() {
            const g = await api("groups?$top=1");
            return text({ ok: true, hinweis: "Fabric CLI angemeldet, Power-BI-API erreichbar.", arbeitsbereiche: (g?.value ?? []).length ? "ja" : "keiner sichtbar" });
        },
        async find_models({ query = "", workspace = "" } = {}) {
            const q = String(query).trim().replace(/^\*$/, "").toLowerCase(), w = String(workspace).trim();
            const groups = (await api("groups"))?.value ?? [];
            let list = w ? groups.filter(g => g.id.toLowerCase() === w.toLowerCase() || String(g.name).toLowerCase() === w.toLowerCase()) : groups;
            if (w && !list.length && /^(my workspace|mein arbeitsbereich|me)$/i.test(w)) { list = [{ id: "me", name: "My workspace" }]; }
            if (w && !list.length) { throw new Error(`Arbeitsbereich „${w}“ nicht gefunden. Sichtbar: ${groups.slice(0, 15).map(g => g.name).join(", ") || "keiner"}.`); }
            if (!w) { list = [{ id: "me", name: "My workspace" }, ...list]; }
            const out = [];
            for (let i = 0; i < Math.min(list.length, 40); i += 4) {
                const part = await Promise.all(list.slice(i, i + 4).map(async g => {
                    try { return ((await api(g.id === "me" ? "datasets" : `groups/${g.id}/datasets`))?.value ?? []).map(d => ({ id: d.id, name: d.name, type: "SemanticModel", workspaceId: g.id === "me" ? undefined : g.id, workspace: g.name })); }
                    catch { return []; }
                }));
                out.push(...part.flat());
            }
            const hits = out.filter(d => !q || String(d.name).toLowerCase().includes(q));
            return text({ items: hits.slice(0, 50), total: hits.length });
        },
        async execute_dax({ semanticModelId, workspaceId, query, maxRows } = {}) {
            if (!GUID.test(String(semanticModelId || ""))) { throw new Error("semanticModelId muss die ID des Modells sein (GUID)."); }
            if (!/^\s*(define|evaluate)\b/i.test(String(query || ""))) { throw new Error("query muss eine DAX-Abfrage sein (EVALUATE …)."); }
            const ep = (workspaceId && GUID.test(workspaceId) ? `groups/${workspaceId}/` : "") + `datasets/${semanticModelId}/executeQueries`;
            const b = await api(ep, { method: "post", body: { queries: [{ query }], serializerSettings: { includeNulls: true } } });
            return text(tableOf(b, Number(maxRows) || 0));
        },
    };

    async function handle(msg) {
        const { id, method, params = {} } = msg;
        switch (method) {
            case "initialize": return { protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
                capabilities: { tools: { listChanged: false } }, serverInfo: { name: "dwg-fabric", title: "dwg · Fabric über die Fabric CLI", version: VERSION },
                instructions: "Semantikmodelle mit der Anmeldung der Fabric CLI lesen: find_models, dann execute_dax mit der Modell-ID. Nur lesend." };
            case "ping": return {};
            case "tools/list": return { tools: TOOLS };
            case "resources/list": return { resources: [] };
            case "prompts/list": return { prompts: [] };
            case "tools/call": {
                const fn = tools[params.name];
                if (!fn) { throw Object.assign(new Error(`Werkzeug ${params.name} gibt es nicht.`), { code: -32602 }); }
                try { return await fn(params.arguments ?? {}); } catch (e) { return text("Fehler: " + e.message, true); }
            }
            default:
                if (id === undefined) { return undefined; }
                throw Object.assign(new Error(`Methode ${method} gibt es nicht.`), { code: -32601 });
        }
    }
    const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* egal */ } };
    return { handle, tools, cleanup };
}

export async function main(_argv, { input = process.stdin, output = process.stdout, runner, env } = {}) {
    const s = createServer({ runner, env, log: m => process.stderr.write(`[dwg-fabric] ${m}\n`) });
    const write = o => output.write(JSON.stringify(o) + "\n");
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    const open = new Set();
    rl.on("line", line => {
        if (!line.trim()) { return; }
        let msg; try { msg = JSON.parse(line); } catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "kein JSON" } }); return; }
        if (msg.method === undefined) { return; }
        const p = s.handle(msg).then(result => { if (msg.id !== undefined && result !== undefined) { write({ jsonrpc: "2.0", id: msg.id, result }); } },
            e => { if (msg.id !== undefined) { write({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32603, message: e.message } }); } });
        open.add(p); p.finally(() => open.delete(p));
    });
    await new Promise(resolve => rl.on("close", resolve));
    await Promise.allSettled([...open]);
    s.cleanup();
}

/** dwg fabric check: Anmeldung und Power-BI-Zugriff im Terminal prüfen */
export async function check({ runner, env } = {}) {
    const s = createServer({ runner, env });
    try { const r = await s.tools.fab_status(); console.log("ok: " + JSON.parse(r.content[0].text).hinweis); return 0; }
    catch (e) { console.error(e.message); return 1; }
    finally { s.cleanup(); }
}
