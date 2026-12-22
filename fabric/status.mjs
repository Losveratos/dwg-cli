// dwg fabric status: ist alles bereit, um einen Workspace zu binden? Für den Check in MockupKitchen (Claude-App) vor dem
// ersten Binden, nur lesend und ohne Ausnahme: jedes Ergebnis kommt als JSON mit Satz und nächstem Schritt.
//   dwg  läuft (sonst käme diese Ausgabe nicht), mit Version und Node-Version
//   fab  gefunden? (fab --version, Befehl aus DWG_FAB oder fab)
//   login angemeldet? (fab api workspaces: Erfolg heißt angemeldet und Zugriff auf die Fabric-API; Konto aus fab auth status)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultRunner, toolCmd } from "../deploy/lib/deploy.mjs";
import { apiBody } from "./serve.mjs";

export const USAGE = `dwg fabric status [--json]
  Prüft, ob die Fabric CLI (fab) da und angemeldet ist. Nur lesend. Mit --json für MockupKitchen.`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = () => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version; } catch { return null; } };
const first = s => String(s ?? "").trim().split(/\r?\n/).find(l => l.trim()) ?? "";

export async function status({ runner = defaultRunner, env = process.env } = {}) {
    const fab = toolCmd("fab", env);
    const out = { ok: false, dwg: { ok: true, version: version(), node: process.versions.node, dir: ROOT },
        fab: { ok: false, cmd: fab, version: null, text: "", next: "" }, login: { ok: false, account: null, text: "", next: "" } };
    const v = await runner({ tool: "fab", cmd: fab, args: ["--version"], env });
    if (v.code === 127) {
        out.fab.text = `Die Fabric CLI („${fab}“) wurde nicht gefunden.`;
        out.fab.next = "Installieren: pip install ms-fabric-cli (Python 3.10 bis 3.12), danach die App neu prüfen.";
        out.login.text = "Erst die Fabric CLI installieren.";
        return out;
    }
    out.fab.ok = true;
    out.fab.version = (`${v.stdout}\n${v.stderr}`.match(/\d+\.\d+\.\d+\S*/) || [null])[0];
    out.fab.text = `Fabric CLI gefunden${out.fab.version ? ` (${out.fab.version})` : ""}.`;
    const a = await runner({ tool: "fab", cmd: fab, args: ["auth", "status"], env });
    const at = `${a.stdout ?? ""}\n${a.stderr ?? ""}`;
    out.login.account = (at.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [null])[0];
    const r = await runner({ tool: "fab", cmd: fab, args: ["api", "workspaces", "-X", "get"], env });
    const txt = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
    const { status: st, body } = r.code === 0 ? apiBody(r.stdout) : { status: 0, body: null };
    if (r.code === 0 && st < 400 && body && Array.isArray(body.value)) {
        out.login.ok = true; out.ok = true;
        out.login.text = `Angemeldet${out.login.account ? ` als ${out.login.account}` : ""}.`;
        return out;
    }
    if (st === 401 || st === 403) {
        out.login.text = `Angemeldet${out.login.account ? ` als ${out.login.account}` : ""}, aber ohne Zugriff auf Fabric (HTTP ${st}).`;
        out.login.next = "Mit einem anderen Konto anmelden: fab auth login.";
    } else if (r.code !== 0 && /login|auth|token|unauthori|credential/i.test(txt)) {
        out.login.text = "Die Fabric CLI ist nicht angemeldet.";
        out.login.next = "Anmelden: fab auth login (öffnet den Browser), danach die App neu prüfen.";
    } else {
        out.login.text = `Fabric nicht erreicht: ${first(txt).slice(0, 300) || `Exit ${r.code}`}`;
        out.login.next = "Netz und Anmeldung prüfen (fab auth status), dann erneut prüfen.";
    }
    return out;
}

export async function main(a, deps) {
    if (a.help || a.h) { console.log(USAGE); return 0; }
    const r = await status(deps);
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    console.log(`dwg ${r.dwg.version ?? "?"} (Node ${r.dwg.node})`);
    for (const k of ["fab", "login"]) { console.log(`${r[k].ok ? "ok  " : "fehlt"} ${r[k].text}${r[k].next ? `\n      ${r[k].next}` : ""}`); }
    return r.ok ? 0 : 1;
}
