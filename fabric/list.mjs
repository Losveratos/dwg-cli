// dwg fabric list: Workspaces bzw. Berichte eines Workspace auflisten (nur lesend, Anmeldung der Fabric CLI).
// Für die Auswahl in MockupKitchen („Aus Fabric-Workspace“): erst den Workspace wählen, dann den Bericht, dann
// dwg fabric pull. Über die Fabric-REST-API (fab api), weil deren JSON festgelegt ist:
//   ohne --workspace: GET workspaces                         → { workspaces: [{ id, name, type }] }
//   mit --workspace:  GET workspaces, Workspace nach Name/ID → GET workspaces/<id>/items?type=Report
//                                                            → { workspace: { id, name }, reports: [{ id, name }] }
// Seiten der API (continuationToken) werden nacheinander geholt, höchstens 50.
import { defaultRunner, toolCmd } from "../deploy/lib/deploy.mjs";
import { apiBody } from "./serve.mjs";

export const USAGE = `dwg fabric list [--workspace <ws>] [--json]
  Ohne --workspace: alle Workspaces, auf die deine fab-Anmeldung Zugriff hat.
  Mit --workspace (Name oder ID): die Berichte darin. Nur lesend.`;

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
    const reports = (await api(`workspaces/${ws.id}/items?type=Report`, `Berichte in „${ws.name}“ lesen`))
        .filter(i => !i.type || i.type === "Report")
        .map(i => ({ id: i.id, name: i.displayName ?? i.name ?? i.id }))
        .sort(byName);
    return { workspace: { id: ws.id, name: ws.name }, reports };
}

export async function main(a, deps) {
    if (a.help || a.h) { console.log(USAGE); return 0; }
    const r = await list({ workspace: a.workspace }, deps);
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    if (r.workspaces) {
        console.log(`${r.workspaces.length} Workspaces:`);
        for (const w of r.workspaces) { console.log(`  ${w.name}${w.type && w.type !== "Workspace" ? ` (${w.type})` : ""}`); }
        console.log(`\nBerichte darin: node dwg.mjs fabric list --workspace "<Name>"`);
    } else {
        console.log(`${r.reports.length} Berichte in „${r.workspace.name}“:`);
        for (const x of r.reports) { console.log(`  ${x.name}`); }
        if (r.reports.length) { console.log(`\nHolen: node dwg.mjs fabric pull --workspace "${r.workspace.name}" --report "<Bericht>" --out <Ordner>`); }
    }
    return 0;
}
