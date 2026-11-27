// applyNotation: eine Funktion für App und PBIR (docs/notation.md, 2.5). Gerüst für Phase 2, Paket 2.1 füllt aus.
import { isNotationSpec } from "./source.mjs";

/** @returns {{ spec: object, findings: object[], tiles: object[] }} rein, idempotent */
export function applyNotation(spec, catalog, model) {
    if (!isNotationSpec(spec)) { return { spec, findings: [], tiles: [] }; }
    return { spec, findings: [], tiles: [] };
}
