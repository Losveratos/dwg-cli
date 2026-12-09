#!/usr/bin/env node
// dwg als MCP-Bundle (.mcpb) für Claude Desktop (Chat): eine Datei, Doppelklick oder Einstellungen › Erweiterungen ›
// Erweiterung installieren. Darin dwg ohne Tests, Doku und Beispiele; der Server startet mit `mcp --live` (MockupKitchen
// von der Live-Seite), Node bringt Claude Desktop mit. Das Bundle ist ein Release-Artefakt und wird nicht eingecheckt.
//
//   node mcp/mcpb.mjs [--out <datei.mcpb>] [--validate]
//
// --validate prüft das Manifest zusätzlich mit dem offiziellen Werkzeug (npx -y @anthropic-ai/mcpb validate, braucht Netz).
// Format: github.com/modelcontextprotocol/mcpb (MANIFEST.md, manifest_version 0.3). Ohne Abhängigkeiten: ZIP mit node:zlib.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");

/** Was ins Bundle gehört: alles, was dwg zur Laufzeit liest, ohne Tests, Doku, Beispiele und Quellcode der Visuals. */
export const SKIP = [/(^|\/)test\//, /(^|\/)docs\//, /^examples\//, /^\.github\//, /^\.claude-plugin\//, /^skill\//,
    /^visuals\/(src|demo)\//, /^(TESTEN|CHANGELOG)\.md$/, /^\.git/, /\.png$/i, /\.jpg$/i];

/** Module, die dwg.mjs und der MCP-Server statisch oder per import() laden (auch aus test/, etwa die Mini-DAX). */
export function reachable(root = ROOT, entries = ["dwg.mjs", "mcp/server.mjs"]) {
    const seen = new Set();
    const re = /(?:^|\n)\s*import\s[^;]*?from\s+["']([^"']+)["']|(?:^|\n)\s*import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
    const walk = rel => {
        if (seen.has(rel) || !fs.existsSync(path.join(root, rel))) { return; }
        seen.add(rel);
        const src = fs.readFileSync(path.join(root, rel), "utf8");
        for (const m of src.matchAll(re)) {
            const spec = m[1] ?? m[2] ?? m[3];
            if (spec.startsWith(".")) { walk(path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))); }
        }
    };
    entries.forEach(walk);
    return seen;
}

/** Dateien des Repos (git ls-files, sonst rekursiv ohne node_modules und Ausgaben), gefiltert. */
export function bundleFiles(root = ROOT) {
    const git = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
    let files;
    if (git.status === 0 && git.stdout) { files = git.stdout.split("\0").filter(Boolean); }
    else {
        files = [];
        const walk = rel => {
            for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
                const r = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) { if (!/^(node_modules|out|\.git|\.kitchen.*)$/.test(e.name)) { walk(r); } } else { files.push(r); }
            }
        };
        walk("");
    }
    const needed = reachable(root);
    return files.filter(f => (needed.has(f) || !SKIP.some(re => re.test(f))) && fs.existsSync(path.join(root, f))).sort();
}

/** Manifest (manifest_version 0.3) aus package.json und den Werkzeugen des Servers. */
export function manifest(root = ROOT, tools = []) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    return {
        manifest_version: "0.3",
        name: "dwg",
        display_name: "dwg · MockupKitchen, Fabric App und Power BI",
        version: pkg.version,
        description: "App-Spec mit dem Menschen in MockupKitchen skizzieren, prüfen und daraus Fabric App und Power-BI-Bericht bauen (ChartKitchen, P&L Statement byDatenWG).",
        long_description: "dwg von Daten-WG. kitchen_open zeigt eine App-Spec in MockupKitchen im Chat, der Agent liest und ändert sie live, "
            + "„Zurück an dwg“ schreibt sie zurück. dwg_check, dwg_build_app und dwg_build_pbip bauen daraus Fabric App (Rayfin) und PBIP; "
            + "dwg_deploy zeigt erst den Plan. Pfade absolut angeben. Quelle: https://github.com/Losveratos/dwg-cli",
        author: { name: "Daten-WG", url: "https://datenwgknowledgekitchen.com" },
        homepage: "https://github.com/Losveratos/dwg-cli",
        repository: { type: "git", url: "https://github.com/Losveratos/dwg-cli" },
        license: pkg.license ?? "MIT",
        keywords: ["power-bi", "fabric", "pbip", "mockupkitchen", "chartkitchen", "ibcs"],
        server: {
            type: "node",
            entry_point: "dwg.mjs",
            mcp_config: { command: "node", args: ["${__dirname}/dwg.mjs", "mcp", "--live"], env: {} },
        },
        ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.title ?? t.name })) } : {}),
        compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: ">=20.0.0" } },
    };
}

// ------------------------------------------------------------------ ZIP (deflate, ohne Abhängigkeiten)
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return c >>> 0; });
const crc32 = buf => (zlib.crc32 ? zlib.crc32(buf) : (() => { let c = 0xffffffff; for (const b of buf) { c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); } return (c ^ 0xffffffff) >>> 0; })());

/** @param {{ name: string, data: Buffer }[]} entries  @returns {Buffer} */
export function zip(entries) {
    const local = [], central = [];
    let offset = 0;
    const dosTime = 0, dosDate = (2026 - 1980) << 9 | 1 << 5 | 1;   // fester Zeitstempel: gleiche Eingabe, gleiche Datei
    for (const { name, data } of entries) {
        const nameBuf = Buffer.from(name, "utf8");
        const deflated = zlib.deflateRawSync(data, { level: 9 });
        const stored = deflated.length >= data.length;
        const body = stored ? data : deflated;
        const crc = crc32(data);
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(stored ? 0 : 8, 8);
        head.writeUInt16LE(dosTime, 10); head.writeUInt16LE(dosDate, 12); head.writeUInt32LE(crc, 14);
        head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28);
        local.push(head, nameBuf, body);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(stored ? 0 : 8, 10);
        cen.writeUInt16LE(dosTime, 12); cen.writeUInt16LE(dosDate, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(body.length, 20);
        cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
        central.push(cen, nameBuf);
        offset += head.length + nameBuf.length + body.length;
    }
    const cenBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, cenBuf, end]);
}

/**
 * Baut das Bundle.
 * @returns {Promise<{ out: string, files: number, bytes: number, manifest: object }>}
 */
export async function build({ root = ROOT, out } = {}) {
    const { TOOLS } = await import("./server.mjs");
    const m = manifest(root, (TOOLS ?? []).filter(t => !t._meta?.ui?.visibility || t._meta.ui.visibility.includes("model")));
    const files = bundleFiles(root);
    const entries = [{ name: "manifest.json", data: Buffer.from(JSON.stringify(m, null, 2) + "\n") },
        ...files.map(f => ({ name: f, data: fs.readFileSync(path.join(root, f)) }))];
    const target = path.resolve(out ?? path.join(root, "out", `dwg-${m.version}.mcpb`));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const buf = zip(entries);
    fs.writeFileSync(target, buf);
    return { out: target, files: entries.length, bytes: buf.length, manifest: m };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const argv = process.argv.slice(2);
    const i = argv.indexOf("--out");
    const r = await build({ out: i >= 0 ? argv[i + 1] : undefined });
    console.log(`${r.out}: ${r.files} Dateien, ${(r.bytes / 1024 / 1024).toFixed(1)} MB (dwg ${r.manifest.version}, manifest_version ${r.manifest.manifest_version}).`);
    console.log("Claude Desktop: Datei doppelklicken oder Einstellungen › Erweiterungen › Erweiterte Einstellungen › Erweiterung installieren.");
    if (argv.includes("--validate")) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mcpb-"));
        fs.writeFileSync(path.join(tmp, "manifest.json"), JSON.stringify(r.manifest, null, 2));
        const v = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["-y", "@anthropic-ai/mcpb", "validate", path.join(tmp, "manifest.json")],
            { encoding: "utf8", shell: process.platform === "win32" });
        console.log((v.stdout + v.stderr).trim());
        fs.rmSync(tmp, { recursive: true, force: true });
        process.exit(v.status ?? 1);
    }
}
