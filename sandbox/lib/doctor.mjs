// dwg sandbox doctor: Ist die Umgebung so, dass ein Agent keine echten Daten sieht?
//
//   doctor(o)          fab ls (Workspaces der angemeldeten Identität) und Dateien im und neben dem Modellordner
//   formatDoctor(r)    Ergebnis als Text
//
// Rot: die fab-Identität sieht Workspaces außer Sandbox-Workspaces; Datencache .pbi/cache.abf oder *.pbix im bzw.
// neben dem Modellordner; .dwg-sandbox.json in alter Form (mit Verbindung). Gelb: fab ls gescheitert, persönlicher
// Workspace sichtbar, genannter Workspace nicht sichtbar. Grün: was passt.
import fs from "node:fs";
import path from "node:path";
import { defaultRunner, toolCmd, isSandboxWorkspace, workspacePatternOf } from "../../deploy/lib/deploy.mjs";
import { parseLs } from "./schema.mjs";
import { maskText, STATE_FILE } from "./swap.mjs";
import { UsageError } from "./errors.mjs";

const LEVELS = ["red", "yellow", "green"];
const list = (xs, max = 5) => `${xs.slice(0, max).map(x => `„${x}“`).join(", ")}${xs.length > max ? ` und ${xs.length - max} weitere` : ""}`;

/**
 * @param {object} [o]
 * @param {Function} [o.runner]     ({tool, cmd, args, cwd}) => Promise<{code, stdout, stderr}>
 * @param {string} [o.workspace]    Sandbox-Workspace, in dem gearbeitet wird
 * @param {string} [o.modelDir]     X.SemanticModel: Datencache und .pbix daneben prüfen
 * @param {RegExp|string} [o.workspacePattern]
 * @returns {Promise<{ findings: {level, code, text}[], counts: {red, yellow, green} }>}
 */
export async function doctor({ runner = defaultRunner, workspace, modelDir, workspacePattern } = {}) {
    let pattern;
    try { pattern = workspacePatternOf(workspacePattern); } catch (e) { throw new UsageError(e.message); }
    const findings = [];
    const add = (level, code, text) => findings.push({ level, code, text });

    // 1 · Welche Workspaces sieht die angemeldete Identität?
    const r = await runner({ tool: "fab", cmd: toolCmd("fab"), args: ["ls"], cwd: process.cwd() });
    if (r.code !== 0) {
        add("yellow", "FAB_LS_FAILED", `fab ls gescheitert (Exit ${r.code}): Sichtbarkeit nicht geprüft. Angemeldet (fab auth login)?\n${maskText([r.stdout, r.stderr].filter(Boolean).join("\n").trim())}`);
    } else {
        const names = [...new Set(parseLs(r.stdout ?? ""))];
        const personal = names.filter(x => /\.Personal$/i.test(x)).map(x => x.replace(/\.Personal$/i, ""));
        const spaces = names.filter(x => !/\.Personal$/i.test(x)).map(x => x.replace(/\.Workspace$/i, ""));
        const real = spaces.filter(x => !isSandboxWorkspace(x, pattern));
        if (real.length) { add("red", "REAL_WORKSPACES", `Agent sieht echte Workspaces (${real.length}: ${list(real)}); eigene Identität nur mit Sandbox-Zugriff verwenden (Service Principal oder Konto nur mit Sandbox-Workspaces).`); }
        else if (spaces.length) { add("green", "ONLY_SANDBOX", `fab sieht nur Sandbox-Workspaces (${spaces.length}: ${list(spaces)}).`); }
        else { add("yellow", "NO_WORKSPACES", "fab ls liefert keine Workspaces."); }
        if (personal.length) { add("yellow", "PERSONAL_WORKSPACE", `Persönlicher Workspace sichtbar (${list(personal)}): kann echte Berichte und Modelle enthalten.`); }
        if (workspace) {
            const w = String(workspace).replace(/\.Workspace$/i, "");
            if (!isSandboxWorkspace(w, pattern)) { add("red", "WORKSPACE_NOT_SANDBOX", `Workspace „${w}“ trägt nicht „sandbox“ als Wort im Namen (oder klingt nach Produktion).`); }
            else if (!spaces.some(x => x.toLowerCase() === w.toLowerCase())) { add("yellow", "WORKSPACE_MISSING", `Workspace „${w}“ ist für diese Identität nicht sichtbar.`); }
            else { add("green", "WORKSPACE_OK", `Workspace „${w}“ ist ein Sandbox-Workspace und sichtbar.`); }
        }
    }

    // 2 · Echte Daten auf der Platte?
    if (modelDir) {
        const dir = path.resolve(modelDir);
        if (!fs.existsSync(dir)) { throw new UsageError(`Modellordner ${modelDir} fehlt.`); }
        const parent = path.dirname(dir);
        const caches = [path.join(dir, ".pbi", "cache.abf")];
        for (const e of fs.readdirSync(parent, { withFileTypes: true })) {
            if (e.isDirectory() && /\.SemanticModel$/i.test(e.name) && path.join(parent, e.name) !== dir) { caches.push(path.join(parent, e.name, ".pbi", "cache.abf")); }
        }
        const found = caches.filter(f => fs.existsSync(f));
        if (found.length) { add("red", "CACHE_ABF", `Datencache von Power BI Desktop auf der Platte (${found.map(f => path.relative(parent, f)).join(", ")}): kann echte Daten enthalten, auch wenn das Modell jetzt auf die Sandbox zeigt. Löschen oder in einem Ordner ohne Cache arbeiten.`); }
        const pbix = [dir, parent].flatMap(d => fs.readdirSync(d).filter(f => /\.pbix$/i.test(f)).map(f => path.relative(parent, path.join(d, f))));
        if (pbix.length) { add("red", "PBIX", `*.pbix im oder neben dem Modellordner (${pbix.join(", ")}): enthält Daten. Aus dem Arbeitsordner des Agenten entfernen.`); }
        const mf = path.join(dir, STATE_FILE);
        if (fs.existsSync(mf)) {
            try {
                const m = JSON.parse(fs.readFileSync(mf, "utf8"));
                if (["original", "partitions", "expressions"].some(k => k in m)) { add("red", "STATE_IN_REPO", `${STATE_FILE} in alter Form enthält die echte Verbindung: einmal dwg sandbox swap --to sandbox laufen lassen (verschiebt sie aus dem Modellordner).`); }
            } catch { add("yellow", "STATE_BROKEN", `${STATE_FILE} ist kein gültiges JSON.`); }
        }
        if (!found.length && !pbix.length) { add("green", "NO_DATA_FILES", "Kein Datencache (.pbi/cache.abf) und keine .pbix im oder neben dem Modellordner."); }
    }

    findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
    const counts = { red: 0, yellow: 0, green: 0 };
    for (const f of findings) { counts[f.level]++; }
    return { findings, counts };
}

/** Ergebnis als Text */
export function formatDoctor(r) {
    const mark = { red: "ROT  ", yellow: "GELB ", green: "GRÜN " };
    const L = ["dwg sandbox doctor", ...r.findings.map(f => `  ${mark[f.level]} ${f.code}: ${f.text.split("\n").join("\n         ")}`)];
    L.push("", `${r.counts.red} rot, ${r.counts.yellow} gelb, ${r.counts.green} grün.${r.counts.red ? " So nicht mit einem Agenten arbeiten." : ""}`);
    return L.join("\n");
}
