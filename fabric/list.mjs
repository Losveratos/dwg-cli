// dwg fabric list: Workspaces bzw. Berichte eines Workspace auflisten (nur lesend, Anmeldung der Fabric CLI).
// Für die Auswahl in MockupKitchen („Aus Fabric-Workspace“): erst den Workspace wählen, dann den Bericht, dann
// dwg fabric pull. Über die Fabric-REST-API (fab api), weil deren JSON festgelegt ist:
//   ohne --workspace: GET workspaces                         → { workspaces: [{ id, name, type }] }
//   mit --workspace:  GET workspaces, Workspace nach Name/ID → GET workspaces/<id>/items
//                     → { workspace: { id, name }, reports: [{ id, name }], apps: [{ id, name, type, local }], types }
// Fabric Apps (Rayfin, im Portal „App (preview)“): Der Workspace hält nur die gebaute App, nicht den Quellcode. Mit
// --local <Ordner> (mehrfach, durch ; getrennt) sucht dwg darunter (bis drei Ebenen tief) den Quellordner, dessen
// rayfin/.deployments.json genau diesen Workspace und dieses Item nennt (oder rayfin.yml-id = Item-Name).
// Seiten der API (continuationToken) werden nacheinander geholt, höchstens 50.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner, toolCmd, workspaceKey } from "../deploy/lib/deploy.mjs";
import { apiBody } from "./serve.mjs";

export const USAGE = `dwg fabric list [--workspace <ws>] [--local <Ordner>[;<Ordner>]] [--json]
  Ohne --workspace: alle Workspaces, auf die deine fab-Anmeldung Zugriff hat.
  Mit --workspace (Name oder ID): die Berichte und Fabric Apps darin. Nur lesend.
  --local: unter diesen Ordnern den Quellordner jeder Fabric App suchen (rayfin/.deployments.json).`;

/** Item-Arten, die eine Fabric App (Rayfin) sind: „AppBackend“ (Microsoft Learn, Fabric Apps, source control); die übrigen Namen großzügig für ältere Vorschaustände */
export const isAppType = t => typeof t === "string" && t !== "OrgApp" && /^(app|fabricapp|rayfinapp|apppreview|appbackend)$|app$/i.test(t);

/** Quellordner einer Fabric App suchen: rayfin/.deployments.json nennt Workspace und Item, sonst rayfin.yml-id = Name */
export function findLocalApps(roots, wsName, apps, { depth = 3 } = {}) {
    const key = workspaceKey(wsName);
    const found = new Map();
    const seen = new Set();
    const look = dir => {
        const yml = path.join(dir, "rayfin", "rayfin.yml");
        if (!fs.existsSync(yml)) { return false; }
        let rec = null, id = null;
        try { rec = JSON.parse(fs.readFileSync(path.join(dir, "rayfin", ".deployments.json"), "utf8")).deployments?.[key] ?? null; } catch { rec = null; }
        try { id = fs.readFileSync(yml, "utf8").match(/^id:[ \t]*(.*?)[ \t]*(?:#.*)?$/m)?.[1].replace(/^(["'])(.*)\1$/, "$2") || null; } catch { id = null; }
        for (const a of apps) {
            if (found.has(a.id)) { continue; }
            const hit = rec && ((rec.itemId && rec.itemId === a.id) || (rec.itemName && rec.itemName === a.name) || (!rec.itemName && id === a.name));
            if (hit) { found.set(a.id, { dir, how: "deployments" }); }
        }
        for (const a of apps) { if (!found.has(a.id) && id && id === a.name) { found.set(a.id, { dir, how: "id" }); } }
        return true;
    };
    const walk = (dir, d) => {
        let real; try { real = fs.realpathSync(dir); } catch { return; }
        if (seen.has(real)) { return; }
        seen.add(real);
        if (look(dir) || d >= depth) { return; }
        let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
            if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules" || /\.(Report|SemanticModel)$/i.test(e.name)) { continue; }
            walk(path.join(dir, e.name), d + 1);
        }
    };
    for (const r of roots) { const abs = path.resolve(String(r).replace(/^~(?=$|[\\/])/, os.homedir())); if (fs.existsSync(abs)) { walk(abs, 0); } }
    return found;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const byName = (a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" });

export async function list(o = {}, { runner = defaultRunner, env = process.env } = {}) {
    const fab = toolCmd("fab", env);
    const api = async (route, what) => {
        const all = [];
        let token = null;
        for (let page = 0; page < 50; page++) {
            const sep = route.includes("?") ? "&" : "?";
            const url = token ? `${route}${sep}continuationToken=${encodeURIComponent(token)}` : route;
            const r = await runner({ tool: "fab", cmd: fab, args: ["api", url, "-X", "get"], env });
            if (r.code === 127) { throw new Error(`Die Fabric CLI („${fab}“) wurde nicht gefunden. Installieren: pip install ms-fabric-cli, dann fab auth login.`); }
            const txt = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
            if (r.code !== 0) {
                if (/login|auth|token|unauthori/i.test(txt)) { throw new Error("Die Fabric CLI ist nicht angemeldet. Im Terminal: fab auth login. " + txt.slice(0, 300)); }
                throw new Error(`${what} gescheitert (fab api ${route}, Exit ${r.code}): ${txt.slice(0, 500)}`);
            }
            const { status, body } = apiBody(r.stdout);
            if (status >= 400 || !body || !Array.isArray(body.value)) {
                if (status === 401 || status === 403) { throw new Error(`${what}: kein Zugriff (HTTP ${status}). Ist fab mit dem richtigen Konto angemeldet (fab auth status)?`); }
                throw new Error(`${what}: unerwartete Antwort (HTTP ${status || "?"}): ${txt.slice(0, 300)}`);
            }
            all.push(...body.value);
            token = body.continuationToken || null;
            if (!token) { break; }
        }
        return all;
    };
    const workspaces = (await api("workspaces", "Workspaces lesen"))
        .map(w => ({ id: w.id, name: w.displayName ?? w.name ?? w.id, type: w.type ?? null }))
        .sort(byName);
    if (!o.workspace || o.workspace === true) { return { workspaces }; }
    const want = String(o.workspace).trim().replace(/\.Workspace$/i, "");
    const ws = UUID.test(want) ? workspaces.find(w => w.id.toLowerCase() === want.toLowerCase())
        : workspaces.find(w => w.name === want) ?? workspaces.find(w => w.name.toLowerCase() === want.toLowerCase());
    if (!ws) {
        const near = workspaces.filter(w => w.name.toLowerCase().includes(want.toLowerCase())).slice(0, 5).map(w => `„${w.name}“`);
        throw new Error(`Workspace „${want}“ nicht gefunden.${near.length ? ` Meintest du ${near.join(", ")}?` : " dwg fabric list zeigt alle."}`);
    }
    const items = await api(`workspaces/${ws.id}/items`, `Inhalt von „${ws.name}“ lesen`);
    const name = i => i.displayName ?? i.name ?? i.id;
    const reports = items.filter(i => i.type === "Report").map(i => ({ id: i.id, name: name(i) })).sort(byName);
    const apps = items.filter(i => isAppType(i.type)).map(i => ({ id: i.id, name: name(i), type: i.type, local: null })).sort(byName);
    const types = {};
    for (const i of items) { types[i.type ?? "?"] = (types[i.type ?? "?"] ?? 0) + 1; }
    const roots = (Array.isArray(o.local) ? o.local : o.local && o.local !== true ? [o.local] : []).flatMap(x => String(x).split(";")).map(x => x.trim()).filter(Boolean);
    if (roots.length && apps.length) {
        const found = findLocalApps(roots, ws.name, apps);
        for (const a of apps) { const f = found.get(a.id); if (f) { a.local = f.dir; a.localHow = f.how; } }
    }
    return { workspace: { id: ws.id, name: ws.name }, reports, apps, types };
}

export async function main(a, deps) {
    if (a.help || a.h) { console.log(USAGE); return 0; }
    const r = await list({ workspace: a.workspace, local: a.local }, deps);
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    if (r.workspaces) {
        console.log(`${r.workspaces.length} Workspaces:`);
        for (const w of r.workspaces) { console.log(`  ${w.name}${w.type && w.type !== "Workspace" ? ` (${w.type})` : ""}`); }
        console.log(`\nBerichte darin: node dwg.mjs fabric list --workspace "<Name>"`);
    } else {
        console.log(`${r.reports.length} Berichte in „${r.workspace.name}“:`);
        for (const x of r.reports) { console.log(`  ${x.name}`); }
        if (r.apps.length) {
            console.log(`\n${r.apps.length} Fabric Apps:`);
            for (const x of r.apps) { console.log(`  ${x.name}${x.local ? `  → ${x.local}` : ""}`); }
        }
        if (r.reports.length) { console.log(`\nHolen: node dwg.mjs fabric pull --workspace "${r.workspace.name}" --report "<Bericht>" --out <Ordner>`); }
    }
    return 0;
}
