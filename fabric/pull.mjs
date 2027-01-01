// dwg fabric pull: einen Bericht samt Semantikmodell aus einem Fabric-Workspace als PBIP-Ordner holen, nur lesend.
//
//   node dwg.mjs fabric pull --workspace <ws> --report <Name> --out <Ordner> [--model <Name>] [--model-workspace <ws>]
//                            [--no-model] [--force | --update] [--json]
//
// Ablauf mit der Anmeldung der Fabric CLI (fab auth login), ohne Token in dwg:
//   1. fab export "<ws>.Workspace/<Name>.Report" -o <Ordner> -f        → <Ordner>/<Name>.Report (PBIR)
//   2. Modell aus definition.pbir: byConnection nennt es (initial catalog=…, semanticmodelid=…), sonst --model;
//      nur mit ID: Name über fab api -A powerbi groups/<ws-ID>/datasets/<ID>
//   3. fab export "<ws>.Workspace/<Modell>.SemanticModel" -o <Ordner> -f → <Ordner>/<Modell>.SemanticModel (TMDL)
//   4. definition.pbir auf byPath ../<Modell>.SemanticModel (die Verbindung steht in definition.pbir.fabric) und
//      <Name>.pbip daneben: ein Projekt, das Power BI Desktop, MockupKitchen („Bestehendes Projekt“) und
//      `dwg deploy --pbip` öffnen.
// fab schreibt in einen Temp-Ordner neben dem Ziel; erst wenn alles da ist, kommen die Ordner an ihren Platz (ein
// Abbruch lässt das Ziel unverändert). <Ordner>/.dwg-fabric-pull.json merkt sich je Bericht Zeitpunkt, Workspace, Modell
// und die Prüfsumme der Definition: `dwg deploy --plan` warnt damit, dass der Bericht im Workspace ersetzt wird, und
// vergleicht, ob er sich dort seit dem Holen geändert hat.
// Im Workspace ändert sich nichts. Für MockupKitchen in der Claude-App: --json gibt Ordner, Modell-Workspace und
// Hinweise aus.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defaultRunner, toolCmd } from "../deploy/lib/deploy.mjs";
import { apiBody } from "./serve.mjs";

const strip = (s, suf) => String(s).trim().replace(new RegExp(`\\${suf}$`, "i"), "");
const fsSafe = s => String(s).replace(/[\\/:*?"<>|]+/g, "_");

/** Merkdatei im Zielordner: je geholtem Bericht Zeitpunkt, Workspace, Modell und Prüfsumme der Definition */
export const PULL_MARKER = ".dwg-fabric-pull.json";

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
 * Prüfsumme einer Berichts- oder Modelldefinition, wie fab export sie schreibt (Pfade und Inhalte; ohne .platform, .pbi
 * und die lokale Kopie der Verbindung). Gleiche Prüfsumme beim Holen und später heißt: im Service hat sich nichts geändert.
 */
export function reportHash(dir) {
    const h = crypto.createHash("sha256");
    const skip = new Set([".platform", ".pbi", "definition.pbir.fabric"]);
    const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            if (d === dir && skip.has(e.name)) { continue; }
            const p = path.join(d, e.name);
            h.update(path.relative(dir, p).split(path.sep).join("/") + "\0");
            if (e.isDirectory()) { walk(p); } else { h.update(fs.readFileSync(p)); h.update("\0"); }
        }
    };
    walk(dir);
    return h.digest("hex");
}

/** Merkdatei lesen: { reports: { "<Name>.Report": { … } } }, kaputt oder fehlend → leer */
export function readPullMarker(outDir) {
    try {
        const j = JSON.parse(fs.readFileSync(path.join(outDir, PULL_MARKER), "utf8"));
        return j && typeof j === "object" && j.reports && typeof j.reports === "object" ? j : { reports: {} };
    } catch { return { reports: {} }; }
}
/** Eintrag für einen Bericht ändern bzw. setzen (null löscht ihn) */
export function writePullMarker(outDir, reportDirName, entry) {
    const m = readPullMarker(outDir);
    if (entry) { m.reports[reportDirName] = entry; } else { delete m.reports[reportDirName]; }
    fs.writeFileSync(path.join(outDir, PULL_MARKER), JSON.stringify({ tool: "dwg fabric pull", ...m, reports: m.reports }, null, 2) + "\n");
}

/** Zeitstempel für den Namen eines beiseitegelegten Ordners: 20261221-112300 */
const stamp = d => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

/**
 * Vorschlag für einen neuen Zielordner neben dem alten, mit Datum: <out>-2026-12-21, gibt es dort den Bericht schon,
 * mit Uhrzeit (<out>-20261221-112300)
 */
export function freshOut(out, repName, when = new Date()) {
    const day = `${out}-${when.toISOString().slice(0, 10)}`;
    return fs.existsSync(path.join(day, repName)) ? `${out}-${stamp(when)}` : day;
}

/**
 * @param {object} o
 * @param {string} o.workspace  Workspace des Berichts
 * @param {string} o.report     Name des Berichts
 * @param {string} o.out        Zielordner (wird angelegt)
 * @param {string} [o.model]    Modell, wenn definition.pbir es nicht nennt
 * @param {string} [o.modelWorkspace] Workspace des Modells (sonst aus der Verbindung bzw. der des Berichts)
 * @param {boolean} [o.noModel] nur den Bericht
 * @param {boolean} [o.force]   einen früheren vollständigen Pull ersetzen (der alte Ordner wird beiseitegelegt, nicht gelöscht)
 * @param {boolean} [o.update]  auffrischen (für gebundene Workspaces in MockupKitchen): fehlt der Bericht im Ziel, wie ein
 *                              normaler Pull; liegt dort ein früherer Pull von dwg, nur dann ersetzen (wie --force), wenn
 *                              sich der Bericht im Workspace geändert hat. Ist nur das Modell neu, wird nur das Modell
 *                              ersetzt (modelChanged: true), der Bericht bleibt; sonst bleibt alles (unchanged: true)
 *
 * Wiederholbar: fab exportiert in einen Temp-Ordner neben dem Ziel (<out>/.dwg-pull-…); erst wenn Bericht (und Modell)
 * vollständig da sind, kommen sie an ihren Platz. Bricht fab ab (Timeout, Netz), bleibt das Ziel unverändert, und
 * derselbe Befehl läuft noch einmal.
 */
export async function pull(o, { runner = defaultRunner, env = process.env, log = () => {}, now = () => new Date() } = {}) {
    for (const k of ["workspace", "report", "out"]) { if (!o[k] || o[k] === true) { throw new Error(`--${k} fehlt.`); } }
    const ws = strip(o.workspace, ".Workspace"), rep = strip(o.report, ".Report");
    const out = path.resolve(o.out);
    const repName = `${fsSafe(rep)}.Report`;
    const repDir = path.join(out, repName);
    const known = readPullMarker(out).reports[repName];
    if (fs.existsSync(repDir)) {
        const fresh = freshOut(out, repName, now());
        if (!o.force && !o.update) {
            throw new Error(`${repDir} gibt es schon. Zwei Wege: einen neuen Zielordner wählen, z. B. --out "${fresh}", `
                + `oder --force: holt neu und legt den alten Ordner beiseite (${repName}.vorher-<Zeit>, nichts wird gelöscht).`);
        }
        // --force ersetzt nur einen vollständigen früheren Pull von dwg, nie ein eigenes Projekt im selben Ordner
        if (!known) { throw new Error(`${repDir} stammt nicht aus einem vollständigen dwg fabric pull (${PULL_MARKER} nennt ihn nicht). --force ersetzt ihn nicht: einen neuen Zielordner wählen, z. B. --out "${fresh}".`); }
    }
    fs.mkdirSync(out, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(out, ".dwg-pull-"));
    const fab = toolCmd("fab", env);
    const notes = [];
    const run = async (args, what) => {
        log(`> fab ${args.join(" ")}`);
        const r = await runner({ tool: "fab", cmd: fab, args, cwd: tmp, env });
        if (r.code === 127) { throw new Error(`Die Fabric CLI („${fab}“) wurde nicht gefunden. Installieren: pip install ms-fabric-cli, dann fab auth login.`); }
        if (r.code !== 0) {
            const txt = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
            if (/login|auth|token|unauthori/i.test(txt)) { throw new Error("Die Fabric CLI ist nicht angemeldet. Im Terminal: fab auth login. " + txt.slice(0, 300)); }
            const again = /time.?out|timed out|ECONNRESET|network/i.test(txt) ? `${/[.!?]$/.test(txt) ? "" : "."} Das Ziel ist unverändert, derselbe Befehl läuft noch einmal.` : "";
            throw new Error(`${what} gescheitert (fab ${args.slice(0, 2).join(" ")}, Exit ${r.code}): ${txt.slice(0, 500)}${again}`);
        }
        return r;
    };
    const moved = [];
    try {
        await run(["export", `${ws}.Workspace/${rep}.Report`, "-o", tmp, "-f"], `Bericht „${rep}“ holen`);
        const tRep = path.join(tmp, repName);
        const defDir = path.join(tRep, "definition");
        if (!fs.existsSync(defDir)) { throw new Error(`fab export hat keinen Ordner ${path.join(repName, "definition")} geschrieben. Der Bericht ist nicht im PBIR-Format (in Power BI Desktop als PBIR speichern bzw. die Vorschau „PBIR“ im Workspace einschalten).`); }
        // Stand im Service, wie geholt (vor dem Umstellen auf das lokale Modell): für den Vergleich vor dem Deploy
        const hash = reportHash(tRep);
        // --update und Bericht unverändert im Workspace: der Bericht bleibt, das Modell wird eigens verglichen
        const same = !!o.update && !!known && fs.existsSync(repDir) && known.reportHash === hash;
        const pagesOf = () => { try { return fs.readdirSync(path.join(repDir, "definition", "pages"), { withFileTypes: true }).filter(e => e.isDirectory()).length; } catch { return 0; } };
        const force = !!o.force || (!!o.update && !!known);

        let model = null, modelWs = o.modelWorkspace ? strip(o.modelWorkspace, ".Workspace") : null;
        const pbirFile = path.join(tRep, "definition.pbir");
        let pbir = null;
        try { pbir = JSON.parse(fs.readFileSync(pbirFile, "utf8").replace(/^\uFEFF/, "")); } catch { pbir = null; }
        if (!o.noModel) {
            // Bericht unverändert: auch seine Verbindung, das beim letzten Mal gefundene Modell gilt weiter
            const con = same && known.model ? { model: known.model, workspace: known.modelWorkspace, id: null } : connectionOf(pbir);
            model = o.model ? strip(o.model, ".SemanticModel") : con?.model ?? null;
            modelWs = modelWs ?? con?.workspace ?? ws;
            if (!model && con?.id) {
                // nur die ID: Name über die Power-BI-API (wie dwg fabric serve)
                try {
                    const id = (await run(["get", `${modelWs}.Workspace`, "-q", "id"], "Workspace-ID lesen")).stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
                    if (id) {
                        const r = await run(["api", "-A", "powerbi", `groups/${id}/datasets/${con.id}`, "-X", "get"], "Modellname lesen");
                        const { status, body } = apiBody(r.stdout);
                        if (status < 300 && body?.name) { model = body.name; }
                    }
                } catch (e) { if (!same) { throw e; } }   // der Bericht ist schon da und unverändert: nur das Modell fehlt weiter
            }
            if (!model && pbir?.datasetReference?.byPath) { notes.push("Der Bericht verweist schon auf ein lokales Modell (byPath); kein Modell geholt."); }
            else if (!model) { notes.push("Modell nicht erkannt (definition.pbir ohne Verbindung). Mit --model <Name> holen, sonst liest MockupKitchen nur den Bericht."); }
        }
        let modelDir = null, modelNew = false, modelHash = null;
        if (model) {
            modelDir = path.join(out, `${fsSafe(model)}.SemanticModel`);
            if (fs.existsSync(modelDir) && !force) { notes.push(`${path.basename(modelDir)} gibt es schon, nicht neu geholt.`); }
            else {
                try { await run(["export", `${modelWs}.Workspace/${model}.SemanticModel`, "-o", tmp, "-f"], `Modell „${model}“ holen`); modelNew = fs.existsSync(path.join(tmp, path.basename(modelDir))); }
                catch (e) { notes.push(`Modell „${model}“ nicht geholt (${e.message.split("\n")[0]}). ${fs.existsSync(modelDir) ? "Der frühere Stand des Modells bleibt." : "MockupKitchen liest dann nur den Bericht."}`); }
            }
            // wie geholt; ohne neues Modell gilt die Prüfsumme des letzten Holens weiter (nur für dasselbe Modell)
            modelHash = modelNew ? reportHash(path.join(tmp, path.basename(modelDir))) : known?.modelDir === path.basename(modelDir) ? known.modelHash ?? null : null;
            if (!modelNew && !fs.existsSync(modelDir)) { modelDir = null; }
        }
        // alles da: an den Platz; ein früherer Stand wird beiseitegelegt (<Name>.vorher-<Zeit>), nicht gelöscht
        const when = now();
        const place = (name, dst) => {
            if (fs.existsSync(dst)) {
                const old = `${dst}.vorher-${stamp(when)}`;
                fs.renameSync(dst, old);
                moved.push([old, dst]);
                notes.push(`Früherer Stand liegt unter ${path.basename(old)} (löschen, wenn er nicht mehr gebraucht wird).`);
            }
            fs.renameSync(path.join(tmp, name), dst);
        };
        // Lokales PBIP: definition.pbir auf das geholte Modell, Verbindung daneben aufheben
        const bindLocal = file => {
            let p = null;
            try { p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return; }
            if (!p?.datasetReference?.byConnection) { return; }
            fs.writeFileSync(file + ".fabric", JSON.stringify(p, null, 2) + "\n");
            fs.writeFileSync(file, JSON.stringify({ ...p, datasetReference: { byPath: { path: `../${path.basename(modelDir)}` } } }, null, 2) + "\n");
        };
        const pbip = path.join(out, `${fsSafe(rep)}.pbip`);
        const marker = path.join(out, PULL_MARKER);
        if (same) {
            // Modell neu, wenn es lokal fehlt oder weder dem zuletzt geholten noch dem lokalen Stand gleicht (Merkdateien
            // von vor dem Modellvergleich haben keine Prüfsumme). Eigene Änderungen am lokalen Modell allein ersetzen nichts.
            const modelChanged = modelNew && (!fs.existsSync(modelDir) || (known.modelHash !== modelHash && reportHash(modelDir) !== modelHash));
            if (modelChanged) { place(path.basename(modelDir), modelDir); bindLocal(path.join(repDir, "definition.pbir")); }
            if (modelNew) { writePullMarker(out, repName, { ...known, model, modelWorkspace: modelWs, modelDir: path.basename(modelDir), modelHash }); }
            const md = modelDir ?? (known.modelDir && fs.existsSync(path.join(out, known.modelDir)) ? path.join(out, known.modelDir) : null);
            notes.unshift(modelChanged ? "Bericht im Workspace unverändert, das Modell ist neu geholt." : "Im Workspace unverändert seit dem letzten Holen.");
            return { out, report: repDir, model: md, modelName: modelDir ? model : known.model ?? null, modelWorkspace: modelDir ? modelWs : known.modelWorkspace ?? null,
                pbip, pages: pagesOf(), workspace: ws, pulledAt: known.pulledAt ?? null, marker, unchanged: !modelChanged, changed: modelChanged, modelChanged, notes };
        }
        if (modelDir) { bindLocal(pbirFile); }
        place(repName, repDir);
        if (modelNew) { place(path.basename(modelDir), modelDir); }
        if (!fs.existsSync(pbip) || force) {
            fs.writeFileSync(pbip, JSON.stringify({ $schema: "https://developer.microsoft.com/json-schemas/fabric/pbip/pbipProperties/1.0.0/schema.json",
                version: "1.0", artifacts: [{ report: { path: repName } }], settings: { enableAutoRecovery: true } }, null, 2) + "\n");
        }
        const pulledAt = when.toISOString();
        writePullMarker(out, repName, { workspace: ws, report: rep, pulledAt, reportHash: hash, model: modelDir ? model : null, modelWorkspace: modelDir ? modelWs : null,
            modelDir: modelDir ? path.basename(modelDir) : null, modelHash });
        return { out, report: repDir, model: modelDir, modelName: modelDir ? model : null, modelWorkspace: modelDir ? modelWs : null, pbip, pages: pagesOf(), workspace: ws, pulledAt,
            marker, unchanged: false, changed: !!known, modelChanged: modelNew && !!known && known.modelHash !== modelHash, notes };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

/** --model für dwg deploy: Name, mit Workspace davor, wenn das Modell in einem anderen Workspace liegt */
export const deployModelArg = r => (r.modelName ? (r.modelWorkspace && r.modelWorkspace.toLowerCase() !== r.workspace.toLowerCase() ? `${r.modelWorkspace}/${r.modelName}` : r.modelName) : null);

/** Kommandozeile: dwg fabric pull … */
export const USAGE = `dwg fabric pull --workspace <ws> --report <Bericht> --out <Ordner> [--model <Modell>] [--model-workspace <ws>] [--no-model] [--force | --update] [--json]
  Holt Bericht und Semantikmodell mit deiner fab-Anmeldung als PBIP-Ordner (nur lesend). Nach einem Abbruch läuft
  derselbe Befehl noch einmal. Liegt der Bericht im Ziel schon: neuen --out wählen (z. B. mit Datum) oder --force
  (holt einen früheren Pull neu und legt den alten Ordner beiseite). --update: wie --force, aber nur, wenn sich der
  Bericht im Workspace geändert hat; ist nur das Modell neu, wird nur das Modell ersetzt, sonst bleibt alles, wie es ist.`;

export async function main(a, deps) {
    if (a.help || a.h) { console.log(USAGE); return 0; }
    const r = await pull({ workspace: a.workspace, report: a.report, out: a.out, model: a.model === true ? undefined : a.model,
        modelWorkspace: a["model-workspace"] === true ? undefined : a["model-workspace"], noModel: !!a["no-model"], force: !!a.force, update: !!a.update },
    { ...deps, log: a.json ? () => {} : s => console.error(s) });
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    if (r.unchanged) { console.log(`${path.basename(r.report)} ist im Workspace „${r.workspace}“ unverändert, ${r.out} bleibt, wie er ist.${r.notes.length > 1 ? `\n  ${r.notes.slice(1).join("\n  ")}` : ""}`); return 0; }
    console.log(`Geholt aus „${r.workspace}“: ${path.basename(r.report)} (${r.pages} Seiten)${r.model ? ` und ${path.basename(r.model)}` : ", ohne Modell"} nach ${r.out}`);
    if (r.notes.length) { console.log(`\nHinweise:\n  ${r.notes.join("\n  ")}`); }
    console.log(`\nWeiter: in MockupKitchen „Bestehendes Projekt“ und den Ordner ${r.out} wählen (danach „In DatenWG-Standards bringen“).`);
    const m = deployModelArg(r);
    console.log(`Zurück nach Fabric (neben die alten Seiten): node dwg.mjs deploy --spec <app-spec.json> --workspace "${r.workspace}"${m ? ` --model "${m}"` : " --model <Modell>"} --pbip "${r.out}" --add-only --no-app --plan`);
    console.log("Der Deploy ersetzt den Bericht im Workspace; der Plan vergleicht vorher, ob er sich seit dem Holen geändert hat.");
    return 0;
}
