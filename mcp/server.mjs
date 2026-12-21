// dwg mcp: MCP-Server über stdio (JSON-RPC 2.0, eine Nachricht je Zeile), ohne SDK.
//
// MockupKitchen gemeinsam mit dem Agenten: kitchen_open zeigt die Skizze im Chat (MCP Apps, ui://dwg/kitchen.html),
// wo der Client das kann, sonst als Adresse auf 127.0.0.1 für den Browser. Der Agent liest den Stand (kitchen_get_state),
// ändert ihn live (kitchen_apply), wartet auf den Menschen (kitchen_wait) und holt die Übergabe (kitchen_handover,
// mockup import --base). Optional prüft und baut er daraus App und Bericht (dwg_check, dwg_build_app, dwg_build_pbip) und
// deployt sie (dwg_deploy: erst der Plan, mit confirm=true der Lauf).
//
// Der Stand liegt in der Live-Sitzung von `dwg mockup open` (mockup/lib/open.mjs): Browser, Chat-Ansicht,
// `dwg mockup pull|push` und diese Werkzeuge sprechen dieselbe API. kitchen_attach hängt sich an eine Sitzung, die
// `dwg mockup open` gestartet hat.
//
// Sicherheit: keine Netzwerkverbindung nach außen außer dem Lesen der MockupKitchen-Seite, wenn kein Kitchen-Klon da ist.
// Die Sitzung hört nur auf 127.0.0.1, mit Token. Geschrieben wird nur in Pfade, die der Aufrufer nennt.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { LocalKitchen, RemoteKitchen, summarize, tileCount } from "./lib/session.mjs";
import { bundle } from "./lib/bundle.mjs";
import { openBrowser, kitchenSource } from "../mockup/lib/open.mjs";
import { findKitchen } from "../mockup/build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
const DWG = path.join(ROOT, "dwg.mjs");
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
export const UI_URI = "ui://dwg/kitchen.html";
export const UI_MIME = "text/html;profile=mcp-app";
export const UI_EXT = "io.modelcontextprotocol/ui";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `dwg: App-Spec (Fabric App und Power-BI-Bericht) gemeinsam mit dem Menschen in MockupKitchen skizzieren.
1. kitchen_open mit dem Pfad der App-Spec (absolut oder relativ zum Arbeitsordner bzw. zum dwg-Ordner, z. B. specs/showcase.json).
2. Der Mensch ändert in der Oberfläche. Du liest mit kitchen_get_state und änderst mit kitchen_apply (JSON Patch auf die
   App-Spec), beides live in der offenen Seite.
3. Übergabe: Der Mensch klickt „Zurück an dwg“, dwg schreibt die App-Spec. Im Chat kommt dann eine Nachricht. Ohne
   Ansicht im Chat (Browser-Adresse) wartest du mit kitchen_wait auf den Klick. Dann kitchen_handover (nennt Pfad und Befunde;
   ohne Klick schreibt es den aktuellen Stand).
4. Danach den Menschen fragen, ob App (dwg_build_app) oder Bericht (dwg_build_pbip) gebaut werden sollen; vorher dwg_check.
5. In Fabric: dwg_deploy liefert erst den Plan; confirm=true nur nach ausdrücklicher Freigabe des Menschen.
Ohne Ansicht im Chat liefert kitchen_open eine Adresse auf 127.0.0.1: mit deinem Browser-Werkzeug öffnen, wenn du eins
hast, sonst dem Menschen als Link geben. Läuft schon \`dwg mockup open\`, hängt kitchen_attach sich an diese Seite.
English: sketch an app spec together with the user in MockupKitchen: open, read, apply, wait, hand over, check, build.`;

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const PATHS = "Pfade absolut oder relativ zum Arbeitsordner des Servers, ersatzweise zum dwg-Ordner / absolute or relative paths";
export const TOOLS = [
    {
        name: "kitchen_open",
        title: "MockupKitchen öffnen",
        description: "Öffnet eine App-Spec in MockupKitchen: im Chat, wo der Client MCP Apps zeigt, sonst als Adresse für den Browser (127.0.0.1, mit Token). "
            + "Eine offene Sitzung mit ungesicherten Änderungen wird nur mit replace=true ersetzt. " + PATHS + ". "
            + "Opens an app spec in MockupKitchen: inline in the chat where the client supports MCP Apps, otherwise returns a local URL for the browser.",
        inputSchema: {
            type: "object", required: ["spec"], additionalProperties: false,
            properties: {
                spec: str("Pfad der App-Spec (JSON) / path of the app spec"),
                model: str("Optional: Y.SemanticModel-Ordner für Feldnamen / optional semantic model folder"),
                out: str("Optional: Ziel der Übergabe, sonst die App-Spec selbst / optional handover target, default: the spec itself"),
                view: str("auto (Vorgabe), inline oder browser. Sieht der Mensch im Chat nichts: browser / auto (default), inline or browser", { enum: ["auto", "inline", "browser"] }),
                open_browser: { type: "boolean", description: "Bei browser: Systembrowser öffnen (Vorgabe: nur im Terminal) / open the system browser" },
                resume: { type: "boolean", description: "Gesicherten Entwurf einer früheren Sitzung weiterführen / resume a rescued draft" },
                replace: { type: "boolean", description: "Offene Sitzung trotz ungesicherter Änderungen ersetzen / replace an open session with unsaved edits" },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URI }, "ui/resourceUri": UI_URI },
    },
    {
        name: "kitchen_attach",
        title: "An offene Seite anhängen",
        description: "Hängt sich an eine Seite, die `dwg mockup open` geöffnet hat (anderer Prozess): danach wirken kitchen_get_state, kitchen_apply, kitchen_wait und kitchen_handover auf sie. "
            + "Ohne Angabe die einzige laufende Sitzung, sonst port oder spec. Attaches to a page opened by `dwg mockup open`.",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: { port: { type: "number", description: "Port der Sitzung / session port" }, spec: str("Optional: App-Spec der Sitzung / app spec of the session") },
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: "kitchen_get_state",
        title: "Stand lesen",
        description: "Liest den aktuellen Stand der offenen Skizze als App-Spec, mit allen Änderungen des Menschen, auch ohne Übergabe. detail=summary (Vorgabe): Seiten und Kacheln; full: die Spec (große Specs je page). "
            + "Felder: source = page (Stand der Seite), agent (dein letztes kitchen_apply) oder file (Datei); connected = Seite hat sich in den letzten 10 s gemeldet; handedOver = Mensch hat übergeben. "
            + "Reads the current sketch as app spec, including unsaved edits of the user.",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: {
                detail: str("summary (Vorgabe) oder full", { enum: ["summary", "full"] }),
                page: str("Optional: nur diese Seite (Name oder Index) / only this page"),
            },
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: "kitchen_apply",
        title: "Änderung live übernehmen",
        description: "Schiebt eine Änderung live in die offene Seite: genau eines von patch (JSON Patch RFC 6902 auf die App-Spec aus kitchen_get_state, z. B. [{\"op\":\"replace\",\"path\":\"/pages/0/tiles/1/title\",\"value\":\"Umsatz\"}]), merge (Merge Patch RFC 7396) oder spec (ganze App-Spec). "
            + "Schreibt keine Datei. Der Mensch macht es mit Strg+Z rückgängig. Was er in den letzten 1 bis 2 Sekunden geändert hat, kann dabei verloren gehen: vorher kitchen_get_state. "
            + "Pushes a change live into the open page: a JSON Patch, a merge patch or a whole app spec. Writes no file.",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: {
                patch: { type: "array", description: "JSON Patch (RFC 6902)", items: { type: "object" } },
                merge: { type: "object", description: "JSON Merge Patch (RFC 7396)" },
                spec: { type: "object", description: "ganze App-Spec / whole app spec" },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    {
        name: "kitchen_wait",
        title: "Auf den Menschen warten",
        description: "Wartet, bis der Mensch „Zurück an dwg“ klickt (Vorgabe) oder mit on=change bis er etwas ändert, höchstens timeout Sekunden (Vorgabe 120, bis 600). Gibt handover, change oder timeout zurück. "
            + "Für die Browser-Ansicht; im Chat kommt nach dem Klick ohnehin eine Nachricht. Waits for the user's hand over (or any change).",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: { on: str("handover (Vorgabe) oder change", { enum: ["handover", "change"] }), timeout: { type: "number", description: "Sekunden, 5 bis 600" } },
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: "kitchen_handover",
        title: "Übergabe holen",
        description: "Übergabe: Hat der Mensch „Zurück an dwg“ geklickt, hat dwg die App-Spec schon geschrieben (mockup import --base mit der Ausgangs-Spec); das Werkzeug nennt Pfad und Befunde. Sonst schreibt es den aktuellen Stand der Seite (ohne out: ans Ziel aus kitchen_open). "
            + "Wurde die Datei inzwischen anders geändert, geht der Stand nach <name>.aus-mockup.json. "
            + "Takes the handed-over sketch (written on the user's click, otherwise now), merged with the original spec (--base); returns its path.",
        inputSchema: { type: "object", additionalProperties: false, properties: { out: str("Optional: anderes Ziel / optional other target path") } },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "kitchen_sync",
        title: "Abgleich der Oberfläche",
        description: "Nur für die MockupKitchen-Oberfläche: dieselbe API wie /__dwg/ bei dwg mockup open (state, draft, return). Only for the MockupKitchen view.",
        inputSchema: {
            type: "object", additionalProperties: false, required: ["session", "path"],
            properties: { session: { type: "string" }, path: { type: "string" }, method: { type: "string", enum: ["GET", "POST"] }, body: { type: "object" } },
        },
        _meta: { ui: { visibility: ["app"] } },
    },
    {
        name: "dwg_check",
        title: "Spec prüfen",
        description: "Prüft eine App-Spec ohne App und Bericht (node dwg.mjs check): Aufbau, Rollen, mit model auch die Felder. Checks an app spec.",
        inputSchema: { type: "object", additionalProperties: false, required: ["spec"], properties: { spec: str("App-Spec"), model: str("Optional: Y.SemanticModel") } },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: "dwg_build_app",
        title: "Fabric App bauen",
        description: "Schreibt die Seiten der App-Spec in eine Rayfin-App (node dwg.mjs app page). Nur auf Wunsch des Menschen. Writes the spec's pages into a Rayfin (Fabric) app.",
        inputSchema: {
            type: "object", additionalProperties: false, required: ["app", "spec", "connector"],
            properties: { app: str("Ordner der Rayfin-App"), spec: str("App-Spec"), connector: str("Name des Konnektors"), model: str("Optional: Y.SemanticModel") },
        },
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
        name: "dwg_build_pbip",
        title: "Power-BI-Bericht bauen",
        description: "Schreibt die Seiten der App-Spec in einen PBIR-Bericht (node dwg.mjs pbip pages). Nur auf Wunsch des Menschen. Writes the spec's pages into a PBIR report.",
        inputSchema: {
            type: "object", additionalProperties: false, required: ["report", "spec"],
            properties: { report: str("X.Report-Ordner"), spec: str("App-Spec"), prune: { type: "boolean", description: "von dwg angelegte Seiten entfernen, die nicht mehr in der Spec stehen" },
                add_only: { type: "boolean", description: "nur neue Seiten anlegen, fremde Seiten und Theme bleiben; eigene Seiten aus derselben Spec ersetzt dwg (gerahmte Seiten aus MockupKitchen; gilt auch, wenn die Spec deploy.addOnly trägt)" } },
        },
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
        name: "dwg_deploy",
        title: "In Fabric deployen",
        description: "Deployt App-Spec als Fabric App (rayfin up) und Power-BI-Bericht (fab import, Rebind auf das Modell) in einen Workspace (node dwg.mjs deploy). "
            + "Ohne confirm liefert es nur den Plan (Seiten, Konnektor, Ziel-Items, Rebind, Refresh, Befehle) und ändert nichts. Den Plan dem Menschen zeigen; "
            + "confirm=true nur nach seiner ausdrücklichen Freigabe im Chat und nur mit denselben Argumenten wie der Plan davor. "
            + "Deploys the spec as Fabric app and Power BI report. Without confirm it returns the plan only; confirm=true needs the user's explicit approval.",
        inputSchema: {
            type: "object", additionalProperties: false, required: ["spec", "workspace"],
            properties: {
                spec: str("App-Spec"), workspace: str("Fabric-Workspace (Anzeigename)"), model: str("Semantikmodell im Workspace (Anzeigename)"),
                app: str("Optional: Ordner der Rayfin-App"), connector: str("Optional: Konnektor in rayfin.yml"), item_name: str("Optional: Name des App-Items"),
                pbip: str("Optional: PBIP-Projektordner oder X.Report"), report: str("Optional: Bericht im PBIP-Ordner"), local_model: str("Optional: lokales X.SemanticModel"),
                no_app: { type: "boolean" }, no_pbip: { type: "boolean" }, no_validate: { type: "boolean", description: "ohne te und pbir validate" }, pbir: { type: "boolean", description: "zusätzlich pbir validate (externe pbir CLI, nur nicht-kommerziell lizenziert)" }, add_only: { type: "boolean", description: "Bericht: nur neue Seiten, fremde Seiten und Theme bleiben unverändert (gilt auch, wenn die Spec deploy.addOnly trägt)" },
                refresh: { type: "boolean", description: "Modell danach aktualisieren" },
                confirm: { type: "boolean", description: "true: wirklich deployen (nur nach Freigabe des Menschen, nach einem Plan mit denselben Argumenten)" },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
];

const asJson = o => JSON.stringify(o, null, 2);
const ago = ms => { const s = Math.round((Date.now() - ms) / 1000); return s < 90 ? `vor ${s} s` : `vor ${Math.round(s / 60)} min`; };

/** dwg-Befehl im selben Node ausführen (kein Shell), Ausgabe zurück */
function runDwg(argv, cwd) {
    return new Promise(resolve => {
        const p = spawn(process.execPath, [DWG, ...argv], { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } });
        let out = "";
        p.stdout.on("data", d => { out += d; }); p.stderr.on("data", d => { out += d; });
        p.on("close", code => resolve({ code, out: out.length > 12000 ? `…\n${out.slice(-12000)}` : out }));
        p.on("error", e => resolve({ code: 1, out: e.message }));
    });
}

/** Einrichtung für Clients: Zeilen und Schnipsel mit echtem Pfad (`node dwg.mjs mcp config`) */
export function setupText({ node = process.execPath, dwg = DWG } = {}) {
    const fwd = p => p.replace(/\\/g, "/");
    const json = JSON.stringify({ mcpServers: { dwg: { command: fwd(node), args: [fwd(dwg), "mcp"] } } }, null, 2);
    const vscode = JSON.stringify({ servers: { dwg: { type: "stdio", command: fwd(node), args: [fwd(dwg), "mcp"] } } }, null, 2);
    return `dwg mcp einrichten (eine Zeile oder ein Schnipsel, danach neue Sitzung bzw. Neustart)

Claude Code (alle Projekte; danach eine neue Sitzung starten):
  claude mcp add dwg -s user -- "${fwd(node)}" "${fwd(dwg)}" mcp

Claude Desktop: Einstellungen › Entwickler › Konfiguration bearbeiten, unter "mcpServers" ergänzen,
dann Claude Desktop ganz beenden (Infobereich) und neu starten:
${json}

VS Code (.vscode/mcp.json, ab 1.109 mit chat.mcp.apps.enabled für die Ansicht im Chat):
${vscode}

MockupKitchen: ${findKitchen([]) ? `Kitchen-Klon ${findKitchen([])} (gefunden über --kitchen, DWG_KITCHEN, ../PowerBI-Kitchen- oder dwg install)` : "Kitchen-Klon über DWG_KITCHEN oder --kitchen <Klon> (args um \"--kitchen\", \"<Klon>\" ergänzen), sonst die Live-Seite"}
Erster Satz an den Agenten: „Öffne specs/showcase.json in MockupKitchen.“`;
}

/**
 * Arbeitsordner für relative Pfade: als Claude-Code-Plugin gestartet (CLAUDE_PLUGIN_ROOT gesetzt) das Projekt
 * (CLAUDE_PROJECT_DIR), sonst der Ordner, in dem der Client den Server startet.
 */
export function workDir(env = process.env, fallback = process.cwd()) {
    return env.CLAUDE_PLUGIN_ROOT && env.CLAUDE_PROJECT_DIR && fs.existsSync(env.CLAUDE_PROJECT_DIR) ? env.CLAUDE_PROJECT_DIR : fallback;
}

/**
 * Startet den Server.
 * @param {object} [o]
 * @param {NodeJS.ReadableStream} [o.input]
 * @param {NodeJS.WritableStream} [o.output]
 * @param {string} [o.kitchen]  Kitchen-Klon (sonst DWG_KITCHEN … oder live)
 * @param {boolean} [o.live]
 * @param {(m: string) => void} [o.log] Meldungen (stderr)
 */
export function runServer({ input = process.stdin, output = process.stdout, kitchen, live = false, log = m => process.stderr.write(`dwg mcp: ${m}\n`), env = process.env, cwd = workDir(env) } = {}) {
    let session = null, client = { ui: false, name: "", version: "" };
    const planned = new Set();   // dwg_deploy: Argumente, zu denen es einen Plan ohne Probleme gab
    /** relativ: erst zum Arbeitsordner (Claude Code: das Projekt), dann zum dwg-Ordner (Claude Desktop startet woanders) */
    const resolveIn = (p, { mustExist = true } = {}) => {
        if (path.isAbsolute(p)) { return path.resolve(p); }
        const a = path.resolve(cwd, p), b = path.resolve(ROOT, p);
        if (fs.existsSync(a) || !mustExist) { return a; }
        if (fs.existsSync(b)) { return b; }
        throw new Error(`${p} gibt es weder in ${cwd} (Arbeitsordner des Servers) noch in ${ROOT} (dwg). Bitte den absoluten Pfad angeben.`);
    };
    const outIn = p => (path.isAbsolute(p) ? path.resolve(p) : path.resolve(fs.existsSync(cwd) ? cwd : ROOT, p));
    // Daten für Oberfläche und Programme: mit MCP Apps als structuredContent (die Ansicht liest es aus dem Ergebnis), sonst in
    // _meta. Claude Code zeigt dem Modell sonst das JSON statt des Textes (code.claude.com/docs/en/mcp).
    const text = (t, data, isError = false) => ({ content: [{ type: "text", text: t }],
        ...(data ? (client.ui ? { structuredContent: data } : { _meta: { "dwg/data": data } }) : {}), ...(isError ? { isError: true } : {}) });
    const write = msg => output.write(JSON.stringify(msg) + "\n");

    const uiMode = (wanted = "auto") => {
        const forced = env.DWG_MCP_VIEW;
        const w = wanted !== "auto" ? wanted : forced === "inline" || forced === "browser" ? forced : "auto";
        return w === "auto" ? (client.ui ? "inline" : "browser") : w;
    };
    const lintLines = r => (r.lintTop?.length ? `\n  ${r.lintTop.join("\n  ")}` : "");
    const none = () => text("Keine Skizze offen. Erst kitchen_open (oder kitchen_attach).", null, true);
    const pullPush = s => `Auch für dwg mockup pull und push: --port ${s.port}.`;

    const tools = {
        async kitchen_open(a) {
            if (session?.unsaved && !a.replace) {
                return text(`Es ist schon eine Skizze offen (${path.basename(session.specPath)}) mit Änderungen der Seite, die noch nicht übergeben sind (${ago(session.draftAt)}). `
                    + "Erst kitchen_handover, oder kitchen_open mit replace=true (der Entwurf bleibt gesichert und lässt sich mit resume=true wieder öffnen).", null, true);
            }
            const mode = uiMode(a.view);
            // vor dem Tausch: scheitert es, bleibt die alte Sitzung. Die Browser-Adresse braucht MockupKitchen ab 0.15.1
            // (dwg-bridge.js), sonst die Live-Seite; die Ansicht im Chat kommt als Einzeldatei aus resources/read
            const source = mode === "browser" ? await kitchenSource({ kitchen, live, fallbackLive: true }) : await kitchenSource({ kitchen, live, fallbackLive: true }).catch(() => null);
            const b = mode === "inline" ? await bundle({ kitchen, live }) : null;
            const port = Number(env.DWG_MCP_PORT) || 0;
            if (port) { session?.close(); session = null; }   // fester Port: erst frei machen
            const next = await LocalKitchen.open({ spec: resolveIn(a.spec), out: a.out ? outIn(a.out) : undefined, model: a.model ? resolveIn(a.model) : undefined,
                resume: !!a.resume, source, port, log });
            session?.close(); session = next;
            const s = summarize((await session.current()).spec);
            const label = b ? `${b.kind === "dir" ? b.source : "live"} ${b.version ?? ""}`.trim() : source?.kind === "dir" ? source.label : "live";
            const info = { session: session.id, file: session.specPath, target: session.target, pages: s.pages, tiles: s.tiles, view: mode, port: session.port, hints: session.hints, kitchen: label };
            let how;
            if (mode === "browser") {
                info.url = session.url;
                const auto = a.open_browser ?? (env.CLAUDE_CODE_ENTRYPOINT === "cli");
                const opened = auto && !env.DWG_MCP_NO_BROWSER ? openBrowser(info.url) : false;
                info.browserOpened = opened;
                how = `Ansicht: ${info.url}\n${opened ? "Im Systembrowser geöffnet." : "Öffne die Adresse mit deinem Browser-Werkzeug, wenn du eins hast (Claude Code in der Desktop-App: Browser-Bereich), sonst gib sie dem Menschen als Link."}`
                    + "\nDas Token in der Adresse gilt nur für diesen Rechner und diese Sitzung, nicht weitergeben."
                    + "\nDanach kitchen_wait: es kehrt zurück, sobald der Mensch „Zurück an dwg“ klickt.";
            } else {
                how = "Ansicht: im Chat (MCP App). Der Mensch kann „Vollbild“ wählen; „Zurück an dwg“ schreibt die Datei und schickt dir eine Nachricht. Sieht er nichts: kitchen_open mit view=browser.";
            }
            const rescue = session.rescue ? (session.rescue.resumed ? `\nGesicherter Entwurf von ${new Date(session.rescue.at).toLocaleString("de-DE")} weitergeführt.`
                : `\nEs gibt einen gesicherten, nicht übergebenen Entwurf von ${new Date(session.rescue.at).toLocaleString("de-DE")} zu diesem Ziel. Frag den Menschen; weiterführen mit kitchen_open resume=true.`) : "";
            return text(`${path.basename(session.specPath)} offen in MockupKitchen (${info.kitchen}): ${s.pages} Seiten, ${s.tiles} Kacheln. Übergabe schreibt nach ${session.target}.\n${how}${rescue}`
                + (source?.note && mode === "browser" ? `\n${source.note}` : "")
                + (session.hints.length ? `\nHinweise beim Export (${session.hints.length}, --base holt es zurück): ${session.hints.slice(0, 5).join(" | ")}` : "")
                + `\n${pullPush(session)}\nWeiter: kitchen_get_state, kitchen_apply, kitchen_wait, kitchen_handover.`, info);
        },
        async kitchen_attach(a) {
            if (session?.unsaved) {
                return text(`Es ist eine Skizze offen (${path.basename(session.specPath)}) mit Änderungen, die noch nicht übergeben sind. Erst kitchen_handover.`, null, true);
            }
            const next = await RemoteKitchen.attach({ port: a.port, spec: a.spec ? resolveIn(a.spec) : undefined });
            session?.close(); session = next;
            return text(`Angehängt an dwg mockup open auf Port ${next.port}: ${next.file}, ${next.pages} Seiten. Übergabe schreibt dort nach ${next.target}.\n`
                + "kitchen_get_state, kitchen_apply und kitchen_wait wirken auf diese Seite. kitchen_handover löst die Übergabe aus wie der Knopf; ohne --stay endet dwg mockup open danach.",
                { session: next.id, file: next.specPath, target: next.target, port: next.port, pages: next.pages, view: "attached" });
        },
        async kitchen_get_state(a) {
            if (!session) { return none(); }
            const cur = await session.current();
            const meta = { source: cur.source, connected: cur.connected, handedOver: cur.handedOver, rev: cur.rev };
            if (a.detail === "full") {
                const spec = a.page != null ? { ...cur.spec, pages: cur.spec.pages.filter((p, i) => p.name === a.page || String(i) === String(a.page)) } : cur.spec;
                const json = asJson({ ...meta, hints: cur.hints, spec });
                // Grenze der Clients (Claude Code: 25.000 Tokens je Ergebnis): große Specs je Seite
                if (json.length > 60000) { return text(`Die ganze Spec hat ${Math.round(json.length / 1000)} kB. Bitte mit page=<Index oder Name> je Seite lesen.`, meta, true); }
                return text(json, { ...meta, spec });
            }
            const sum = summarize(cur.spec, { page: a.page });
            if (a.page != null) {
                return text(asJson({ ...meta, ...sum, hints: cur.hints.slice(0, 10) }) + "\nPfade für kitchen_apply: /pages/<index>/tiles/<index>/…; ganze Seite mit detail=full und page.", { ...meta, ...sum });
            }
            // Überblick knapp, eine Zeile je Seite (47 Seiten als JSON wären rund 60 kB im Kontext des Modells)
            const src = { page: "Seite (mit Änderungen des Menschen)", agent: "Stand des Agenten", file: "Datei" }[cur.source] ?? cur.source;
            const conn = meta.connected == null ? "" : `, Seite ${meta.connected ? "verbunden" : "nicht verbunden"}`;
            const lines = sum.detail.map(p => `${p.index} ${p.name}${p.template ? ` [${p.template}]` : ""}: ${p.tiles.map(t => `${t.id} ${t.visual ?? ""}${t.title ? ` „${t.title}“` : ""}`).join("; ")}`);
            return text(`Quelle: ${src}${conn}, rev ${meta.rev}${meta.handedOver ? ", übergeben" : ""}.\n`
                + `„${sum.name ?? ""}“, ${sum.lang ?? "?"}, ${sum.resolution ?? "?"}, ${sum.pages} Seiten, ${sum.tiles} Kacheln.\n${lines.join("\n")}\n`
                + "Je Seite mit Rechtecken und Bindungen: page=<Index oder Name>; ganze Seite als Spec: detail=full mit page. Pfade für kitchen_apply: /pages/<index>/tiles/<index>/…", { ...meta, ...sum });
        },
        async kitchen_apply(a) {
            if (!session) { return none(); }
            const r = await session.apply({ spec: a.spec, patch: a.patch, merge: a.merge });
            const connected = session.kind === "local" ? session.live.connected : null;
            const live = connected === false ? "Die Seite ist gerade nicht verbunden; sie übernimmt es beim nächsten Öffnen." : "Die offene Seite übernimmt es in etwa 2 Sekunden (Strg+Z dort macht es rückgängig).";
            return text(`Übernommen: ${r.spec.pages.length} Seiten, ${tileCount(r.spec)} Kacheln. ${live}\ndwg lint: ${r.lint.error} Fehler, ${r.lint.warn} Warnungen.${lintLines(r)}`
                + (r.hints.length ? `\nHinweise (${r.hints.length}): ${r.hints.slice(0, 5).join(" | ")}` : ""), { rev: r.rev, pages: r.spec.pages.length, tiles: tileCount(r.spec), lint: r.lint, connected });
        },
        async kitchen_wait(a) {
            if (!session) { return none(); }
            const secs = Math.min(600, Math.max(5, Number(a.timeout) || 120));
            const why = await session.wait(secs * 1000, { anyChange: a.on === "change" });
            const connected = session.kind === "local" ? session.live.connected : null;
            const msg = { handover: "Der Mensch hat „Zurück an dwg“ geklickt, dwg hat die App-Spec geschrieben. Jetzt kitchen_handover (Pfad und Befunde).", change: "Der Mensch hat etwas geändert. kitchen_get_state zeigt es.",
                timeout: `Nach ${secs} s noch keine Übergabe${connected === true ? " (die Seite ist offen)" : connected === false ? " (die Seite hat sich nicht gemeldet: ist sie geöffnet?)" : ""}. Erneut kitchen_wait oder den Menschen fragen.`,
                closed: "Die Sitzung wurde geschlossen." }[why];
            return text(msg, { result: why, connected });
        },
        async kitchen_handover(a) {
            if (!session) { return none(); }
            const r = await session.handover({ out: a.out ? outIn(a.out) : undefined });
            const src = { handover: "übergebener Stand (Klick auf „Zurück an dwg“)", draft: "letzter Stand der Seite (nicht ausdrücklich übergeben)", agent: "Stand des Agenten (die Seite hat nichts geschickt)" }[r.source];
            return text(`${r.unchanged ? "Unverändert" : "Geschrieben"}: ${r.file}\nQuelle: ${src}. ${r.pages} Seiten, ${r.tiles} Kacheln. dwg lint: ${r.lint.error} Fehler, ${r.lint.warn} Warnungen.${lintLines(r)}`
                + (r.hints.length ? `\nHinweise (${r.hints.length}):\n  ${r.hints.slice(0, 12).join("\n  ")}` : "")
                + (r.ended ? "\ndwg mockup open ist damit beendet." : "")
                + `\nWeiter: dwg_check mit spec=${r.file}; den Menschen fragen, ob Fabric App (dwg_build_app) oder Power-BI-Bericht (dwg_build_pbip) gebaut werden sollen.`, r);
        },
        async kitchen_sync(a) {
            // Ansicht im Chat: dieselben Anfragen wie /__dwg/ im Browser; eine Ansicht einer älteren Sitzung bekommt 410
            if (!session || session.kind !== "local" || (a.session !== session.id && a.session !== "current")) {
                return text("ok", { status: 410, body: { error: "keine offene Sitzung (kitchen_open neu aufrufen)" } });
            }
            const waiting = session.waiting;   // vor der Übergabe: lief ein kitchen_wait, macht der Agent von selbst weiter
            return text("ok", { session: session.id, waiting, ...(await session.sync(a)) });
        },
        async dwg_check(a) {
            const argv = ["check", "--spec", resolveIn(a.spec), ...(a.model ? ["--model", resolveIn(a.model)] : [])];
            const r = await runDwg(argv, cwd);
            return text(`node dwg.mjs ${argv.join(" ")}\nExit ${r.code}\n${r.out}`, { code: r.code }, r.code > 1);
        },
        async dwg_build_app(a) {
            const argv = ["app", "page", "--app", resolveIn(a.app), "--spec", resolveIn(a.spec), "--connector", a.connector, ...(a.model ? ["--model", resolveIn(a.model)] : [])];
            const r = await runDwg(argv, cwd);
            return text(`node dwg.mjs ${argv.join(" ")}\nExit ${r.code}\n${r.out}`, { code: r.code }, r.code !== 0);
        },
        async dwg_build_pbip(a) {
            const argv = ["pbip", "pages", "--report", resolveIn(a.report), "--spec", resolveIn(a.spec), ...(a.prune ? ["--prune"] : []), ...(a.add_only ? ["--add-only"] : [])];
            const r = await runDwg(argv, cwd);
            return text(`node dwg.mjs ${argv.join(" ")}\nExit ${r.code}\n${r.out}`, { code: r.code }, r.code !== 0);
        },
        async dwg_deploy(a) {
            // erst der Plan; confirm=true nur mit denselben Argumenten wie ein Plan ohne Probleme davor (je Plan ein Lauf)
            const { confirm, ...rest } = a;
            const argv = ["deploy", "--spec", resolveIn(a.spec), "--workspace", a.workspace, ...(a.model ? ["--model", a.model] : []),
                ...(a.app ? ["--app", resolveIn(a.app)] : []), ...(a.connector ? ["--connector", a.connector] : []), ...(a.item_name ? ["--item-name", a.item_name] : []),
                ...(a.pbip ? ["--pbip", resolveIn(a.pbip)] : []), ...(a.report ? ["--report", a.report] : []), ...(a.local_model ? ["--local-model", resolveIn(a.local_model)] : []),
                ...(a.no_app ? ["--no-app"] : []), ...(a.no_pbip ? ["--no-pbip"] : []), ...(a.no_validate ? ["--no-validate"] : []), ...(a.pbir ? ["--pbir"] : []), ...(a.refresh ? ["--refresh"] : []), ...(a.add_only ? ["--add-only"] : [])];
            const key = JSON.stringify(Object.keys(rest).sort().map(k => [k, rest[k]]));
            const shown = `node dwg.mjs ${argv.join(" ")}`;
            if (confirm === true) {
                if (!planned.has(key)) {
                    return text("Erst den Plan: dwg_deploy ohne confirm mit denselben Argumenten, dem Menschen zeigen, nach seiner Freigabe confirm=true.", { code: 2, deployed: false }, true);
                }
                planned.delete(key);
                const r = await runDwg([...argv, "--yes"], cwd);
                return text(`${shown} --yes\nExit ${r.code}\n${r.out}`, { code: r.code, deployed: r.code === 0 }, r.code !== 0);
            }
            const r = await runDwg([...argv, "--plan"], cwd);
            if (r.code === 0) { planned.add(key); }
            return text(`${shown} --plan\nExit ${r.code}\n${r.out}`
                + (r.code === 0 ? "\n\nNichts geändert. Den Plan dem Menschen zeigen; deployen nur nach seiner ausdrücklichen Freigabe, mit denselben Argumenten und confirm=true."
                    : "\n\nDer Plan hat Probleme (oben); so wird nicht deployt."), { code: r.code, plan: true, deployed: false }, r.code > 1);
        },
    };

    async function handle(msg) {
        const { id, method, params = {} } = msg;
        switch (method) {
            case "initialize": {
                const caps = params.capabilities ?? {};
                const ext = caps.extensions?.[UI_EXT] ?? caps.experimental?.[UI_EXT];
                client = { ui: !!ext && (!ext.mimeTypes || ext.mimeTypes.includes(UI_MIME)), name: params.clientInfo?.name ?? "", version: params.clientInfo?.version ?? "" };
                log(`Client ${client.name} ${client.version}, Ansicht im Chat: ${client.ui ? "ja" : "nein"}`);
                return {
                    protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
                    capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, extensions: { [UI_EXT]: {} } },
                    serverInfo: { name: "dwg", title: "dwg · MockupKitchen", version: VERSION },
                    instructions: INSTRUCTIONS,
                };
            }
            case "ping": return {};
            case "tools/list": return { tools: TOOLS };
            case "resources/list": return { resources: [{ uri: UI_URI, name: "MockupKitchen", title: "MockupKitchen (dwg)", mimeType: UI_MIME, description: "Skizzenwerkzeug für die App-Spec" }] };
            case "resources/templates/list": return { resourceTemplates: [] };
            case "prompts/list": return { prompts: [] };
            case "resources/read": {
                if (params.uri !== UI_URI) { throw Object.assign(new Error(`Ressource ${params.uri} gibt es nicht.`), { code: -32002 }); }
                const b = await bundle({ kitchen, live });
                return { contents: [{ uri: UI_URI, mimeType: UI_MIME, text: b.html, _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } } }] };
            }
            case "tools/call": {
                const fn = tools[params.name];
                if (!fn) { throw Object.assign(new Error(`Werkzeug ${params.name} gibt es nicht.`), { code: -32602 }); }
                try { return await fn(params.arguments ?? {}); }
                catch (e) { return text(`Fehler: ${e.message}`, null, true); }
            }
            default:
                if (id === undefined) { return undefined; }   // Benachrichtigung (notifications/initialized u. a.)
                throw Object.assign(new Error(`Methode ${method} gibt es nicht.`), { code: -32601 });   // auch server/discover: weiterlaufen
        }
    }

    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    // Werkzeuge des Modells der Reihe nach (kitchen_open vor kitchen_get_state); ping, Abgleich der Oberfläche und das
    // Warten laufen daneben, sonst blockierte ein langer Bau oder kitchen_wait die Seite und der Host hielte den Server für tot
    let queue = Promise.resolve();
    const beside = msg => msg.method === "ping" || (msg.method === "tools/call" && ["kitchen_sync", "kitchen_wait"].includes(msg.params?.name));
    const respond = msg => p => p.then(result => { if (msg.id !== undefined && result !== undefined) { write({ jsonrpc: "2.0", id: msg.id, result }); } },
        e => { if (msg.id !== undefined) { write({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32603, message: e.message } }); } });
    let open = new Set();
    rl.on("line", line => {
        if (!line.trim()) { return; }
        let msg;
        try { msg = JSON.parse(line); } catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "kein JSON" } }); return; }
        if (msg.method === undefined) { return; }   // Antworten an uns gibt es nicht (keine eigenen Anfragen)
        if (beside(msg)) { const p = respond(msg)(handle(msg)); open.add(p); p.finally(() => open.delete(p)); return; }
        queue = respond(msg)(queue.then(() => handle(msg)));
    });
    const closed = new Promise(resolve => rl.on("close", async () => {
        session?.close();   // beendet ein laufendes kitchen_wait
        await queue.catch(() => {});
        await Promise.allSettled([...open]);
        resolve();
    }));
    return { closed, get session() { return session; } };
}

/** Einstieg für `node dwg.mjs mcp`: stdout gehört dem Protokoll, Meldungen anderer Module gehen nach stderr */
export function main(argv = []) {
    if (argv[0] === "config") { console.log(setupText()); return Promise.resolve(); }
    console.log = (...a) => console.error(...a);
    const k = argv.indexOf("--kitchen");
    return runServer({ kitchen: k >= 0 ? argv[k + 1] : undefined, live: argv.includes("--live") }).closed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2));
}
