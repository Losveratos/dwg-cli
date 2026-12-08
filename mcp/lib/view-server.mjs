// Browser-Ansicht für Clients ohne MCP Apps (Claude Code, Terminal): dieselbe Einzeldatei wie im Chat, auf 127.0.0.1.
//
// Nur zwei Wege: GET / liefert die Seite (ohne Geheimnis), POST /__dwg/sync gleicht den Stand ab. Das Token steht im
// Fragment der Adresse (#token=…, geht nie an einen Server und nicht in den Referer), die Seite schickt es als Kopfzeile
// X-DWG-Token. Wie bei `dwg mockup open`: Host-Kopf muss passen (kein DNS-Rebinding), fremde Origins abgelehnt,
// zeitkonstanter Vergleich, Größenlimit. Die Seite lädt nichts von außen (CSP).
import crypto from "node:crypto";
import http from "node:http";

export const SYNC_PATH = "/__dwg/sync";
const MAX_BODY = 32 * 1024 * 1024;
export const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; "
    + "connect-src 'self'; worker-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const sameToken = (a, b) => {
    const x = Buffer.from(String(a ?? ""), "utf8"), y = Buffer.from(String(b ?? ""), "utf8");
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
    const buf = Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
    res.writeHead(status, { "content-type": type, "content-length": buf.length, "cache-control": "no-store", "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin", ...extra });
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
 * @param {object} o
 * @param {() => Promise<string>} o.page   HTML der Einzeldatei
 * @param {(body: object) => object} o.sync Abgleich (wie das App-Werkzeug kitchen_sync)
 * @param {number} [o.port]
 * @returns {Promise<{ origin: string, token: string, url: (session: string) => string, close: () => void }>}
 */
export async function startViewServer({ page, sync, port = 0 }) {
    const token = crypto.randomBytes(24).toString("base64url");
    let origin = "";
    const server = http.createServer((req, res) => {
        const host = String(req.headers.host ?? "");
        const p = server.address().port;
        if (host !== `127.0.0.1:${p}` && host !== `localhost:${p}`) { send(res, 421, { error: "falscher Host" }); return; }
        const url = new URL(req.url, origin);
        if (url.pathname === SYNC_PATH) {
            if (req.method !== "POST") { send(res, 405, { error: "nicht erlaubt" }); return; }
            const o = req.headers.origin;
            if (o && o !== origin && o !== `http://localhost:${p}`) { send(res, 403, { error: "fremde Herkunft" }); return; }
            if (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])) { send(res, 403, { error: "fremde Herkunft" }); return; }
            if (!sameToken(req.headers["x-dwg-token"], token)) { send(res, 401, { error: "Token fehlt oder falsch" }); return; }
            if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) { send(res, 415, { error: "nur JSON" }); return; }
            readBody(req).then(raw => {
                let body;
                try { body = JSON.parse(raw); } catch { send(res, 400, { error: "kein JSON" }); return; }
                try { send(res, 200, sync(body)); } catch (e) { send(res, e.status ?? 422, { error: e.message }); }
            }, e => send(res, e.status ?? 500, { error: e.message }));
            return;
        }
        if (url.pathname !== "/" || (req.method !== "GET" && req.method !== "HEAD")) { send(res, 404, "nicht gefunden", "text/plain; charset=utf-8"); return; }
        page().then(html => send(res, 200, req.method === "HEAD" ? "" : html, "text/html; charset=utf-8", { "content-security-policy": PAGE_CSP, "x-frame-options": "DENY" }),
            e => send(res, 502, `MockupKitchen nicht verfügbar: ${e.message}`, "text/plain; charset=utf-8"));
    });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    origin = `http://127.0.0.1:${server.address().port}`;
    return {
        origin, token, port: server.address().port,
        url: session => `${origin}/#token=${token}&session=${encodeURIComponent(session)}`,
        close() { server.close(); server.closeAllConnections?.(); },
    };
}
