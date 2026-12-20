// dwg fabric pull: einen Bericht samt Semantikmodell aus einem Fabric-Workspace als PBIP-Ordner holen, nur lesend.
//
//   node dwg.mjs fabric pull --workspace <ws> --report <Name> --out <Ordner> [--model <Name>] [--model-workspace <ws>]
//                            [--no-model] [--force] [--json]
//
// Ablauf mit der Anmeldung der Fabric CLI (fab auth login), ohne Token in dwg:
//   1. fab export "<ws>.Workspace/<Name>.Report" -o <Ordner> -f        → <Ordner>/<Name>.Report (PBIR)
//   2. Modell aus definition.pbir: byConnection nennt es (initial catalog=…, semanticmodelid=…), sonst --model;
//      nur mit ID: Name über fab api -A powerbi groups/<ws-ID>/datasets/<ID>
//   3. fab export "<ws>.Workspace/<Modell>.SemanticModel" -o <Ordner> -f → <Ordner>/<Modell>.SemanticModel (TMDL)
//   4. definition.pbir auf byPath ../<Modell>.SemanticModel (die Verbindung steht in definition.pbir.fabric) und
//      <Name>.pbip daneben: ein Projekt, das Power BI Desktop, MockupKitchen („Bestehendes Projekt“) und
//      `dwg deploy --pbip` öffnen.
// Im Workspace ändert sich nichts. Für MockupKitchen in der Claude-App: --json gibt Ordner und Hinweise aus.
import fs from "node:fs";
import path from "node:path";
import { defaultRunner, toolCmd } from "../deploy/lib/deploy.mjs";
import { apiBody } from "./serve.mjs";

const strip = (s, suf) => String(s).trim().replace(new RegExp(`\\${suf}$`, "i"), "");
const fsSafe = s => String(s).replace(/[\\/:*?"<>|]+/g, "_");

/** Verbindung aus definition.pbir: { model, workspace, id } (Felder, die drinstehen) */
export function connectionOf(pbir) {
    const cs = pbir?.datasetReference?.byConnection?.connectionString;
    if (typeof cs !== "string") { return null; }
    const part = k => { const m = new RegExp(`(?:^|;)\\s*${k}\\s*=\\s*("?)([^;"]*)\\1`, "i").exec(cs); return m ? m[2].trim() : null; };
    const src = part("data source");
    const ws = src && /powerbi:\/\/[^/]+\/[^/]+\/[^/]+\/(.+)$/i.exec(src)?.[1];
    return { model: part("initial catalog"), workspace: ws ? decodeURIComponent(ws) : null, id: part("semanticmodelid") };
}

/**
 * @param {object} o
 * @param {string} o.workspace  Workspace des Berichts
 * @param {string} o.report     Name des Berichts
 * @param {string} o.out        Zielordner (wird angelegt)
 * @param {string} [o.model]    Modell, wenn definition.pbir es nicht nennt
 * @param {string} [o.modelWorkspace] Workspace des Modells (sonst aus der Verbindung bzw. der des Berichts)
 * @param {boolean} [o.noModel] nur den Bericht
 * @param {boolean} [o.force]   vorhandene Ordner gleichen Namens ersetzen
 */
export async function pull(o, { runner = defaultRunner, env = process.env, log = () => {} } = {}) {
    for (const k of ["workspace", "report", "out"]) { if (!o[k] || o[k] === true) { throw new Error(`--${k} fehlt.`); } }
    const ws = strip(o.workspace, ".Workspace"), rep = strip(o.report, ".Report");
    const out = path.resolve(o.out);
    const repDir = path.join(out, `${fsSafe(rep)}.Report`);
    if (fs.existsSync(repDir) && !o.force) { throw new Error(`${repDir} gibt es schon. Anderen --out wählen oder --force (ersetzt den Ordner).`); }
    fs.mkdirSync(out, { recursive: true });
    const fab = toolCmd("fab", env);
    const notes = [];
    const run = async (args, what) => {
        log(`> fab ${args.join(" ")}`);
        const r = await runner({ tool: "fab", cmd: fab, args, cwd: out, env });
        if (r.code === 127) { throw new Error(`Die Fabric CLI („${fab}“) wurde nicht gefunden. Installieren: pip install ms-fabric-cli, dann fab auth login.`); }
        if (r.code !== 0) {
            const txt = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
            if (/login|auth|token|unauthori/i.test(txt)) { throw new Error("Die Fabric CLI ist nicht angemeldet. Im Terminal: fab auth login. " + txt.slice(0, 300)); }
            throw new Error(`${what} gescheitert (fab ${args.slice(0, 2).join(" ")}, Exit ${r.code}): ${txt.slice(0, 500)}`);
        }
        return r;
    };
    if (o.force) { fs.rmSync(repDir, { recursive: true, force: true }); }
    await run(["export", `${ws}.Workspace/${rep}.Report`, "-o", out, "-f"], `Bericht „${rep}“ holen`);
    const defDir = path.join(repDir, "definition");
    if (!fs.existsSync(defDir)) { throw new Error(`fab export hat keinen Ordner ${path.relative(out, defDir)} geschrieben. Der Bericht ist nicht im PBIR-Format (in Power BI Desktop als PBIR speichern bzw. die Vorschau „PBIR“ im Workspace einschalten).`); }

    let model = null, modelWs = o.modelWorkspace ? strip(o.modelWorkspace, ".Workspace") : null;
    const pbirFile = path.join(repDir, "definition.pbir");
    let pbir = null;
    try { pbir = JSON.parse(fs.readFileSync(pbirFile, "utf8").replace(/^\uFEFF/, "")); } catch { pbir = null; }
    if (!o.noModel) {
        const con = connectionOf(pbir);
        model = o.model ? strip(o.model, ".SemanticModel") : con?.model ?? null;
        modelWs = modelWs ?? con?.workspace ?? ws;
        if (!model && con?.id) {
            // nur die ID: Name über die Power-BI-API (wie dwg fabric serve)
            const id = (await run(["get", `${modelWs}.Workspace`, "-q", "id"], "Workspace-ID lesen")).stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
            if (id) {
                const r = await run(["api", "-A", "powerbi", `groups/${id}/datasets/${con.id}`, "-X", "get"], "Modellname lesen");
                const { status, body } = apiBody(r.stdout);
                if (status < 300 && body?.name) { model = body.name; }
            }
        }
        if (!model && pbir?.datasetReference?.byPath) { notes.push("Der Bericht verweist schon auf ein lokales Modell (byPath); kein Modell geholt."); }
        else if (!model) { notes.push("Modell nicht erkannt (definition.pbir ohne Verbindung). Mit --model <Name> holen, sonst liest MockupKitchen nur den Bericht."); }
    }
    let modelDir = null;
    if (model) {
        modelDir = path.join(out, `${fsSafe(model)}.SemanticModel`);
        if (o.force) { fs.rmSync(modelDir, { recursive: true, force: true }); }
        if (fs.existsSync(modelDir)) { notes.push(`${path.basename(modelDir)} gibt es schon, nicht neu geholt.`); }
        else {
            try { await run(["export", `${modelWs}.Workspace/${model}.SemanticModel`, "-o", out, "-f"], `Modell „${model}“ holen`); }
            catch (e) { notes.push(`Modell „${model}“ nicht geholt (${e.message.split("\n")[0]}). MockupKitchen liest dann nur den Bericht.`); }
        }
        if (!fs.existsSync(modelDir)) { modelDir = null; }
    }
    // Lokales PBIP: definition.pbir auf das geholte Modell, Verbindung daneben aufheben, .pbip-Datei
    if (modelDir && pbir?.datasetReference?.byConnection) {
        fs.writeFileSync(pbirFile + ".fabric", JSON.stringify(pbir, null, 2) + "\n");
        const local = { ...pbir, datasetReference: { byPath: { path: `../${path.basename(modelDir)}` } } };
        fs.writeFileSync(pbirFile, JSON.stringify(local, null, 2) + "\n");
    }
    const pbip = path.join(out, `${fsSafe(rep)}.pbip`);
    if (!fs.existsSync(pbip) || o.force) {
        fs.writeFileSync(pbip, JSON.stringify({ $schema: "https://developer.microsoft.com/json-schemas/fabric/pbip/pbipProperties/1.0.0/schema.json",
            version: "1.0", artifacts: [{ report: { path: path.basename(repDir) } }], settings: { enableAutoRecovery: true } }, null, 2) + "\n");
    }
    const pages = (() => { try { return fs.readdirSync(path.join(defDir, "pages"), { withFileTypes: true }).filter(e => e.isDirectory()).length; } catch { return 0; } })();
    return { out, report: repDir, model: modelDir, pbip, pages, workspace: ws, notes };
}

/** Kommandozeile: dwg fabric pull … */
export const USAGE = `dwg fabric pull --workspace <ws> --report <Bericht> --out <Ordner> [--model <Modell>] [--model-workspace <ws>] [--no-model] [--force] [--json]
  Holt Bericht und Semantikmodell mit deiner fab-Anmeldung als PBIP-Ordner (nur lesend).`;

export async function main(a, deps) {
    if (a.help || a.h) { console.log(USAGE); return 0; }
    const r = await pull({ workspace: a.workspace, report: a.report, out: a.out, model: a.model === true ? undefined : a.model,
        modelWorkspace: a["model-workspace"] === true ? undefined : a["model-workspace"], noModel: !!a["no-model"], force: !!a.force },
    { ...deps, log: a.json ? () => {} : s => console.error(s) });
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    console.log(`Geholt aus „${r.workspace}“: ${path.basename(r.report)} (${r.pages} Seiten)${r.model ? ` und ${path.basename(r.model)}` : ", ohne Modell"} nach ${r.out}`);
    if (r.notes.length) { console.log(`\nHinweise:\n  ${r.notes.join("\n  ")}`); }
    console.log(`\nWeiter: in MockupKitchen „Bestehendes Projekt“ und den Ordner ${r.out} wählen (danach „In DatenWG-Standards bringen“).`);
    console.log(`Zurück nach Fabric (neben die alten Seiten): node dwg.mjs deploy --spec <app-spec.json> --workspace "${r.workspace}" --pbip "${r.out}" --add-only --no-app --plan`);
    return 0;
}
