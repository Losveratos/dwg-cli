// @visuals: ChartKitchen und P&L Statement byDatenWG außerhalb von Power BI.
//
//   const { query, bindings } = daxQuery("chartkitchen", {
//       category: "'Kalender'[Monat]", actual: "[Umsatz AC]", previousYear: "[Umsatz PY]",
//   }, { sortBy: { "'Kalender'[Monat]": "'Kalender'[MonatNr]" } });
//   const table = (await connector.executeQuery({ query })).table;   // Rayfin-Konnektor
//   await mountVisual(el, { visual: "chartkitchen", table, bindings,
//       objects: { chart: { orientation: "intwaterfall" } }, onSelect: keys => … });

export { mountVisual } from "./mount";
export { daxQuery, daxLiteral, col, filterValue, valueKey, parseIsoDate, isoDate } from "./dax";
export type { DaxColumnType, DaxFilter, DaxOptions, DaxQuery, DaxValue } from "./dax";
export { buildDataView, columnIndex, normalizeRef, bareName } from "./dataview";
export { applyPersist, dropOverridden, rebaseObjects } from "./host";
export { ROLES, VERSIONS } from "./_generated";
// Skalengruppen der Notation (docs/notation.md, 4.2), auch für die CLI (applyNotation)
export { scaleGroup, scaleDir, scaleUnit } from "../../scale/src/groups";
export type { ScaleDir, ScaleInput, ScaleKey, ScaleObjects, ScaleVisual } from "../../scale/src/groups";
// Laufzeit-Skala (docs/notation.md, 4.3): Messung am DOM (K3) und Rechnung für Durchgang 2, für DwgPage (2.5a)
export { readScale, parseScale, tileAxes, SCALE_SELECTOR } from "../../scale/src/measure";
export type { ScaleAxis, ScaleElement, ScaleMeasure, ScaleRoot } from "../../scale/src/measure";
export { solveGroup, checkGroup, scaleObjects, explicitScale, groupTiles, roundUpAmount, symSpan, unpadded, MAX_MEASURES } from "../../scale/src/solve";
export type { ScaleInjection, ScaleMember, ScalePageTile, ScaleProblem, ScaleSolution, SolveOptions } from "../../scale/src/solve";
export type {
    Bindings, MountOptions, QueryTable, SelectionKey, TooltipItem, VisualHandle, VisualKind, VisualObjects,
} from "./types";
