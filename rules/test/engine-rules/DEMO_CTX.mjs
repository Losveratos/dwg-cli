// Test-Regel: beschreibt ctx in einem Hinweis, wenn demo.ctxProbe gesetzt ist.
export default {
    code: "DEMO_CTX",
    level: "info",
    summary: "Test-Regel: ctx",
    scope: "spec",
    check(ctx) {
        if (!ctx.spec.demo?.ctxProbe) { return []; }
        const t = k => `${k}:${ctx[k] === null ? "null" : Array.isArray(ctx[k]) ? "array" : typeof ctx[k]}`;
        return [{ text: ["spec", "applied", "notation", "model", "catalog", "ROLES", "report", "app", "data", "ptr"].map(t).join(" ") +
            ` applied.spec:${typeof ctx.applied.spec} applied.tiles:${Array.isArray(ctx.applied.tiles)} data=${ctx.data} ptr=${ctx.ptr.tile(0, 1, "a/b", "c~d")}` }];
    },
};
