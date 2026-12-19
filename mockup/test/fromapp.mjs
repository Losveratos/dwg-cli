// `dwg mockup export --app`: App-Spec aus einer Rayfin-App zurücklesen, die `dwg app page` gebaut hat (mockup/lib/fromapp.mjs).
// Je Spec: Minimal-App bauen, zurücklesen, gültige Spec, und MockupKitchen sieht dieselben Seiten (stateOf ohne Gestaltung).
// Dazu: Aufruffehler, mehrere Apps, fremde App ohne src/dwg, Kommandozeile mit --spec-out.
//   node mockup/test/fromapp.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minimalApp } from "../../app/test/minimal-app.mjs";
import { readAppSpec, dwgAppsOf } from "../lib/fromapp.mjs";
import { stateOf, canon } from "../lib/export.mjs";
import { checkSpec } from "../../app/lib/app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-fromapp-"));
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };
const pagesOf = spec => { const s = stateOf(spec).state; return canon(s.pages); };

const SPECS = ["app/test/rahmen-spec.json", "specs/guv.json", "specs/showcase.json", "specs/budapest-demo.json", "mockup/test/rundweg/cockpit.app.json"];
const APP = path.join(TMP, "app");

await test(`${SPECS.length} Specs: gebaut, zurückgelesen, gültig, in MockupKitchen dieselben Seiten`, async () => {
    for (const f of SPECS) {
        const spec = readJson(path.join(ROOT, f));
        await minimalApp(APP, spec);
        const r = readAppSpec(APP);
        checkSpec(r.spec);
        assert.equal(r.spec.pages.length, spec.pages.length, f);
        assert.deepEqual(r.spec.pages.map(p => p.name), spec.pages.map(p => p.name), f);
        assert.equal(pagesOf(r.spec), pagesOf(spec), `${f}: Seiten in MockupKitchen gleich`);
        assert.deepEqual(r.spec.slicers, spec.slicers ?? [], `${f}: Slicer`);
    }
});

await test("Bild als Data-URL: Hinweis", async () => {
    const spec = readJson(path.join(ROOT, "app/test/kacheln-spec.json"));
    const cwd = process.cwd();
    process.chdir(path.join(ROOT, "app/test"));
    try { await minimalApp(APP, spec); } finally { process.chdir(cwd); }
    const r = readAppSpec(APP);
    assert.equal(pagesOf(r.spec), pagesOf(spec));
    assert.ok(r.hints.some(h => /Data-URL/.test(h)), r.hints.join(" | "));
});

await test("mehrere Apps: --app-name nötig; fremde App und Ordner ohne App: verständliche Meldung", async () => {
    const spec = readJson(path.join(ROOT, "app/test/rahmen-spec.json"));
    await minimalApp(APP, spec);
    const apps = path.join(APP, "packages/frontend/src/dwg/apps");
    const one = dwgAppsOf(APP)[0];
    fs.copyFileSync(path.join(apps, `${one}.ts`), path.join(apps, "zweite.ts"));
    assert.throws(() => readAppSpec(APP), /Mehrere Apps.*--app-name/);
    assert.equal(readAppSpec(APP, { app: "zweite" }).spec.pages.length, spec.pages.length);
    assert.throws(() => readAppSpec(APP, { app: "fehlt" }), /fehlt in/);
    fs.rmSync(path.join(APP, "packages/frontend/src/dwg"), { recursive: true });
    assert.throws(() => readAppSpec(APP), /keine von dwg gebaute App.*genähert/);
    assert.throws(() => readAppSpec(TMP), /keine Rayfin-App/);
});

await test("Kommandozeile: --app mit --spec-out, Aufruffehler", async () => {
    const spec = readJson(path.join(ROOT, "specs/guv.json"));
    await minimalApp(APP, spec);
    const dwg = (...a) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "mockup", "export", ...a], { encoding: "utf8" });
    const out = path.join(TMP, "guv.mockup.json"), back = path.join(TMP, "back.json");
    const r = dwg("--app", APP, "--out", out, "--spec-out", back);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Gelesen: App/);
    assert.match(r.stdout, /--base .*back\.json/);
    assert.equal(readJson(out).pages.length, spec.pages.length);
    assert.equal(pagesOf(readJson(back)), pagesOf(spec));
    // --out -: Arbeitsdatei auf stdout, mit --json samt Hinweisen (Claude-App)
    const so = dwg("--app", APP, "--out", "-", "--json");
    assert.equal(so.status, 0, so.stderr);
    const j = JSON.parse(so.stdout);
    assert.equal(j.state.pages.length, spec.pages.length);
    assert.ok(Array.isArray(j.hints) && j.app);
    assert.equal(JSON.parse(dwg("--app", APP, "--out", "-").stdout).pages.length, spec.pages.length);
    assert.match(dwg("--app", APP, "--in", "x.json", "--out", out).stderr, /schließen sich aus/);
    assert.match(dwg("--out", out).stderr, /--in .* oder --app/);
    assert.match(dwg("--in", path.join(ROOT, "specs/guv.json"), "--out", out, "--spec-out", back).stderr, /nur mit --app/);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`mockup export --app: ${n} Tests grün`);
