// Test-Regel: wirft, wenn demo.boom gesetzt ist, und liefert bei demo.junk einen ungültigen Befund.
export default {
    code: "DEMO_THROW",
    rule: "nur Test",
    summary: "Test-Regel: wirft",
    scope: "spec",
    check(ctx) {
        if (ctx.spec.demo?.boom) { throw new Error("absichtlich"); }
        if (ctx.spec.demo?.junk) { return [{ level: "laut", text: "x" }]; }
        return [];
    },
};
