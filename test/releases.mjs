// releases.json gegen die Dateien, aus denen die Zahlen kommen: Versionen, Template-Zahl, PBIR-Schemas, Doku-Verweise.
//   node test/releases.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const json = f => JSON.parse(read(f));
let n = 0, fails = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${detail}` : ""}`); } };

const rel = json("releases.json");
const comp = id => rel.components.find(c => c.id === id);
const pkg = json("package.json"), plugin = json(".claude-plugin/plugin.json"), build = json("visuals/dist/BUILD.json");
const tpl = json("visuals/dist/templates.json");
const list = Array.isArray(tpl) ? tpl : (tpl.templates ?? Object.values(tpl));

check("release = package.json = dwg = plugin", rel.release === pkg.version && comp("dwg").version === pkg.version && comp("plugin").version === plugin.version && plugin.version === pkg.version,
    `${rel.release} ${pkg.version} ${plugin.version}`);
const bv = build.versions ?? build;
check("ChartKitchen und P&L wie visuals/dist/BUILD.json", comp("chartkitchen").version === bv.chartkitchen && comp("pnl").version === bv.pnl, JSON.stringify(bv));
check("passende .pbiviz in visuals/pbiviz", ["chartKitchenByDatenWG", "pnlByDatenWG"].every((f, i) => fs.existsSync(path.join(ROOT, "visuals", "pbiviz", `${f}.${[bv.chartkitchen, bv.pnl][i]}.pbiviz`))));
const count = v => list.filter(t => t.visual === v).length;
check("Templates wie templates.json", rel.templates.chartkitchen === count("chartkitchen") && rel.templates.pnl === count("pnl") && rel.templates.total === list.length, `${count("chartkitchen")}+${count("pnl")}=${list.length}`);
const schemas = new Set();
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { walk(p); } else if (e.name.endsWith(".json")) { const m = fs.readFileSync(p, "utf8").match(/item\/report\/definition\/(\w+)\/([\d.]+)\/schema\.json/); if (m) { schemas.add(`${m[1]}@${m[2]}`); } } } };
walk(path.join(ROOT, "examples", "DWG GuV.Report", "definition"));
check("PBIR-Schemas wie im Beispielbericht", ["report", "page", "visualContainer"].every(k => schemas.has(`${k}@${rel.pbirSchemas[k]}`)), [...schemas].join(", "));
check("fünf Ebenen der Parität", rel.parity.map(p => p.level).join(",") === "struktur,darstellung,daten,interaktion,dienst");
check("pbir: nicht kommerziell und optional", rel.external.some(e => e.tool === "pbir" && e.commercial === "nein" && e.optional));
const docs = read("README.md") + read("docs/handbuch.md") + read("RELEASES.md");
check("Doku nennt keine älteren Visual-Versionen", (docs.match(/ChartKitchen \d+(?:\.\d+){3} (?:and|und) P&L Statement \d+(?:\.\d+){3}/g) ?? [])
    .every(m => m.includes(`ChartKitchen ${bv.chartkitchen} `) && m.endsWith(` ${bv.pnl}`)));
check("RELEASES.md nennt Release, Visuals und Templates", [rel.release, bv.chartkitchen, bv.pnl, `${list.length} (`].every(s => read("RELEASES.md").includes(s)));
check("CHANGELOG hat einen Abschnitt für das Release", new RegExp(`^## v?${rel.release.replace(/\./g, "\\.")}\\b`, "m").test(read("CHANGELOG.md")));
console.log(`releases: ${n - fails} von ${n} ok`);
process.exit(fails ? 1 : 0);
