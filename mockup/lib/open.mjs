// dwg mockup open: App-Spec in MockupKitchen öffnen und den geänderten Stand zurückholen, ohne Dateien von Hand.
//
//   1. exportMockup() macht aus der App-Spec die Arbeitsdatei (wie `dwg mockup export`)
//   2. ein kleiner Server auf 127.0.0.1 liefert MockupKitchen (Kitchen-Klon, sonst die Live-Seite über denselben Server)
//      und unter /__dwg/ den Stand; der Browser öffnet mockup-kitchen.html?dwg=<url>&token=<zufall>
//   3. „Zurück an dwg“ in MockupKitchen schickt die Export-Spec an /__dwg/return
//   4. importMockup() mit --base (der Ausgangs-Spec) schreibt die App-Spec, danach endet der Befehl (mit --stay nicht)
//
// Sicherheit: nur 127.0.0.1, Host-Kopf muss passen (kein DNS-Rebinding), Token als Kopfzeile X-DWG-Token mit
// zeitkonstantem Vergleich, fremde Origins abgelehnt, ausgeliefert werden nur mockup-kitchen.html, die Rechtsseiten und
// assets/ (keine Punktdateien). Die Live-Seite wird nur gelesen (GET), es geht nichts vom Nutzer nach außen.
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { exportMockup, workFileName } from "./export.mjs";
import { importMockup } from "./import.mjs";
import { lintSpec } from "./lint.mjs";
import { findKitchen } from "../build.mjs";
import { SKILL_SCRIPTS } from "./shared.mjs";

export const LIVE_ORIGIN = "https://datenwgknowledgekitchen.com";
export const API_PREFIX = "/__dwg/";
const PAGE = "mockup-kitchen.html";
const BRIDGE = "assets/mockup/dwg-bridge.js";
const MAX_BODY = 32 * 1024 * 1024;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
    ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" };

/** Pfad, den der Server ausliefern darf: Seite, Rechtsseiten, assets/ ohne Punktdateien; sonst null */
export function servable(urlPath) {
    let rel;
    try { rel = decodeURIComponent(urlPath).replace(/^\/+/, ""); } catch { return null; }
    if (rel === "") { return PAGE; }
    if (rel.includes("\\") || rel.includes("\0")) { return null; }
    const parts = rel.split("/");
    if (parts.some(p => p === "" || p === "." || p === ".." || p.startsWith("."))) { return null; }
    if ([PAGE, "impressum.html", "datenschutz.html", "favicon.ico", "favicon.svg"].includes(rel)) { return rel; }
    return parts[0] === "assets" && parts.length > 1 ? rel : null;
}

const sameToken = (a, b) => {
    const x = Buffer.from(String(a ?? ""), "utf8"), y = Buffer.from(String(b ?? ""), "utf8");
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const tileCount = spec => (spec.pages ?? []).reduce((s, p) => s + (p.tiles ?? []).length, 0);

const leavesOf = (node, out = []) => {
    if (!node) { return out; }
    if (node.type === "leaf") { out.push(node); } else { (node.children ?? []).forEach(c => leavesOf(c.node, out)); }
    return out;
};
const allLeaves = state => (state?.pages ?? []).flatMap(p => leavesOf(p.layout));

/**
 * Kachel-Identität über Verschieben hinweg. MockupKitchen kennt eine Kachel nur über ihr Blatt im Teilungsbaum
 * (stableId = Blatt-ID); zieht man eine Kachel auf eine andere oder auf eine leere Stelle, wandert die Skizze, das Blatt
 * bleibt. dwg schreibt deshalb an jede Skizze dwgId (= Blatt-ID beim Export, die mockup import --base kennt).
 */
export function tagState(state) {
    for (const l of allLeaves(state)) { if (l.visual) { l.visual.dwgId = l.id; } }
    return state;
}

/**
 * Umbenennungen Blatt-ID → Identität aus dem zurückgegebenen Stand: jede Skizze bekommt ihre dwgId zurück. Doppelte
 * dwgId (kopierte Kachel): das Blatt, das schon so heißt, sonst das erste, behält sie; die übrigen gelten als neue
 * Kacheln. Blätter, deren ID eine gewanderte Kachel braucht, bekommen eine freie ID.
 * @returns {Map<string, string>} nur echte Umbenennungen
 */
export function identityMap(state) {
    const leaves = allLeaves(state);
    const used = new Set(leaves.map(l => l.id));
    const claim = new Map();   // dwgId → Blatt
    const tagged = leaves.filter(l => l.visual?.dwgId);
    for (const l of [...tagged.filter(l => l.visual.dwgId === l.id), ...tagged.filter(l => l.visual.dwgId !== l.id)]) {
        if (!claim.has(l.visual.dwgId)) { claim.set(l.visual.dwgId, l); }
    }
    const taken = new Set(claim.keys());
    const map = new Map();
    for (const [id, l] of claim) { if (l.id !== id) { map.set(l.id, id); } }
    for (const l of leaves) {
        if (claim.get(l.visual?.dwgId) === l) { continue; }
        if (!taken.has(l.id)) { taken.add(l.id); continue; }
        let k = 2, id = `${l.id}_${k}`;
        while (taken.has(id) || used.has(id)) { id = `${l.id}_${++k}`; }
        taken.add(id); map.set(l.id, id);
    }
    return map;
}

/** Umbenennungen auf die Export-Spec von MockupKitchen anwenden: stableId (Visuals, layoutTree), node, mk_<ID> */
export function applyIdentity(spec, map) {
    if (!map.size) { return spec; }
    const walk = o => {
        if (Array.isArray(o)) { return o.map(walk); }
        if (!o || typeof o !== "object") { return o; }
        const out = {};
        for (const [k, v] of Object.entries(o)) {
            if ((k === "stableId" || k === "node") && typeof v === "string" && map.has(v)) { out[k] = map.get(v); }
            else if ((k === "id" || k === "visual") && typeof v === "string" && v.startsWith("mk_") && map.has(v.slice(3))) { out[k] = `mk_${map.get(v.slice(3))}`; }
            else { out[k] = walk(v); }
        }
        return out;
    };
    return walk(spec);
}

export const SCHEMA_FILE = path.join(SKILL_SCRIPTS, "..", "references", "mockup-spec.schema.json");

/**
 * Export-Spec an das vendorte Skill-Schema anpassen: Felder, die eine neuere MockupKitchen schreibt und die dieses dwg
 * (Stand von `dwg mockup build`) noch nicht kennt, fallen weg, statt dass der Konverter die ganze Spec ablehnt.
 * Kennt das Schema sie (nach dem Nachziehen), fällt nichts weg.
 * @returns {{ spec: object, dropped: Map<string, number> }} dropped: Pfad (Indizes als []) → Anzahl
 */
export function fitToSchema(spec, schema) {
    const dropped = new Map();
    const resolve = s => {
        let x = s, guard = 0;
        while (x && x.$ref && guard++ < 20) { x = x.$ref.replace(/^#\//, "").split("/").reduce((o, k) => o?.[k], schema); }
        return x ?? {};
    };
    const walk = (v, s, where) => {
        s = resolve(s);
        if (Array.isArray(v)) { return s.items ? v.map(x => walk(x, s.items, `${where}[]`)) : v; }
        if (!v || typeof v !== "object" || !s.properties) { return v; }
        const out = {};
        for (const [k, x] of Object.entries(v)) {
            const at = where ? `${where}.${k}` : k;
            if (k in s.properties) { out[k] = walk(x, s.properties[k], at); continue; }
            if (Object.keys(s.patternProperties ?? {}).some(rx => new RegExp(rx).test(k))) { out[k] = x; continue; }
            if (s.additionalProperties === false) { dropped.set(at, (dropped.get(at) ?? 0) + 1); continue; }
            out[k] = typeof s.additionalProperties === "object" ? walk(x, s.additionalProperties, at) : x;
        }
        return out;
    };
    return { spec: walk(spec, schema, ""), dropped };
}

/** Pfad für Meldungen: relativ, wenn er unter dem Arbeitsordner liegt, sonst absolut */
export const shownPath = f => { const r = path.relative(process.cwd(), f); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : f; };

/** Browser mit der Adresse öffnen, ohne Shell (das & in der Adresse bliebe sonst hängen) */
export function openBrowser(url) {
    const [cmd, argv] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    try { const p = spawn(cmd, argv, { detached: true, stdio: "ignore" }); p.on("error", () => {}); p.unref(); return true; } catch { return false; }
}

/** Quelle für MockupKitchen: Kitchen-Klon (mit dwg-bridge.js) oder die Live-Seite */
export async function kitchenSource({ kitchen, live = false, fetchImpl = globalThis.fetch } = {}) {
    if (!live) {
        const dir = kitchen ? path.resolve(kitchen) : findKitchen([]);
        if (kitchen && !fs.existsSync(path.join(dir, PAGE))) { throw new Error(`${kitchen}: kein Kitchen-Klon (${PAGE} fehlt).`); }
        if (dir && fs.existsSync(path.join(dir, PAGE))) {
            if (!fs.existsSync(path.join(dir, BRIDGE))) {
                throw new Error(`${dir} kennt den Rückweg noch nicht (${BRIDGE} fehlt). Kitchen-Klon aktualisieren (git pull) oder --live nutzen.`);
            }
            return { kind: "dir", dir, label: dir };
        }
    }
    // Live-Seite: über denselben Server ausliefern (gleiche Herkunft, keine Freigabe fürs lokale Netz nötig)
    let html;
    try {
        const r = await fetchImpl(`${LIVE_ORIGIN}/${PAGE}`, { redirect: "follow" });
        if (!r.ok) { throw new Error(`HTTP ${r.status}`); }
        html = await r.text();
    } catch (e) {
        throw new Error(`MockupKitchen weder im Kitchen-Klon (--kitchen oder DWG_KITCHEN) noch live erreichbar (${LIVE_ORIGIN}: ${e.message}).`);
    }
    if (!html.includes("dwg-bridge.js")) {
        throw new Error(`Die Live-Seite kennt den Rückweg noch nicht (MockupKitchen ohne dwg-bridge.js). Kitchen-Klon mit --kitchen angeben.`);
    }
    return { kind: "live", origin: LIVE_ORIGIN, label: LIVE_ORIGIN, fetchImpl };
}

function send(res, status, body, type = "application/json; charset=utf-8") {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
    res.writeHead(status, { "content-type": type, "content-length": buf.length, "cache-control": "no-store", "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" });
    res.end(buf);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = []; let n = 0;
        req.on("data", c => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error("Anfrage zu groß"), { status: 413 })); req.destroy(); return; } chunks.push(c); });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}

/**
 * Öffnet die App-Spec in MockupKitchen und wartet auf „Zurück an dwg“.
 * @param {object} o
 * @param {string} o.spec       App-Spec (Ausgangsstand, zugleich --base)
 * @param {string} [o.out]      Ziel; ohne: die App-Spec selbst
 * @param {string} [o.model]    Y.SemanticModel für Feldnamen (wie mockup export/import)
 * @param {string} [o.kitchen]  Kitchen-Klon; ohne: DWG_KITCHEN, ../PowerBI-Kitchen-, installiert, sonst live
 * @param {boolean} [o.live]    Live-Seite statt Klon
 * @param {number} [o.port]     fester Port (sonst frei)
 * @param {boolean} [o.browser] Browser öffnen (Vorgabe true)
 * @param {boolean} [o.stay]    nach der Rückgabe weiterlaufen (jede Rückgabe schreibt neu)
 * @param {boolean} [o.keep]    Arbeitsordner behalten (Arbeitsdatei, zurückgegebene Export-Spec)
 * @param {(msg: string) => void} [o.log]
 * @param {(info: {url: string, page: string, token: string, port: number, work: string}) => void} [o.onReady]
 * @param {AbortSignal} [o.signal] Abbruch (wie Strg+C)
 * @returns {Promise<{ file: string, written: boolean, unchanged: boolean, spec: object, hints: string[], returns: number }>}
 */
export async function openMockup({ spec, out, model, kitchen, live = false, port = 0, browser = true, stay = false, keep = false, log = console.log, onReady, signal } = {}) {
    if (!spec) { throw new Error("--spec fehlt."); }
    const specPath = path.resolve(spec);
    if (!fs.existsSync(specPath)) { throw new Error(`${spec} gibt es nicht.`); }
    const target = path.resolve(out ?? specPath);
    const baseText = fs.readFileSync(specPath, "utf8");
    const base = JSON.parse(baseText);
    const source = await kitchenSource({ kitchen, live });
    const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf8"));

    const work = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mockup-open-"));
    const ex = exportMockup({ input: specPath, output: path.join(work, workFileName(base.name ?? path.basename(specPath, ".json"))), modelDir: model });
    const stateJson = JSON.stringify(tagState(ex.state));
    // Ziel darf sich nicht unter uns ändern: Fingerabdruck beim Start (bzw. nach dem letzten eigenen Schreiben)
    let targetPrint = fs.existsSync(target) ? sha(fs.readFileSync(target, "utf8")) : null;
    const token = crypto.randomBytes(24).toString("base64url");
    let origin = "", returns = 0, last = null, busy = false;
    const liveCache = new Map();

    let finish, fail;
    const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });

    async function serveStatic(req, res, rel) {
        if (source.kind === "dir") {
            const file = path.resolve(source.dir, rel);
            if (!file.startsWith(path.resolve(source.dir) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { send(res, 404, "nicht gefunden", "text/plain; charset=utf-8"); return; }
            res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache", "x-content-type-options": "nosniff" });
            if (req.method === "HEAD") { res.end(); return; }
            fs.createReadStream(file).pipe(res);
            return;
        }
        let hit = liveCache.get(rel);
        if (!hit) {
            const r = await source.fetchImpl(`${source.origin}/${rel}`, { redirect: "follow" });
            hit = { status: r.status, type: r.headers.get("content-type") ?? TYPES[path.extname(rel).toLowerCase()] ?? "application/octet-stream", body: Buffer.from(await r.arrayBuffer()) };
            if (r.ok) { liveCache.set(rel, hit); }
        }
        res.writeHead(hit.status, { "content-type": hit.type, "content-length": hit.body.length, "cache-control": "no-cache", "x-content-type-options": "nosniff" });
        res.end(req.method === "HEAD" ? undefined : hit.body);
    }

    async function onReturn(req, res) {
        if (busy) { send(res, 409, { error: "dwg schreibt noch die letzte Rückgabe" }); return; }
        busy = true;
        try {
            const raw = await readBody(req);
            let body;
            try { body = JSON.parse(raw); } catch { send(res, 400, { error: "kein JSON" }); return; }
            const raw0 = body?.spec;
            if (!raw0 || typeof raw0 !== "object" || !raw0.meta || !Array.isArray(raw0.pages)) { send(res, 400, { error: "Export-Spec fehlt (spec mit meta und pages)" }); return; }
            const n = returns + 1;
            const hasState = body.state && typeof body.state === "object";
            if (hasState) { fs.writeFileSync(path.join(work, `rueckgabe-${n}.mockup.json`), JSON.stringify(body.state, null, 2) + "\n"); }
            // verschobene Kacheln: Identität aus dwgId statt aus dem Blatt (sonst bekäme die Kachel ID und Format des Platzes)
            const ids = hasState ? identityMap(body.state) : new Map();
            const fit = fitToSchema(applyIdentity(raw0, ids), schema);
            const mk = fit.spec;
            const fitHint = fit.dropped.size ? [`MockupKitchen ${raw0.meta.version ?? ""} schreibt Felder, die dieses dwg noch nicht kennt (weggelassen, Nachziehen mit node dwg.mjs mockup build): ${[...fit.dropped].map(([k, c]) => `${k}${c > 1 ? ` (${c}x)` : ""}`).join(", ")}`] : [];
            const specFile = path.join(work, `rueckgabe-${n}.mockup-spec.json`);
            fs.writeFileSync(specFile, JSON.stringify(mk, null, 2) + "\n");
            let r;
            try { r = importMockup({ input: specFile, modelDir: model, base }); r = { ...r, hints: [...fitHint, ...r.hints] }; }
            catch (e) { log(`Rückgabe ${n}: Import gescheitert: ${e.message}`); send(res, 422, { error: `Import gescheitert: ${e.message}` }); return; }
            const text = JSON.stringify(r.spec, null, 2) + "\n";
            const now = fs.existsSync(target) ? sha(fs.readFileSync(target, "utf8")) : null;
            let file = target;
            if (now !== targetPrint) {
                // jemand hat das Ziel inzwischen geändert: nicht überschreiben, daneben schreiben
                file = target.replace(/(\.json)?$/i, ".aus-mockup.json");
                log(`Hinweis: ${path.basename(target)} wurde seit dem Öffnen geändert, deshalb geht der Stand nach ${path.basename(file)}.`);
            }
            const unchanged = fs.existsSync(file) && fs.readFileSync(file, "utf8") === text;
            if (!unchanged) { fs.writeFileSync(file, text); }
            if (file === target) { targetPrint = sha(text); }
            returns = n;
            const tiles = tileCount(r.spec);
            const lint = lintSpec(r.spec);
            last = { file, written: !unchanged, unchanged, spec: r.spec, hints: r.hints, returns, lint: lint.counts, moved: ids.size };
            log(`Rückgabe ${n}: ${shownPath(file)} ${unchanged ? "unverändert" : "geschrieben"}, ${r.spec.pages.length} Seiten, ${tiles} Kacheln`);
            if (r.hints.length) { log(`  Hinweise (${r.hints.length}):\n    ${r.hints.join("\n    ")}`); }
            log(`  dwg lint: ${lint.counts.error} Fehler, ${lint.counts.warn} Warnungen, ${lint.counts.info} Hinweise`);
            send(res, 200, { ok: true, file: path.basename(file), pages: r.spec.pages.length, tiles, unchanged, hints: r.hints.length, lint: lint.counts, stay });
            if (!stay) { setImmediate(() => finish(last)); }
        } catch (e) {
            send(res, e.status ?? 500, { error: e.message });
        } finally { busy = false; }
    }

    const server = http.createServer((req, res) => {
        const host = String(req.headers.host ?? "");
        if (host !== `127.0.0.1:${server.address().port}` && host !== `localhost:${server.address().port}`) { send(res, 421, { error: "falscher Host" }); return; }
        const url = new URL(req.url, origin);
        if (url.pathname.startsWith(API_PREFIX)) {
            // fremde Seiten dürfen weder lesen noch schreiben, auch nicht mit erratenem Token
            if (req.headers.origin && req.headers.origin !== origin) { send(res, 403, { error: "fremde Herkunft" }); return; }
            if (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])) { send(res, 403, { error: "fremde Herkunft" }); return; }
            if (!sameToken(req.headers["x-dwg-token"], token)) { send(res, 401, { error: "Token fehlt oder falsch" }); return; }
            const what = url.pathname.slice(API_PREFIX.length);
            if (what === "state" && req.method === "GET") { send(res, 200, `{"file":${JSON.stringify(path.basename(target))},"state":${stateJson}}`); return; }
            if (what === "return" && req.method === "POST") { onReturn(req, res); return; }
            send(res, 405, { error: "nicht erlaubt" });
            return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") { send(res, 405, "nicht erlaubt", "text/plain; charset=utf-8"); return; }
        const rel = servable(url.pathname);
        if (!rel) { send(res, 404, "nicht gefunden", "text/plain; charset=utf-8"); return; }
        serveStatic(req, res, rel).catch(e => send(res, 502, `MockupKitchen nicht erreichbar: ${e.message}`, "text/plain; charset=utf-8"));
    });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    origin = `http://127.0.0.1:${server.address().port}`;
    const api = `${origin}${API_PREFIX}`;
    const page = `${origin}/${PAGE}?dwg=${encodeURIComponent(api)}&token=${token}`;

    const cleanup = () => {
        server.close(); server.closeAllConnections?.();
        if (!keep) { fs.rmSync(work, { recursive: true, force: true }); }
    };
    const onAbort = () => fail(Object.assign(new Error("abgebrochen"), { aborted: true }));
    if (signal) { if (signal.aborted) { onAbort(); } else { signal.addEventListener("abort", onAbort, { once: true }); } }

    const tiles = ex.spec.pages.reduce((s, p) => s + p.visuals.length, 0);
    log(`${path.basename(specPath)}: ${ex.spec.pages.length} Seiten, ${tiles} Kacheln in MockupKitchen (${source.kind === "dir" ? `Klon ${source.label}` : `live, ${source.label}`})`);
    if (ex.hints.length) { log(`  Hinweise (${ex.hints.length}, --base holt es zurück):\n    ${ex.hints.join("\n    ")}`); }
    log(`\n  ${page}\n`);
    log(`Ändern, dann in MockupKitchen „Zurück an dwg“ klicken. Ziel: ${shownPath(target)}${stay ? " (läuft weiter, jede Rückgabe schreibt neu)" : ""}. Abbrechen mit Strg+C.`);
    if (keep) { log(`Arbeitsordner: ${work}`); }
    if (browser && !openBrowser(page)) { log("Browser ließ sich nicht öffnen, bitte die Adresse oben aufrufen."); }
    onReady?.({ url: page, page: `${origin}/${PAGE}`, token, port: server.address().port, work });

    try {
        const r = await done;
        return r;
    } catch (e) {
        if (e.aborted && last) { return { ...last, aborted: true }; }
        throw e;
    } finally {
        signal?.removeEventListener?.("abort", onAbort);
        cleanup();
    }
}
