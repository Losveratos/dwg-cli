// Sitzung von dwg mcp: eine App-Spec, offen in MockupKitchen (im Chat oder im Browser), gemeinsam mit dem Agenten.
//
// Quelle der Wahrheit ist der Stand der Seite. Die Oberfläche schickt ihn gedrosselt als Entwurf (Export-Spec und
// Arbeitsstand von MockupKitchen); der Agent liest ihn als App-Spec (mockup import --base, im Speicher) und schiebt
// Änderungen als App-Spec oder Patch zurück, die Oberfläche holt sie beim nächsten Abgleich ab (rev).
// Geschrieben wird nur bei kitchen_handover, und nur in die Datei, die der Aufrufer genannt hat.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stateOf } from "../../mockup/lib/export.mjs";
import { importMockup } from "../../mockup/lib/import.mjs";
import { lintSpec } from "../../mockup/lib/lint.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { tagState, identityMap, applyIdentity, fitToSchema, SCHEMA_FILE } from "../../mockup/lib/open.mjs";
import { applyPatch, mergePatch } from "./patch.mjs";

const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const clone = o => JSON.parse(JSON.stringify(o));
export const tileCount = spec => (spec?.pages ?? []).reduce((s, p) => s + (p.tiles ?? []).length, 0);
const specText = spec => JSON.stringify(spec, null, 2) + "\n";
/** Sicherung des letzten Entwurfs je Ziel (Temp-Ordner des Benutzers, wie der Arbeitsordner): übersteht einen Absturz */
export const RESCUE_DIR = path.join(os.tmpdir(), "dwg-mcp-entwurf");
export const rescueFile = target => path.join(RESCUE_DIR, `${sha(path.resolve(target).toLowerCase()).slice(0, 16)}.json`);

/** dwg lint als kurze Liste für das Modell (die ersten n Befunde, Fehler zuerst) */
export function lintBrief(spec, n = 8) {
    const r = lintSpec(spec);
    const order = { error: 0, warn: 1, info: 2 };
    const top = [...r.findings].filter(x => x.level !== "info").sort((a, b) => order[a.level] - order[b.level]).slice(0, n)
        .map(x => `${x.level === "error" ? "Fehler" : "Warnung"} ${x.code}${x.page ? ` (Seite ${x.page}${x.tile ? `, ${x.tile}` : ""})` : ""}: ${x.text}${x.hint ? ` → ${x.hint}` : ""}`);
    return { counts: r.counts, top };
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

export class KitchenSession {
    /**
     * @param {object} o
     * @param {string} o.spec    App-Spec (Pfad), zugleich Basis für --base
     * @param {string} [o.out]   Ziel der Übergabe; ohne: die App-Spec selbst
     * @param {string} [o.model] Y.SemanticModel (Feldnamen wie mockup export/import)
     */
    constructor({ spec, out, model, resume = false }) {
        if (!spec) { throw new Error("spec fehlt (Pfad einer App-Spec)."); }
        this.specPath = path.resolve(spec);
        if (!fs.existsSync(this.specPath)) { throw new Error(`${this.specPath} gibt es nicht.`); }
        this.target = path.resolve(out ?? this.specPath);
        this.modelDir = model ? path.resolve(model) : null;
        if (this.modelDir && !fs.existsSync(this.modelDir)) { throw new Error(`${this.modelDir} gibt es nicht.`); }
        const text = fs.readFileSync(this.specPath, "utf8");
        let base;
        try { base = JSON.parse(text); } catch (e) { throw new Error(`${spec} ist kein gültiges JSON (${e.message}).`); }
        if (!Array.isArray(base.pages)) { throw new Error(`${spec} ist keine App-Spec (pages fehlt).`); }
        this.id = crypto.randomBytes(9).toString("base64url");
        this.model = this.modelDir ? readModel(this.modelDir) : undefined;
        this.modelName = this.modelDir ? path.basename(this.modelDir).replace(/\.SemanticModel$/i, "") : null;
        this.work = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mcp-"));
        this.schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf8"));
        this.targetPrint = fs.existsSync(this.target) ? sha(fs.readFileSync(this.target, "utf8")) : null;
        this.rev = 0;            // steigt bei jeder Änderung durch den Agenten
        this.draft = null;       // { spec, state, at, print } letzter Stand der Oberfläche
        this.handed = null;      // { spec, state, at } ausdrücklich übergeben
        this.seen = 0;           // letzter Kontakt der Oberfläche (ms)
        this.cache = null;       // { print, spec, hints } App-Spec zum letzten Entwurf
        this.waiters = new Set(); // kitchen_wait
        this.setSpec(base);
        this.hints = this.exportHints;
        // Entwurf einer früheren Sitzung zum selben Ziel (Absturz, Client beendet, Sitzung ersetzt)
        this.rescue = null;
        try {
            const r = JSON.parse(fs.readFileSync(rescueFile(this.target), "utf8"));
            if (r?.draft?.spec && r.at > (fs.existsSync(this.target) ? fs.statSync(this.target).mtimeMs : 0)) { this.rescue = r; }
        } catch { /* keiner */ }
        if (resume && this.rescue) {
            this.draft = { ...this.rescue.draft, at: Date.now() };
            if (this.draft.state) { this.state = this.draft.state; }
            this.rescue = { ...this.rescue, resumed: true };
        }
    }

    /** ungesicherte Änderungen der Seite (seit dem Öffnen bzw. der letzten Übergabe) */
    get unsaved() { return !!this.draft && this.draft.print !== this.savedPrint; }

    /** wartet auf Übergabe (oder mit anyChange auf jede Änderung der Seite); löst mit dem Grund auf */
    wait(ms, { anyChange = false } = {}) {
        if (this.handed) { return Promise.resolve("handover"); }
        return new Promise(resolve => {
            const w = { anyChange, done: why => { clearTimeout(t); this.waiters.delete(w); resolve(why); } };
            const t = setTimeout(() => w.done("timeout"), ms);
            this.waiters.add(w);
        });
    }
    wake(why) { for (const w of [...this.waiters]) { if (why !== "change" || w.anyChange) { w.done(why); } } }

    get file() { return path.basename(this.target); }
    get connected() { return Date.now() - this.seen < 10_000; }

    /** App-Spec als neuer Stand des Agenten: Basis für den Rückweg und Stand, den die Oberfläche übernimmt */
    setSpec(spec) {
        const { state, hints } = stateOf(spec, { model: this.model, modelName: this.modelName });
        this.base = clone(spec);
        this.state = tagState(state);
        this.exportHints = hints;
        this.applied = { spec: clone(spec), print: null };
        this.draft = null; this.cache = null; this.handed = null;
        this.rev++;
        return hints;
    }

    /** Abgleich mit der Oberfläche (kitchen_sync bzw. POST /__dwg/sync) */
    sync({ rev = -1, draft, handover = false } = {}) {
        this.seen = Date.now();
        let accepted = false;
        if (draft && typeof draft === "object") {
            const { spec, state } = draft;
            if (!spec || typeof spec !== "object" || !spec.meta || !Array.isArray(spec.pages)) { throw new Error("Entwurf ohne Export-Spec (spec mit meta und pages)."); }
            // Ein Entwurf zu einem älteren Stand würde die Änderung des Agenten überschreiben: verwerfen, der neue Stand geht mit
            if (rev === this.rev) {
                const print = sha(JSON.stringify(spec)) + (state ? sha(JSON.stringify(state)).slice(0, 16) : "");
                if (this.draft?.print !== print) {
                    this.draft = { spec, state: state && typeof state === "object" ? state : null, at: Date.now(), print };
                    this.saveRescue();
                    if (!handover) { this.wake("change"); }
                }
                accepted = true;
            }
        }
        const waiting = this.waiters.size > 0;   // ein kitchen_wait lief: der Agent macht von selbst weiter
        if (handover && accepted) { this.handed = { ...this.draft, at: Date.now() }; this.wake("handover"); }
        // neu geladene Seite (rev -1) oder Agent war schneller: den neuesten Stand schicken, also den Entwurf, wenn es einen gibt
        // (er gehört immer zur aktuellen rev, sonst wäre er nicht angenommen)
        const push = rev !== this.rev;
        return { ok: true, rev: this.rev, accepted, handed: !!(handover && accepted), waiting, file: this.file, ...(push ? { state: this.draft?.state ?? this.state } : {}) };
    }

    /** Export-Spec der Oberfläche → App-Spec (mockup import --base im Speicher), zwischengespeichert je Entwurf */
    importDraft(d) {
        if (this.cache?.print === d.print) { return this.cache; }
        const ids = d.state ? identityMap(d.state) : new Map();
        const fit = fitToSchema(applyIdentity(d.spec, ids), this.schema);
        const file = path.join(this.work, "entwurf.mockup-spec.json");
        fs.writeFileSync(file, JSON.stringify(fit.spec));
        const r = importMockup({ input: file, modelDir: this.modelDir ?? undefined, base: this.base });
        const fitHint = fit.dropped.size ? [`MockupKitchen schreibt Felder, die dieses dwg noch nicht kennt (weggelassen): ${[...fit.dropped.keys()].join(", ")}`] : [];
        this.cache = { print: d.print, spec: r.spec, hints: [...fitHint, ...r.hints], moved: ids.size };
        return this.cache;
    }

    /** Aktueller Stand als App-Spec: Entwurf der Oberfläche, sonst der letzte Stand des Agenten bzw. die Ausgangs-Spec */
    current() {
        if (this.draft) { const r = this.importDraft(this.draft); return { spec: r.spec, hints: r.hints, source: "page" }; }
        return { spec: this.applied.spec, hints: [], source: this.rev > 1 ? "agent" : "file" };
    }

    /** Änderung des Agenten: ganze App-Spec, JSON Patch (RFC 6902) oder Merge Patch (RFC 7396) auf den aktuellen Stand */
    apply({ spec, patch, merge } = {}) {
        const given = [spec, patch, merge].filter(x => x !== undefined && x !== null).length;
        if (given !== 1) { throw new Error("Genau eines angeben: spec (ganze App-Spec), patch (JSON Patch) oder merge (Merge Patch)."); }
        const now = this.current().spec;
        const next = spec ?? (patch ? applyPatch(now, patch) : mergePatch(now, merge));
        if (!next || typeof next !== "object" || !Array.isArray(next.pages) || !next.pages.length) { throw new Error("Ergebnis ist keine App-Spec (pages fehlt oder ist leer)."); }
        const hints = this.setSpec(next);
        const lint = lintBrief(next);
        return { spec: next, hints, lint: lint.counts, lintTop: lint.top };
    }

    saveRescue() {
        try {
            fs.mkdirSync(RESCUE_DIR, { recursive: true });
            fs.writeFileSync(rescueFile(this.target), JSON.stringify({ target: this.target, spec: this.specPath, at: Date.now(), draft: { spec: this.draft.spec, state: this.draft.state, print: this.draft.print } }));
        } catch { /* Sicherung ist ein Extra */ }
    }

    /**
     * Übergabe: letzter Stand der Seite (der Knopf schickt ihn mit) mit --base in die Zieldatei; nie still über fremde
     * Änderungen. Danach gilt die Übergabe als erledigt, eine spätere nimmt den dann neuesten Stand.
     */
    handover({ out } = {}) {
        const src = this.draft;
        const source = this.handed ? "handover" : this.draft ? "draft" : "agent";
        let r;
        if (src) { r = this.importDraft(src); } else { r = { spec: this.applied.spec, hints: [] }; }
        const target = out ? path.resolve(out) : this.target;
        const text = specText(r.spec);
        let file = target;
        const now = fs.existsSync(target) ? sha(fs.readFileSync(target, "utf8")) : null;
        const expected = target === this.target ? this.targetPrint : now;
        const notes = [];
        if (now !== expected) {
            file = target.replace(/(\.json)?$/i, ".aus-mockup.json");
            notes.push(`${path.basename(target)} wurde seit dem Öffnen geändert, deshalb geht der Stand nach ${path.basename(file)}.`);
        }
        const unchanged = fs.existsSync(file) && fs.readFileSync(file, "utf8") === text;
        if (!unchanged) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
        if (file === this.target) { this.targetPrint = sha(text); }
        this.base = clone(r.spec);
        this.handed = null;
        this.savedPrint = this.draft?.print;
        try { fs.rmSync(rescueFile(this.target), { force: true }); } catch { /* egal */ }
        const lint = lintBrief(r.spec);
        return {
            file, written: !unchanged, unchanged, source,
            pages: r.spec.pages.length, tiles: tileCount(r.spec), hints: [...notes, ...r.hints], lint: lint.counts, lintTop: lint.top,
        };
    }

    close() { for (const w of [...this.waiters]) { w.done("closed"); } fs.rmSync(this.work, { recursive: true, force: true }); }
}
