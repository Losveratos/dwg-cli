// Notationsquelle der CLI (docs/notation.md, 2.1 und 2.2): notation/notation.json und der Spec-Block `notation`.
// Gerüst für Phase 2: isNotationSpec gilt schon, loadNotation und resolveNotation füllt Paket 2.1 aus.

/** Die Notation wirkt nur mit specVersion 2 oder einem notation-Block (Entscheidung 1) */
export function isNotationSpec(spec) {
    return Boolean(spec && typeof spec === "object" &&
        (spec.specVersion === 2 || (spec.notation != null && typeof spec.notation === "object" && !Array.isArray(spec.notation))));
}
