// MockupKitchen als eine HTML-Datei für die Ansicht im Chat (MCP Apps, ui://) und für die Browser-Adresse.
//
// Quelle: Kitchen-Klon (--kitchen, DWG_KITCHEN, ../PowerBI-Kitchen-, installiert) oder die Live-Seite (nur GET, ohne
// Daten des Nutzers). Skripte, Stile und Schriften werden eingebettet, die Ansicht lädt danach nichts mehr nach. dwg-bridge.js
// (Rundlauf über ?dwg=) und die Website-Teile (Kopf, Fuß, SEO) fallen weg, an ihre Stelle tritt mcp/ui/adapter.js.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findKitchen } from "../../mockup/build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_ORIGIN = "https://datenwgknowledgekitchen.com";
export const ADAPTER = path.resolve(HERE, "../ui/adapter.js");
const PAGE = "mockup-kitchen.html";
const SKIP = new Set(["assets/mockup/dwg-bridge.js", "assets/js/site-chrome.js"]);
const FONT_TYPES = { ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };

/** Leser für Dateien der Kitchen-Seite: Klon (Ordner) oder live */
export function kitchenReader({ kitchen, live = false, fetchImpl = globalThis.fetch } = {}) {
    if (!live) {
        const dir = kitchen ? path.resolve(kitchen) : findKitchen([]);
        if (kitchen && !fs.existsSync(path.join(dir, PAGE))) { throw new Error(`${kitchen}: kein Kitchen-Klon (${PAGE} fehlt).`); }
        if (dir && fs.existsSync(path.join(dir, PAGE))) {
            return {
                label: dir, kind: "dir",
                async read(rel, binary = false) {
                    const f = path.resolve(dir, rel);
                    if (!f.startsWith(path.resolve(dir) + path.sep)) { throw new Error(`${rel} liegt außerhalb des Klons.`); }
                    return binary ? fs.readFileSync(f) : fs.readFileSync(f, "utf8");
                },
            };
        }
    }
    const where = [kitchen, process.env.DWG_KITCHEN && `DWG_KITCHEN=${process.env.DWG_KITCHEN}`, "../PowerBI-Kitchen- neben dwg-cli", "installierter Klon (dwg install)"].filter(Boolean).join(", ");
    return {
        label: LIVE_ORIGIN, kind: "live",
        async read(rel, binary = false) {
            let r;
            try { r = await fetchImpl(`${LIVE_ORIGIN}/${rel}`, { redirect: "follow" }); }
            catch (e) { throw new Error(`MockupKitchen nicht greifbar: kein Kitchen-Klon (gesucht: ${where}) und die Live-Seite ${LIVE_ORIGIN} ist nicht erreichbar (${e.message}). Klon von github.com/Losveratos/PowerBI-Kitchen- mit dwg mcp --kitchen <Ordner> angeben oder DWG_KITCHEN setzen.`); }
            if (!r.ok) { throw new Error(`${LIVE_ORIGIN}/${rel}: HTTP ${r.status}`); }
            return binary ? Buffer.from(await r.arrayBuffer()) : r.text();
        },
    };
}

/** JS sicher in ein <script> einbetten: kein vorzeitiges </script> und kein <!-- (HTML-Parser) */
export const inlineJs = js => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const inlineCss = css => css.replace(/<\/(style)/gi, "<\\/$1");
const relOf = src => src.replace(/[?#].*$/, "").replace(/^\.?\//, "");

/** CSS mit url(…) relativ zur CSS-Datei: Schriften als data:-URL, andere Bilder weglassen */
async function embedCss(reader, rel, css) {
    const dir = path.posix.dirname(rel);
    const urls = [...new Set([...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map(m => m[2]))].filter(u => !/^(data:|https?:|#)/.test(u));
    for (const u of urls) {
        const file = path.posix.normalize(path.posix.join(dir, relOf(u)));
        const type = FONT_TYPES[path.posix.extname(file).toLowerCase()];
        let data = "";
        if (type) { try { data = `data:${type};base64,${(await reader.read(file, true)).toString("base64")}`; } catch { data = ""; } }
        css = css.split(u).join(data || "about:blank");
    }
    return css;
}

/**
 * Baut die Einzeldatei.
 * @returns {Promise<{ html: string, source: string, bytes: number, version: string|null }>}
 */
export async function buildBundle({ kitchen, live = false, fetchImpl, adapter = fs.readFileSync(ADAPTER, "utf8") } = {}) {
    const reader = kitchenReader({ kitchen, live, fetchImpl });
    let html = await reader.read(PAGE);
    // Website-Teile ohne Funktion in der Ansicht
    html = html.replace(/<!--seo-ld:start-->[\s\S]*?<!--seo-ld:end-->/g, "")
        .replace(/<link\b[^>]*rel="(?:icon|apple-touch-icon|canonical|preload|manifest)"[^>]*>\s*/gi, "");
    // Stile
    for (const m of [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/gi)]) {
        const rel = relOf(m[1]);
        let css = "";
        if (!/^https?:/.test(m[1])) { try { css = await embedCss(reader, rel, await reader.read(rel)); } catch { css = ""; } }
        html = html.replace(m[0], () => (css ? `<style data-src="${rel}">\n${inlineCss(css)}\n</style>` : ""));
    }
    // Skripte (nur eigene, keine fremden Server)
    for (const m of [...html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/gi)]) {
        const rel = relOf(m[2]);
        let out = "";
        if (!/^https?:/.test(m[2]) && !SKIP.has(rel)) { out = `<script data-src="${rel}">\n${inlineJs(await reader.read(rel))}\n</script>`; }
        html = html.replace(m[0], () => out);
    }
    // Rechtsseiten und Website-Links: neues Fenster auf der Live-Seite statt Navigation in der Ansicht
    html = html.replace(/href="((?:impressum|datenschutz)\.html)"/g, `href="${LIVE_ORIGIN}/$1" target="_blank" rel="noopener"`);
    // Adapter zuerst: Speicher-Ersatz und MK_DWG vor den Kitchen-Skripten
    const head = html.search(/<head[^>]*>/i);
    if (head < 0) { throw new Error(`${PAGE} ohne <head>.`); }
    const at = head + html.slice(head).indexOf(">") + 1;
    html = `${html.slice(0, at)}\n<script data-src="dwg-mcp-adapter">\n${inlineJs(adapter)}\n</script>${html.slice(at)}`;
    const version = (html.match(/MK_VERSION\s*=\s*['"]([^'"]+)['"]/) ?? [])[1] ?? null;
    return { html, source: reader.label, kind: reader.kind, bytes: Buffer.byteLength(html), version };
}

let cached = null;
/** Stand der Quelle: Klon nach Änderungszeit von Seite und Skripten, live einmal je Prozess */
function stamp(opts) {
    try {
        const dir = opts.kitchen ? path.resolve(opts.kitchen) : opts.live ? null : findKitchen([]);
        if (!dir) { return "live"; }
        const mock = path.join(dir, "assets", "mockup");
        const times = [path.join(dir, PAGE), ADAPTER, ...fs.readdirSync(mock).filter(f => f.endsWith(".js")).map(f => path.join(mock, f))].map(f => fs.statSync(f).mtimeMs);
        return `${dir}|${Math.max(...times)}`;
    } catch { return "live"; }
}
/** Einzeldatei je Quelle und Stand nur einmal bauen */
export async function bundle(opts = {}) {
    const key = JSON.stringify({ k: opts.kitchen ?? null, l: !!opts.live, s: stamp(opts) });
    if (cached?.key === key) { return cached.value; }
    const value = await buildBundle(opts);
    cached = { key, value };
    return value;
}
