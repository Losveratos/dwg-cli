// Test für dwg als Claude-Code-Plugin und als MCP-Bundle (.mcpb):
//   1. Manifeste (.claude-plugin/marketplace.json, plugin.json): Namen, Quelle "./", Skill-Pfad, MCP-Server, keine
//      zweite Skill-Kopie, keine .mcp.json im Repo-Root (die würde beim Öffnen des Repos als Projekt-Server greifen)
//   2. MCP-Server genau so gestartet, wie Claude Code ihn aus dem Plugin startet (${CLAUDE_PLUGIN_ROOT} ersetzt, anderer
//      Arbeitsordner, CLAUDE_PROJECT_DIR): initialize, tools/list, relative Pfade zum Projekt; mit Netz kitchen_open
//      (view browser) gegen die Live-Seite
//   3. .mcpb bauen, auspacken (Python), Server aus dem Bundle starten
//   4. `claude plugin validate`, wenn die Claude-CLI da ist
//   node mcp/test/plugin.mjs [--no-net]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { workDir } from "../server.mjs";
import { INSTALL_LINES, MARKETPLACE, PLUGIN, PLUGIN_ID, runsAsPlugin, pluginsDir } from "../lib/plugin.mjs";
import { build, bundleFiles } from "../mcpb.mjs";
import { schemaPackages } from "../../deploy/lib/deploy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
let n = 0, fails = 0, skips = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 600)}` : ""}`); } };
const skip = (name, why) => { skips++; console.log(`  --  ${name} (übersprungen: ${why})`); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-plugin-test-"));
process.on("exit", () => { fs.rmSync(TMP, { recursive: true, force: true }); });
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));

// ------------------------------------------------------------------ 1 · Manifeste
const market = readJson(path.join(ROOT, ".claude-plugin", "marketplace.json"));
const plugin = readJson(path.join(ROOT, ".claude-plugin", "plugin.json"));
check("Marketplace dwg-cli mit Plugin dwg aus dem Repo-Root (source ./)",
    market.name === MARKETPLACE && market.owner?.name && market.plugins.length === 1 && market.plugins[0].name === PLUGIN && market.plugins[0].source === "./",
    JSON.stringify(market).slice(0, 300));
check("Installationszeilen passen zu den Manifesten",
    INSTALL_LINES[0] === "/plugin marketplace add Losveratos/dwg-cli" && INSTALL_LINES[1] === `/plugin install ${PLUGIN}@${market.name}` && PLUGIN_ID === "dwg@dwg-cli");
check("plugin.json: Name dwg, Lizenz, feste Version wie package.json (Update erst mit neuer Version)",
    plugin.name === PLUGIN && plugin.license === "MIT" && plugin.version === JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version && /^[a-z0-9-]+$/.test(plugin.name));
const relOk = p => typeof p === "string" && p.startsWith("./") && !p.split(/[\\/]/).includes("..");
const skillDirs = [].concat(plugin.skills ?? []);
check("Skills: ./skill/ mit dwg/SKILL.md (Quelle skill/dwg, keine Kopie)",
    skillDirs.length === 1 && relOk(skillDirs[0]) && fs.existsSync(path.join(ROOT, skillDirs[0], "dwg", "SKILL.md")) && !fs.existsSync(path.join(ROOT, "skills")),
    JSON.stringify(plugin.skills));
{
    const found = [];
    const walk = rel => {
        for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
            if (/^(node_modules|\.git|out|\.kitchen.*)$/.test(e.name)) { continue; }
            const r = path.join(rel, e.name);
            if (e.isDirectory()) { walk(r); }
            else if (e.name === "SKILL.md" && /^name:\s*dwg\s*$/m.test(fs.readFileSync(path.join(ROOT, r), "utf8").split("---")[1] ?? "")) { found.push(r.replace(/\\/g, "/")); }
        }
    };
    walk("");
    check("Skill dwg genau einmal im Repo", found.length === 1 && found[0] === "skill/dwg/SKILL.md", found.join(", "));
}
const skillText = fs.readFileSync(path.join(ROOT, "skill", "dwg", "SKILL.md"), "utf8");
check("Skill nennt die Plugin-Installation und den Aufruf über ${CLAUDE_PLUGIN_ROOT}",
    skillText.includes(INSTALL_LINES[0]) && skillText.includes(INSTALL_LINES[1].replace("/plugin install ", "")) && skillText.includes('node "${CLAUDE_PLUGIN_ROOT}/dwg.mjs"'));
const server = plugin.mcpServers?.dwg;
const expand = s => s.replaceAll("${CLAUDE_PLUGIN_ROOT}", ROOT);
check("MCP-Server dwg: node ${CLAUDE_PLUGIN_ROOT}/dwg.mjs mcp --live",
    server?.command === "node" && server.args[0] === "${CLAUDE_PLUGIN_ROOT}/dwg.mjs" && fs.existsSync(expand(server.args[0]))
    && JSON.stringify(server.args.slice(1)) === JSON.stringify(["mcp", "--live"]), JSON.stringify(server));
check("keine .mcp.json im Repo-Root", !fs.existsSync(path.join(ROOT, ".mcp.json")));
const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
check("README nennt beide Installationszeilen", INSTALL_LINES.every(l => readme.includes(l)));
{
    // Doku-Seite: Installationszeilen, und jeder Link auf eine Datei im Repo führt irgendwohin
    const page = fs.readFileSync(path.join(ROOT, "docs", "plugin-installieren.md"), "utf8");
    const dead = [...page.matchAll(/\]\((?!https?:)([^)#]+)(#[^)]*)?\)/g)].map(m => m[1]).filter(l => !fs.existsSync(path.join(ROOT, "docs", l)));
    check("docs/plugin-installieren.md: beide Installationszeilen, Klon-Weg, core.longpaths, keine toten Links, in README und Handbuch verlinkt",
        INSTALL_LINES.every(l => page.includes(l)) && page.includes("node install.mjs") && page.includes("git config --global core.longpaths true") && dead.length === 0
        && readme.includes("docs/plugin-installieren.md") && fs.readFileSync(path.join(ROOT, "docs", "handbuch.md"), "utf8").includes("plugin-installieren.md"), dead.join(", "));
}

{
    // Windows: Claude Code klont nach C:\Users\<Name>\.claude\plugins\marketplaces\temp_<13 Ziffern>\ (58 Zeichen + Name).
    // Ohne core.longpaths stoppt Git bei 259 Zeichen (gemessen). Mit 168 reicht es bis 33 Zeichen Benutzername; die
    // Custom Visuals der Beispielberichte allein haben 143 Zeichen (CustomVisuals/<guid>/resources/<guid>.pbiviz.json).
    const ls = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
    if (ls.status !== 0) { skip("Pfadlänge für Windows", "kein git"); }
    else {
        const files = ls.stdout.split("\0").filter(Boolean);
        const longest = files.reduce((a, f) => (f.length > a.length ? f : a), "");
        check("Pfadlänge für Windows: kein Repo-Pfad über 168 Zeichen, README nennt core.longpaths als Ausweg",
            longest.length <= 168 && readme.includes("git config --global core.longpaths true"), `${longest.length} ${longest}`);
    }
}

// ------------------------------------------------------------------ Hilfen ohne Server
check("workDir: als Plugin das Projekt, sonst der Startordner",
    workDir({ CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: TMP }, "/x") === TMP && workDir({ CLAUDE_PROJECT_DIR: TMP }, "/x") === "/x"
    && workDir({ CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: path.join(TMP, "fehlt") }, "/x") === "/x");
{
    const cache = path.join(TMP, "cfg", "plugins", "cache", "dwg-cli", "dwg", "abc123");
    check("runsAsPlugin: Cache-Ordner und CLAUDE_PLUGIN_ROOT ja, Repo-Klon nein",
        runsAsPlugin(cache, { CLAUDE_CONFIG_DIR: path.join(TMP, "cfg") }) && runsAsPlugin(ROOT, { CLAUDE_PLUGIN_ROOT: ROOT })
        && !runsAsPlugin(path.join(TMP, "dwg-cli"), { CLAUDE_CONFIG_DIR: path.join(TMP, "cfg") })
        && pluginsDir({ CLAUDE_CODE_PLUGIN_CACHE_DIR: TMP }) === path.resolve(TMP));
}
check("deploy: Paketprüfung für dwg validate (ohne node_modules nein)", schemaPackages(TMP) === false);

// ------------------------------------------------------------------ MCP-Client über stdio
class Client {
    constructor(command, args, { cwd, env = {} }) {
        this.p = spawn(command === "node" ? process.execPath : command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, DWG_MCP_NO_BROWSER: "1", ...env } });
        this.id = 0; this.waiting = new Map(); this.buf = ""; this.err = "";
        this.p.stdout.setEncoding("utf8");
        this.p.stdout.on("data", d => {
            this.buf += d;
            let i;
            while ((i = this.buf.indexOf("\n")) >= 0) {
                const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
                if (!line.trim()) { continue; }
                const m = JSON.parse(line);
                if (m.id != null && this.waiting.has(m.id)) { this.waiting.get(m.id)(m); this.waiting.delete(m.id); }
            }
        });
        this.p.stderr.on("data", d => { this.err += d; });
    }
    request(method, params = {}, ms = 60000) {
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`${method}: keine Antwort nach ${ms} ms. ${this.err.slice(-300)}`)), ms);
            this.waiting.set(id, m => { clearTimeout(t); resolve(m); });
            this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
    }
    async init() {
        const r = await this.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "test" } });
        this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        return r.result;
    }
    async tool(name, args, ms) { return (await this.request("tools/call", { name, arguments: args }, ms)).result; }
    close() { this.p.stdin.end(); return new Promise(r => { this.p.on("close", r); setTimeout(() => { this.p.kill(); r(); }, 5000); }); }
}
const get = url => new Promise((resolve, reject) => {
    http.get(url, res => { let b = ""; res.setEncoding("utf8"); res.on("data", d => { b += d; }); res.on("end", () => resolve({ status: res.statusCode, body: b })); }).on("error", reject);
});

// ------------------------------------------------------------------ 2 · Server wie aus dem Plugin
const project = path.join(TMP, "projekt");
fs.mkdirSync(project);
fs.copyFileSync(path.join(ROOT, "specs", "spike.json"), path.join(project, "meine.json"));
{
    const c = new Client(server.command, server.args.map(expand), { cwd: TMP, env: { CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: project } });
    try {
        const init = await c.init();
        check("Plugin-Server: initialize, Server dwg", init?.serverInfo?.name === "dwg", JSON.stringify(init).slice(0, 200));
        const tools = (await c.request("tools/list")).result.tools.map(t => t.name);
        check("Plugin-Server: tools/list mit kitchen_open … dwg_deploy",
            ["kitchen_open", "kitchen_attach", "kitchen_get_state", "kitchen_apply", "kitchen_wait", "kitchen_handover", "dwg_check", "dwg_build_app", "dwg_build_pbip", "dwg_deploy"].every(t => tools.includes(t)), tools.join(", "));
        const chk = await c.tool("dwg_check", { spec: "meine.json" });
        check("Plugin-Server: relativer Pfad zählt vom Projekt (CLAUDE_PROJECT_DIR), nicht vom Startordner",
            !chk.isError || !/gibt es weder/.test(chk.content[0].text), chk.content[0].text.slice(0, 300));
        if (argv.includes("--no-net")) { skip("kitchen_open gegen die Live-Seite", "--no-net"); }
        else {
            const r = await c.tool("kitchen_open", { spec: "meine.json", view: "browser" }, 90000);
            const t = r.content[0].text;
            if (r.isError && /nicht erreichbar|fetch failed|ENOTFOUND|EAI_AGAIN|ECONN/i.test(t)) { skip("kitchen_open gegen die Live-Seite", `offline: ${t.slice(0, 120)}`); }
            else {
                const url = t.match(/http:\/\/127\.0\.0\.1:\d+\/\S+/)?.[0];
                check("kitchen_open (view browser): live, Adresse auf 127.0.0.1, Übergabe ins Projekt",
                    !r.isError && /\(live\)/.test(t) && !!url && t.includes(path.join(project, "meine.json")), t.slice(0, 500));
                if (url) {
                    // MockupKitchen ab 0.15.1 heißt: mit dwg-bridge.js (Rückweg an dwg); die Seite trägt keine Versionsnummer
                    const base = url.replace(/[).,]+$/, "");
                    const page = await get(base);
                    const bridge = page.body.match(/assets\/mockup\/dwg-bridge\.js[^"']*/)?.[0];
                    const js = bridge ? await get(new URL(bridge, base).href) : { status: 0, body: "" };
                    check("Seite liefert MockupKitchen ab 0.15.1 (mit dwg-bridge.js), über die Sitzung geladen",
                        page.status === 200 && !!bridge && js.status === 200 && /__dwg/.test(js.body), `${page.status} ${bridge} ${js.status}`);
                    console.log(`      ${bridge ?? "ohne dwg-bridge.js"} (${base.split("?")[0]})`);
                }
            }
        }
    } catch (e) { check("Plugin-Server läuft", false, `${e.message} ${c.err.slice(-300)}`); }
    await c.close();
}

// ------------------------------------------------------------------ 3 · MCP-Bundle (.mcpb)
{
    const out = path.join(TMP, "dwg.mcpb");
    const r = await build({ out });
    const files = bundleFiles();
    check(".mcpb: gebaut, Manifest 0.3, node, ${__dirname}/dwg.mjs mcp --live",
        fs.existsSync(out) && r.manifest.manifest_version === "0.3" && r.manifest.server.type === "node"
        && JSON.stringify(r.manifest.server.mcp_config.args) === JSON.stringify(["${__dirname}/dwg.mjs", "mcp", "--live"])
        && r.manifest.tools?.some(t => t.name === "kitchen_open") && !r.manifest.tools.some(t => t.name === "kitchen_sync"), JSON.stringify(r.manifest.server));
    check(".mcpb: ohne Tests (außer zur Laufzeit geladenen wie Mini-DAX), Doku, Beispiele; mit Server, Adapter und Vendor",
        files.includes("app/test/minidax.mjs") && !files.includes("mcp/test/mcp.mjs") && !files.some(f => /^docs\/|^examples\/|\.png$/.test(f)) && ["dwg.mjs", "package.json", "mcp/server.mjs", "visuals/dist/dwg-visuals.js", "mockup/vendor/pixelgrid.js"].every(f => files.includes(f)),
        files.length);
    const py = ["python3", "python"].find(p => spawnSync(p, ["--version"], { encoding: "utf8" }).status === 0);
    if (!py) { skip(".mcpb auspacken und starten", "kein Python"); }
    else {
        const dir = path.join(TMP, "bundle");
        const x = spawnSync(py, ["-I", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); z.extractall(sys.argv[2]); print(bad or 'ok', len(z.namelist()))", out, dir], { encoding: "utf8" });
        check(".mcpb: gültiges ZIP (CRC), alle Dateien", x.status === 0 && x.stdout.trim() === `ok ${r.files}`, `${x.stdout}${x.stderr}`);
        const m = readJson(path.join(dir, "manifest.json"));
        const c = new Client(m.server.mcp_config.command, m.server.mcp_config.args.map(a => a.replaceAll("${__dirname}", dir)), { cwd: os.homedir() });
        try {
            const init = await c.init();
            const tools = (await c.request("tools/list")).result.tools.map(t => t.name);
            check(".mcpb: Server aus dem Bundle startet (initialize, tools/list)", init?.serverInfo?.name === "dwg" && tools.includes("kitchen_open"), `${tools.join(", ")} ${c.err.slice(-200)}`);
            const chk = await c.tool("dwg_check", { spec: "specs/spike.json" });
            check(".mcpb: dwg_check aus dem Bundle (Beispiel-Spec relativ zum dwg-Ordner)", !chk.isError, chk.content[0].text.slice(0, 300));
        } catch (e) { check(".mcpb: Server aus dem Bundle startet", false, `${e.message} ${c.err.slice(-300)}`); }
        await c.close();
    }
}

// ------------------------------------------------------------------ 4 · claude plugin validate
{
    const q = a => (process.platform === "win32" ? `"${a}"` : a);
    const claude = args => spawnSync("claude", process.platform === "win32" ? args.map(q) : args, { encoding: "utf8", shell: process.platform === "win32", timeout: 60000 });
    const v = claude(["plugin", "validate", ROOT]);
    if (v.error || v.status == null || /not recognized|not found|nicht gefunden/i.test(v.stderr ?? "")) { skip("claude plugin validate", "Claude-CLI nicht da"); }
    else {
        const p = claude(["plugin", "validate", path.join(ROOT, ".claude-plugin", "plugin.json")]);
        check("claude plugin validate: Marketplace und Plugin", v.status === 0 && p.status === 0, `${v.stdout}${v.stderr}${p.stdout}${p.stderr}`.slice(-500));
    }
}

console.log(`dwg plugin: ${n - fails} von ${n} ok${skips ? `, ${skips} übersprungen` : ""}`);
process.exit(fails ? 1 : 0);
