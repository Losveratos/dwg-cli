// Test für `dwg deploy`: Plan und Befehlskette mit Attrappen für fab, te, pbir und rayfin (kein Fabric-Zugriff).
// dwg-Schritte (check, app page, pbip pages, validate) laufen echt auf Kopien im Temp-Ordner.
//   1. Plan: zeigt Seiten, Konnektor, Ziel-Items, Rebind, Refresh; ändert nichts (auch lokal nicht); Probleme sperren
//   1b. Sandbox-Schutz: SANDBOX_DATA sperrt (außer --allow-sandbox-data), REAL_IN_SANDBOX warnt, Warnungen auch mit --yes und JSON
//   2. Lauf mit Attrappe: Reihenfolge, absolute Pfade, byConnection, Rebind-Body, IDs und Links, Temp-Ordner weg
//   2b/2c/2d. --add-only und deploy.addOnly, Bericht aus dwg fabric pull (Warnung, Vergleich, Stand merken), Modell in
//      einem anderen Workspace
//   3. Abbrüche: dwg check, fab import (ganze Meldung, nicht nur „Request Id“), Konnektor auf anderes Modell
//   3b. Erst prüfen, dann veröffentlichen: Release-ID, Protokoll, Status bei Teilerfolg und Wiederanlauf
//   4. Schalter: --no-app, --no-pbip, --no-validate, --pbir, --refresh
//   5. CLI (DWG_DEPLOY_RUNNER) und MCP-Werkzeug dwg_deploy (erst Plan, confirm nur danach)
//   node deploy/test/deploy.mjs [--keep]
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planDeploy, runDeploy, optionsOf, formatPlan, formatResult, connectorTarget, workspaceKey, jsonOf, shell, isSandboxWorkspace, SANDBOX_WS, releaseIdOf, modelRefOf } from "../lib/deploy.mjs";
import { writePullMarker, readPullMarker, reportHash } from "../../fabric/pull.mjs";
import { fakeRunner, IDS } from "./fake-runner.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const DWG = path.join(ROOT, "dwg.mjs");
const argv = process.argv.slice(2);
let n = 0, fails = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 900)}` : ""}`); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-deploy-test-"));
process.on("exit", () => { if (!argv.includes("--keep")) { fs.rmSync(TMP, { recursive: true, force: true }); } else { console.log(`Ordner: ${TMP}`); } });
const MODEL = "ChartKitchen byDatenWG Demo";

/** Arbeitsstand: Spec, PBIP (Bericht + Modell) und Rayfin-Minimal-App in einem eigenen Ordner */
function fixture(name, { connector = "guv", itemId = IDS.model, id = "dwg-test", deployments = null } = {}) {
    const dir = path.join(TMP, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(ROOT, "specs", "guv.json"), path.join(dir, "guv.json"));
    const pbip = path.join(dir, "pbip");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), path.join(pbip, "DWG GuV.Report"), { recursive: true });
    fs.cpSync(path.join(ROOT, "examples", `${MODEL}.SemanticModel`), path.join(pbip, `${MODEL}.SemanticModel`), { recursive: true });
    fs.mkdirSync(path.join(pbip, "DWG GuV.Report", ".pbi"), { recursive: true });
    fs.writeFileSync(path.join(pbip, "DWG GuV.Report", ".pbi", "localSettings.json"), "{}");
    const app = path.join(dir, "app");
    fs.mkdirSync(path.join(app, "packages", "frontend", "src", "hooks"), { recursive: true });
    fs.writeFileSync(path.join(app, "packages", "frontend", "src", "hooks", "use-semantic-model-query.ts"), "");
    fs.mkdirSync(path.join(app, "rayfin"), { recursive: true });
    fs.writeFileSync(path.join(app, "rayfin", "rayfin.yml"), `id: ${id}\nname: ${id}\nversion: 1.0.0\nconnectors:\n  - name: ${connector}\n    type: fabric-semanticmodel\n`
        + `    config:\n      workspaceId: ${IDS.workspace}\n      itemId: ${itemId}\n    auth:\n      type: delegated\n  - name: sql\n    type: fabric-sqlanalytics\n    config:\n      itemId: 99999999-9999-4999-8999-999999999999\n`);
    if (deployments) { fs.writeFileSync(path.join(app, "rayfin", ".deployments.json"), JSON.stringify(deployments)); }
    const cli = path.join(app, "node_modules", "@microsoft", "rayfin-cli", "scripts");
    fs.mkdirSync(cli, { recursive: true });
    fs.writeFileSync(path.join(cli, "main"), "throw new Error('Attrappe: rayfin darf im Test nicht laufen');\n");
    return { dir, spec: path.join(dir, "guv.json"), pbip, report: path.join(pbip, "DWG GuV.Report"), model: path.join(pbip, `${MODEL}.SemanticModel`), app };
}

/** Prüfsumme eines Ordners (Pfade und Inhalte) */
function treeHash(dir) {
    const h = crypto.createHash("sha256");
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(d, e.name); h.update(path.relative(dir, p));
        if (e.isDirectory()) { walk(p); } else { h.update(fs.readFileSync(p)); }
    } };
    walk(dir);
    return h.digest("hex");
}
const tmpDeployDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter(n => /^dwg-deploy-(?!test)/.test(n)));

// ------------------------------------------------------------------ Hilfen
{
    check("workspaceKey wie rayfin (sanitizeWorkspaceName)", workspaceKey("DatenWG Fabric Apps DEMO") === "datenwg-fabric-apps-demo" && workspaceKey("A & B__c") === "a-b-c");
    check("jsonOf: JSON nach Text, mit Klammern in Strings", JSON.stringify(jsonOf('Deploying {x}...\n{"a":"}{","b":{"c":1}}\nfertig')) === '{"a":"}{","b":{"c":1}}');
    check("shell: Leerzeichen in Anführungszeichen", shell("fab", ["get", "A B.Workspace", "-q", "id"]) === 'fab get "A B.Workspace" -q id');
    const f = fixture("hilfen");
    const t = connectorTarget(f.app, "guv");
    check("connectorTarget: workspaceId und itemId des Konnektors, nicht des nächsten", t.itemId === IDS.model && t.workspaceId === IDS.workspace && connectorTarget(f.app, "sql").itemId.startsWith("9999"));
}

// ------------------------------------------------------------------ 1. Plan
{
    const f = fixture("plan");
    const before = treeHash(f.dir), tmpBefore = tmpDeployDirs();
    const r = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--app", f.app, "--pbip", f.pbip, "--refresh"], { encoding: "utf8" });
    const out = r.stdout;
    check("Plan: Exit 0, ohne --yes nur der Plan", r.status === 0 && /Plan \(ändert nichts/.test(out) && /Bereit\. Ausführen: derselbe Befehl mit --yes/.test(out), out + r.stderr);
    check("Plan: Seiten der Spec", /Seiten: GuV Statement, GuV Baum/.test(out), out);
    check("Plan: Konnektor mit Ziel und Prüfung gegen das Modell", new RegExp(`Konnektor: guv → Item ${IDS.model}`).test(out) && /bricht ab, wenn das nicht „ChartKitchen/.test(out), out);
    check("Plan: Ziel-Items App und Bericht", /Ziel-Item: „dwg-test“ \(Projekt-ID aus rayfin\.yml\)/.test(out) && /Ziel-Item: Test WS\.Workspace\/DWG GuV\.Report/.test(out), out);
    check("Plan: Rebind und Refresh", /Rebind: auf „ChartKitchen byDatenWG Demo“/.test(out) && /Refresh des Modells: ja/.test(out) && /refreshes/.test(out), out);
    check("Plan: Befehle rayfin up, fab import, te validate; pbir validate nur mit --pbir", /rayfin up --workspace-id <Workspace-ID> --yes --json/.test(out) && /fab import "Test WS\.Workspace\/DWG GuV\.Report" -i <Kopie> -f/.test(out)
        && /te validate -m/.test(out) && !/pbir validate/.test(out), out);
    check("Plan: Grenze „ab hier online“ vor rayfin up, nach allen Prüfungen", /te validate[^\n]*\n  ── ab hier online ──\n  \d+\. App deployen/.test(out), out);
    const rp = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--pbir"], { encoding: "utf8" });
    check("Plan --pbir: pbir validate im Plan", rp.status === 0 && /pbir validate/.test(rp.stdout) && /Prüfung: dwg validate, te validate, pbir validate/.test(rp.stdout), rp.stdout);
    check("Plan: ändert nichts (Ordner gleich, kein Temp-Ordner)", treeHash(f.dir) === before && [...tmpDeployDirs()].every(d => tmpBefore.has(d)));
    const j = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--app", f.app, "--pbip", f.pbip, "--plan", "--json"], { encoding: "utf8" });
    let pj = null; try { pj = JSON.parse(j.stdout); } catch { /* unten */ }
    check("Plan --json: Schritte, Ziel, keine Probleme", pj?.mode === "plan" && pj.problems.length === 0 && pj.steps.map(s => s.id).join(",") === "check,ids,app,pages,schema,te,up,import,rebind"
        && pj.app.connector === "guv" && pj.pbip.fabItem === "Test WS.Workspace/DWG GuV.Report", j.stdout.slice(0, 600));

    // Probleme sperren
    const bad = fixture("plan-bad", { id: "Umsatz & Kosten" });
    const p1 = await planDeploy({ spec: bad.spec, workspace: "Test WS", app: bad.app, pbip: bad.pbip });
    check("Plan: & im Item-Namen ist ein Problem", p1.problems.some(p => /„Umsatz & Kosten“ enthält &/.test(p)), p1.problems.join(" | "));
    check("Plan: Bericht ohne --model ist ein Problem", p1.problems.some(p => /--model fehlt/.test(p)), p1.problems.join(" | "));
    const rec = fixture("plan-rec", { deployments: { active: "test-ws", deployments: { "test-ws": { itemName: "Alte App", hostingUrl: "https://alt.webapp.fabricapps.net" } } } });
    const p2 = await planDeploy({ spec: rec.spec, workspace: "Test WS", model: MODEL, app: rec.app });
    check("Plan: Item aus rayfin/.deployments.json, ohne --item-name", p2.problems.length === 0 && p2.app.item === "Alte App" && p2.app.itemSource === "rayfin/.deployments.json" && !/--item-name/.test(p2.steps.find(s => s.id === "up").show), p2.problems.join(" | "));
    const p3 = await planDeploy({ spec: rec.spec, workspace: "Test WS", model: MODEL, app: rec.app, itemName: "Neue App" });
    check("Plan: --item-name gegen vorhandenes Item im Workspace ist ein Problem", p3.problems.some(p => /schon „Alte App“/.test(p)), p3.problems.join(" | "));
    const p4 = await planDeploy({ spec: rec.spec, workspace: "Test WS", model: MODEL, app: rec.app, connector: "sql" });
    check("Plan: Konnektor falschen Typs ist ein Problem", p4.problems.some(p => /sql" ist fabric-sqlanalytics/.test(p)), p4.problems.join(" | "));
    const p5 = await planDeploy({ spec: rec.spec, workspace: "Test WS", model: MODEL });
    check("Plan: ohne --app und --pbip nichts zu tun", p5.problems.some(p => /Nichts zu tun/.test(p)));
    const broken = JSON.parse(fs.readFileSync(rec.spec, "utf8"));
    broken.pages[0].tiles[0].visual = "gibtsnicht";
    fs.writeFileSync(path.join(rec.dir, "kaputt.json"), JSON.stringify(broken));
    const p6 = await planDeploy({ spec: path.join(rec.dir, "kaputt.json"), workspace: "Test WS", model: MODEL, pbip: rec.pbip });
    check("Plan: Fehler aus dwg check sperren", p6.check.counts.error > 0 && p6.problems.some(p => /^dwg check: \d+ Fehler/.test(p)), p6.problems.join(" | "));
    const blocked = await runDeploy(p6, { runner: () => { throw new Error("darf nicht laufen"); }, log: () => {} });
    check("Lauf mit Problemen im Plan startet nichts", !blocked.ok && blocked.failed === "plan" && blocked.done.length === 0);
    const r2 = spawnSync(process.execPath, [DWG, "deploy", "--spec", bad.spec, "--workspace", "Test WS", "--app", bad.app], { encoding: "utf8" });
    check("Plan mit Problemen: Exit 1, Abschnitt Probleme", r2.status === 1 && /Probleme \(\d+, so läuft nichts\)/.test(r2.stdout), r2.stdout);
    const r3 = spawnSync(process.execPath, [DWG, "deploy", "--spec", bad.spec, "--workspace", "Test WS", "--plan", "--yes"], { encoding: "utf8" });
    const r4 = spawnSync(process.execPath, [DWG, "deploy", "--spec", bad.spec, "--workspace", "Test WS", "--gibtsnicht"], { encoding: "utf8" });
    check("Aufruffehler: Exit 2 (--plan mit --yes, unbekannte Option)", r3.status === 2 && /schließen sich aus/.test(r3.stderr) && r4.status === 2 && /--gibtsnicht gibt es bei deploy nicht/.test(r4.stderr), r3.stderr + r4.stderr);
}

// ------------------------------------------------------------------ 1b. Sandbox-Modell (dwg sandbox: _Sandbox oder Markierung)
{
    check("isSandboxWorkspace: Wort sandbox, nicht Sandbox-frei und nicht PROD", ["Team Sandbox", "Vertrieb SANDBOX", "Finance-Sandbox", "sandbox_fin", "Sandbox"].every(w => isSandboxWorkspace(w))
        && !["Sandbox-freie Zone PROD", "Sandbox-freie Zone", "Sandboxing", "Prod", "Sandbox PROD", "Vertrieb Live Sandbox"].some(w => isSandboxWorkspace(w))
        && isSandboxWorkspace("Spielwiese Vertrieb", /spielwiese/i) && SANDBOX_WS.test("Team Sandbox"));
    const f = fixture("sandbox-warnung");
    const clean = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    check("Plan: ohne _Sandbox keine Warnung SANDBOX_DATA", clean.warnings.length === 0 && !/SANDBOX_DATA/.test(formatPlan(clean)));
    const inverse = await planDeploy({ spec: f.spec, workspace: "Vertrieb Sandbox", model: MODEL, pbip: f.pbip });
    check("Plan: echtes Modell in Sandbox-Workspace warnt (REAL_IN_SANDBOX), sperrt nicht", inverse.warnings.some(w => w.code === "REAL_IN_SANDBOX") && inverse.problems.length === 0
        && /Warnungen:\n  REAL_IN_SANDBOX/.test(formatPlan(inverse)), JSON.stringify(inverse.warnings) + inverse.problems.join(" | "));
    fs.writeFileSync(path.join(f.model, "definition", "tables", "_Sandbox.tmdl"), "table _Sandbox\n\tisHidden\n\n\tcolumn Hinweis\n\t\tdataType: string\n\t\tsourceColumn: [Hinweis]\n");
    const blocked = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    check("Plan: Modell mit _Sandbox in Workspace ohne „sandbox“ ist ein Problem (SANDBOX_DATA) und eine Warnung", blocked.warnings.some(w => w.code === "SANDBOX_DATA")
        && blocked.problems.some(p => /^SANDBOX_DATA: .*--allow-sandbox-data/.test(p)) && /Warnungen:\n  SANDBOX_DATA: .*„Test WS“/.test(formatPlan(blocked)), JSON.stringify(blocked.warnings) + blocked.problems.join(" | "));
    const zone = await planDeploy({ spec: f.spec, workspace: "Sandbox-freie Zone PROD", model: MODEL, pbip: f.pbip });
    check("Plan: „Sandbox-freie Zone PROD“ zählt nicht als Sandbox", zone.problems.some(p => /^SANDBOX_DATA/.test(p)), zone.problems.join(" | "));
    const allowed = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, allowSandboxData: true });
    check("Plan: allowSandboxData übersteuert, Warnung bleibt", allowed.problems.length === 0 && allowed.warnings.some(w => w.code === "SANDBOX_DATA") && allowed.notes.some(n => /übersteuert/.test(n)), allowed.problems.join(" | "));
    const ok = await planDeploy({ spec: f.spec, workspace: "Vertrieb SANDBOX", model: MODEL, pbip: f.pbip });
    check("Plan: Modell mit _Sandbox in Sandbox-Workspace ohne Warnung", ok.warnings.length === 0 && ok.problems.length === 0, JSON.stringify(ok.warnings));
    fs.rmSync(path.join(f.model, "definition", "tables", "_Sandbox.tmdl"));
    fs.writeFileSync(path.join(f.model, ".dwg-sandbox.json"), JSON.stringify({ version: 2, target: "sandbox", mode: "directlake", state: "0".repeat(64) }));
    const marker = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    check("Plan: Markierung .dwg-sandbox.json zählt wie _Sandbox", marker.problems.some(p => /^SANDBOX_DATA/.test(p)), marker.problems.join(" | "));
    const env = { ...process.env, DWG_DEPLOY_RUNNER: path.join(HERE, "fake-runner.mjs") };
    const c1 = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--yes"], { encoding: "utf8", env });
    check("CLI --yes: SANDBOX_DATA sperrt (Exit 1, Warnung und Problem sichtbar)", c1.status === 1 && /Warnungen:\n  SANDBOX_DATA/.test(c1.stdout) && /Probleme/.test(c1.stdout), c1.stdout.slice(-800) + c1.stderr);
    const c2 = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--yes", "--allow-sandbox-data", "--no-validate"], { encoding: "utf8", env });
    check("CLI --yes --allow-sandbox-data: läuft, Warnung vor dem Lauf", c2.status === 0 && /Warnungen:\n  SANDBOX_DATA/.test(c2.stdout) && /Fertig/.test(c2.stdout), c2.stdout.slice(-1200) + c2.stderr);
    const c3 = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--yes", "--allow-sandbox-data", "--no-validate", "--json"], { encoding: "utf8", env });
    let j3 = null; try { j3 = JSON.parse(c3.stdout); } catch { /* unten */ }
    check("CLI --yes --json: Warnungen im Ergebnis", c3.status === 0 && j3?.warnings?.some(w => w.code === "SANDBOX_DATA"), c3.stdout.slice(0, 600));
    const c4 = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--json"], { encoding: "utf8", env });
    let j4 = null; try { j4 = JSON.parse(c4.stdout); } catch { /* unten */ }
    check("CLI Plan --json: Warnungen und Problem", c4.status === 1 && j4?.warnings?.some(w => w.code === "SANDBOX_DATA") && j4.problems.some(p => /SANDBOX_DATA/.test(p)), c4.stdout.slice(0, 600));
}

// ------------------------------------------------------------------ 2. Lauf mit Attrappe
{
    const f = fixture("lauf");
    const calls = [], logs = [];
    const plan = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, app: f.app, pbip: f.pbip, refresh: true });
    const tmpBefore = tmpDeployDirs();
    const r = await runDeploy(plan, { runner: fakeRunner({ calls }), log: m => logs.push(m), release: "20261219-110000-abcdef12" });
    const seq = calls.map(c => c.tool === "dwg" ? `dwg ${c.args[0]}` : `${c.tool} ${c.args[0]}`);
    check("Lauf: fertig, alle Schritte", r.ok && r.done.join(",") === "check,ids,app,pages,schema,te,up,import,rebind,refresh", `${r.error ?? ""} ${r.done}`);
    check("Lauf: Reihenfolge der Befehle", seq.join(" | ") === "dwg check | fab get | fab get | dwg app | dwg pbip | dwg validate | te validate | rayfin up | fab import | fab get | fab api | fab api", seq.join(" | "));
    const up = calls.find(c => c.tool === "rayfin");
    check("Lauf: rayfin up im App-Ordner, mit Workspace-ID, --yes --json, ohne --item-name", up.cwd === f.app && up.args.join(" ") === `up --workspace-id ${IDS.workspace} --yes --json`, JSON.stringify(up));
    const imp = calls.find(c => c.tool === "fab" && c.args[0] === "import");
    check("Lauf: fab import mit absolutem Pfad einer Kopie (nicht des Berichts)", path.isAbsolute(imp.args[3]) && !imp.args[3].startsWith(f.dir) && imp.args[1] === "Test WS.Workspace/DWG GuV.Report" && imp.args.includes("-f"), imp.args.join(" "));
    check("Lauf: Rebind auf Workspace, Bericht und Modell", calls.some(c => c.tool === "fab" && c.args[3] === `groups/${IDS.workspace}/reports/${IDS.report}/Rebind`), JSON.stringify(calls.filter(c => c.tool === "fab").map(c => c.args.join(" "))));
    check("Lauf: Refresh des Modells", calls.some(c => c.tool === "fab" && c.args[3] === `groups/${IDS.workspace}/datasets/${IDS.model}/refreshes`));
    check("Lauf: IDs und Links", r.ids.workspace === IDS.workspace && r.ids.model === IDS.model && r.ids.report === IDS.report && r.ids.app === IDS.app
        && r.links.report === `https://app.powerbi.com/groups/${IDS.workspace}/reports/${IDS.report}` && r.links.app === "https://test-app.webapp.fabricapps.net", JSON.stringify(r));
    check("Lauf: App erzeugt (src/dwg, Adapter)", fs.existsSync(path.join(f.app, "packages", "frontend", "src", "dwg")) && fs.existsSync(path.join(f.app, "packages", "frontend", "src", "vendor", "dwg-visuals")));
    const pbir = JSON.parse(fs.readFileSync(path.join(f.report, "definition.pbir"), "utf8"));
    check("Lauf: lokaler Bericht bleibt byPath (Desktop öffnet ihn weiter)", !!pbir.datasetReference.byPath && !pbir.datasetReference.byConnection);
    check("Lauf: Temp-Kopie und Body-Dateien wieder weg", [...tmpDeployDirs()].every(d => tmpBefore.has(d)));
    const txt = formatResult(r);
    const prot = JSON.parse(fs.readFileSync(path.join(f.dir, ".dwg", "deploys", "20261219-110000-abcdef12.json"), "utf8"));
    check("Lauf: Protokoll neben der Spec mit Release, Status ok, Schritten, IDs", r.status === "ok" && r.release === "20261219-110000-abcdef12" && r.protocol === path.join(f.dir, ".dwg", "deploys", "20261219-110000-abcdef12.json")
        && prot.status === "ok" && prot.spec.sha256.length === 64 && prot.steps.every(x => x.state === "ok") && prot.steps.filter(x => x.online).map(x => x.id).join(",") === "up,import,rebind,refresh" && prot.ids.report === IDS.report, JSON.stringify(prot).slice(0, 600));
    check("Ergebnis als Text: Fertig, Release, IDs, Links, Protokoll", /Fertig: 10 Schritte\. Release 20261219-110000-abcdef12/.test(txt) && /Protokoll: /.test(txt) && txt.includes(IDS.report) && /Bericht: https:\/\/app\.powerbi\.com/.test(txt), txt);
}

// ------------------------------------------------------------------ 2b. --add-only (MockupKitchen, Bestehendes Projekt)
{
    const f0 = fixture("nur-neu");
    // gerahmte Seiten aus MockupKitchen heißen „… (Standard)“: neue Namen neben den Seiten im Bericht
    const framed = JSON.parse(fs.readFileSync(f0.spec, "utf8"));
    framed.pages.forEach(p => { p.name += " (Standard)"; });
    const f = { ...f0, spec: path.join(path.dirname(f0.spec), "gerahmt.json") };
    fs.writeFileSync(f.spec, JSON.stringify(framed, null, 2));
    const plan = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, addOnly: true });
    check("--add-only: Plan ohne Probleme, Text sagt „nur neue Seiten“", !plan.problems.length && /--add-only: nur neue Seiten/.test(formatPlan(plan)), plan.problems.join(" | "));
    check("--add-only: Befehl pbip pages mit --add-only", plan.steps.find(s => s.id === "pages").show.includes("--add-only"));
    const calls = [];
    const r = await runDeploy(plan, { runner: fakeRunner({ calls }), log: () => {} });
    const pg = calls.find(c => c.tool === "dwg" && c.args[0] === "pbip");
    check("--add-only: Lauf gibt --add-only an pbip pages weiter", r.ok && pg && pg.args.includes("--add-only"), `${r.error ?? ""} ${JSON.stringify(pg)}`);
    // zweiter Deploy (H3): die Seiten stammen von dwg aus dieser Spec, kein Problem, der Lauf ersetzt sie
    const again = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, addOnly: true });
    check("--add-only: zweiter Plan derselben Spec ohne Probleme", !again.problems.length, again.problems.join(" | "));
    const pagesDir = path.join(f.report, "definition", "pages");
    const count = () => JSON.parse(fs.readFileSync(path.join(pagesDir, "pages.json"), "utf8")).pageOrder.length;
    const n1 = count();
    const r2 = await runDeploy(again, { runner: fakeRunner(), log: () => {} });
    check("--add-only: zweiter Lauf ersetzt die eigenen Seiten, keine doppelten", r2.ok && count() === n1, `${r2.error ?? ""} ${n1} → ${count()}`);
    // Seite mit dem Namen einer fremden Seite: Problem im Plan, ohne Rat zum Ersetzen
    const handId = JSON.parse(fs.readFileSync(path.join(pagesDir, "pages.json"), "utf8")).pageOrder.find(id => !JSON.parse(fs.readFileSync(path.join(pagesDir, id, "page.json"), "utf8")).annotations);
    const handName = JSON.parse(fs.readFileSync(path.join(pagesDir, handId, "page.json"), "utf8")).displayName;
    const clash = structuredClone(framed); clash.pages[0].name = handName; delete clash.pages[0].template;
    const clashFile = path.join(f0.dir, "kollision.json");
    fs.writeFileSync(clashFile, JSON.stringify(clash, null, 2));
    const bad = await planDeploy({ spec: clashFile, workspace: "Test WS", model: MODEL, pbip: f.pbip, addOnly: true });
    check("--add-only: fremde Seite gleichen Namens ist ein Problem im Plan, ohne Rat zum Ersetzen",
        bad.problems.some(p => p.includes(`Seite „${handName}“ gibt es im Bericht schon und stammt nicht von dwg. Andere Seitennamen wählen.`)) && !bad.problems.some(p => /ohne --add-only/.test(p)), bad.problems.join(" | "));
    // deploy.addOnly in der Spec: gilt ohne Flag, Befehl pbip pages bekommt --add-only
    const own = structuredClone(clash); own.deploy = { addOnly: true };
    fs.writeFileSync(clashFile, JSON.stringify(own, null, 2));
    const bySpec = await planDeploy({ spec: clashFile, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    check("deploy.addOnly aus der Spec: nur neue Seiten auch ohne --add-only", bySpec.pbip.addOnly && bySpec.problems.some(p => /nur neue Seiten \(Spec \(deploy\.addOnly\)\)/.test(p))
        && bySpec.steps.find(s => s.id === "pages").show.includes("--add-only") && /Spec \(deploy\.addOnly\): nur neue Seiten/.test(formatPlan(bySpec)), bySpec.problems.join(" | "));
    const plain = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    check("ohne --add-only: wie bisher", !plain.problems.length && /ersetzt gleichnamige/.test(formatPlan(plain)), plain.problems.join(" | "));
    check("--add-only in den Optionen", optionsOf({ _: [], spec: "x", workspace: "y", "add-only": true }).addOnly === true);
}

// ------------------------------------------------------------------ 2c. Bericht aus dwg fabric pull: Warnung und Vergleich mit dem Workspace (H4)
{
    const f0 = fixture("geholt");
    // gerahmte Seiten „… (Standard)“ neben den Seiten des geholten Berichts
    const framed = JSON.parse(fs.readFileSync(f0.spec, "utf8"));
    framed.pages.forEach(p => { p.name += " (Standard)"; });
    const f = { ...f0, spec: path.join(f0.dir, "gerahmt.json") };
    fs.writeFileSync(f.spec, JSON.stringify(framed, null, 2));
    // Stand im Workspace (Attrappe für fab export) und Merkdatei wie nach dwg fabric pull
    const service = path.join(f.dir, "service", "DWG GuV.Report");
    fs.cpSync(f.report, service, { recursive: true, filter: src => !src.includes(`${path.sep}.pbi`) });
    writePullMarker(f.pbip, "DWG GuV.Report", { workspace: "Test WS", report: "DWG GuV", pulledAt: "2026-12-20T10:00:00.000Z", reportHash: reportHash(service), model: MODEL, modelWorkspace: "Test WS", modelDir: `${MODEL}.SemanticModel` });
    const o = { spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, addOnly: true };
    const quiet = await planDeploy(o);
    const warn = quiet.warnings.find(w => w.code === "SERVICE_REPLACE");
    check("geholt: Warnung, dass der Bericht im Workspace ersetzt wird, mit Datum des Holens",
        warn && /^Der Bericht im Workspace wird ersetzt\. Änderungen im Service seit dem Holen am 20\.12\.2026, \d{2}:\d{2} gehen verloren\.$/.test(warn.text), JSON.stringify(quiet.warnings));
    check("geholt: ohne Runner kein Vergleich, Hinweis", quiet.notes.some(n => /Vergleich mit dem Workspace: nicht geprüft/.test(n)) && !quiet.problems.length, quiet.notes.join(" | "));
    const calls = [];
    const same = await planDeploy(o, { runner: fakeRunner({ calls, service }) });
    check("geholt: Plan vergleicht per fab export (nur lesend), unverändert ist kein Problem",
        !same.problems.length && same.pbip.service?.same === true && calls.length === 1 && calls[0].args[0] === "export" && same.notes.some(n => /unverändert seit dem Holen/.test(n)), `${same.problems.join(" | ")} ${JSON.stringify(calls)}`);
    check("geholt: Plan nennt den Schritt „Stand merken“ nach dem Rebind", /Rebind: [^\n]*\n[^\n]*\n\s+\d+\. Stand merken: fab export/.test(formatPlan(same)) && (formatPlan(same).match(/ab hier online/g) ?? []).length === 1, formatPlan(same));
    // im Service geändert: Problem im Plan, der Lauf startet nicht
    const changed = path.join(f.dir, "service2", "DWG GuV.Report");
    fs.cpSync(service, changed, { recursive: true });
    const pj = path.join(changed, "definition", "pages", "pages.json");
    fs.writeFileSync(pj, fs.readFileSync(pj, "utf8").replace("{", '{"activePageName":"neu",'));
    const diff = await planDeploy(o, { runner: fakeRunner({ service: changed }) });
    check("geholt: im Workspace geändert ist ein Problem im Plan, mit Weg (neu holen)",
        diff.problems.some(p => /wurde im Workspace seit dem Holen am .* geändert; der Deploy würde diese Änderungen überschreiben\. Erst neu holen \(node dwg\.mjs fabric pull .*--force\)/.test(p)) && /GEÄNDERT/.test(formatPlan(diff)), diff.problems.join(" | "));
    const failed = await planDeploy(o, { runner: fakeRunner() });
    check("geholt: Vergleich nicht möglich (fab export scheitert) ist ein Hinweis, kein Problem", !failed.problems.length && failed.notes.some(n => /Vergleich mit dem Workspace nicht möglich \(/.test(n)), failed.notes.join(" | "));
    const other = await planDeploy({ ...o, workspace: "Anderer WS" });
    check("geholt: anderer Ziel-Workspace ohne Warnung, mit Hinweis", !other.warnings.some(w => w.code === "SERVICE_REPLACE") && other.notes.some(n => /Bericht geholt aus „Test WS“/.test(n)));
    // Lauf: nach dem Rebind wird der neue Stand gemerkt, der nächste Plan bezieht sich auf den Deploy
    const runCalls = [];
    const r = await runDeploy(same, { runner: fakeRunner({ calls: runCalls, service }), log: () => {}, now: () => new Date("2026-12-21T09:30:00Z") });
    const ix = name => runCalls.findIndex(c => c.tool === "fab" && c.args[0] === name);
    const mark = readPullMarker(f.pbip).reports["DWG GuV.Report"];
    check("geholt: Lauf merkt den Stand nach dem Rebind (fab export, Merkdatei mit syncedAt und Release)",
        r.ok && ix("export") > runCalls.findIndex(c => c.args.some(a => /Rebind$/.test(a))) && mark.syncedAt === "2026-12-21T09:30:00.000Z" && mark.release === r.release && mark.reportHash === reportHash(service) && mark.pulledAt === "2026-12-20T10:00:00.000Z",
        `${r.error ?? ""} ${JSON.stringify(mark)}`);
    const next = await planDeploy(o);
    check("geholt: zweiter Plan nennt den letzten Deploy", next.warnings.some(w => /seit dem letzten Deploy am 21\.12\.2026/.test(w.text)), JSON.stringify(next.warnings));
    // CLI: Plan mit der Attrappe, Warnung im Text
    const env = { ...process.env, DWG_DEPLOY_RUNNER: path.join(HERE, "fake-runner.mjs"), DWG_FAKE_SERVICE: changed };
    const cli = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--add-only", "--no-app"], { encoding: "utf8", env });
    check("geholt: CLI-Plan zeigt SERVICE_REPLACE und das Problem, Exit 1", cli.status === 1 && /SERVICE_REPLACE: Der Bericht im Workspace wird ersetzt/.test(cli.stdout) && /im Workspace seit dem letzten Deploy am .* geändert/.test(cli.stdout), cli.stdout + cli.stderr);
}

// ------------------------------------------------------------------ 2d. Modell in einem anderen Workspace (--model "<ws>/<Modell>")
{
    const f = fixture("modell-ws");
    check("modelRefOf: <Workspace>/<Modell>, gleicher Workspace fällt weg", JSON.stringify(modelRefOf("Finanzen.Workspace/Vertrieb.SemanticModel", "Test WS")) === '{"model":"Vertrieb","modelWorkspace":"Finanzen"}'
        && modelRefOf("test ws/Vertrieb", "Test WS").modelWorkspace === null && modelRefOf("Vertrieb", "x").modelWorkspace === null);
    const plan = await planDeploy({ spec: f.spec, workspace: "Test WS", model: `Finanzen/${MODEL}`, pbip: f.pbip, refresh: true, noApp: true });
    check("Modell-Workspace: fab-Pfad des Modells im eigenen Workspace, Plan nennt ihn", plan.fab.model === `Finanzen.Workspace/${MODEL}.SemanticModel` && /Modell „ChartKitchen byDatenWG Demo“ aus Workspace „Finanzen“/.test(formatPlan(plan)), plan.fab.model);
    const calls = [];
    const r = await runDeploy(plan, { runner: fakeRunner({ calls }), log: () => {} });
    check("Modell-Workspace: Lauf liest die ID des Modell-Workspace und nimmt sie für den Refresh", r.ok && calls.some(c => c.tool === "fab" && c.args[0] === "get" && c.args[1] === "Finanzen.Workspace") && calls.some(c => c.tool === "fab" && c.args[1] === `Finanzen.Workspace/${MODEL}.SemanticModel`) && r.ids.modelWorkspace,
        `${r.error ?? ""} ${JSON.stringify(calls.filter(c => c.tool === "fab").map(c => c.args.slice(0, 2)))}`);
}

// ------------------------------------------------------------------ 3. Abbrüche
{
    const f = fixture("abbruch");
    const plan = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip });
    const calls = [];
    const r = await runDeploy(plan, { runner: fakeRunner({ calls, fail: { tool: "fab", match: "import" } }), log: () => {} });
    check("fab import scheitert: Abbruch mit ganzer Meldung, nicht nur Request Id", !r.ok && r.failed === "import" && /Fehler der Attrappe/.test(r.error) && /PowerBIEntityNotFound/.test(r.error) && /Request Id/.test(r.error), r.error);
    check("fab import scheitert: kein Rebind danach", !calls.some(c => c.tool === "fab" && c.args[0] === "api"));
    const calls2 = [];
    const r2 = await runDeploy(plan, { runner: fakeRunner({ calls: calls2, dwg: async () => ({ code: 1, stdout: "1 Fehler: FIELD …", stderr: "" }) }), log: () => {} });
    check("dwg check scheitert im Lauf: nichts danach", !r2.ok && r2.failed === "check" && calls2.length === 1 && /dwg check meldet Fehler/.test(r2.error), JSON.stringify(calls2));

    const other = fixture("anderes-modell", { itemId: "55555555-5555-4555-8555-555555555555" });
    const p2 = await planDeploy({ spec: other.spec, workspace: "Test WS", model: MODEL, app: other.app });
    const calls3 = [];
    const r3 = await runDeploy(p2, { runner: fakeRunner({ calls: calls3 }), log: () => {} });
    check("Konnektor zeigt auf anderes Modell: Abbruch vor app page und rayfin up", !r3.ok && /zeigt auf Item 55555555/.test(r3.error) && !calls3.some(c => c.tool === "rayfin" || (c.tool === "dwg" && c.args[0] === "app"))
        && !fs.existsSync(path.join(other.app, "packages", "frontend", "src", "dwg")), r3.error);

    const calls4 = [];
    const rf = await runDeploy(await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, app: f.app }),
        { runner: async req => (req.tool === "rayfin" ? { code: 1, stdout: '{"status":"error","error":{"message":"Workspace has no capacity"}}', stderr: "Request Id: abc" } : fakeRunner({ calls: calls4 })(req)), log: () => {} });
    check("rayfin up scheitert: Meldung aus JSON und stderr", !rf.ok && rf.failed === "up" && /no capacity/.test(rf.error) && /Request Id: abc/.test(rf.error), rf.error);
}

// ------------------------------------------------------------------ 3b. Erst prüfen, dann veröffentlichen
{
    const f = fixture("transaktion");
    check("releaseIdOf: Zeit UTC und Prüfsumme der Spec", /^20261219-110742-[0-9a-f]{8}$/.test(releaseIdOf(await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip }), new Date("2026-12-19T11:07:42Z"))));
    const plan = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, app: f.app, pbip: f.pbip });
    // Prüfung des Berichts scheitert: die App darf noch nicht online sein
    const calls = [];
    const r = await runDeploy(plan, { runner: fakeRunner({ calls, fail: { tool: "te", match: "validate" } }), log: () => {}, release: "r-te" });
    check("te validate scheitert: kein rayfin up, kein fab import, Status nichts veröffentlicht", !r.ok && r.failed === "te" && r.status === "failed-local" && r.published.length === 0
        && !calls.some(c => c.tool === "rayfin" || (c.tool === "fab" && c.args[0] === "import")) && /Online ist nichts verändert/.test(r.resume), JSON.stringify({ s: r.status, f: r.failed, c: calls.map(c => c.tool) }));
    check("te validate scheitert: Text sagt „nichts veröffentlicht“", /Status: nichts veröffentlicht \(Release r-te\)/.test(formatResult(r)), formatResult(r));
    // Bericht-Import scheitert nach rayfin up: Teilerfolg mit Wiederanlauf
    const calls2 = [];
    const r2 = await runDeploy(plan, { runner: fakeRunner({ calls: calls2, fail: { tool: "fab", match: "import" } }), log: () => {}, release: "r-teil" });
    const prot = JSON.parse(fs.readFileSync(path.join(f.dir, ".dwg", "deploys", "r-teil.json"), "utf8"));
    check("fab import scheitert nach rayfin up: Status partial, App live, Wiederanlauf mit --no-app", !r2.ok && r2.status === "partial" && r2.published.join() === "up" && /--no-app/.test(r2.resume) && r2.ids.app === IDS.app, JSON.stringify(r2).slice(0, 600));
    check("Teilerfolg im Protokoll: up ok, import failed, rebind skipped", prot.status === "partial" && prot.steps.find(x => x.id === "up").state === "ok" && prot.steps.find(x => x.id === "import").state === "failed"
        && prot.steps.find(x => x.id === "rebind").state === "skipped" && /--no-app/.test(prot.resume), JSON.stringify(prot.steps));
    check("Teilerfolg im Text: TEILWEISE VERÖFFENTLICHT", /Status: TEILWEISE VERÖFFENTLICHT \(Release r-teil\)/.test(formatResult(r2)) && /die App ist live/.test(formatResult(r2)), formatResult(r2));
    // Plan mit Problemen schreibt kein Protokoll
    const before = fs.readdirSync(path.join(f.dir, ".dwg", "deploys")).length;
    const bad = await runDeploy({ ...plan, problems: ["x"] }, { runner: () => { throw new Error("nein"); }, log: () => {} });
    check("Plan mit Problemen: kein Protokoll, kein Lauf", bad.failed === "plan" && bad.protocol === null && fs.readdirSync(path.join(f.dir, ".dwg", "deploys")).length === before);
}

// ------------------------------------------------------------------ 4. Schalter
{
    const f = fixture("schalter");
    const p = await planDeploy({ spec: f.spec, workspace: "Test WS.Workspace", model: `${MODEL}.SemanticModel`, app: f.app, pbip: f.pbip, noApp: true, noValidate: true });
    const calls = [];
    const r = await runDeploy(p, { runner: fakeRunner({ calls }), log: () => {} });
    check("--no-app --no-validate: keine App, kein te/pbir, Suffixe .Workspace/.SemanticModel verstanden", r.ok && !calls.some(c => ["rayfin", "te", "pbir"].includes(c.tool))
        && calls.some(c => c.tool === "fab" && c.args[1] === `Test WS.Workspace/${MODEL}.SemanticModel`) && p.notes.some(x => /--no-app/.test(x)), `${r.error} ${JSON.stringify(calls.map(c => c.tool))}`);
    const p2 = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, app: f.app, pbip: f.pbip, noPbip: true });
    const calls2 = [];
    const r2 = await runDeploy(p2, { runner: fakeRunner({ calls: calls2 }), log: () => {} });
    check("--no-pbip: nur App, kein fab import", r2.ok && calls2.some(c => c.tool === "rayfin") && !calls2.some(c => c.tool === "fab" && c.args[0] === "import") && !/Power-BI-Bericht: examples/.test(formatPlan(p2)), r2.error);
    const p3 = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, pbir: true });
    const calls3 = [];
    const r3 = await runDeploy(p3, { runner: fakeRunner({ calls: calls3 }), log: () => {} });
    check("--pbir: pbir validate nach te validate und vor fab import", r3.ok && calls3.map(c => c.tool).join(",").includes("te,pbir,fab") && r3.done.includes("pbir"), calls3.map(c => c.tool).join(","));
    const p4 = await planDeploy({ spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip, pbir: true, noValidate: true });
    check("--pbir mit --no-validate: kein pbir, Hinweis", !p4.pbirValidate && p4.notes.some(x => /--pbir zusammen mit --no-validate/.test(x)));
    check("--no-pbip ohne --local-model: check und app page ohne Modell", p2.localModel === null && !calls2.find(c => c.tool === "dwg" && c.args[0] === "check").args.includes("--model"));
}

// ------------------------------------------------------------------ 5. CLI und MCP mit DWG_DEPLOY_RUNNER
{
    const f = fixture("cli");
    const log = path.join(TMP, "fake.log");
    const env = { ...process.env, DWG_DEPLOY_RUNNER: path.join(HERE, "fake-runner.mjs"), DWG_FAKE_LOG: log };
    const r = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--app", f.app, "--pbip", f.pbip, "--pbir", "--yes"], { encoding: "utf8", env });
    check("CLI --yes: Exit 0, Ergebnis mit Links", r.status === 0 && /Fertig: 10 Schritte/.test(r.stdout) && r.stdout.includes(`reports/${IDS.report}`) && r.stdout.includes("test-app.webapp.fabricapps.net"), r.stdout.slice(-1500) + r.stderr);
    const tools = fs.readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l).tool);
    check("CLI --yes: Attrappe bekam fab, te, pbir, rayfin", ["fab", "te", "pbir", "rayfin"].every(t => tools.includes(t)), tools.join(","));
    const rf = spawnSync(process.execPath, [DWG, "deploy", "--spec", f.spec, "--workspace", "Test WS", "--model", MODEL, "--pbip", f.pbip, "--yes", "--json"], { encoding: "utf8", env: { ...env, DWG_FAKE_FAIL: "fab:import" } });
    let jf = null; try { jf = JSON.parse(rf.stdout); } catch { /* unten */ }
    check("CLI --yes --json bei Fehler: Exit 1, ok false, ganze Meldung", rf.status === 1 && jf?.ok === false && jf.failed === "import" && /PowerBIEntityNotFound/.test(jf.error), rf.stdout.slice(0, 800));

    // MCP
    const p = spawn(process.execPath, [DWG, "mcp"], { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"], env: { ...env, DWG_FAKE_LOG: path.join(TMP, "mcp.log") } });
    let buf = ""; const waiting = new Map(); let id = 0;
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
    const req = (method, params = {}) => new Promise((resolve, reject) => {
        const k = ++id; const t = setTimeout(() => reject(new Error(`timeout ${method}`)), 180000);
        waiting.set(k, m => { clearTimeout(t); resolve(m); });
        p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: k, method, params }) + "\n");
    });
    const tool = async (name, args) => { const m = await req("tools/call", { name, arguments: args }); return { ...m.result, txt: m.result.content[0].text }; };
    try {
        await req("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
        const list = (await req("tools/list")).result.tools;
        const t = list.find(x => x.name === "dwg_deploy");
        check("MCP: dwg_deploy mit confirm, destruktiv und nach außen", t && t.inputSchema.properties.confirm && t.annotations.destructiveHint && t.annotations.openWorldHint && t.inputSchema.required.join() === "spec,workspace");
        const args = { spec: f.spec, workspace: "Test WS", model: MODEL, pbip: f.pbip };
        const early = await tool("dwg_deploy", { ...args, confirm: true });
        check("MCP: confirm ohne Plan davor wird abgelehnt", early.isError && /Erst den Plan/.test(early.txt) && !fs.existsSync(path.join(TMP, "mcp.log")), early.txt);
        const plan = await tool("dwg_deploy", args);
        check("MCP: ohne confirm nur der Plan, Hinweis auf Freigabe", !plan.isError && /--plan/.test(plan.txt) && /Ziel-Item: Test WS\.Workspace\/DWG GuV\.Report/.test(plan.txt) && /ausdrücklichen Freigabe/.test(plan.txt) && !fs.existsSync(path.join(TMP, "mcp.log")), plan.txt.slice(0, 600));
        const changed = await tool("dwg_deploy", { ...args, refresh: true, confirm: true });
        check("MCP: confirm mit anderen Argumenten als der Plan wird abgelehnt", changed.isError && /Erst den Plan/.test(changed.txt));
        const run = await tool("dwg_deploy", { ...args, confirm: true });
        check("MCP: confirm nach dem Plan deployt (Attrappe)", !run.isError && /Fertig: \d+ Schritte/.test(run.txt) && run.txt.includes(`reports/${IDS.report}`) && fs.existsSync(path.join(TMP, "mcp.log")), run.txt.slice(-800));
        const again = await tool("dwg_deploy", { ...args, confirm: true });
        check("MCP: ein Plan gilt für einen Lauf", again.isError && /Erst den Plan/.test(again.txt));
    } catch (e) { check("MCP ohne Ausnahme", false, e.stack); }
    p.stdin.end();
}

console.log(`dwg deploy: ${n - fails} von ${n} ok`);
process.exit(fails ? 1 : 0);
