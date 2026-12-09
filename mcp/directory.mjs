#!/usr/bin/env node
// dwg als Plugin-Ordner für das Verzeichnis von Anthropic (claude.ai/directory/manage › Submit new › Plugin bundle).
//
//   node mcp/directory.mjs --out <ordner> [--name dwg] [--check]
//
// Das Verzeichnis prüft den Plugin-Ordner (claude.com/docs/plugins/pre-submission-checklist): höchstens 512 Dateien,
// README ab 40 Wörtern, LICENSE, Name, keine Lockfile neben package.json, nur Text, Bilder und Schriften, Dateien
// unter 256 KiB (Größeres und Binäres liest ein Mensch). Das volle Repo hat über 1300 Dateien, deshalb entsteht hier
// die schlanke Fassung: die Module, die dwg.mjs und der MCP-Server laden, dazu die Daten, die sie zur Laufzeit lesen,
// der Skill unter skills/dwg und eine README mit Offenlegung (mcp/directory/README.md). Ohne Installer, Tests, Beispiele,
// Handbuch und Build-Werkzeuge der Visuals. Der Ordner ist ein Erzeugnis (Repo Losveratos/dwg-claude-plugin), die
// Quelle bleibt dwg-cli. --check vergleicht einen vorhandenen Ordner mit dem, was jetzt entstünde.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reachable } from "./mcpb.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
export const DIRECTORY_REPO = "Losveratos/dwg-claude-plugin";

/** Daten, die dwg zur Laufzeit liest oder in App und Bericht kopiert (keine Module, deshalb nicht im Importgraphen). */
export const DATA = [/^LICENSE$/, /^package\.json$/, /^app\/fonts\//, /^app\/lib\/[^/]+\.d\.ts$/, /^app\/templates\//, /^layout\/[^/]+\.d\.ts$/,
    /^mcp\/ui\//, /^mockup\/vendor\//, /^notation\/notation\.json$/, /^rules\/lib\/rules\//, /^specs\/[^/]+\.json$/,
    /^visuals\/dist\//, /^visuals\/pbiviz\/[^/]+\.pbiviz$/];
/** Nie in den Plugin-Ordner: Karten der Minifizierung, Systemdateien */
const NEVER = [/\.map$/, /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i, /(^|\/)__MACOSX\//];

function tracked(root) {
    const git = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
    if (git.status !== 0 || !git.stdout) { throw new Error("git ls-files ging nicht: der Plugin-Ordner entsteht aus den eingecheckten Dateien von dwg-cli."); }
    return git.stdout.split("\0").filter(Boolean);
}

/** Dateien aus dwg-cli, die in den Plugin-Ordner kommen (Pfad dort = Pfad im Repo). */
export function sourceFiles(root = ROOT) {
    const needed = reachable(root);
    return tracked(root).filter(f => (needed.has(f) || DATA.some(re => re.test(f))) && !NEVER.some(re => re.test(f)) && fs.existsSync(path.join(root, f))).sort();
}

/** plugin.json der Verzeichnis-Fassung: Skill aus skills/ (Standardort), Server aus dem Plugin-Ordner, Version aus package.json. */
export function manifest(root = ROOT, name = "dwg") {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    return {
        name,
        version: pkg.version,
        description: "Sketch report pages with Claude in MockupKitchen, check them, and build a Microsoft Fabric App and the same Power BI report (PBIP) from one app spec, with the visuals ChartKitchen and P&L Statement byDatenWG.",
        author: { name: "Daten-WG", url: "https://datenwgknowledgekitchen.com" },
        homepage: "https://github.com/Losveratos/dwg-cli",
        repository: `https://github.com/${DIRECTORY_REPO}`,
        license: pkg.license ?? "MIT",
        keywords: ["power-bi", "fabric", "rayfin", "pbip", "pbir", "mockupkitchen", "chartkitchen", "ibcs"],
        mcpServers: { dwg: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/dwg.mjs", "mcp", "--live"] } },
    };
}

const SKILL_NOTE = `
## Plugin aus dem Verzeichnis

Diese Installation ist die schlanke Fassung aus dem Plugin-Verzeichnis (Repo \`${DIRECTORY_REPO}\`): dwg mit MCP-Server,
Generatoren, Regeln, Adapter und den \`.pbiviz\`, aber ohne \`install.mjs\` (\`doctor\`, \`update\`), Tests, \`examples/\`,
\`docs/handbuch.md\`, \`dwg validate\`, \`scale snapshot\` und \`dwg visuals build\`/\`update\`. Brauchst du davon etwas, den
Nutzer bitten, das Repo zu klonen: https://github.com/Losveratos/dwg-cli (dort \`node install.mjs\`). Beispiel-Specs liegen
unter \`\${CLAUDE_PLUGIN_ROOT}/specs/\`; ein Beispielmodell und einen Beispielbericht gibt es hier nicht, \`dwg_check\`
läuft auch ohne Modell. \`pbip new\` braucht als \`--template\` einen eigenen Bericht des Nutzers (ein leeres PBIP aus
Power BI Desktop genügt); die \`.pbiviz\` für \`pbip register\` liegen unter \`\${CLAUDE_PLUGIN_ROOT}/visuals/pbiviz/\`.
\`dwg deploy\` prüft den Bericht hier mit \`pbir validate\` statt mit \`dwg validate\`.
`;

/** Alle Dateien des Plugin-Ordners als { name, data }, sortiert. */
export function entries({ root = ROOT, name = "dwg" } = {}) {
    const m = manifest(root, name);
    const out = sourceFiles(root).map(f => ({ name: f, data: fs.readFileSync(path.join(root, f)) }));
    const put = (n, text) => { const i = out.findIndex(e => e.name === n); const e = { name: n, data: Buffer.from(text, "utf8") }; if (i >= 0) { out[i] = e; } else { out.push(e); } };
    // package.json ohne Abhängigkeiten und Skripte: der Server liest daraus nur die Version, installiert wird nichts
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    put("package.json", JSON.stringify({ name: pkg.name, version: pkg.version, private: true, description: pkg.description, license: pkg.license, repository: pkg.repository, engines: pkg.engines, type: pkg.type }, null, 2) + "\n");
    put(".claude-plugin/plugin.json", JSON.stringify(m, null, 2) + "\n");
    put("README.md", fs.readFileSync(path.join(HERE, "directory", "README.md"), "utf8").replaceAll("{{VERSION}}", m.version));
    // bewusst keine .gitattributes: das Verzeichnis lehnt Attribute ab, die Dateiinhalte umschreiben (auch im Repo-Root)
    const skillDir = path.join(root, "skill", "dwg");
    const walk = rel => {
        for (const e of fs.readdirSync(path.join(skillDir, rel), { withFileTypes: true })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) { walk(r); continue; }
            const buf = fs.readFileSync(path.join(skillDir, r));
            out.push({ name: `skills/dwg/${r}`, data: r === "SKILL.md" ? Buffer.from(buf.toString("utf8").replace(/\s*$/, "\n") + SKILL_NOTE, "utf8") : buf });
        }
    };
    walk("");
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Schreibt den Plugin-Ordner. Vorhandenes dort (außer .git) wird ersetzt. */
export function build({ root = ROOT, out, name = "dwg" } = {}) {
    if (!out) { throw new Error("--out fehlt (Zielordner des Plugins)."); }
    const target = path.resolve(out);
    const rel = path.relative(root, target);
    if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel) && !/^out([\\/]|$)/.test(rel))) { throw new Error(`${target} liegt in dwg-cli: nur ein Ordner außerhalb oder unter out/ ist erlaubt.`); }
    fs.mkdirSync(target, { recursive: true });
    for (const e of fs.readdirSync(target)) { if (e !== ".git") { fs.rmSync(path.join(target, e), { recursive: true, force: true }); } }
    const list = entries({ root, name });
    for (const e of list) {
        const f = path.join(target, e.name);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, e.data);
    }
    return { out: target, files: list.length, bytes: list.reduce((a, e) => a + e.data.length, 0), version: manifest(root, name).version, list };
}

/** Weicht ein vorhandener Ordner von dem ab, was jetzt entstünde? Liefert die Unterschiede (leer = gleich). */
export function diff({ root = ROOT, out, name = "dwg" } = {}) {
    const target = path.resolve(out);
    const want = new Map(entries({ root, name }).map(e => [e.name, e.data]));
    const have = [];
    const walk = rel => {
        for (const e of fs.readdirSync(path.join(target, rel), { withFileTypes: true })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (r === ".git") { continue; }
            if (e.isDirectory()) { walk(r); } else { have.push(r); }
        }
    };
    if (fs.existsSync(target)) { walk(""); }
    const d = [];
    // Git kann Zeilenenden im Arbeitsbaum umsetzen: Textdateien ohne CR vergleichen
    const norm = b => (b.includes(0) ? b : Buffer.from(b.toString("utf8").replace(/\r\n/g, "\n"), "utf8"));
    for (const f of have) { if (!want.has(f)) { d.push(`zu viel: ${f}`); } else if (!norm(fs.readFileSync(path.join(target, f))).equals(norm(want.get(f)))) { d.push(`anders: ${f}`); } }
    for (const f of want.keys()) { if (!have.includes(f)) { d.push(`fehlt: ${f}`); } }
    return d;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const argv = process.argv.slice(2);
    const val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
    try {
        if (argv.includes("--check")) {
            const d = diff({ out: val("--out"), name: val("--name") ?? "dwg" });
            if (d.length) { console.log(d.slice(0, 40).join("\n")); console.error(`${d.length} Unterschiede: node mcp/directory.mjs --out ${val("--out")} bringt den Ordner auf Stand.`); process.exit(1); }
            console.log("Plugin-Ordner ist auf Stand.");
        } else {
            const r = build({ out: val("--out"), name: val("--name") ?? "dwg" });
            const big = r.list.filter(e => e.data.length > 256 * 1024 && !/\.(png|jpe?g|gif|webp|woff2?|ttf|otf)$/i.test(e.name));
            console.log(`${r.out}: ${r.files} Dateien, ${(r.bytes / 1024 / 1024).toFixed(1)} MB, dwg ${r.version}.`);
            console.log(`Über 256 KiB oder binär (liest im Verzeichnis ein Mensch, kein Hindernis): ${big.map(e => e.name).join(", ") || "nichts"}`);
            console.log("Prüfen: claude plugin validate <ordner>, node mcp/test/directory.mjs. Einreichen: docs/plugin-einreichen.md");
        }
    } catch (e) { console.error(`Fehler: ${e.message}`); process.exit(2); }
}
