// Typen zu native.js (app/lib/native.mjs, in Apps als vendor/dwg-native/native.js + native.d.ts von `dwg app page`).

export const NATIVE_VISUALS: readonly ['table', 'text', 'image', 'placeholder'];
export const STATIC_VISUALS: readonly ['text', 'image', 'placeholder'];
export function isNativeVisual(v: string): boolean;
export function isStaticVisual(v: string): boolean;
export const TABLE_ROLES: { kind: Record<string, 'Grouping' | 'Measure'>; order: string[]; max: Record<string, number> };
export const IMAGE_FITS: readonly ['contain', 'cover'];
export const IMAGE_TYPES: Record<string, string>;

export interface TableColumn {
  /** Ergebnisspalte der Abfrage: 'Tabelle'[Spalte] bzw. [v1] */
  key: string;
  ref: string;
  label: string;
  measure: boolean;
}
export function tableColumns(tile: { bindings?: Record<string, string | string[]>; displayNames?: Record<string, string> }): TableColumn[];
export function valueColumn(n: number): string;
export function bareName(ref: string): string;
export function tableQuery(
  bindings: Record<string, string | string[]> | undefined,
  opts?: {
    filters?: { column: string; values: unknown[]; type?: string }[];
    sortBy?: Record<string, string | { measure: string; desc?: boolean }>;
    showItemsWithNoData?: boolean;
  },
  lit?: (v: never, type?: never) => string
): { query: string };
export function formatValue(v: unknown, fmt?: string, locale?: string): string;

export const COLUMN_FORMAT_RULES: readonly ['dataBars', 'colorScale', 'icons', 'signColor', 'threshold', 'background', 'bold'];
export interface ColumnFormat {
  /** 'Tabelle'[Feld] aus rows oder values */
  field: string;
  rule: (typeof COLUMN_FORMAT_RULES)[number];
  /** Detail, z. B. Schwelle „unter -5 %“ */
  note?: string;
}
export interface ColumnStats {
  min: number;
  max: number;
  absMax: number;
}
export interface ColumnFormatStyle {
  background?: string;
  color?: string;
  fontWeight?: number;
  icon?: string;
  iconColor?: string;
}
export function normRef(r: string): string;
export function columnFormatOf(tile: { columnFormats?: ColumnFormat[] }, col: TableColumn): ColumnFormat | null;
export function columnStats(values: unknown[]): ColumnStats;
export function thresholdOf(note?: string): { op: '<' | '>'; value: number } | null;
export function columnFormatStyle(fmt: ColumnFormat | null, v: unknown, stats?: ColumnStats, c?: { good?: string; bad?: string; neutral?: string; accent?: string }): ColumnFormatStyle;

export interface TextRun {
  text: string;
  bold?: true;
  italic?: true;
}
export interface TextBlock {
  type: 'h1' | 'h2' | 'h3' | 'p' | 'li';
  runs: TextRun[];
}
export function markdownBlocks(md: string | undefined): TextBlock[];
export function inlineRuns(s: string): TextRun[];
export function placeholderLabel(t: { kind?: string; engine?: string }, lang?: 'de' | 'en'): string;
export function extOf(src: string): string;
