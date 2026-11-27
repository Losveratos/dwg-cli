// Test-Regel für rules/test/engine.mjs: objects.chart.demoFlag = true ist eine Warnung mit Patch (replace auf false),
// objects.chart.demoNote ein Hinweis ohne Patch (level je Befund). Prüft auch ctx.ptr und ctx.notation.
export default {
    code: "DEMO_FLAG",
    level: "warn",
    rule: "an IBCS XY angelehnt (nur Test)",
    summary: "Test-Regel: demoFlag",
    scope: "spec",
    check(ctx) {
        const out = [];
        ctx.spec.pages.forEach((page, pi) => page.tiles.forEach((t, ti) => {
            const chart = t.objects?.chart ?? {};
            if (chart.demoFlag === true) {
                out.push({ page: page.name, tile: t.id, text: `Kachel ${t.id} hat demoFlag.`, hint: "demoFlag auf false setzen.",
                    patch: [{ op: "replace", path: ctx.ptr.tile(pi, ti, "objects", "chart", "demoFlag"), value: false }] });
            }
            if (chart.demoNote != null) {
                out.push({ level: "info", page: page.name, tile: t.id, text: `Kachel ${t.id} hat demoNote ${ctx.notation(pi).entity ?? "ohne Einheit"}.` });
            }
        }));
        return out;
    },
};
