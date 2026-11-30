// Test-Regel mit scope app: ein Fehler je Fund aus dem App-Scan.
export default {
    code: "DEMO_APP",
    level: "error",
    summary: "Test-Regel: App",
    scope: "app",
    check(ctx) { return ctx.app.charts.map(c => ({ text: `App ${c.file}:${c.line}: ${c.kind}.` })); },
};
