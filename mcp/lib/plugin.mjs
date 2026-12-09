// dwg als Claude-Code-Plugin (Marketplace `dwg-cli`, Plugin `dwg`): erkennen, wo und wie es installiert ist.
//   /plugin marketplace add Losveratos/dwg-cli
//   /plugin install dwg@dwg-cli
// Claude Code kopiert das Repo nach ~/.claude/plugins/cache/dwg-cli/dwg/<Version>/ und startet daraus den MCP-Server
// (.claude-plugin/plugin.json). Gelesen wird nur; geschrieben wird hier nichts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MARKETPLACE = "dwg-cli";
export const PLUGIN = "dwg";
export const PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
export const INSTALL_LINES = ["/plugin marketplace add Losveratos/dwg-cli", `/plugin install ${PLUGIN_ID}`];

/** Plugin-Verzeichnis von Claude Code (CLAUDE_CODE_PLUGIN_CACHE_DIR, sonst <Konfig>/plugins). */
export function pluginsDir(env = process.env) {
    if (env.CLAUDE_CODE_PLUGIN_CACHE_DIR) { return path.resolve(env.CLAUDE_CODE_PLUGIN_CACHE_DIR); }
    return path.join(env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), ".claude"), "plugins");
}

/** Läuft dieses dwg aus einem Plugin-Ordner (gestartet von Claude Code oder dort abgelegt)? */
export function runsAsPlugin(root = ROOT, env = process.env) {
    if (env.CLAUDE_PLUGIN_ROOT && path.resolve(env.CLAUDE_PLUGIN_ROOT) === path.resolve(root)) { return true; }
    const rel = path.relative(pluginsDir(env), path.resolve(root));
    return /^(cache|marketplaces)[\\/]/.test(rel) || /[\\/]\.claude[\\/]plugins[\\/](cache|marketplaces)[\\/]/i.test(path.resolve(root));
}

/**
 * Installationen von dwg@dwg-cli laut installed_plugins.json (alle Scopes), mit Pfad und Stand.
 * @returns {{ scope: string, installPath: string, version?: string, projectPath?: string, exists: boolean }[]}
 */
export function pluginInstalls(env = process.env) {
    try {
        const reg = JSON.parse(fs.readFileSync(path.join(pluginsDir(env), "installed_plugins.json"), "utf8"));
        const list = reg.plugins?.[PLUGIN_ID] ?? [];
        return list.map(e => ({ scope: e.scope, installPath: e.installPath, version: e.version, projectPath: e.projectPath,
            exists: !!e.installPath && fs.existsSync(path.join(e.installPath, "dwg.mjs")) }));
    } catch { return []; }
}
