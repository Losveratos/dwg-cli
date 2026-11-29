// Test-Regel: Patches mit add, remove und move. demoBad wird entfernt (Fehler), demoCost ergänzt measure.good (add),
// title.old wandert nach title.message (move), solange message fehlt.
export default {
    code: "DEMO_EDIT",
    level: "error",
    rule: null,
    summary: "Test-Regel: add, remove, move",
    check(ctx) {
        const out = [];
        ctx.spec.pages.forEach((page, pi) => page.tiles.forEach((t, ti) => {
            const o = t.objects ?? {};
            if (o.chart && "demoBad" in o.chart) {
                out.push({ page: page.name, tile: t.id, text: `Kachel ${t.id}: demoBad gesetzt.`, patch: [{ op: "remove", path: ctx.ptr.tile(pi, ti, "objects", "chart", "demoBad") }] });
            }
            if (o.chart?.demoCost && t.measure?.good == null) {
                out.push({ level: "info", page: page.name, tile: t.id, text: `Kachel ${t.id}: Kosten ohne good.`,
                    patch: t.measure ? [{ op: "add", path: ctx.ptr.tile(pi, ti, "measure", "good"), value: "down" }]
                        : [{ op: "add", path: ctx.ptr.tile(pi, ti, "measure"), value: { good: "down" } }] });
            }
            if (o["title/x"]?.old != null) {
                out.push({ level: "warn", page: page.name, tile: t.id, text: `Kachel ${t.id}: alter Titel.`,
                    patch: o["title/x"].message == null
                        ? [{ op: "move", from: ctx.ptr.tile(pi, ti, "objects", "title/x", "old"), path: ctx.ptr.tile(pi, ti, "objects", "title/x", "message") }]
                        : null });
            }
        }));
        return out;
    },
};
