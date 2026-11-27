// Tests für die Scans von CHART_TYPE: Bericht (PBIR) und App-Code.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanReport, kindOfVisualType } from "../lib/scan-report.mjs";
import { scanApp, scanSource, stripComments } from "../lib/scan-app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures", "scan");

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

test("kindOfVisualType: eingebaute Typen und Radar", () => {
    assert.equal(kindOfVisualType("pieChart"), "pie");
    assert.equal(kindOfVisualType("donutChart"), "donut");
    assert.equal(kindOfVisualType("gauge"), "gauge");
    assert.equal(kindOfVisualType("funnel"), "funnel");
    assert.equal(kindOfVisualType("RadarChart1446390249532"), "radar");
    assert.equal(kindOfVisualType("radarChartByVendor"), "radar");
    assert.equal(kindOfVisualType("clusteredColumnChart"), null);
    assert.equal(kindOfVisualType("chartKitchenByDatenWG"), null);
    assert.equal(kindOfVisualType(undefined), null);
});

test("scanReport: Torte und Tacho, keine Säulen, kein ChartKitchen", () => {
    const hits = scanReport(path.join(FIX, "report-pie"));
    assert.deepEqual(hits, [
        { kind: "pie", visualType: "pieChart", page: "Anteile", pageId: "p-anteile", visual: "v-torte",
            file: "definition/pages/p-anteile/visuals/v-torte/visual.json" },
        { kind: "gauge", visualType: "gauge", page: "Kennzahlen", pageId: "p-kennzahlen", visual: "v-tacho",
            file: "definition/pages/p-kennzahlen/visuals/v-tacho/visual.json" },
    ]);
});

test("scanReport: ausgeblendete Seite und Gruppen zählen, Radar aus AppSource", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scan-"));
    const pages = path.join(dir, "definition", "pages");
    const put = (rel, obj) => { const f = path.join(dir, "definition", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); };
    put("report.json", {});
    put("pages/a/page.json", { name: "a", displayName: "Versteckt", visibility: "HiddenInViewMode" });
    put("pages/a/visuals/gruppe/visual.json", { name: "gruppe", visualGroup: { displayName: "Gruppe" } });
    put("pages/a/visuals/kind/visual.json", { name: "kind", parentGroupName: "gruppe", visual: { visualType: "RadarChart1446" } });
    put("pages/a/visuals/ring/visual.json", { name: "ring", visual: { visualType: "donutChart" } });
    put("pages/b/visuals/trichter/visual.json", { name: "trichter", visual: { visualType: "funnel" } });
    const hits = scanReport(dir);
    assert.deepEqual(hits.map(h => [h.page, h.visual, h.kind]), [["Versteckt", "kind", "radar"], ["Versteckt", "ring", "donut"], ["b", "trichter", "funnel"]]);
    fs.rmSync(dir, { recursive: true, force: true });
});

test("scanReport: verständliche Fehler", () => {
    assert.throws(() => scanReport(path.join(FIX, "gibt-es-nicht")), /nicht gefunden/);
    assert.throws(() => scanReport(path.join(FIX, "app-recharts")), /kein PBIR-Bericht/);
});

test("scanApp: Recharts-Seite ein Treffer, Kommentar, src/dwg und eigenes Pie zählen nicht", () => {
    const hits = scanApp(path.join(FIX, "app-recharts"));
    assert.equal(hits.length, 1);
    const h = hits[0];
    assert.equal(h.kind, "pie");
    assert.equal(h.component, "PieChart");
    assert.equal(h.library, "recharts");
    assert.equal(h.file, "src/pages/Anteile.tsx");
    assert.equal(h.line, 5);
    assert.equal(h.text, "<PieChart width={400} height={300}>");
});

test("scanApp: Rayfin-Aufbau und Fehler", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scan-"));
    const src = path.join(dir, "packages", "frontend", "src");
    fs.mkdirSync(path.join(src, "vendor"), { recursive: true });
    fs.mkdirSync(path.join(src, "node_modules", "x"), { recursive: true });
    fs.writeFileSync(path.join(src, "A.tsx"), 'import { Gauge } from "@mui/x-charts";\nexport const A = () => <Gauge value={3} />;\n');
    fs.writeFileSync(path.join(src, "vendor", "B.tsx"), 'import { Gauge } from "@mui/x-charts";\nexport const B = () => <Gauge />;\n');
    fs.writeFileSync(path.join(src, "node_modules", "x", "C.js"), 'import { Gauge } from "@mui/x-charts";\n<Gauge />;\n');
    assert.deepEqual(scanApp(dir).map(h => [h.file, h.kind, h.library, h.line]), [["packages/frontend/src/A.tsx", "gauge", "mui-x-charts", 2]]);
    fs.rmSync(dir, { recursive: true, force: true });
    assert.throws(() => scanApp(path.join(FIX, "report-pie")), /keine App-Quellen/);
    assert.throws(() => scanApp(path.join(FIX, "nein")), /nicht gefunden/);
});

const hitsOf = src => scanSource(src).map(h => `${h.kind}:${h.component}:${h.library}`);

test("Recharts: PieChart mit Pie ein Diagramm, Pie ohne PieChart, Funnel, Radar, RadialBarChart", () => {
    const imp = 'import { PieChart, Pie, Funnel, FunnelChart, RadarChart, Radar, RadialBarChart } from "recharts";\n';
    assert.deepEqual(hitsOf(imp + "<PieChart><Pie /></PieChart>"), ["pie:PieChart:recharts"]);
    assert.deepEqual(hitsOf(imp + "<div><Pie /></div>"), ["pie:Pie:recharts"]);
    assert.deepEqual(hitsOf(imp + "<PieChart/>\n<Pie />"), ["pie:PieChart:recharts", "pie:Pie:recharts"]);
    assert.deepEqual(hitsOf(imp + "<FunnelChart><Funnel /></FunnelChart>"), ["funnel:FunnelChart:recharts"]);
    assert.deepEqual(hitsOf(imp + "<RadarChart><Radar /></RadarChart>"), ["radar:RadarChart:recharts"]);
    assert.deepEqual(hitsOf(imp + "<RadialBarChart />"), ["gauge:RadialBarChart:recharts"]);
    assert.deepEqual(hitsOf(imp + "<PieChart><Pie /></PieChart>\n<PieChart><Pie /></PieChart>").length, 2);
});

test("Recharts: Alias und Namensraum", () => {
    assert.deepEqual(hitsOf('import { PieChart as Torte } from "recharts";\n<Torte />'), ["pie:Torte:recharts"]);
    assert.deepEqual(hitsOf('import * as R from "recharts";\n<R.PieChart><R.Pie /></R.PieChart>'), ["pie:R.PieChart:recharts"]);
});

test("react-chartjs-2 und Chart.js", () => {
    assert.deepEqual(hitsOf('import { Pie, Doughnut, Radar, PolarArea, Bar } from "react-chartjs-2";\n<Pie /><Doughnut /><Radar /><PolarArea /><Bar />'),
        ["pie:Pie:react-chartjs-2", "donut:Doughnut:react-chartjs-2", "radar:Radar:react-chartjs-2", "pie:PolarArea:react-chartjs-2"]);
    assert.deepEqual(hitsOf('import Chart from "chart.js/auto";\nnew Chart(c, { type: \'doughnut\' });\nnew Chart(c, { type: "bar" });'),
        ["donut:type: 'doughnut':chart.js"]);
    assert.deepEqual(hitsOf('import { Chart } from "chart.js";\nconst o = { type: "polarArea" };'), ["pie:type: 'polarArea':chart.js"]);
});

test("ECharts: type-Werte nur mit Import", () => {
    const code = 'import * as echarts from "echarts";\nconst o = { series: [{ type: "gauge" }, { type: \'funnel\' }, { type: "pie" }, { type: "radar" }, { type: "line" }] };';
    assert.deepEqual(hitsOf(code), ["gauge:type: 'gauge':echarts", "funnel:type: 'funnel':echarts", "pie:type: 'pie':echarts", "radar:type: 'radar':echarts"]);
    assert.deepEqual(hitsOf('const o = { type: "pie" };'), []);
    assert.deepEqual(hitsOf('import { x } from "lodash";\nconst o = { type: "pie" };'), []);
});

test("nivo und MUI X", () => {
    assert.deepEqual(hitsOf('import { ResponsivePie } from "@nivo/pie";\nimport { ResponsiveRadar } from "@nivo/radar";\nimport { ResponsiveFunnel } from "@nivo/funnel";\n<ResponsivePie /><ResponsiveRadar /><ResponsiveFunnel />'),
        ["pie:ResponsivePie:nivo", "radar:ResponsiveRadar:nivo", "funnel:ResponsiveFunnel:nivo"]);
    assert.deepEqual(hitsOf('import { Pie } from "@nivo/pie";\n<Pie />'), ["pie:Pie:nivo"]);
    assert.deepEqual(hitsOf('import { PieChart, Gauge } from "@mui/x-charts";\n<PieChart /><Gauge />'), ["pie:PieChart:mui-x-charts", "gauge:Gauge:mui-x-charts"]);
    assert.deepEqual(hitsOf('import { Gauge } from "@mui/x-charts/Gauge";\n<Gauge />'), ["gauge:Gauge:mui-x-charts"]);
});

test("ohne Chart-Import kein Treffer, auch nicht bei anderer Bibliothek", () => {
    assert.deepEqual(hitsOf('import { Pie } from "./Pie";\n<Pie />'), []);
    assert.deepEqual(hitsOf('import { Pie } from "@mui/material";\n<Pie />'), []);
    assert.deepEqual(hitsOf('import { PieChart } from "recharts";\n<Pie />'), []);
});

test("Kommentare: Zeilen, Blöcke, JSX-Kommentare; Strings und Zeilennummern bleiben", () => {
    const code = 'import { PieChart } from "recharts";\n// <PieChart />\n/* <PieChart />\n<PieChart /> */\nconst s = "// kein Kommentar";\n{/* <PieChart /> */}\n<PieChart />\n';
    const hits = scanSource(code);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].line, 7);
    assert.equal(stripComments(code).split("\n").length, code.split("\n").length);
    assert.ok(stripComments(code).includes('"// kein Kommentar'));
});

test("Text der Zeile ist getrimmt und gekürzt", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scan-"));
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "L.tsx"), `import { PieChart } from "recharts";\n    <PieChart title="${"x".repeat(300)}" />\n`);
    const [h] = scanApp(dir);
    assert.ok(h.text.startsWith("<PieChart"));
    assert.equal(h.text.length, 160);
    fs.rmSync(dir, { recursive: true, force: true });
});

console.log(`scan: ${n} Tests ok`);
