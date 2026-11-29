// Tests für die Scans von CHART_TYPE: Bericht (PBIR) und App-Code.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanReport, kindOfVisualType } from "../lib/scan-report.mjs";
import { scanApp, scanSource, stripComments, tokenize } from "../lib/scan-app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures", "scan");

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };
/** Temp-Ordner anlegen, fn(dir) ausführen und ihn auch bei Fehlschlag wieder löschen */
const withTmp = fn => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scan-"));
    try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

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

test("scanReport: ausgeblendete Seite und Gruppen zählen, Radar aus AppSource", () => withTmp(dir => {
    const put = (rel, obj) => { const f = path.join(dir, "definition", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); };
    put("report.json", {});
    put("pages/a/page.json", { name: "a", displayName: "Versteckt", visibility: "HiddenInViewMode" });
    put("pages/a/visuals/gruppe/visual.json", { name: "gruppe", visualGroup: { displayName: "Gruppe" } });
    put("pages/a/visuals/kind/visual.json", { name: "kind", parentGroupName: "gruppe", visual: { visualType: "RadarChart1446" } });
    put("pages/a/visuals/ring/visual.json", { name: "ring", visual: { visualType: "donutChart" } });
    put("pages/b/visuals/trichter/visual.json", { name: "trichter", visual: { visualType: "funnel" } });
    const hits = scanReport(dir);
    assert.deepEqual(hits.map(h => [h.page, h.visual, h.kind]), [["Versteckt", "kind", "radar"], ["Versteckt", "ring", "donut"], ["b", "trichter", "funnel"]]);
}));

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

test("scanApp: Rayfin-Aufbau und Fehler", () => withTmp(dir => {
    const src = path.join(dir, "packages", "frontend", "src");
    fs.mkdirSync(path.join(src, "vendor"), { recursive: true });
    fs.mkdirSync(path.join(src, "node_modules", "x"), { recursive: true });
    fs.writeFileSync(path.join(src, "A.tsx"), 'import { Gauge } from "@mui/x-charts";\nexport const A = () => <Gauge value={3} />;\n');
    fs.writeFileSync(path.join(src, "vendor", "B.tsx"), 'import { Gauge } from "@mui/x-charts";\nexport const B = () => <Gauge />;\n');
    fs.writeFileSync(path.join(src, "node_modules", "x", "C.js"), 'import { Gauge } from "@mui/x-charts";\n<Gauge />;\n');
    assert.deepEqual(scanApp(dir).map(h => [h.file, h.kind, h.library, h.line]), [["packages/frontend/src/A.tsx", "gauge", "mui-x-charts", 2]]);
}));

test("scanApp: Fehler", () => {
    assert.throws(() => scanApp(path.join(FIX, "report-pie")), /keine App-Quellen/);
    assert.throws(() => scanApp(path.join(FIX, "nein")), /nicht gefunden/);
});

const hitsOf = src => scanSource(src).map(h => `${h.kind}:${h.component}:${h.library}`);

test("Recharts: PieChart mit Pie ein Diagramm, Pie ohne PieChart, Funnel, Radar, RadialBarChart", () => {
    const imp = 'import { PieChart, Pie, Funnel, FunnelChart, RadarChart, Radar, RadialBarChart } from "recharts";\n';
    assert.deepEqual(hitsOf(imp + "<PieChart><Pie /></PieChart>"), ["pie:PieChart:recharts"]);
    assert.deepEqual(hitsOf(imp + "<div><Pie /></div>"), ["pie:Pie:recharts"]);
    assert.deepEqual(hitsOf(imp + "<PieChart/>\n<Pie />"), ["pie:PieChart:recharts"]);   // Elternelement in der Datei genutzt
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

test("Text der Zeile ist getrimmt und gekürzt", () => withTmp(dir => {
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "L.tsx"), `import { PieChart } from "recharts";\n    <PieChart title="${"x".repeat(300)}" />\n`);
    const [h] = scanApp(dir);
    assert.ok(h.text.startsWith("<PieChart"));
    assert.equal(h.text.length, 160);
}));

const lineHits = src => scanSource(src).map(h => `${h.component}@${h.line}`);
const RC = 'import { PieChart, Bar } from "recharts";\n';

test("F1: Kommentare nach /> und JSX-Kommentare danach", () => {
    assert.deepEqual(lineHits(RC + "<Bar dataKey={k} /> // vorher <PieChart />"), []);
    assert.deepEqual(lineHits(RC + "<Bar dataKey={k} /> {/* <PieChart /> */}"), []);
    assert.deepEqual(lineHits(RC + "<Bar dataKey={k} /> {/* alt:\n<PieChart />\n*/}"), []);
    assert.deepEqual(lineHits(RC + "<Bar a={1} />\n<PieChart />"), ["PieChart@3"]);
    assert.deepEqual(lineHits(RC + "const s = (a + b) / 2; // <PieChart/> /\n"), []);
});

test("F2: Re-Exporte, require als Namensraum, Nutzung außerhalb von JSX", () => {
    assert.deepEqual(lineHits('export { PieChart, Pie } from "recharts";'), ["PieChart@1"]);
    assert.deepEqual(lineHits('export {\n  Bar,\n  PieChart as Torte,\n} from "recharts";'), ["PieChart@3"]);
    assert.deepEqual(lineHits('export * from "recharts";'), ['export * from "recharts"@1']);
    assert.deepEqual(lineHits('export type { PieChart } from "recharts";'), []);
    assert.deepEqual(lineHits('const R = require("recharts");\n<R.PieChart/>'), ["R.PieChart@2"]);
    assert.deepEqual(lineHits('const { PieChart: T } = require("recharts");\n<T/>'), ["T@2"]);
    assert.deepEqual(lineHits('const { PieChart } = await import("recharts");\n<PieChart/>'), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + "const C = PieChart;\n<C/>"), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + "React.createElement(PieChart, {});"), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + "const M = { pie: PieChart, bar: Bar };"), ["PieChart@2"]);
    assert.deepEqual(lineHits('import * as R from "recharts";\nconst { PieChart } = R;\n<PieChart/>'), ["PieChart@3"]);
    assert.deepEqual(lineHits('const PieChart = lazy(() => import("recharts").then(m => ({ default: m.PieChart })));\n<PieChart/>'), ["PieChart@1", "PieChart@2"]);
    // JSX und Nutzung derselben Stelle zählen nicht doppelt
    assert.deepEqual(lineHits(RC + "<PieChart />"), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + "const x = 1;"), []);
});

test("F3: <Chart type=...> in react-chartjs-2 und react-apexcharts", () => {
    assert.deepEqual(hitsOf('import { Chart } from "react-chartjs-2";\n<Chart type="pie" data={d} />'), ['pie:<Chart type="pie">:chart.js']);
    assert.deepEqual(hitsOf('import { Chart } from "react-chartjs-2";\n<Chart type={"doughnut"} data={d} />'), ['donut:<Chart type="doughnut">:chart.js']);
    assert.deepEqual(hitsOf('import { Chart } from "react-chartjs-2";\n<Chart type="bar" data={d} />'), []);
    assert.deepEqual(hitsOf('import { Chart } from "react-chartjs-2";\n<Chart data={d.map(x => x > 1)} type="radar" />'), ['radar:<Chart type="radar">:chart.js']);
    assert.deepEqual(hitsOf('import Chart from "react-apexcharts";\n<Chart type="radialBar" />'), ['gauge:<Chart type="radialBar">:apexcharts']);
    assert.deepEqual(hitsOf('import Chart from "react-apexcharts";\nconst o = { chart: { type: "donut" } };'), ["donut:type: 'donut':apexcharts"]);
});

test("S1: verschachtelte Templates und // nach Doppelpunkt", () => {
    assert.deepEqual(lineHits(RC + 'const u = `a ${b ? `x//y` : ""} z`; const v = <PieChart/>;'), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + 'const u = `a ${b ? `x` : ""} // z`;\n// <PieChart/>\nconst w = 1;'), []);
    assert.deepEqual(lineHits(RC + "const u = `${ {a: 1}.a } ${ f(`${g}`) }`;\n<PieChart/>"), ["PieChart@3"]);
    assert.deepEqual(lineHits(RC + "<p>Quelle: https://x.de</p> <PieChart/>"), ["PieChart@2"]);
    assert.deepEqual(lineHits(RC + "<p>\n  Quelle: https://x.de\n</p>\n<PieChart/>"), ["PieChart@5"]);
    assert.deepEqual(lineHits(RC + "switch (k) { case 1: // <PieChart/>\n}"), []);
});

test("S2: import type, Generics, Vergleiche und Strings", () => {
    assert.deepEqual(lineHits('import type { Radar } from "react-chartjs-2";\nconst r: Array<Radar> = [];'), []);
    assert.deepEqual(lineHits('import { type Pie, Doughnut } from "react-chartjs-2";\n<Pie /><Doughnut />'), ["Doughnut@2"]);
    assert.deepEqual(lineHits('import { Pie } from "react-chartjs-2";\nconst r = useRef<Pie>(null);'), []);
    assert.deepEqual(lineHits('import { Radar } from "react-chartjs-2";\nif (a <Radar) {}'), []);
    assert.deepEqual(lineHits(RC + 'const t = "Statt <PieChart> lieber Balken";'), []);
    assert.deepEqual(lineHits(RC + "<p>Don't</p> {/* \n<PieChart />\n*/}"), []);
    assert.deepEqual(lineHits('import { ResponsivePie } from "@nivo/pie";\n<ResponsivePie<Datum> data={d} />'), ["ResponsivePie@2"]);
});

test("S3 und S4: weitere Bibliotheken", () => {
    assert.deepEqual(hitsOf('import { FunnelChart } from "@mui/x-charts-pro/FunnelChart";\nimport { PieChartPro } from "@mui/x-charts-pro";\n<FunnelChart/><PieChartPro/>'),
        ["funnel:FunnelChart:mui-x-charts", "pie:PieChartPro:mui-x-charts"]);
    assert.deepEqual(hitsOf('import { RadarChart, GaugeContainer } from "@mui/x-charts";\n<RadarChart/><GaugeContainer/>'), ["radar:RadarChart:mui-x-charts", "gauge:GaugeContainer:mui-x-charts"]);
    assert.deepEqual(hitsOf('import { VictoryPie } from "victory";\n<VictoryPie/>'), ["pie:VictoryPie:victory"]);
    assert.deepEqual(hitsOf('import { DonutChart } from "@tremor/react";\n<DonutChart/>'), ["donut:DonutChart:tremor"]);
    assert.deepEqual(hitsOf('import { ResponsiveRadialBar } from "@nivo/radial-bar";\n<ResponsiveRadialBar/>'), ["gauge:ResponsiveRadialBar:nivo"]);
});

test("S5: kaputte oder ungewöhnliche Berichtsdateien", () => withTmp(dir => {
    const put = (rel, v) => { const f = path.join(dir, "definition", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
    put("report.json", {});
    put("pages/pages.json", { pageOrder: "a" });
    put("pages/a/page.json", { displayName: 5 });
    put("pages/a/visuals/x/visual.json", { name: 7, visual: { visualType: "pieChart" } });
    const [h] = scanReport(dir);
    assert.equal(h.page, "a");
    assert.equal(h.visual, "x");
    put("pages/a/visuals/x/visual.json", "null");
    assert.throws(() => scanReport(dir), /visual\.json enthält kein JSON-Objekt/);
    put("pages/a/visuals/x/visual.json", "{ kaputt");
    assert.throws(() => scanReport(dir), /visual\.json ist kein gültiges JSON/);
    put("pages/a/visuals/x/visual.json", "﻿" + JSON.stringify({ visual: { visualType: "gauge" } }));
    assert.equal(scanReport(dir).length, 1);
    fs.rmSync(path.join(dir, "definition", "pages"), { recursive: true });
    assert.throws(() => scanReport(dir), /report\.json oder definition\/pages\/ fehlt/);
}));

test("S6: Dateien ohne Chart-Bibliothek werden früh verlassen, große Dateien übersprungen", () => withTmp(dir => {
    assert.deepEqual(scanSource("const a = '<PieChart/>';".repeat(1000)), []);
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "Gross.tsx"), 'import { PieChart } from "recharts";\n<PieChart/>\n' + "// x\n".repeat(250000));
    fs.writeFileSync(path.join(dir, "src", "Klein.tsx"), 'import { PieChart } from "recharts";\n<PieChart/>\n');
    assert.deepEqual(scanApp(dir).map(h => h.file), ["src/Klein.tsx"]);
}));

test("tokenize: Länge und Zeilen bleiben, Strings werden nur in der zweiten Fassung geleert", () => {
    const src = 'a("<PieChart>") // x\n/* y\nz */ b(`t ${u} v`)';
    const { a, b } = tokenize(src);
    assert.equal(a.length, src.length);
    assert.equal(b.length, src.length);
    assert.equal(a.split("\n").length, 3);
    assert.ok(a.includes("<PieChart>") && !b.includes("<PieChart>") && !a.includes("// x"));
    assert.ok(b.includes("${u}"));
});

console.log(`scan: ${n} Tests ok`);
