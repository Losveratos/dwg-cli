// Test-Regel mit scope report: ein Fehler je Diagramm aus dem Scan.
export default {
    code: "DEMO_REPORT",
    level: "error",
    summary: "Test-Regel: Bericht",
    scope: "report",
    check(ctx) { return ctx.report.charts.map(c => ({ page: c.page, tile: c.visual, text: `Bericht: ${c.kind} in ${c.visual}.` })); },
};
