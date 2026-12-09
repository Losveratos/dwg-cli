// Test für die Verzeichnis-Fassung des Plugins (node mcp/directory.mjs): der Ordner, der als „Plugin bundle“ bei
// claude.ai/directory/manage eingereicht wird. Geprüft gegen die Regeln der Checkliste
// (claude.com/docs/plugins/pre-submission-checklist), so weit sie sich lokal prüfen lassen:
//   1. Aufbau: plugin.json, README (ab 40 Wörtern außerhalb von Codeblöcken, mit Offenlegung), LICENSE, Skill
//   2. Dateien: höchstens 512, keine Lockfile, keine Systemdateien, Namen für Windows und macOS, nichts doppelt bis
//      auf Groß-/Kleinschreibung, nur Text, Schriften und die bekannten Ausnahmen (zwei .pbiviz, drei große Dateien)
//   3. Befehle: MCP-Server mit vollem Pfad ab ${CLAUDE_PLUGIN_ROOT}, keine Hooks, keine Zugangsdaten
//   4. läuft: Server aus dem Ordner (initialize, tools/list, dwg_check), `claude plugin validate`, wenn die CLI da ist
//   5. --check erkennt einen veralteten Ordner
//   node mcp/test/directory.mjs [--dir <vorhandener Plugin-Ordner>]   (mit --dir zusätzlich: Ordner ist auf Stand)
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, diff, manifest, sourceFiles } from "../directory.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
let n = 0, fails = 0, skips = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 700)}` : ""}`); } };
const skip = (name, why) => { skips++; console.log(`  --  ${name} (übersprungen: ${why})`); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-directory-test-"));
process.on("exit", () => { fs.rmSync(TMP, { recursive: true, force: true }); });

const OUT = path.join(TMP, "dwg-claude-plugin");
const r = build({ out: OUT });
const names = r.list.map(e => e.name);
const read = f => fs.readFileSync(path.join(OUT, f), "utf8");

// ------------------------------------------------------------------ 1 · Aufbau
const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
check("plugin.json: Name (klein, Ziffern, Bindestrich, bis 64), Version wie package.json, Beschreibung, Autor, Lizenz",
    /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/.test(plugin.name) && !["claude", "anthropic", "official", "plugin", "mcp", "test"].includes(plugin.name)
    && plugin.version === pkg.version && /^\d+\.\d+\.\d+$/.test(plugin.version) && plugin.description.length > 40 && !!plugin.author?.name && plugin.license === "MIT",
    JSON.stringify(plugin).slice(0, 300));
check("plugin.json: keine Pfade aus dem Ordner hinaus, keine Hooks, kein skills-Feld (Standardort skills/)",
    !JSON.stringify(plugin).includes("..") && plugin.hooks === undefined && plugin.skills === undefined && !names.some(f => f.startsWith("hooks/")));
const readme = read("README.md");
const prose = readme.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
check("README: ab 40 Wörtern außerhalb von Code, Version eingesetzt", prose.split(/\s+/).filter(w => /[A-Za-zÄÖÜäöü]{2,}/.test(w)).length >= 40 && !readme.includes("{{") && readme.includes(pkg.version));
check("README legt offen: was läuft, was geladen wird, wohin geschrieben wird, welche CLIs der Deploy startet",
    ["## What the plugin runs, reads, writes and fetches", "https://datenwgknowledgekitchen.com", "127.0.0.1", "`fab`", "`rayfin`", "`te`", "`pbir`", "python", "api.github.com", "no telemetry", "confirm: true"]
        .every(t => readme.includes(t)), readme.length);
check("LICENSE liegt im Ordner", names.includes("LICENSE") && /MIT License/.test(read("LICENSE")));
const skill = read("skills/dwg/SKILL.md");
const front = skill.match(/^---\n([\s\S]*?)\n---\n/);
check("Skill unter skills/dwg: Kopf mit name und description, Verweis references/app-spec.md, Hinweis zur schlanken Fassung",
    !!front && /^name:\s*dwg\s*$/m.test(front[1]) && /^description:\s*>?/m.test(front[1]) && names.includes("skills/dwg/references/app-spec.md")
    && skill.includes("## Plugin aus dem Verzeichnis") && skill.startsWith(fs.readFileSync(path.join(ROOT, "skill", "dwg", "SKILL.md"), "utf8").replace(/\s*$/, "\n")));

// ------------------------------------------------------------------ 2 · Dateien
check(`höchstens 512 Dateien (${names.length})`, names.length <= 512 && names.length > 100);
check("keine Lockfile neben package.json, package.json ohne Abhängigkeiten und Skripte",
    !names.some(f => /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?|yarn\.lock|\.npmrc)$/.test(f))
    && (() => { const p = JSON.parse(read("package.json")); return p.version === pkg.version && p.type === "module" && !p.dependencies && !p.devDependencies && !p.scripts && !p.bin; })());
check("ohne Installer, Tests (außer geladenen Modulen), Beispiele, Handbuch, Build-Werkzeuge, MCP-Bundle",
    !names.some(f => /^(install\.mjs|examples\/|docs\/|\.github\/|visuals\/(build|update|templates)\.mjs|visuals\/src\/|mcp\/(mcpb|directory)\.mjs|mcp\/test\/|skill\/)/.test(f))
    && names.filter(f => /(^|\/)test\//.test(f)).join(",") === "app/test/minidax.mjs", names.filter(f => /(^|\/)test\//.test(f)).join(","));
check("mit Server, Generatoren, Regeln, Adapter, Vorlagen, Schriften, Beispiel-Specs",
    ["dwg.mjs", "mcp/server.mjs", "mcp/ui/adapter.js", "app/lib/app.mjs", "app/templates/DwgPage.tsx", "pbip/dwg-pbip.mjs", "rules/lib/rules/SCENARIO.mjs", "deploy/lib/deploy.mjs",
        "model/cli.mjs", "mockup/vendor/pixelgrid.js", "mockup/vendor/skill/scripts/mockup_to_pbir.py", "visuals/dist/dwg-visuals.js", "visuals/dist/templates.json", "notation/notation.json", "specs/showcase.json"]
        .every(f => names.includes(f)), names.length);
check("keine .gitattributes, kein .gitmodules (das Verzeichnis lehnt umschreibende Attribute und Submodule ab)", !names.some(f => /(^|\/)\.git(attributes|modules)$/.test(f)));
check("keine Systemdateien, keine .map", !names.some(f => /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(f) || f.includes("__MACOSX") || f.endsWith(".map")));
{
    const bad = names.filter(f => f.split("/").some(s => /[:*?"<>|\\]/.test(s) || /[. ]$/.test(s) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)));
    const lower = new Map(); const dup = [];
    for (const f of names) { const k = f.toLowerCase(); if (lower.has(k)) { dup.push(f); } lower.set(k, f); }
    check("Dateinamen gültig unter Windows und macOS, nichts doppelt bis auf Groß-/Kleinschreibung", !bad.length && !dup.length, [...bad, ...dup].join(", "));
    const longest = names.reduce((a, f) => (f.length > a.length ? f : a), "");
    check(`kurze Pfade (längster ${longest.length} Zeichen): Klon unter Windows ohne longpaths`, longest.length <= 120, longest);
}
{
    // Binär = NUL-Byte oder ungültiges UTF-8. Erlaubt sind Schriften; bekannt und offengelegt: die beiden .pbiviz.
    const isText = b => { if (b.includes(0)) { return false; } try { new TextDecoder("utf-8", { fatal: true }).decode(b); return true; } catch { return false; } };
    const binary = r.list.filter(e => !isText(e.data)).map(e => e.name);
    const fonts = binary.filter(f => /\.woff2$/.test(f));
    const other = binary.filter(f => !/\.woff2$/.test(f));
    check("binär nur Schriften und die zwei .pbiviz (ein Prüfer liest sie, README nennt sie)",
        fonts.length === 4 && other.length === 2 && other.every(f => /^visuals\/pbiviz\/[^/]+\.pbiviz$/.test(f)) && readme.includes("visuals/pbiviz"), other.join(", "));
    const big = r.list.filter(e => e.data.length > 256 * 1024 && !/\.(woff2|pbiviz)$/.test(e.name)).map(e => e.name);
    check("über 256 KiB nur der Originalcode der Visuals und der Konverter (ein Prüfer liest sie, README nennt sie)",
        big.length === 3 && big.every(f => /^visuals\/dist\/chunks\/(chartkitchen|pnl)-[A-Z0-9]+\.js$/.test(f) || f === "mockup/vendor/skill/scripts/mockup_to_pbir.py")
        && readme.includes("visuals/dist") && readme.includes("mockup/vendor/skill/scripts"), big.join(", "));
    check("keine Datei ab 5 MiB", r.list.every(e => e.data.length < 5 * 1024 * 1024));
    const secret = /(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-ant-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9-]{10,})/;
    const hits = r.list.filter(e => isText(e.data) && !/^visuals\/dist\/chunks\//.test(e.name) && secret.test(e.data.toString("utf8"))).map(e => e.name);
    check("keine Zugangsdaten in den Dateien", hits.length === 0, hits.join(", "));
}

// ------------------------------------------------------------------ 3 · Befehle
const server = plugin.mcpServers?.dwg;
check("MCP-Server: command und args, eine Datei aus dem Plugin mit vollem Pfad ab ${CLAUDE_PLUGIN_ROOT}, kein Launcher, keine Shell",
    Object.keys(plugin.mcpServers).length === 1 && server.command === "node" && JSON.stringify(server.args) === JSON.stringify(["${CLAUDE_PLUGIN_ROOT}/dwg.mjs", "mcp", "--live"])
    && !names.includes(".mcp.json") && !/npx|uvx|npm run|sh -c|\$\(/.test(JSON.stringify(plugin.mcpServers)));
check("Quelle und Verzeichnis-Fassung haben denselben Server wie das Plugin im Repo",
    JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).mcpServers) === JSON.stringify(manifest().mcpServers));

// ------------------------------------------------------------------ 4 · läuft
{
    const project = path.join(TMP, "projekt");
    fs.mkdirSync(project);
    fs.copyFileSync(path.join(ROOT, "specs", "spike.json"), path.join(project, "meine.json"));
    const p = spawn(process.execPath, server.args.map(a => a.replaceAll("${CLAUDE_PLUGIN_ROOT}", OUT)), { cwd: TMP, stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: OUT, CLAUDE_PROJECT_DIR: project, DWG_MCP_NO_BROWSER: "1" } });
    let buf = "", err = "", id = 0; const waiting = new Map();
    p.stderr.on("data", d => { err += d; });
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) { const m = JSON.parse(line); waiting.get(m.id)?.(m); } } });
    const rq = (method, params = {}) => new Promise((resolve, reject) => {
        const k = ++id; const t = setTimeout(() => reject(new Error(`${method}: keine Antwort. ${err.slice(-300)}`)), 60000);
        waiting.set(k, m => { clearTimeout(t); resolve(m); });
        p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: k, method, params }) + "\n");
    });
    try {
        const init = (await rq("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "test" } })).result;
        p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const tools = (await rq("tools/list")).result.tools.map(t => t.name);
        check("Server aus dem Ordner: initialize, tools/list", init.serverInfo.name === "dwg" && init.serverInfo.version === pkg.version && ["kitchen_open", "kitchen_handover", "dwg_check", "dwg_build_app", "dwg_build_pbip", "dwg_deploy"].every(t => tools.includes(t)), tools.join(","));
        const own = (await rq("tools/call", { name: "dwg_check", arguments: { spec: "meine.json" } })).result;
        const show = (await rq("tools/call", { name: "dwg_check", arguments: { spec: "specs/showcase.json" } })).result;
        check("dwg_check: Spec aus dem Projekt und Beispiel-Spec aus dem Plugin", !own.isError && own.content[0].text.includes(path.join(project, "meine.json")) && !show.isError && /47 Seiten, 94 Kacheln, 0 Fehler/.test(show.content[0].text),
            `${own.content[0].text.slice(0, 200)} || ${show.content[0].text.slice(0, 200)}`);
    } catch (e) { check("Server aus dem Ordner läuft", false, `${e.message} ${err.slice(-300)}`); }
    p.stdin.end();
    await new Promise(res => { p.on("close", res); setTimeout(() => { p.kill(); res(); }, 5000); });
    for (const [cmd, what] of [["doctor", "install.mjs"], ["validate", "pbip/test/validate.mjs"]]) {
        const x = spawnSync(process.execPath, [path.join(OUT, "dwg.mjs"), cmd], { encoding: "utf8" });
        check(`dwg ${cmd} sagt, dass ${what} hier fehlt, und nennt das Repo`, x.status === 2 && x.stderr.includes(what) && x.stderr.includes("github.com/Losveratos/dwg-cli"), x.stderr.slice(0, 200));
    }
    const t = spawnSync(process.execPath, [path.join(OUT, "dwg.mjs"), "templates"], { encoding: "utf8" });
    check("dwg templates läuft aus dem Ordner", t.status === 0 && /C01/.test(t.stdout) && /T04B/.test(t.stdout), t.stderr.slice(0, 200));
}
{
    const q = a => (process.platform === "win32" ? `"${a}"` : a);
    const v = spawnSync("claude", [q("plugin"), q("validate"), q(OUT)], { encoding: "utf8", shell: process.platform === "win32", timeout: 60000 });
    if (v.error || v.status == null || /not recognized|not found|nicht gefunden/i.test(v.stderr ?? "")) { skip("claude plugin validate", "Claude-CLI nicht da"); }
    else { check("claude plugin validate: ohne Fehler und ohne Warnung", v.status === 0 && /Validation passed/.test(v.stdout) && !/warning/i.test(v.stdout), `${v.stdout}${v.stderr}`.slice(-400)); }
}

// ------------------------------------------------------------------ 5 · --check
check("--check: frisch gebauter Ordner ist auf Stand", diff({ out: OUT }).length === 0, diff({ out: OUT }).slice(0, 5).join(" | "));
fs.appendFileSync(path.join(OUT, "dwg.mjs"), "\n// geändert\n");
fs.writeFileSync(path.join(OUT, "fremd.txt"), "x");
fs.rmSync(path.join(OUT, "LICENSE"));
{
    const d = diff({ out: OUT });
    check("--check: geänderte, fremde und fehlende Datei gemeldet", d.includes("anders: dwg.mjs") && d.includes("zu viel: fremd.txt") && d.includes("fehlt: LICENSE") && d.length === 3, d.join(" | "));
}
check("Quelle: jede Datei kommt aus git (nichts Uneingechecktes im Plugin)", sourceFiles().every(f => fs.existsSync(path.join(ROOT, f))));
{
    const i = argv.indexOf("--dir");
    if (i >= 0) { const d = diff({ out: argv[i + 1] }); check(`${argv[i + 1]} ist auf Stand`, d.length === 0, d.slice(0, 8).join(" | ")); }
}

console.log(`dwg directory: ${n - fails} von ${n} ok${skips ? `, ${skips} übersprungen` : ""}`);
process.exit(fails ? 1 : 0);
