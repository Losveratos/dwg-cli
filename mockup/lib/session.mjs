// dwg mockup pull|push: mit einer laufenden `dwg mockup open`-Sitzung sprechen (Agent neben dem Menschen).
// Die Sitzung legt %TEMP%\dwg-mockup-sessions\<port>.json an (api, token, spec, pid) und löscht sie beim Ende. Der
// Ordner ist nur für den Benutzer (0700); einen Ordner eines anderen Benutzers liest dwg nicht (open.mjs, sessionDirProblem).
import fs from "node:fs";
import path from "node:path";
import { SESSION_DIR, shownPath, sessionDirProblem, isLocalApi } from "./open.mjs";

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

/**
 * laufende Sitzungen; verwaiste Dateien (Prozess weg) werden entfernt. Der Ordner muss diesem Benutzer gehören (POSIX),
 * eine Sitzung zählt nur mit einer Adresse auf diesem Rechner (http auf 127.0.0.1, localhost oder [::1]).
 */
export function listSessions(dir = SESSION_DIR) {
    if (!fs.existsSync(dir)) { return []; }
    const bad = sessionDirProblem(dir);
    if (bad) { throw new Error(`Sitzungsordner unsicher: ${bad}. dwg liest dort keine Sitzungen; den Ordner entfernen (lassen).`); }
    const out = [];
    for (const f of fs.readdirSync(dir).filter(x => /^\d+\.json$/.test(x))) {
        const file = path.join(dir, f);
        let s; try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
        if (!isLocalApi(s?.api)) { continue; }
        if (!s?.pid || !alive(s.pid)) { fs.rmSync(file, { force: true }); continue; }
        out.push({ ...s, file });
    }
    return out.sort((a, b) => String(b.started).localeCompare(String(a.started)));
}

/** Sitzung wählen: --port, sonst die zur App-Spec (--spec), sonst die einzige */
export function pickSession({ port, spec, dir } = {}) {
    const all = listSessions(dir);
    if (!all.length) { throw new Error("Keine laufende Sitzung. Erst node dwg.mjs mockup open --spec <app-spec.json> starten."); }
    let hit = all;
    if (port != null) { hit = all.filter(s => s.port === Number(port)); }
    else if (spec) { const p = path.resolve(spec); hit = all.filter(s => s.spec === p || s.target === p); }
    if (hit.length === 1) { return hit[0]; }
    const list = all.map(s => `  --port ${s.port}  ${shownPath(s.spec)}`).join("\n");
    throw new Error(hit.length ? `Mehrere Sitzungen laufen, bitte wählen:\n${list}` : `Keine passende Sitzung. Laufend:\n${list}`);
}

/** Aufruf der Sitzung (Token als Kopfzeile) */
export async function callSession(s, what, { method = "GET", body } = {}) {
    const r = await fetch(`${s.api}${what}`, { method, headers: { "x-dwg-token": s.token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 204) { return null; }
    let j = null; try { j = await r.json(); } catch { /* leer */ }
    if (!r.ok) { throw Object.assign(new Error(`${j?.error ?? `HTTP ${r.status}`}`), { status: r.status, rev: j?.rev }); }
    return j;
}

/** aktueller Stand der offenen Seite als App-Spec */
export async function pull(opts = {}) { const s = pickSession(opts); return { session: s, ...(await callSession(s, "app-spec")) }; }

/** App-Spec in die offene Seite schieben; ifRev: nur, wenn der Stand noch diese rev hat */
export async function push({ appSpec, ifRev, ...opts }) {
    const s = pickSession(opts);
    return { session: s, ...(await callSession(s, "state", { method: "POST", body: { appSpec, ...(ifRev != null ? { ifRev: Number(ifRev) } : {}) } })) };
}
