// Sitzung von dwg mcp: eine App-Spec, offen in MockupKitchen, gemeinsam mit dem Agenten.
//
// Es gibt nur eine Quelle für den Stand: die Live-Sitzung von `dwg mockup open` (createLive in mockup/lib/open.mjs).
//   LocalKitchen   kitchen_open: die Sitzung läuft in diesem Prozess, mit derselben HTTP-API und Sitzungsdatei wie
//                  `mockup open`; `dwg mockup pull|push` und der Browser sprechen mit ihr, die Ansicht im Chat über
//                  kitchen_sync mit denselben Anfragen (ohne HTTP)
//   RemoteKitchen  kitchen_attach: eine laufende `dwg mockup open`-Sitzung, über deren Sitzungsdatei und API
// Geschrieben wird beim Klick auf „Zurück an dwg“ (wie mockup open) oder mit kitchen_handover.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { specOf } from "../../mockup/lib/export.mjs";
import { lintSpec } from "../../mockup/lib/lint.mjs";
import { createLive, serveLive } from "../../mockup/lib/open.mjs";
import { pickSession, callSession, listSessions } from "../../mockup/lib/session.mjs";
import { applyPatch, mergePatch } from "./patch.mjs";

const sha = s => crypto.createHash("sha256").update(s).digest("hex");
export const tileCount = spec => (spec?.pages ?? []).reduce((s, p) => s + (p.tiles ?? []).length, 0);
/** Sicherung des letzten Entwurfs je Ziel (Temp-Ordner des Benutzers): übersteht einen Absturz des Clients */
export const RESCUE_DIR = path.join(os.tmpdir(), "dwg-mcp-entwurf");
export const rescueFile = target => path.join(RESCUE_DIR, `${sha(path.resolve(target).toLowerCase()).slice(0, 16)}.json`);
const SOURCE = { dwg: "file", agent: "agent", page: "page" };

/** dwg lint als kurze Liste für das Modell (die ersten n Befunde, Fehler zuerst) */
export function lintBrief(spec, n = 8, findings = lintSpec(spec)) {
    const order = { error: 0, warn: 1, info: 2 };
    const top = [...findings.findings].filter(x => x.level !== "info").sort((a, b) => order[a.level] - order[b.level]).slice(0, n)
        .map(x => `${x.level === "error" ? "Fehler" : "Warnung"} ${x.code}${x.page ? ` (Seite ${x.page}${x.tile ? `, ${x.tile}` : ""})` : ""}: ${x.text}${x.hint ? ` → ${x.hint}` : ""}`);
    return { counts: findings.counts, top };
}

/** Kurzfassung einer App-Spec für das Modell: Seiten mit Kacheln (ID, Titel, Visual, Template, Lage), ohne Formatdetails */
export function summarize(spec, { page } = {}) {
    const pages = (spec.pages ?? []).map((p, i) => ({ i, p })).filter(({ p, i }) => page == null || p.name === page || String(i) === String(page));
    return {
        name: spec.name, lang: spec.lang, resolution: spec.resolution, pages: spec.pages?.length ?? 0, tiles: tileCount(spec),
        detail: pages.map(({ p, i }) => ({
            index: i, name: p.name, template: p.template, group: p.group, size: p.width && p.height ? `${p.width}x${p.height}` : undefined,
            tiles: (p.tiles ?? []).map(t => ({
                id: t.id, title: t.title, visual: t.visual, template: t.template ?? t.objects?.chart?.template, rect: t.rect,
                bindings: t.bindings ? Object.fromEntries(Object.entries(t.bindings).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v])) : undefined,
            })),
        })),
    };
}

/** gemeinsam: Änderung des Agenten als ganze App-Spec, JSON Patch (RFC 6902) oder Merge Patch (RFC 7396) */
class Kitchen {
    async apply({ spec, patch, merge } = {}) {
        const given = [spec, patch, merge].filter(x => x !== undefined && x !== null).length;
        if (given !== 1) { throw new Error("Genau eines angeben: spec (ganze App-Spec), patch (JSON Patch) oder merge (Merge Patch)."); }
        const now = (await this.current()).spec;
        const next = spec ?? (patch ? applyPatch(now, patch) : mergePatch(now, merge));
        if (!next || typeof next !== "object" || !Array.isArray(next.pages) || !next.pages.length) { throw new Error("Ergebnis ist keine App-Spec (pages fehlt oder ist leer)."); }
        const r = await this.push(next);
        const lint = lintBrief(next);
        return { spec: next, rev: r.rev, hints: r.hints ?? [], lint: lint.counts, lintTop: lint.top };
    }
}

export class LocalKitchen extends Kitchen {
    /**
     * @param {object} o
     * @param {string} o.spec     App-Spec, zugleich Basis für --base
     * @param {string} [o.out]    Ziel der Übergabe; ohne: die App-Spec selbst
     * @param {string} [o.model]  Y.SemanticModel
     * @param {object} [o.source] MockupKitchen für die Browser-Adresse (kitchenSource), sonst nur die API
     */
    static async open({ spec, out, model, resume = false, source = null, port = 0, log }) {
        const live = createLive({ spec, out, model, stay: true, log });
        let server;
        try { server = await serveLive(live, { source, port, session: true }); } catch (e) { live.close(); throw e; }
        return new LocalKitchen(live, server, { resume });
    }

    constructor(live, server, { resume }) {
        super();
        this.kind = "local";
        this.live = live; this.server = server;
        this.id = crypto.randomBytes(9).toString("base64url");
        this.specPath = live.specPath; this.target = live.target; this.port = server.port; this.url = server.url;
        this.hints = live.exported.hints;
        this.consumed = 0;       // Übergaben, die kitchen_handover schon gemeldet hat
        this.draftAt = 0;
        this.waiters = new Set();
        live.events.on("change", () => { this.draftAt = Date.now(); this.saveRescue(); this.wake("change"); });
        live.events.on("return", () => { this.dropRescue(); this.wake("handover"); });
        // Entwurf einer früheren Sitzung zum selben Ziel (Absturz, Client beendet, Sitzung ersetzt)
        this.rescue = null;
        try {
            const r = JSON.parse(fs.readFileSync(rescueFile(this.target), "utf8"));
            if (r?.draft?.spec && r.at > (fs.existsSync(this.target) ? fs.statSync(this.target).mtimeMs : 0)) { this.rescue = r; }
        } catch { /* keiner */ }
        if (resume && this.rescue) {
            live.draft({ ...this.rescue.draft, rev: live.rev });
            this.rescue = { ...this.rescue, resumed: true };
        }
    }

    get unsaved() { return this.live.unsaved; }
    get handedOver() { return this.live.returns > this.consumed; }

    /** Anfrage der Ansicht im Chat (kitchen_sync): dieselbe API wie /__dwg/ im Browser */
    sync({ path: p = "state", method = "GET", body } = {}) {
        const u = new URL(String(p), "http://x/");
        return this.live.request(u.pathname.slice(1), String(method).toUpperCase(), { query: Object.fromEntries(u.searchParams), body });
    }

    /** aktueller Stand als App-Spec (Entwurf der Seite mit --base, sonst Stand des Agenten bzw. die Datei) */
    async current() {
        const connected = this.live.connected;   // vor dem Import (der dauert bei großen Specs Sekunden)
        const a = this.live.getAppSpec();
        return { spec: a.appSpec, hints: a.hints, source: SOURCE[a.origin] ?? a.origin, rev: a.rev, connected, handedOver: this.handedOver };
    }
    async push(appSpec) { return this.live.setState({ appSpec }); }

    /** wartet auf Übergabe (oder mit anyChange auf jede Änderung der Seite) */
    wait(ms, { anyChange = false } = {}) {
        if (this.handedOver) { return Promise.resolve("handover"); }
        return new Promise(resolve => {
            const w = { anyChange, done: why => { clearTimeout(t); this.waiters.delete(w); resolve(why); } };
            const t = setTimeout(() => w.done("timeout"), ms);
            this.waiters.add(w);
        });
    }
    wake(why) { for (const w of [...this.waiters]) { if (why !== "change" || w.anyChange) { w.done(why); } } }
    get waiting() { return this.waiters.size > 0; }

    /** Übergabe: hat der Knopf schon geschrieben und ist seither nichts dazugekommen, dessen Ergebnis; sonst den Stand jetzt schreiben */
    async handover({ out } = {}) {
        const L = this.live;
        let r, source;
        if (!out && this.handedOver && L.rev === L.lastReturnRev) { r = L.last; source = "handover"; }
        else { source = this.handedOver ? "handover" : L.origin === "page" ? "draft" : "agent"; r = L.save({ out }); }
        this.consumed = L.returns;
        this.dropRescue();
        const lint = lintBrief(r.spec, 8, { counts: r.lint, findings: r.findings });
        return { file: r.file, written: r.written, unchanged: r.unchanged, source, pages: r.spec.pages.length, tiles: tileCount(r.spec), hints: r.hints, lint: lint.counts, lintTop: lint.top };
    }

    saveRescue() {
        try {
            const st = this.live.getState();
            fs.mkdirSync(RESCUE_DIR, { recursive: true });
            fs.writeFileSync(rescueFile(this.target), JSON.stringify({ target: this.target, spec: this.specPath, at: Date.now(), draft: { spec: st.spec, state: st.state } }));
        } catch { /* Sicherung ist ein Extra */ }
    }
    dropRescue() { try { fs.rmSync(rescueFile(this.target), { force: true }); } catch { /* egal */ } }

    close() { for (const w of [...this.waiters]) { w.done("closed"); } this.server.close(); this.live.close(); }
}

/** laufende `dwg mockup open`-Sitzung (anderer Prozess), über Sitzungsdatei und API */
export class RemoteKitchen extends Kitchen {
    /** anhängen: Sitzung wählen (Port, Spec oder die einzige), erreichbar prüfen, bisherige Übergaben zählen nicht */
    static async attach(o) {
        const k = new RemoteKitchen(o);
        const st = await k.call("state");
        k.consumed = st.returns ?? 0; k.pages = st.state?.pages?.length ?? 0; k.file = st.file;
        return k;
    }
    constructor({ port, spec } = {}) {
        super();
        this.kind = "remote";
        this.s = pickSession({ port, spec });
        this.id = `port-${this.s.port}`;
        this.specPath = this.s.spec; this.target = this.s.target; this.port = this.s.port; this.url = this.s.url;
        this.hints = []; this.consumed = null; this.unsaved = false;
    }
    async call(what, opts) {
        try { return await callSession(this.s, what, opts); }
        catch (e) {
            if (!(e instanceof TypeError || e.cause)) { throw e; }
            if (this.alive()) { throw new Error(`Die Sitzung auf Port ${this.port} antwortet gerade nicht (sie schreibt vermutlich eine Übergabe). Gleich noch einmal versuchen.`); }
            throw new Error(`Die Sitzung auf Port ${this.port} läuft nicht mehr (dwg mockup open beendet). Eine Übergabe dort hat ${this.target} schon geschrieben.`);
        }
    }
    async current() {
        const a = await this.call("app-spec");
        if (this.consumed == null) { this.consumed = a.returns ?? 0; }
        return { spec: a.appSpec, hints: a.hints, source: SOURCE[a.origin] ?? a.origin, rev: a.rev, connected: null, handedOver: (a.returns ?? 0) > this.consumed };
    }
    async push(appSpec) { return this.call("state", { method: "POST", body: { appSpec } }); }
    async wait(ms, { anyChange = false } = {}) {
        const end = Date.now() + ms;
        let st;
        try { st = await this.call("state"); } catch { return "closed"; }
        if (this.consumed == null) { this.consumed = st.returns ?? 0; }
        if ((st.returns ?? 0) > this.consumed) { return "handover"; }
        let rev = st.rev, n = st.returns ?? 0;
        while (Date.now() < end) {
            await new Promise(r => setTimeout(r, 1000));
            let r;
            // mockup open antwortet während einer Übergabe (Import) erst danach: Fehler zählen nur, wenn der Prozess weg ist
            try { r = await this.call(`state?since=${rev}&returns=${n}`); } catch { if (this.alive()) { continue; } return "closed"; }
            if (!r) { continue; }
            if ((r.returns ?? 0) > n) { return "handover"; }
            if (anyChange && r.origin === "page" && r.rev > rev) { return "change"; }
            rev = r.rev;
        }
        return "timeout";
    }
    get waiting() { return false; }
    alive() { return listSessions().some(x => x.port === this.port && x.pid === this.s.pid); }
    /** Übergabe über die Sitzung selbst (wie der Knopf): sie schreibt, mit ihrem Schutz der Zieldatei */
    async handover({ out } = {}) {
        if (out) { throw new Error("out geht nur bei Skizzen, die mit kitchen_open geöffnet sind. Hier schreibt dwg mockup open nach " + this.target + "."); }
        const st = await this.call("state");
        const r = await this.call("return", { method: "POST", body: { spec: st.spec ?? specOf(st.state), state: st.state, rev: st.rev } });
        this.consumed = (st.returns ?? 0) + 1;
        const file = path.join(path.dirname(this.target), r.file);
        return { file, written: !r.unchanged, unchanged: r.unchanged, source: st.origin === "page" ? "draft" : "agent", pages: r.pages, tiles: r.tiles,
            hints: r.hints ? [`${r.hints} Hinweise, siehe Ausgabe von dwg mockup open`] : [], lint: r.lint, lintTop: [], ended: r.stay === false };
    }
    close() { /* die Sitzung gehört mockup open */ }
}
