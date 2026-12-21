// Attrappe für fab, te, pbir und rayfin (DWG_DEPLOY_RUNNER): kein Fabric-Zugriff. dwg-Befehle laufen echt.
// Jeder Aufruf landet als JSON-Zeile in DWG_FAKE_LOG; DWG_FAKE_FAIL=<tool>:<teil der Argumente> lässt einen scheitern.
import fs from "node:fs";
import path from "node:path";
import { defaultRunner } from "../lib/deploy.mjs";

export const IDS = {
    workspace: "11111111-1111-4111-8111-111111111111",
    model: "22222222-2222-4222-8222-222222222222",
    report: "33333333-3333-4333-8333-333333333333",
    app: "44444444-4444-4444-8444-444444444444",
};

/** Antwort der Attrappe; fail: { tool, match }; service: Report-Ordner, den fab export als Stand im Workspace liefert */
export function fakeAnswer({ tool, args }, { fail, service = process.env.DWG_FAKE_SERVICE } = {}) {
    const line = args.join(" ");
    if (fail && fail.tool === tool && line.includes(fail.match)) {
        return { code: 1, stdout: `x [${fail.match}] Fehler der Attrappe: Item kann nicht angelegt werden\n  Ursache: PowerBIEntityNotFound\n  Request Id: 00000000-dead-beef-0000-000000000000\n`, stderr: "" };
    }
    if (tool === "fab" && args[0] === "get") {
        const p = args[1];
        const id = p.endsWith(".SemanticModel") ? IDS.model : p.endsWith(".Report") ? IDS.report : IDS.workspace;
        return { code: 0, stdout: `${id}\n`, stderr: "" };
    }
    if (tool === "fab" && args[0] === "export") {
        if (!service) { return { code: 1, stdout: "", stderr: "[NotFound] Attrappe ohne Stand im Workspace" }; }
        const out = args[args.indexOf("-o") + 1];
        fs.cpSync(service, path.join(out, args[1].split("/").pop()), { recursive: true });
        return { code: 0, stdout: "Exported\n", stderr: "" };
    }
    if (tool === "fab" && args[0] === "import") {
        const src = args[args.indexOf("-i") + 1];
        if (!path.isAbsolute(src)) { return { code: 1, stdout: "", stderr: `Only supported for Lakehouse/Files (Pfad nicht absolut: ${src})` }; }
        const pbir = JSON.parse(fs.readFileSync(path.join(src, "definition.pbir"), "utf8"));
        const ok = pbir.datasetReference?.byConnection?.connectionString === `semanticmodelid=${IDS.model}` && !pbir.datasetReference.byPath;
        return ok ? { code: 0, stdout: `* '${args[1]}' imported\n`, stderr: "" } : { code: 1, stdout: "", stderr: `definition.pbir ohne byConnection: ${JSON.stringify(pbir)}` };
    }
    if (tool === "fab" && args[0] === "api") {
        const body = JSON.parse(fs.readFileSync(args[args.indexOf("-i") + 1], "utf8"));
        const rebind = args[3].endsWith("/Rebind");
        const status = rebind ? (body.datasetId === IDS.model ? 200 : 400) : 202;
        return { code: 0, stdout: `{\n  "status_code": ${status},\n  "text": ""\n}\n`, stderr: "" };
    }
    if (tool === "te" || tool === "pbir") { return { code: 0, stdout: "0 errors\n", stderr: "" }; }
    if (tool === "rayfin") {
        return { code: 0, stdout: `Deploying...\n${JSON.stringify({ status: "success", deployment: { rayfinItemId: IDS.app, itemName: "dwg-test", fabricPortalUrl: "https://app.fabric.microsoft.com/groups/x/appbackends/y", hostingUrl: "https://test-app.webapp.fabricapps.net" }, skippedConnectors: [], warnings: [] })}\n`, stderr: "" };
    }
    return { code: 127, stdout: "", stderr: `Attrappe kennt ${tool} nicht` };
}

/** Runner-Fabrik: calls sammelt die Aufrufe */
export function fakeRunner({ calls = [], fail, dwg = defaultRunner, service } = {}) {
    return async req => {
        calls.push({ tool: req.tool, args: req.tool === "dwg" ? req.args.slice(1) : req.tool === "rayfin" ? req.args.slice(1) : req.args, cwd: req.cwd });
        if (req.tool === "dwg") { return dwg(req); }
        return fakeAnswer({ tool: req.tool, args: req.tool === "rayfin" ? req.args.slice(1) : req.args }, { fail, service });
    };
}

/** für DWG_DEPLOY_RUNNER (CLI und MCP im Test) */
export default async function runner(req) {
    const fail = process.env.DWG_FAKE_FAIL ? { tool: process.env.DWG_FAKE_FAIL.split(":")[0], match: process.env.DWG_FAKE_FAIL.split(":").slice(1).join(":") } : undefined;
    const calls = [];
    const r = await fakeRunner({ calls, fail })(req);
    if (process.env.DWG_FAKE_LOG) { fs.appendFileSync(process.env.DWG_FAKE_LOG, JSON.stringify(calls[0]) + "\n"); }
    return r;
}
