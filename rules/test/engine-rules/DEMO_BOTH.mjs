// Test-Regel mit scope als Liste: ein Hinweis, der nennt, welche Scans ctx mitbringt.
export default {
    code: "DEMO_BOTH",
    level: "info",
    summary: "Test-Regel: Bericht und App",
    scope: ["report", "app"],
    check(ctx) { return [{ text: `report:${ctx.report ? ctx.report.charts.length : "null"} app:${ctx.app ? ctx.app.charts.length : "null"}` }]; },
};
