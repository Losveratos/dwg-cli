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
import { exportMockup, specOf, workFileName } from "./export.mjs";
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
    for (const l of allLeaves(state)) { if (l.visual && !l.visual.dwgId) { l.visual.dwgId = l.id; } }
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

/** Ordner der Sitzungsdateien (eine je laufendem `mockup open`, für `mockup pull|push`) */
export const SESSION_DIR = path.join(os.tmpdir(), "dwg-mockup-sessions");

/**
 * Öffnet die App-Spec in MockupKitchen und hält den Stand live, bis „Zurück an dwg“ (oder Abbruch).
 *
 * HTTP unter /__dwg/ (Kopfzeile X-DWG-Token, nur 127.0.0.1, gleiche Herkunft), siehe API in README und Skill:
 *   GET  state[?since=<rev>]   {rev, origin, file, state, spec} oder 204 (rev <= since); state = aktueller Stand der Seite
 *   POST state                 {appSpec} oder {state}, optional {ifRev}: neuer Stand für die offene Seite (Agent)
 *   POST draft                 {spec, state, rev}: Entwurf der Seite (dwg-bridge.js), 409 wenn die Seite einen neueren
 *                              Stand des Agenten noch nicht kennt
 *   GET  app-spec              aktueller Stand als App-Spec (mockup import --base), {rev, file, appSpec, hints, moved}
 *   POST return                Übergabe (Knopf): schreibt die App-Spec, beendet ohne --stay
 *
 * @param {object} o
 * @param {string} o.spec       App-Spec (Ausgangsstand, zugleich --base)
 * @param {string} [o.out]      Ziel; ohne: die App-Spec selbst
 * @param {string} [o.model]    Y.SemanticModel für Feldnamen (wie mockup export/import)
 * @param {string} [o.kitchen]  Kitchen-Klon; ohne: DWG_KITCHEN, ../PowerBI-Kitchen-, installiert, sonst live
 * @param {boolean} [o.live]    Live-Seite statt Klon
 * @param {number} [o.port]     fester Port (sonst frei)
 * @param {boolean} [o.browser] Systembrowser öffnen (Vorgabe true; false: nur die Adresse ausgeben)
 * @param {boolean} [o.stay]    nach der Übergabe weiterlaufen (jede Übergabe schreibt neu)
 * @param {boolean} [o.keep]    Arbeitsordner behalten (Arbeitsdatei, zurückgegebene Export-Specs)
 * @param {boolean} [o.session] Sitzungsdatei für `mockup pull|push` schreiben (Vorgabe true)
 * @param {(msg: string) => void} [o.log]
 * @param {(h: OpenHandle) => void} [o.onReady] Griff: { url, page, api, token, port, work, getState(), setState(), getAppSpec() }
 * @param {AbortSignal} [o.signal] Abbruch (wie Strg+C)
 * @returns {Promise<{ file: string, written: boolean, unchanged: boolean, spec: object, hints: string[], returns: number, moved: number }>}
 */
export async function openMockup({ spec, out, model, kitchen, live = false, port = 0, browser = true, stay = false, keep = false, session = true, log = console.log, onReady, signal } = {}) {
    if (!spec) { throw new Error("--spec fehlt."); }
    const specPath = path.resolve(spec);
    if (!fs.existsSync(specPath)) { throw new Error(`${spec} gibt es nicht.`); }
    const target = path.resolve(out ?? specPath);
    let base = JSON.parse(fs.readFileSync(specPath, "utf8"));
    const source = await kitchenSource({ kitchen, live });
    const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf8"));
    const modelName = model ? path.basename(model).replace(/\.SemanticModel$/i, "") : null;

    const work = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mockup-open-"));
    let seq = 0;
    /** App-Spec → getaggter MockupKitchen-Stand (wie mockup export) */
    const stateFor = app => {
        if (!app || typeof app !== "object" || !Array.isArray(app.pages)) { throw Object.assign(new Error("appSpec ist keine App-Spec (pages fehlt)"), { status: 400 }); }
        const f = path.join(work, `stand-${++seq}.app.json`);
        fs.writeFileSync(f, JSON.stringify(app, null, 2) + "\n");
        const ex = exportMockup({ input: f, modelDir: model });
        return { state: tagState(ex.state), spec: ex.spec, hints: ex.hints };
    };
    const ex = stateFor(base);
    // Live-Stand: rev steigt bei jeder Änderung; origin dwg (Start), agent (POST state) oder page (Entwurf der Seite)
    let cur = { rev: 1, origin: "dwg", kind: "app", state: ex.state, spec: null };   // kind: app = Stand aus der Ausgangs-Spec
    let agentRev = 1;   // letzter Stand von dwg/Agent, den die Seite übernehmen muss
    // Ziel darf sich nicht unter uns ändern: Fingerabdruck beim Start (bzw. nach dem letzten eigenen Schreiben)
    let targetPrint = fs.existsSync(target) ? sha(fs.readFileSync(target, "utf8")) : null;
    const token = crypto.randomBytes(24).toString("base64url");
    let origin = "", returns = 0, last = null, busy = false;
    const liveCache = new Map();
    const fileName = path.basename(target);

    let finish, fail;
    const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });

    /** Export-Spec der Seite (+ Arbeitsdatei) → App-Spec mit --base, Identität verschobener Kacheln, Schema-Anpassung */
    function toAppSpec(mkSpec, state, tag) {
        const ids = state ? identityMap(state) : new Map();
        const fit = fitToSchema(applyIdentity(mkSpec, ids), schema);
        const fitHint = fit.dropped.size ? [`MockupKitchen ${mkSpec.meta?.version ?? ""} schreibt Felder, die dieses dwg noch nicht kennt (weggelassen, Nachziehen mit node dwg.mjs mockup build): ${[...fit.dropped].map(([k, c]) => `${k}${c > 1 ? ` (${c}x)` : ""}`).join(", ")}`] : [];
        const specFile = path.join(work, `${tag}.mockup-spec.json`);
        fs.writeFileSync(specFile, JSON.stringify(fit.spec, null, 2) + "\n");
        if (state) { fs.writeFileSync(path.join(work, `${tag}.mockup.json`), JSON.stringify(state, null, 2) + "\n"); }
        let r;
        try { r = importMockup({ input: specFile, modelDir: model, base }); }
        catch (e) { throw Object.assign(new Error(`Import gescheitert: ${e.message}`), { status: 422 }); }
        return { spec: r.spec, hints: [...fitHint, ...r.hints], moved: ids.size };
    }

    // ------------------------------------------------------------------ Griff (in-process) und HTTP nutzen dieselben Funktionen
    const getState = () => ({ rev: cur.rev, origin: cur.origin, file: fileName, state: cur.state, spec: cur.spec });   // spec: Export der Seite, null ohne Entwurf
    function setState(input, { ifRev } = {}) {
        if (ifRev != null && Number(ifRev) !== cur.rev) { throw Object.assign(new Error(`Stand ist inzwischen rev ${cur.rev}, nicht ${ifRev}`), { status: 409, rev: cur.rev }); }
        let next, hints = [];
        if (input?.appSpec) {
            const r = stateFor(input.appSpec);
            base = JSON.parse(JSON.stringify(input.appSpec));   // neue Ausgangs-Spec: dwgId der Skizzen beziehen sich auf sie
            next = { kind: "app", state: r.state, spec: null }; hints = r.hints;
        } else if (input?.state && typeof input.state === "object" && (input.state.pages || input.state.layout) && input.state.canvas) {
            next = { kind: "state", state: tagState(JSON.parse(JSON.stringify(input.state))), spec: null };
        } else { throw Object.assign(new Error("appSpec oder state fehlt"), { status: 400 }); }
        cur = { rev: cur.rev + 1, origin: "agent", ...next };
        agentRev = cur.rev;
        log(`Stand rev ${cur.rev} vom Agenten (${input.appSpec ? "App-Spec" : "MockupKitchen-Stand"}), die Seite übernimmt ihn.`);
        return { rev: cur.rev, hints };
    }
    function getAppSpec() {
        // ohne Entwurf der Seite: Ausgangs-Spec (Start oder letzte App-Spec des Agenten), sonst Export der Seite mit --base
        if (cur.kind === "app") { return { rev: cur.rev, file: fileName, appSpec: JSON.parse(JSON.stringify(base)), hints: [], moved: 0 }; }
        const mk = cur.spec ?? specOf(cur.state);
        const r = toAppSpec(mk, cur.state, `stand-rev${cur.rev}`);
        return { rev: cur.rev, file: fileName, appSpec: r.spec, hints: r.hints, moved: r.moved };
    }
    function draft(body) {
        if (!body?.spec?.meta || !Array.isArray(body.spec.pages) || !body.state) { throw Object.assign(new Error("Entwurf braucht spec und state"), { status: 400 }); }
        if (Number(body.rev ?? 0) < agentRev) { throw Object.assign(new Error("neuerer Stand von dwg liegt vor"), { status: 409, rev: cur.rev }); }
        cur = { rev: cur.rev + 1, origin: "page", kind: "page", state: body.state, spec: body.spec };
        return { rev: cur.rev };
    }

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

    function handover(body) {
        const raw0 = body?.spec;
        if (!raw0 || typeof raw0 !== "object" || !raw0.meta || !Array.isArray(raw0.pages)) { throw Object.assign(new Error("Export-Spec fehlt (spec mit meta und pages)"), { status: 400 }); }
        const n = returns + 1;
        const state = body.state && typeof body.state === "object" ? body.state : null;
        let r;
        try { r = toAppSpec(raw0, state, `rueckgabe-${n}`); }
        catch (e) { log(`Rückgabe ${n}: ${e.message}`); throw e; }
        if (state && Number(body.rev ?? agentRev) >= agentRev) { cur = { rev: cur.rev + 1, origin: "page", kind: "page", state, spec: raw0 }; }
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
        last = { file, written: !unchanged, unchanged, spec: r.spec, hints: r.hints, returns, lint: lint.counts, moved: r.moved };
        log(`Rückgabe ${n}: ${shownPath(file)} ${unchanged ? "unverändert" : "geschrieben"}, ${r.spec.pages.length} Seiten, ${tiles} Kacheln`);
        if (r.hints.length) { log(`  Hinweise (${r.hints.length}):\n    ${r.hints.join("\n    ")}`); }
        log(`  dwg lint: ${lint.counts.error} Fehler, ${lint.counts.warn} Warnungen, ${lint.counts.info} Hinweise`);
        if (!stay) { setImmediate(() => finish(last)); }
        return { ok: true, file: path.basename(file), pages: r.spec.pages.length, tiles, unchanged, hints: r.hints.length, lint: lint.counts, stay, rev: cur.rev };
    }

    async function api(req, res, url) {
        const what = url.pathname.slice(API_PREFIX.length);
        const json = async () => { try { return JSON.parse(await readBody(req)); } catch (e) { throw Object.assign(new Error(e.status ? e.message : "kein JSON"), { status: e.status ?? 400 }); } };
        try {
            if (what === "state" && req.method === "GET") {
                const since = url.searchParams.get("since");
                if (since != null && cur.rev <= Number(since)) { res.writeHead(204, { "cache-control": "no-store" }); res.end(); return; }
                send(res, 200, getState()); return;
            }
            if (what === "state" && req.method === "POST") { const b = await json(); send(res, 200, setState(b, { ifRev: b.ifRev })); return; }
            if (what === "draft" && req.method === "POST") { send(res, 200, draft(await json())); return; }
            if (what === "app-spec" && req.method === "GET") { send(res, 200, getAppSpec()); return; }
            if (what === "return" && req.method === "POST") {
                if (busy) { send(res, 409, { error: "dwg schreibt noch die letzte Rückgabe" }); return; }
                busy = true;
                try { send(res, 200, handover(await json())); } finally { busy = false; }
                return;
            }
            send(res, 405, { error: "nicht erlaubt" });
        } catch (e) {
            send(res, e.status ?? 500, { error: e.message, ...(e.rev != null ? { rev: e.rev } : {}) });
        }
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
            api(req, res, url);
            return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") { send(res, 405, "nicht erlaubt", "text/plain; charset=utf-8"); return; }
        const rel = servable(url.pathname);
        if (!rel) { send(res, 404, "nicht gefunden", "text/plain; charset=utf-8"); return; }
        serveStatic(req, res, rel).catch(e => send(res, 502, `MockupKitchen nicht erreichbar: ${e.message}`, "text/plain; charset=utf-8"));
    });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    const boundPort = server.address().port;
    origin = `http://127.0.0.1:${boundPort}`;
    const apiUrl = `${origin}${API_PREFIX}`;
    const page = `${origin}/${PAGE}?dwg=${encodeURIComponent(apiUrl)}&token=${token}`;

    // Sitzungsdatei für `dwg mockup pull|push` (nur für diesen Benutzer lesbar, wie der Temp-Ordner)
    const sessionFile = session ? path.join(SESSION_DIR, `${boundPort}.json`) : null;
    if (sessionFile) {
        fs.mkdirSync(SESSION_DIR, { recursive: true });
        fs.writeFileSync(sessionFile, JSON.stringify({ api: apiUrl, url: page, token, port: boundPort, spec: specPath, target, pid: process.pid, started: new Date().toISOString() }, null, 2), { mode: 0o600 });
    }
    const cleanup = () => {
        server.close(); server.closeAllConnections?.();
        if (sessionFile) { fs.rmSync(sessionFile, { force: true }); }
        if (!keep) { fs.rmSync(work, { recursive: true, force: true }); }
    };
    const onAbort = () => fail(Object.assign(new Error("abgebrochen"), { aborted: true }));
    if (signal) { if (signal.aborted) { onAbort(); } else { signal.addEventListener("abort", onAbort, { once: true }); } }

    const tiles = ex.spec.pages.reduce((s, p) => s + p.visuals.length, 0);
    log(`${path.basename(specPath)}: ${ex.spec.pages.length} Seiten, ${tiles} Kacheln in MockupKitchen (${source.kind === "dir" ? `Klon ${source.label}` : `live, ${source.label}`})`);
    if (ex.hints.length) { log(`  Hinweise (${ex.hints.length}, --base holt es zurück):\n    ${ex.hints.join("\n    ")}`); }
    log(`\n  ${page}\n`);
    log(`Ändern, dann in MockupKitchen „Zurück an dwg“ klicken. Ziel: ${shownPath(target)}${stay ? " (läuft weiter, jede Rückgabe schreibt neu)" : ""}. Abbrechen mit Strg+C.`);
    if (sessionFile) { log(`Agent: node dwg.mjs mockup pull --out <datei> liest den Stand, mockup push --in <app-spec.json> schiebt einen neuen hinein.`); }
    if (keep) { log(`Arbeitsordner: ${work}`); }
    if (browser && !openBrowser(page)) { log("Browser ließ sich nicht öffnen, bitte die Adresse oben aufrufen."); }
    onReady?.({ url: page, page: `${origin}/${PAGE}`, api: apiUrl, token, port: boundPort, work, session: sessionFile, getState, setState, getAppSpec });

    try {
        return await done;
    } catch (e) {
        if (e.aborted && last) { return { ...last, aborted: true }; }
        throw e;
    } finally {
        signal?.removeEventListener?.("abort", onAbort);
        cleanup();
    }
}
