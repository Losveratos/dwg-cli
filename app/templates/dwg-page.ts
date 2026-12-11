// dwg: Typen und reine Hilfsfunktionen für Seiten aus einer App-Spec.
// Von `dwg app page` geschrieben, wird bei jedem Lauf ersetzt.

import {
  col,
  filterValue,
  isoDate,
  valueKey,
  type Bindings,
  type DaxColumnType,
  type DaxFilter,
  type DaxValue,
  type SelectionKey,
  type VisualKind,
  type VisualObjects,
} from '../vendor/dwg-visuals/dwg-visuals.js';
import { transfer, zones as gridZones, type Chrome, type Zones } from '../vendor/dwg-pixelgrid/pixelgrid.js';

/** Kacheln ohne Custom Visual (DwgNative.tsx): Tabelle mit Abfrage, Text, Bild und Platzhalter ohne */
export type DwgNativeKind = 'table' | 'text' | 'image' | 'placeholder';
export const NATIVE_KINDS: readonly DwgNativeKind[] = ['table', 'text', 'image', 'placeholder'];
export const isNativeKind = (v: string): v is DwgNativeKind => (NATIVE_KINDS as readonly string[]).includes(v);

export interface DwgTileSpec {
  id: string;
  visual: VisualKind | DwgNativeKind;
  /** Text-Kachel: Markdown light (#, ##, ###, - Aufzählung, **fett**, *kursiv*); Platzhalter: Notiz */
  text?: string;
  /** Text-Kachel: Feld, das MockupKitchen an den Text gebunden hat (App und Bericht zeigen es nicht) */
  field?: string;
  /** Bild-Kachel: Data-URL (von `dwg app page` aus der Datei der Spec), Alternativtext, Einpassung */
  src?: string;
  alt?: string;
  fit?: 'contain' | 'cover';
  /** Platzhalter: Art und Engine aus MockupKitchen (gantt, deneb, card … / native, custom, deneb), Rollen als Felder */
  kind?: string;
  engine?: string;
  roles?: Record<string, string[]>;
  /** x, y, Breite, Höhe in Seitenpixeln (wie in Power BI) */
  rect: [number, number, number, number];
  title?: string;
  subtitle?: string;
  bindings: Bindings;
  /** feste Filter nur dieser Kachel (wie Visual-Filter in Power BI), zusätzlich zu den Seitenfiltern */
  filters?: DaxFilter[];
  objects?: VisualObjects;
  /** Sortierspalte je gruppierender Spalte oder `{ measure, desc }` (ORDER BY über ein Measure) */
  sortBy?: Record<string, string | { measure: string; desc?: boolean }>;
  showItemsWithNoData?: boolean;
  displayNames?: Record<string, string>;
  /** Formatstring je Ergebnisspalte, z. B. { "[actual]": "0.0 %" } (nur App; Power BI nimmt den Formatstring des Measures) */
  formats?: Record<string, string>;
  /** Bedingte Formatierung je Spalte (nur visual table, MockupKitchen analysis.columnFormats): Feld, Regel, Detail */
  columnFormats?: { field: string; rule: string; note?: string }[];
  /** Live-Optionen (nur App): einklappbares Panel neben dem Visual, jede Wahl setzt Formatbereich-Objekte ohne neue Abfrage */
  options?: DwgTileOption[];
  /**
   * Skalengruppe der Notation (`dwg app page` mit specVersion 2 oder notation-Block, docs/notation.md 4.2):
   * Kacheln einer Seite mit gleichem `group` sollen denselben Maßstab zeigen; null = keine Gruppe. Nur App.
   */
  scale?: { group: string | null; unit: string | null; dir: 'v' | 'h' | null };
  /** Visual-Wechsel (MockupKitchen ab 0.8.1): Name der gezeigten Fassung im Schalter der Kachel */
  switchLabel?: string;
  /** Platz der Kachel selbst im Schalter (MockupKitchen switchIndex, Standard 0); sie ist beim Laden gewählt */
  switchIndex?: number;
  /** weitere Fassungen derselben Kachel am selben Platz (eigene Abfrage beim Wechsel) */
  alternatives?: DwgTileAlternative[];
  /** Drill-through: Rechtsklick auf einen Datenpunkt öffnet diese Seite (pageId), gefiltert auf ihre drillthrough-Felder */
  link?: { page: string };
}

/** Kachel mit Custom Visual (ChartKitchen, P&L): geht an DwgVisual */
export type DwgCustomTileSpec = DwgTileSpec & { visual: VisualKind };

/** Eine weitere Fassung einer Kachel: anderes Visual bzw. andere Rollen, gleiche Lage und id */
export interface DwgTileAlternative {
  label: string;
  visual: VisualKind | 'table';
  title?: string;
  subtitle?: string;
  bindings: Bindings;
  filters?: DaxFilter[];
  objects?: VisualObjects;
  sortBy?: DwgTileSpec['sortBy'];
  showItemsWithNoData?: boolean;
  displayNames?: Record<string, string>;
  formats?: Record<string, string>;
  columnFormats?: DwgTileSpec['columnFormats'];
}

/** Eine Live-Option: Knöpfe, jede Wahl überschreibt Teile von `objects` (Reihenfolge der Optionen = Reihenfolge des Mischens) */
export interface DwgTileOption {
  id: string;
  label: string;
  choices: { label: string; set: VisualObjects }[];
}

export interface DwgPageSpec {
  name: string;
  width: number;
  height: number;
  /** Kennung in der Navigation und im Link (#id); sonst Template-Kennung bzw. Name */
  id?: string;
  /** Template-Kennung, z. B. „C03“; steht in Navigation und Seitentitel vor dem Namen */
  template?: string;
  /** Gruppe in der Navigation oben, z. B. „ChartKitchen · Zeitverlauf“ */
  group?: string;
  /** Erklärtext über den Kacheln: welche Frage die Seite beantwortet */
  description?: string;
  /** Ansichten (MockupKitchen ab 0.8.0): Seiten mit gleicher viewGroup sind eine Seite mit Umschalter; die erste ist die Hauptseite */
  viewGroup?: string;
  /** Name der Ansicht im Umschalter, z. B. „Tabelle“ */
  viewLabel?: string;
  /** false: nicht in der Tab-Leiste, nur im Menü */
  tab?: boolean;
  /**
   * Drill-through-Seite: erreichbar über `link` einer Kachel, gefiltert auf die Werte dieser Spalten (`'Tabelle'[Spalte]`),
   * nicht in Menü und Tab-Leiste. keepFilters false: Slicer der App gelten dort nicht (Standard: sie gelten).
   */
  drillthrough?: { fields: string[]; keepFilters?: false };
  background?: string;
  filters?: DaxFilter[];
  /**
   * Datentyp je Spalte der Seite aus dem TMDL (`dwg app page --model`), Schlüssel `'Tabelle'[Spalte]`. Abfrage-
   * ergebnisse tragen keine Typen; ohne Eintrag gilt ISO-Text als Datum.
   */
  columnTypes?: Record<string, DaxColumnType>;
  /** Rahmen-Zonen in Seitenpixeln (Pixelraster wie MockupKitchen, vom Generator gerechnet) */
  zones?: DwgZones;
  tiles: DwgTileSpec[];
}

export interface DwgBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kopf (Seitentitel, Erklärtext), Chip-Zeile der gespeicherten Filter, Filter-Panel links, Fußleiste bzw. Tab-Leiste, Inhalt */
export interface DwgZones {
  header: DwgBox;
  chips?: DwgBox;
  filter?: DwgBox;
  footer: DwgBox;
  content: DwgBox;
}

/**
 * fullhd/hd: Seite in 1920 bzw. 1280 px aufbauen und als Ganzes skalieren; responsive: nur Kacheln skalieren;
 * phone: Hochformat 1080 px breit (logisch 400, Faktor 2,7), auf die Gerätebreite skaliert, senkrecht scrollbar
 */
export type DwgResolution = 'fullhd' | 'hd' | 'responsive' | 'phone';
/** Navigation: Seitenmenü oben (menu) oder Tab-Leiste unten (tabs) */
export type DwgNavigation = 'menu' | 'tabs';

/** Gespeicherter Filter (Chip-Zeile): setzt die Slicer bzw. feste Filter auf seine Werte, erneuter Klick hebt ihn auf */
export interface DwgSavedFilter {
  name: string;
  filters: DaxFilter[];
}

/** Slicer im Filter-Panel; gilt für alle Seiten der App. */
export interface DwgSlicerSpec {
  /** Spalte mit Tabelle: `'Kalender'[Jahr]` */
  column: string;
  label: string;
  /** Startauswahl; leer oder fehlt = alle Werte */
  default?: DaxValue[];
  /** Mehrfachauswahl (Standard: Einfachauswahl) */
  multi?: boolean;
  /** Sortierspalte der Werteliste, z. B. Monatsname nach Monatsnummer */
  sortBy?: string;
  /** leere Werte („(leer)“) in der Liste zeigen; Standard: ausgeblendet */
  showEmpty?: boolean;
}

/**
 * Zonentöne der Shell (App-Spec `design`, MockupKitchen-Oberflächen-Stil), von `dwg app` fertig aufgelöst
 * (app/lib/design.mjs resolveDesign). Fehlt, gelten die festen Shell-Farben.
 */
/** Fläche mit Bedienelementen (Kopfband, Navigation): Grund, Schrift und die Töne der Elemente darauf */
export interface DwgZoneTones {
  bg: string;
  ink: string;
  dark: boolean;
  muted: string;
  line: string;
  /** Feld (Suche, Umschalter) */
  field: string;
  /** aktive Auswahl auf dunklem Grund; null: Akzent wie in der Shell */
  activeBg: string | null;
  activeInk: string | null;
  accent: string | null;
}

export interface DwgDesign {
  surface: string | null;
  /** Seitengrund, null: Shell-Grund */
  page: string | null;
  tile: { bg: string; line: string; style: 'border' | 'shadow' | 'flat'; radius: number | null; shadow: string };
  header: DwgZoneTones & { rule: 'line' | 'shadow' | 'none' };
  filter: { bg: string; ink: string; line: string; slicerBg: string; slicerLine: string; slicerInk: string };
  nav: DwgZoneTones;
  footer: { bg: string; ink: string; line: string; navInk: string };
  line: string;
}

/**
 * Farben aus der App-Spec (MockupKitchen „Akzent“, „Abweichungsfarben“, „Palette nativer Visuals“, „Schrift der Kacheln“),
 * von `dwg app` aufgelöst (app/lib/design.mjs resolveColors). Jede fehlt, wenn die Spec sie nicht setzt.
 */
export interface DwgColors {
  /** Akzent: base für Linien und Marken, strong für Text in aktiven Zuständen, soft als Grund (Tabellenkopf) */
  accent: { base: string; strong: string; soft: string } | null;
  /** gut und schlecht für ChartKitchen und P&L, wenn die Kachel keine eigenen setzt */
  variance: { good: string; bad: string; palette: string } | null;
  /** Datenfarben (Theme des Berichts); in der App als CSS-Variablen --dwg-data-1 … */
  dataColors: string[] | null;
  /** Schrift in Text-, Tabellen- und Platzhalter-Kacheln */
  tileInk: string | null;
}

/** Ganze App aus einer Spec: Slicer, Seiten in Navigationsreihenfolge. */
export interface DwgAppSpec {
  name: string;
  about?: string;
  /** Sprache der Bedienelemente (Standard: de); en schaltet auch die Visuals auf en-US */
  lang?: DwgLang;
  /** Gebietsschema der Visuals (Zahlen, Monatsnamen, Texte der Visuals); Standard aus lang: de-DE bzw. en-US */
  locale?: string;
  /** Fußtext, z. B. Datenhinweis und Markenhinweis */
  footer?: string;
  /** Auflösungsmodus beim Start (in der Shell umschaltbar) */
  resolution: DwgResolution;
  /** Titelblöcke und Bedienleisten der Visuals zeigen (Standard: aus, Seitentitel steht darüber) */
  visualHeaders: boolean;
  /** Chrome-Zonen für das Pixelraster (layout/pixelgrid.mjs); damit rechnet die Shell andere Auflösungen exakt */
  chrome?: Chrome;
  /** Basisbreite des Pixelrasters (Handy 400, sonst 1280) */
  gridBase?: number;
  /** Navigation (Standard: menu, im Handy-Format tabs) */
  navigation?: DwgNavigation;
  /** gespeicherte Filter als Chip-Zeile unter dem Seitenkopf */
  savedFilters?: DwgSavedFilter[];
  /** false: keine Chip-Zeile (MockupKitchen ab 0.13), gespeicherte Filter im Filter-Panel bzw. Burger-Menü */
  chipRow?: false;
  /** Querfilter per Klick in ein Visual (Standard: an) */
  crossFilter?: boolean;
  /** Zonentöne (Kopfband, Filterbereich, Navigation, Fuß, Kacheln); nur im hellen Modus */
  design?: DwgDesign;
  /** Akzent, Abweichungs- und Datenfarben, Schrift der Kacheln (App-Spec design.accent, Paletten, colors.tileInk) */
  colors?: DwgColors;
  slicers: DwgSlicerSpec[];
  /** Datentyp je Slicer-Spalte aus dem TMDL (`--model`), wie `DwgPageSpec.columnTypes` */
  columnTypes?: Record<string, DaxColumnType>;
  pages: DwgPageSpec[];
}

export interface DwgSelection {
  tile: string;
  keys: SelectionKey[];
}

/** Auswahl je Slicer, Schlüssel ist `slicer.column`; leere Liste = alle */
export type DwgSlicerState = Record<string, DaxValue[]>;

/** `Kalender[Monat]` → ['Kalender', 'Monat']; Measure-Spalten (`[actual]`) → null */
function splitColumn(name: string): [string, string] | null {
  const m = /^(.+)\[(.+)\]$/.exec(name);
  return m ? [m[1], m[2]] : null;
}

/** `Kalender[Jahr]`, `'Kalender'[Jahr]` → `'Kalender'[Jahr]` (eine Schreibweise je Spalte) */
export function normColumn(ref: string): string {
  const m = /^\s*(?:'((?:[^']|'')+)'|([^'[\]]+?))\s*\[((?:[^\]]|\]\])+)\]\s*$/.exec(ref);
  if (!m) return ref.trim();
  const table = m[1] != null ? m[1].replace(/''/g, "'") : m[2].trim();
  return col(table, m[3].replace(/\]\]/g, ']'));
}

/** Datentyp einer Spalte aus `columnTypes` (Schlüssel in beliebiger Schreibweise der Spalte). */
export function columnType(types: Record<string, DaxColumnType> | undefined, ref: string): DaxColumnType | undefined {
  if (!types) return undefined;
  const want = normColumn(ref);
  return types[want] ?? Object.entries(types).find(([k]) => normColumn(k) === want)?.[1];
}

/** Filter mit dem Datentyp ihrer Spalte versehen (sofern bekannt) */
function withTypes(list: DaxFilter[] | undefined, types: Record<string, DaxColumnType> | undefined): DaxFilter[] {
  return (list ?? []).map((f) => {
    const type = f.type ?? columnType(types, f.column);
    return type ? { ...f, type } : f;
  });
}

/**
 * Filterlisten zusammenführen: eine TREATAS-Liste je Spalte, mehrere Filter auf dieselbe Spalte
 * ergeben die Schnittmenge (wie in Power BI: Slicer und Querfilter gelten gemeinsam). Bleibt nichts
 * übrig, filtert die Spalte auf BLANK, die Kachel zeigt dann keine Daten. Werte laufen durch filterValue:
 * ein Datum aus dem Slicer (ISO-Text) und eines aus dem Klick (Date) sind derselbe Wert.
 */
export function combineFilters(...lists: (DaxFilter[] | undefined)[]): DaxFilter[] {
  const byColumn = new Map<string, { values: DaxValue[]; type?: DaxColumnType }>();
  for (const list of lists) {
    for (const f of list ?? []) {
      const column = normColumn(f.column);
      const prev = byColumn.get(column);
      const type = prev?.type ?? f.type;
      const values = f.values.map((v) => filterValue(v, type));
      if (!prev) {
        byColumn.set(column, { values, type });
        continue;
      }
      const keep = new Set(values.map((v) => valueKey(v, type)));
      const both = prev.values.map((v) => filterValue(v, type)).filter((v) => keep.has(valueKey(v, type)));
      byColumn.set(column, { values: both.length ? both : [null], type });
    }
  }
  return [...byColumn].map(([column, { values, type }]) => (type ? { column, values, type } : { column, values }));
}

/** Auswahl in einer Kachel → TREATAS-Filter für die anderen Kacheln (eine Liste je Spalte). */
export function selectionFilters(sel: DwgSelection | null): DaxFilter[] {
  if (!sel) return [];
  const byColumn = new Map<string, DaxValue[]>();
  for (const key of sel.keys) {
    for (const [name, value] of Object.entries(key)) {
      const parts = splitColumn(name);
      if (!parts) continue;
      const ref = col(parts[0], parts[1]);
      const list = byColumn.get(ref) ?? [];
      // Date-Werte sind je Zeile eigene Objekte: über den Schlüssel vergleichen
      if (!list.some((v) => valueKey(v) === valueKey(value))) list.push(value as DaxValue);
      byColumn.set(ref, list);
    }
  }
  return [...byColumn].map(([column, values]) => ({ column, values }));
}

/** Text für den Filter-Chip: erste Spalte der Auswahl mit bis zu drei Werten. */
export function selectionLabel(sel: DwgSelection | null, lang: DwgLang = 'de', locale?: string): string {
  if (!sel || !sel.keys.length) return '';
  const [name] = Object.keys(sel.keys[0]);
  const parts = name ? splitColumn(name) : null;
  if (!parts) return '';
  const values = [...new Set(sel.keys.map((k) => formatSlicerValue((k[name] ?? null) as DaxValue, lang, locale)))];
  const more = values.length > 3 ? ` +${values.length - 3}` : '';
  return `${parts[1]}: ${values.slice(0, 3).join(', ')}${more}`;
}

/** Fester Filter aus der Spec als Chip im Seitenkopf (nicht klickbar): gilt immer, ohne Slicer. */
export interface DwgFixedChip {
  /** Spaltenname ohne Tabelle, z. B. „Year“ */
  label: string;
  /** Werte als Text, z. B. „2026“, „1 bis 8“, „Actual, Plan“ */
  values: string;
  /** `'Tabelle'[Spalte]` */
  column: string;
  /** Kacheln, für die der Filter gilt; null = ganze Seite */
  tiles: string[] | null;
}

/** „1 bis 8“ für lückenlose ganze Zahlen ab drei Werten, sonst bis zu drei Werte und „+n“. */
function fixedValuesText(values: DaxValue[], lang: DwgLang, locale?: string): string {
  const ints = values.every((v) => typeof v === 'number' && Number.isInteger(v));
  if (ints && values.length >= 3) {
    const sorted = [...(values as number[])].sort((a, b) => a - b);
    if (sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1)) return uiText(lang).range(sorted[0], sorted[sorted.length - 1]);
  }
  const shown = values.slice(0, 3).map((v) => formatSlicerValue(v, lang, locale));
  return values.length > 3 ? `${shown.join(', ')} +${values.length - 3}` : shown.join(', ');
}

/**
 * Feste Filter der Seite und ihrer Kacheln als Chips. Seitenfilter gelten für alle Kacheln; ein Kachelfilter, den
 * alle Kacheln gleich haben, zählt ebenso für die ganze Seite. Sonst nennt der Chip die Kacheln (Titel bzw. id).
 */
export function fixedFilterChips(page: DwgPageSpec, lang: DwgLang = 'de', locale?: string): DwgFixedChip[] {
  const chips = new Map<string, DwgFixedChip & { ids: Set<string> }>();
  const add = (f: DaxFilter, tile: DwgTileSpec | null) => {
    const column = normColumn(f.column);
    const type = f.type ?? columnType(page.columnTypes, f.column);
    const key = `${column}|${f.label ?? ''}|${f.values.map((v) => valueKey(filterValue(v, type), type)).join('|')}`;
    const parts = splitColumn(column);
    const chip = chips.get(key) ?? {
      label: f.label?.trim() || (parts ? parts[1] : column),
      values: fixedValuesText(f.values.map((v) => filterValue(v, type)), lang, locale),
      column,
      tiles: [],
      ids: new Set<string>(),
    };
    if (!tile) chip.tiles = null;
    else if (chip.tiles && !chip.ids.has(tile.id)) {
      chip.ids.add(tile.id);
      chip.tiles.push(tile.title ?? tile.id);
    }
    chips.set(key, chip);
  };
  for (const f of page.filters ?? []) add(f, null);
  for (const t of page.tiles) for (const f of t.filters ?? []) add(f, t);
  return [...chips.values()].map(({ ids, ...chip }) =>
    chip.tiles && ids.size === page.tiles.length ? { ...chip, tiles: null } : chip
  );
}

/** Beschriftung eines Chips: „Year: 2026“, bei Kachelfiltern mit „nur <Kachel>“ bzw. „<n> Kacheln“. */
export function fixedChipText(chip: DwgFixedChip, lang: DwgLang = 'de'): { text: string; scope: string | null; title: string } {
  const t = uiText(lang);
  const text = `${chip.label}: ${chip.values}`;
  const scope = !chip.tiles ? null : chip.tiles.length === 1 ? t.onlyTile(chip.tiles[0]) : t.tileCount(chip.tiles.length);
  return { text, scope, title: t.fixedTitle(chip.column, chip.tiles) };
}

/**
 * Filter einer Kachel: Seitenfilter, eigene Kachelfilter, Filter von außen (Slicer im Filter-Panel)
 * und die Auswahl aus einer anderen Kachel.
 */
export function tileFilters(
  page: DwgPageSpec,
  tileId: string,
  sel: DwgSelection | null,
  extra: DaxFilter[] = []
): DaxFilter[] {
  const own = page.tiles.find((t) => t.id === tileId)?.filters;
  const cross = sel && sel.tile !== tileId ? selectionFilters(sel) : [];
  const t = page.columnTypes;
  return combineFilters(withTypes(page.filters, t), withTypes(own, t), withTypes(extra, t), withTypes(cross, t));
}

/** Sichtbarer Seitenbereich (Standard: ganze Seite), z. B. ohne Kopf, Filter-Panel und Fußleiste */
export function pageRegion(page: DwgPageSpec, withoutFrame = false): DwgBox {
  const z = page.zones;
  if (!withoutFrame || !z) return { x: 0, y: 0, w: page.width, h: page.height };
  const x = z.filter ? z.filter.x + z.filter.w : 0;
  return { x, y: z.header.y + z.header.h, w: page.width - x, h: z.footer.y - (z.header.y + z.header.h) };
}

/**
 * Position wie in Power BI („An Breite anpassen“): der Seitenbereich `region` füllt die Breite; unter
 * `narrowBelow` untereinander.
 */
export function tileBox(
  tile: DwgTileSpec,
  page: DwgPageSpec,
  width: number,
  narrowBelow = 900,
  region: DwgBox = pageRegion(page)
): { position: 'absolute' | 'relative'; left?: number; top?: number; width: number; height: number } {
  const [x, y, w, h] = tile.rect;
  if (width > 0 && width < narrowBelow) {
    return { position: 'relative', width, height: Math.round(Math.max(260, (h * width) / w / 1.6)) };
  }
  const s = width / region.w;
  return { position: 'absolute', left: (x - region.x) * s, top: (y - region.y) * s, width: w * s, height: h * s };
}

/** Höhe der Kachelfläche bei gegebener Breite (gleicher Maßstab wie `tileBox`). */
export function pageHeight(page: DwgPageSpec, width: number, region: DwgBox = pageRegion(page)): number {
  return width ? (region.h * width) / region.w : region.h;
}

/** Basisbreite je Auflösungsmodus; die Seite wird dort aufgebaut und als Ganzes skaliert */
export const RESOLUTION_WIDTH: Record<Exclude<DwgResolution, 'responsive' | 'phone'>, number> = { fullhd: 1920, hd: 1280 };

/** Handy-Format: Seitenbreite, logische Breite (wie MockupKitchen canvas.base) und Faktor */
export const PHONE_WIDTH = 1080;
export const PHONE_BASE = 400;
export const PHONE_FACTOR = PHONE_WIDTH / PHONE_BASE;
/** Größte angezeigte Breite einer Handy-Seite in CSS-Pixeln (auf breiten Bildschirmen mittig, wie ein Gerät) */
export const PHONE_MAX_WIDTH = 540;
/** Höchstens so viele Seiten in der Tab-Leiste */
export const TAB_MAX = 5;

/** Maßstab einer Handy-Seite: Gerätebreite auf 1080 Seitenpixel, höchstens PHONE_MAX_WIDTH */
export function phoneScale(available: number): number {
  if (!(available > 0)) return PHONE_MAX_WIDTH / PHONE_WIDTH;
  return Math.min(available, PHONE_MAX_WIDTH) / PHONE_WIDTH;
}

/**
 * Schriftfaktor der Visuals im Handy-Format: Seitenpixel stehen dort für 1/2,7 CSS-Pixel. ChartKitchen
 * `labels.fontScale` mal 2,7 (aus der Spec oder 100, höchstens 300, mehr kann das Visual nicht), P&L `style.fontPreset`
 * uhd und `fontZoom` 160 (das Visual deckelt Preset mal Zoom bei 2,2). Ein Preset der Spec für das Querformat wird
 * dabei ersetzt, sonst bliebe die Schrift auf dem Gerät bei gut 5 px.
 */
export function phoneFonts(visual: VisualKind, objects: VisualObjects | undefined): VisualObjects | undefined {
  const o = (objects ?? {}) as Record<string, Record<string, unknown> | undefined>;
  if (visual === 'chartkitchen') {
    const own = Number(o.labels?.fontScale);
    const scale = Math.min(300, Math.round((Number.isFinite(own) && own > 0 ? own : 100) * PHONE_FACTOR));
    return { ...o, labels: { ...o.labels, fontScale: scale } } as VisualObjects;
  }
  if (visual === 'pnl') {
    return { ...o, style: { ...o.style, fontPreset: 'uhd', fontZoom: 160 } } as VisualObjects;
  }
  return objects;
}

/** Kleinste angezeigte Seitenbreite; darunter scrollt die Seite waagerecht statt weiter zu schrumpfen */
export const MIN_STAGE_WIDTH = 1152;

/** Skalierung der Bühne: Basisbreite auf die verfügbare Breite, nicht unter MIN_STAGE_WIDTH, höchstens 2 */
export function stageScale(available: number, base: number): number {
  return Math.min(2, Math.max(MIN_STAGE_WIDTH / base, available / base));
}

/** Chip-Zeile der gespeicherten Filter, Basis-px wie MockupKitchen (der Kopf ist um sie höher) */
export const CHIP_H = 30;

/** Zonen der Bühne; mit Chip-Zeile (chipH > 0) wird sie unten vom Kopf abgetrennt, wie im Generator */
const pick = (z: Zones, chipH = 0): DwgZones => {
  const h = z.header!;
  return {
    header: chipH ? { ...h, h: h.h - chipH } : h,
    ...(chipH ? { chips: { x: h.x, y: h.y + h.h - chipH, w: h.w, h: chipH } } : {}),
    ...(z.filter ? { filter: z.filter } : {}),
    footer: z.footer!,
    content: z.content,
  };
};

/** Höhe der Filterleiste unter dem Seitenkopf bei eingeklapptem Panel (Basis 1280 px, wie die Chrome-Maße) */
export const FILTER_BAR_H = 26;

/** Kleinste Bühnenhöhe beim Einpassen ins Fenster, als Anteil der Seitenhöhe; darunter scrollt die Seite */
export const MIN_FIT = 0.6;

export interface DwgStageOptions {
  /** Höhe der Bühne in Bühnenpixeln (Standard: Seitenhöhe im Verhältnis der Basisbreite), z. B. auf das Fenster eingepasst */
  height?: number;
  /** Filter-Panel eingeklappt: keine Filterzone, der Inhalt nutzt die ganze Breite, der Kopf trägt die Filterleiste */
  collapsed?: boolean;
}

/** Chrome der Bühne: eingeklappt ohne Filterzone, Kopf um die Filterleiste höher */
export function stageChrome(chrome: Chrome, collapsed: boolean): Chrome {
  if (!collapsed || !chrome.filter?.on) return chrome;
  return {
    ...chrome,
    filter: { ...chrome.filter, on: false },
    ...(chrome.header ? { header: { ...chrome.header, h: chrome.header.h + FILTER_BAR_H } } : {}),
  };
}

/**
 * Bühnenhöhe, damit die ganze Seite unter die Kopfleiste passt: verfügbare Fensterhöhe durch den Faktor, höchstens die
 * Seitenhöhe (die Seite wird nicht gestreckt), mindestens MIN_FIT davon (darunter scrollt sie).
 */
export function fitHeight(available: number, scale: number, nominal: number): number {
  if (!(available > 0) || !(scale > 0)) return nominal;
  return Math.max(Math.round(nominal * MIN_FIT), Math.min(nominal, Math.floor(available / scale)));
}

type Rect = DwgTileSpec['rect'];

/**
 * Höhenunterschied (Inhaltsunterkante `bottom` → `nextBottom`) über die Hauptkachel (größte Fläche) ausgleichen: Kacheln
 * in ihrem Zeilenband wachsen bzw. schrumpfen mit, Kacheln darunter rücken, Kacheln darüber bleiben. null, wenn eine
 * Kachel das Band nur teilweise überdeckt oder die Hauptkachel unter 40 % ihrer Höhe fiele (dann gleichmäßig im Raster).
 */
export function absorbHeight(rects: Rect[], bottom: number, nextBottom: number): Rect[] | null {
  if (!rects.length) return null;
  const delta = nextBottom - bottom;
  if (delta === 0) return rects;
  const main = rects.reduce((a, b) => (b[2] * b[3] > a[2] * a[3] ? b : a));
  const [, y0, , h0] = main;
  const y1 = y0 + h0;
  if (h0 + delta < 0.4 * h0) return null;
  const out: Rect[] = [];
  for (const [x, y, w, h] of rects) {
    if (y + h <= y0) out.push([x, y, w, h]);
    else if (y >= y1) out.push([x, y + delta, w, h]);
    else if (y === y0 && h === h0) out.push([x, y, w, h + delta]);
    else return null;
  }
  return out;
}

/**
 * Seite in einer anderen Basisbreite (z. B. HD 1280 statt Full HD 1920), auf eine andere Höhe eingepasst oder mit
 * eingeklapptem Filter-Panel: Zonen aus dem Pixelraster dieser Bühne, Kacheln über das Raster übertragen (pixelgenau,
 * Zwischenraum dort genau g) bzw. proportional, wenn sie nicht auf dem Raster liegen. Ohne Chrome oder Zonen: alles
 * mit dem Faktor skaliert.
 */
export function stagePage(page: DwgPageSpec, base: number, chrome?: Chrome, opts: DwgStageOptions = {}): DwgPageSpec {
  const f = base / page.width;
  const height = Math.round(opts.height ?? page.height * f);
  const collapsed = Boolean(opts.collapsed && chrome?.filter?.on);
  if (base === page.width && height === page.height && !collapsed) return page;
  if (chrome?.header && chrome.footer && page.zones) {
    const from = gridZones({ w: page.width, h: page.height }, chrome);
    const target = stageChrome(chrome, collapsed);
    const to = gridZones({ w: base, h: height }, target);
    const chipH = page.zones.chips ? Math.round(CHIP_H * to.k) : 0;
    const nominal = Math.round(page.height * f);
    if (height !== nominal) {
      // eingepasste Höhe: die Hauptkachel nimmt den Unterschied allein auf, kleinere Kacheln (KPI-Karten) bleiben
      const full = gridZones({ w: base, h: nominal }, target);
      // Ränder lösen sich je Höhe neu (± 3 px): Kacheln an die neue Oberkante des Inhalts hängen
      const dy = to.content.y - full.content.y;
      const rects = absorbHeight(
        page.tiles.map((t) => {
          const [x, y, w, h] = transfer(t.rect, from, full);
          return [x, y + dy, w, h] as Rect;
        }),
        full.content.y + full.content.h + dy,
        to.content.y + to.content.h
      );
      if (rects) return { ...page, width: base, height, zones: pick(to, chipH), tiles: page.tiles.map((t, i) => ({ ...t, rect: rects[i] })) };
    }
    return { ...page, width: base, height, zones: pick(to, chipH), tiles: page.tiles.map((t) => ({ ...t, rect: transfer(t.rect, from, to) })) };
  }
  const fy = height / page.height;
  const r = (b: DwgBox): DwgBox => ({ x: Math.round(b.x * f), y: Math.round(b.y * fy), w: Math.round(b.w * f), h: Math.round(b.h * fy) });
  const z = page.zones;
  return {
    ...page,
    width: base,
    height,
    zones: z && {
      header: r(z.header),
      ...(z.chips ? { chips: r(z.chips) } : {}),
      ...(z.filter ? { filter: r(z.filter) } : {}),
      footer: r(z.footer),
      content: r(z.content),
    },
    tiles: page.tiles.map((t) => {
      const [x, y, w, h] = t.rect;
      return { ...t, rect: [Math.round(x * f), Math.round(y * fy), Math.round(w * f), Math.round(h * fy)] as DwgTileSpec['rect'] };
    }),
  };
}

/** Aktiver Slicer als Chip der Filterleiste (eingeklapptes Panel): „Jahr: 2026“, × hebt ihn auf (Alle). */
export interface DwgSlicerChip {
  column: string;
  label: string;
  /** „2026“, „Handel, Gastronomie“, „Handel, Gastronomie +2“ */
  values: string;
  /** Auswahl weicht von der Vorgabe der Spec ab */
  changed: boolean;
}

/** Chips für alle Slicer mit Auswahl, in der Reihenfolge der Spec; „Alle“ (leere Auswahl) zeigt keinen Chip. */
export function slicerChips(
  slicers: DwgSlicerSpec[],
  state: DwgSlicerState,
  defaults: DwgSlicerState = {},
  lang: DwgLang = 'de',
  locale?: string
): DwgSlicerChip[] {
  return slicers
    .filter((s) => (state[s.column] ?? []).length > 0)
    .map((s) => {
      const values = state[s.column];
      const shown = values.slice(0, 2).map((v) => formatSlicerValue(v, lang, locale)).join(', ');
      return {
        column: s.column,
        label: s.label,
        values: values.length > 2 ? `${shown} +${values.length - 2}` : shown,
        changed: !sameValues(values, defaults[s.column] ?? []),
      };
    });
}

/** Anzahl der Templates (verschiedene Kennungen) bzw. Seiten ohne Kennung: für Untertitel wie „Alle 47 Templates“. */
export function templateCount(app: Pick<DwgAppSpec, 'pages'>): number {
  const ids = new Set(app.pages.map((p) => p.template?.trim()).filter(Boolean));
  return ids.size || app.pages.length;
}

/** Titelblöcke und Bedienleisten der Visuals aus (Laufzeit-Override, keine neue Abfrage) */
export function withoutHeaders(visual: VisualKind, objects: VisualObjects = {}): VisualObjects {
  const off: VisualObjects =
    visual === 'pnl'
      ? { titleBlock: { show: false }, toolbar: { show: false } }
      : { ibcsTitle: { show: false }, chart: { chartButtons: false, cumulativeButton: false } };
  const out: VisualObjects = { ...objects };
  for (const [k, v] of Object.entries(off)) out[k] = { ...objects[k], ...v };
  return out;
}

/**
 * P&L füllt die Kachel (Option „Use the whole tile“, layout.maximize): schmale Ränder, Kopf und Fuß kompakt, Schrift und
 * Zeilen auf die Kachelhöhe skaliert (bis ×1,6 größer, bis 9 px kleiner, dann Bildlauf). So bleibt die ganze Tabelle in
 * der auf das Fenster eingepassten Kachel sichtbar. Legt die Spec layout.maximize selbst fest, gilt ihr Wert.
 * Laufzeit-Override der App wie withoutHeaders, keine neue Abfrage; Power BI (PBIP) bleibt beim Wert der Spec.
 */
export function fitToTile(visual: VisualKind, objects: VisualObjects = {}): VisualObjects {
  const layout = (objects.layout ?? {}) as Record<string, unknown>;
  if (visual !== 'pnl' || layout.maximize !== undefined) return objects;
  return { ...objects, layout: { ...layout, maximize: true } };
}

/**
 * Abweichungsfarben der App-Spec (design.variancePalette) unter die Objekte eines Custom Visuals: ChartKitchen
 * colors.goodColor/badColor, P&L style.goodColor/badColor, als Füllform (Hex-Text zeichnen die Visuals schwarz).
 * Setzt die Kachel selbst eine der beiden Farben, bleibt alles, wie es ist.
 */
export function withVariance(visual: VisualKind, objects: VisualObjects | undefined, v: DwgColors['variance'] | undefined): VisualObjects | undefined {
  if (!v) return objects;
  const card = visual === 'pnl' ? 'style' : 'colors';
  const o = (objects ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const own = o[card] ?? {};
  if (own.goodColor != null || own.badColor != null) return objects;
  return { ...o, [card]: { ...own, goodColor: { solid: { color: v.good } }, badColor: { solid: { color: v.bad } } } } as VisualObjects;
}

/** Leerer Slicer-Wert (BLANK oder Leertext), Anzeige „(leer)“ */
export const isEmptyValue = (v: DaxValue) => v === null || v === '';

/** „C03 Säulen im Zeitverlauf“: Template-Kennung vor dem Namen, ohne sie zu verdoppeln. */
export function pageLabel(page: DwgPageSpec): string {
  const t = page.template?.trim();
  return t && !page.name.trim().toLowerCase().startsWith(t.toLowerCase()) ? `${t} ${page.name}` : page.name;
}

function slugOf(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'seite'
  );
}

/** Kennung für Navigation und Link: `id`, sonst Template-Kennung, sonst Name. */
export function pageId(page: DwgPageSpec): string {
  return slugOf(page.id ?? page.template ?? page.name);
}

/** Seite zum Link (`#c03`), sonst die erste. */
export function findPage(app: DwgAppSpec, hash: string): DwgPageSpec {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  return app.pages.find((p) => pageId(p) === id) ?? app.pages[0];
}

/** Platz der Kachel selbst im Schalter (switchIndex, auf 0 bis Zahl der Fassungen begrenzt) */
export function switchIndexOf(tile: DwgTileSpec): number {
  const n = tile.alternatives?.length ?? 0;
  const i = tile.switchIndex ?? 0;
  return Number.isInteger(i) ? Math.min(Math.max(i, 0), n) : 0;
}

/**
 * Kachel in der gewählten Fassung (Visual-Wechsel): Position im Schalter wie in MockupKitchen. Auf `switchIndex` steht
 * die Kachel selbst, davor und danach alternatives in ihrer Reihenfolge, an Lage und id der Kachel; Optionen gelten
 * nur für die Kachel selbst.
 */
export function tileVariant(tile: DwgTileSpec, index: number): DwgTileSpec {
  const own = switchIndexOf(tile);
  const a = index === own ? undefined : tile.alternatives?.[index < own ? index : index - 1];
  if (!a) return tile;
  const { label: _label, ...rest } = a;
  void _label;
  return { id: tile.id, rect: tile.rect, ...rest };
}

/** Namen der Fassungen im Schalter einer Kachel (Reihenfolge wie in MockupKitchen); leer ohne Visual-Wechsel */
export function variantLabels(tile: DwgTileSpec, fallback: string): string[] {
  if (!tile.alternatives?.length) return [];
  const labels = tile.alternatives.map((a) => a.label);
  labels.splice(switchIndexOf(tile), 0, tile.switchLabel || fallback);
  return labels;
}

/** Hauptseite einer Ansicht (erste Seite ihrer viewGroup), sonst die Seite selbst */
export function viewRoot(pages: DwgPageSpec[], page: DwgPageSpec): DwgPageSpec {
  return page.viewGroup ? (pages.find((p) => p.viewGroup === page.viewGroup) ?? page) : page;
}

/** Ansichten derselben Seite (mit Hauptseite, in Seitenreihenfolge); leer ohne viewGroup oder mit nur einer Seite */
export function viewsOf(pages: DwgPageSpec[], page: DwgPageSpec): DwgPageSpec[] {
  if (!page.viewGroup) return [];
  const all = pages.filter((p) => p.viewGroup === page.viewGroup);
  return all.length > 1 ? all : [];
}

/** Seiten der Navigation: Ansichten nur mit ihrer Hauptseite, ohne Drill-through-Seiten */
export function navPages(pages: DwgPageSpec[]): DwgPageSpec[] {
  return pages.filter((p) => viewRoot(pages, p) === p && !p.drillthrough);
}

/** Drill-through: Zielseite einer Kachel (über `link`), sonst null */
export function drillTarget(pages: DwgPageSpec[], tile: DwgTileSpec): DwgPageSpec | null {
  const id = tile.link?.page;
  return (id && pages.find((p) => pageId(p) === id && p.drillthrough)) || null;
}

/**
 * Filter für die Zielseite aus der Auswahl eines Datenpunkts (Kontextmenü): je Drill-Feld die Werte der Schlüssel; null,
 * wenn für ein Feld kein Wert dabei ist (Summe, Leerfläche, Feld nicht in der Auswahl des Visuals).
 */
export function drillFilters(keys: SelectionKey[], fields: string[]): DaxFilter[] | null {
  if (!keys.length || !fields.length) return null;
  const out: DaxFilter[] = [];
  for (const field of fields) {
    const want = normColumn(field);
    const values: DaxValue[] = [];
    for (const key of keys) {
      for (const [name, value] of Object.entries(key)) {
        if (normColumn(name) !== want) continue;
        if (!values.some((v) => valueKey(v) === valueKey(value as DaxValue))) values.push(value as DaxValue);
      }
    }
    if (!values.length) return null;
    out.push({ column: want, values });
  }
  return out;
}

/** Text des Drill-Chips: „Country: Germany“, mehrere Felder mit „ · “, je Feld bis zu drei Werte */
export function drillLabel(filters: DaxFilter[], lang: DwgLang = 'de', locale?: string): string {
  return filters
    .map((f) => {
      const parts = splitColumn(normColumn(f.column));
      const values = f.values.map((v) => formatSlicerValue(v, lang, locale));
      return `${parts ? parts[1] : f.column}: ${values.slice(0, 3).join(', ')}${values.length > 3 ? ` +${values.length - 3}` : ''}`;
    })
    .join(' · ');
}

/** Spaltennamen (ohne Tabelle) der Drill-Felder, für Hinweise */
export function drillFieldNames(fields: string[]): string {
  return fields.map((f) => splitColumn(normColumn(f))?.[1] ?? f).join(', ');
}

/** Seiten der Tab-Leiste: Navigationsseiten ohne tab: false, höchstens TAB_MAX */
export function tabPages(pages: DwgPageSpec[]): DwgPageSpec[] {
  return navPages(pages)
    .filter((p) => p.tab !== false)
    .slice(0, TAB_MAX);
}

/**
 * Gespeicherten Filter anwenden: Spalten mit Slicer setzen den Slicer (übrige Slicer auf ihre Vorgabe), andere Spalten
 * wirken als zusätzlicher Filter auf alle Kacheln.
 */
export function applySavedFilter(
  saved: DwgSavedFilter,
  slicers: DwgSlicerSpec[],
  defaults: DwgSlicerState,
  types?: Record<string, DaxColumnType>
): { state: DwgSlicerState; extra: DaxFilter[] } {
  const state: DwgSlicerState = { ...defaults };
  const extra: DaxFilter[] = [];
  for (const f of saved.filters) {
    const type = f.type ?? columnType(types, f.column);
    const values = f.values.map((v) => filterValue(v, type));
    const s = slicers.find((x) => normColumn(x.column) === normColumn(f.column));
    if (s) state[s.column] = values;
    else extra.push({ column: normColumn(f.column), values, ...(type ? { type } : {}) });
  }
  return { state, extra };
}

/** Gilt der gespeicherte Filter gerade (Slicer-Auswahl so, wie applySavedFilter sie setzt)? */
export function savedFilterActive(
  saved: DwgSavedFilter,
  slicers: DwgSlicerSpec[],
  state: DwgSlicerState,
  defaults: DwgSlicerState,
  types?: Record<string, DaxColumnType>
): boolean {
  const want = applySavedFilter(saved, slicers, defaults, types).state;
  return slicers.every((s) => sameValues(state[s.column] ?? [], want[s.column] ?? []));
}

/** Gruppen der Navigation in der Reihenfolge ihres ersten Auftretens (Ansichten nur mit ihrer Hauptseite). */
export function navGroups(pages: DwgPageSpec[], lang: DwgLang = 'de'): { group: string; pages: DwgPageSpec[] }[] {
  const out: { group: string; pages: DwgPageSpec[] }[] = [];
  for (const p of navPages(pages)) {
    const group = p.group?.trim() || uiText(lang).pages;
    const g = out.find((x) => x.group === group);
    if (g) g.pages.push(p);
    else out.push({ group, pages: [p] });
  }
  return out;
}

/** Startauswahl aller Slicer; Datumswerte der Spec (ISO-Text) als Date wie die Werteliste. */
export function slicerDefaults(slicers: DwgSlicerSpec[], types?: Record<string, DaxColumnType>): DwgSlicerState {
  return Object.fromEntries(
    slicers.map((s) => [s.column, (s.default ?? []).map((v) => filterValue(v, columnType(types, s.column)))])
  );
}

/** Slicer-Auswahl → TREATAS-Filter für alle Kacheln; „alle“ (leere Auswahl) filtert nicht. */
export function slicerFilters(
  slicers: DwgSlicerSpec[],
  state: DwgSlicerState,
  types?: Record<string, DaxColumnType>
): DaxFilter[] {
  return slicers
    .map((s) => {
      const type = columnType(types, s.column);
      return { column: normColumn(s.column), values: state[s.column] ?? [], ...(type ? { type } : {}) };
    })
    .filter((f) => f.values.length > 0);
}

/** Wert als Text für `data-value` und Tests: Datum als ISO-Text (`2026-03-01T00:00:00`). */
export const valueText = (v: DaxValue) => (v instanceof Date ? isoDate(v) : String(v));

/** Wert an- oder abwählen. Einfachauswahl: genau ein Wert, erneuter Klick hebt ihn auf (alle). */
export function toggleSlicerValue(slicer: DwgSlicerSpec, current: DaxValue[], value: DaxValue): DaxValue[] {
  const has = current.some((v) => valueKey(v) === valueKey(value));
  if (!slicer.multi) return has && current.length === 1 ? [] : [value];
  return has ? current.filter((v) => valueKey(v) !== valueKey(value)) : [...current, value];
}

export function sameValues(a: DaxValue[], b: DaxValue[]): boolean {
  if (a.length !== b.length) return false;
  const keys = new Set(a.map((v) => valueKey(v)));
  return b.every((v) => keys.has(valueKey(v)));
}

/** Werteliste eines Slicers aus dem Modell, sortiert wie `sortBy` (sonst nach Wert). */
export function slicerQuery(slicer: DwgSlicerSpec): string {
  const c = normColumn(slicer.column);
  const sort = slicer.sortBy ? normColumn(slicer.sortBy) : null;
  if (!/^'.+'\[.+\]$/.test(c) || (sort && !/^'.+'\[.+\]$/.test(sort))) {
    throw new Error(`Slicer „${slicer.label}“: "${slicer.column}" ist keine Spaltenreferenz ('Tabelle'[Spalte]).`);
  }
  const cols = sort && sort !== c ? `${c}, ${sort}` : c;
  return `EVALUATE\nSUMMARIZECOLUMNS(${cols})\nORDER BY ${sort && sort !== c ? `${sort}, ` : ''}${c}`;
}

/**
 * Werte aus dem Abfrageergebnis (Spalte `Tabelle[Spalte]`, sonst die erste), ohne Doppelte. Datumswerte
 * (ISO-Text vom Konnektor) werden Date, wie im Visual; `type` ist der Datentyp der Spalte, wenn bekannt.
 */
export function slicerValues(
  table: { columns: { name: string }[]; rows: unknown[][] },
  slicer: DwgSlicerSpec,
  type?: DaxColumnType
): DaxValue[] {
  const m = /^'((?:[^']|'')+)'\[(.+)\]$/.exec(normColumn(slicer.column));
  const want = m ? `${m[1].replace(/''/g, "'")}[${m[2]}]` : '';
  const i = Math.max(0, table.columns.findIndex((c) => c.name === want));
  const seen = new Set<string>();
  const out: DaxValue[] = [];
  for (const r of table.rows) {
    const v = filterValue(r[i], type);
    if (seen.has(valueKey(v))) continue;
    seen.add(valueKey(v));
    out.push(v);
  }
  return out;
}

/**
 * Anzeige eines Slicer-Werts: Jahre ohne Tausendertrennzeichen, Zahlen und Datum im Gebietsschema der Visuals
 * (Standard aus lang: de-DE bzw. en-US), leer als „(leer)“ bzw. „(blank)“.
 */
export function formatSlicerValue(v: DaxValue, lang: DwgLang = 'de', locale?: string): string {
  const t = uiText(lang);
  const loc = visualLocale(lang, locale);
  if (v === null || v === '') return t.blank;
  if (typeof v === 'boolean') return v ? t.yes : t.no;
  if (v instanceof Date) return v.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toLocaleString(loc);
  const d = /^(\d{4})-(\d{2})-(\d{2})(T00:00:00(\.0+)?Z?)?$/.exec(v);
  if (!d) return v;
  if (loc === 'de-DE') return `${d[3]}.${d[2]}.${d[1]}`;
  const date = new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])));
  return date.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

/** Startwahl je Option: die erste Wahl, deren Werte schon in `objects` stehen, sonst -1 (keine) */
export function defaultChoices(options: DwgTileOption[], objects: VisualObjects = {}): number[] {
  const get = (obj: string, k: string) => (objects[obj] as Record<string, unknown> | undefined)?.[k];
  // Zahl der Eigenschaften einer Wahl, wenn alle in `objects` stehen (Vergleich per JSON, auch für Objektwerte), sonst -1
  const fit = (set: VisualObjects) => {
    const props = Object.entries(set).flatMap(([o, p]) => Object.entries(p ?? {}).map(([k, v]) => [o, k, v] as const));
    if (!props.length) return -1;
    return props.every(([o, k, v]) => JSON.stringify(get(o, k)) === JSON.stringify(v)) ? props.length : -1;
  };
  // passen mehrere Wahlen, gewinnt die genaueste (meiste Eigenschaften), bei Gleichstand die erste
  return options.map((o) =>
    o.choices.reduce((best, c, i) => (fit(c.set) > (best < 0 ? -1 : fit(o.choices[best].set)) ? i : best), -1)
  );
}

/**
 * Wahl der Optionen nach einem persistProperties des Visuals (z. B. Ebenen-Knopf in der Bedienleiste der P&L): Optionen,
 * deren Eigenschaften sich zwischen `before` und `after` geändert haben, zeigen die Wahl, die jetzt passt. Passt keine,
 * liefert sie -1 (kein Knopf gedrückt; DwgPage behält dann die bisher angewandte Wahl). Andere Optionen bleiben, wie sie sind.
 */
export function persistedChoices(options: DwgTileOption[], chosen: number[], before: VisualObjects, after: VisualObjects): number[] {
  const get = (o: VisualObjects, obj: string, k: string) => (o[obj] as Record<string, unknown> | undefined)?.[k];
  const touched = (opt: DwgTileOption) =>
    opt.choices.some((ch) =>
      Object.entries(ch.set).some(([obj, props]) =>
        Object.keys(props ?? {}).some((k) => JSON.stringify(get(before, obj, k)) !== JSON.stringify(get(after, obj, k)))
      )
    );
  return options.map((opt, i) => {
    if (!touched(opt)) return chosen[i] ?? -1;
    return defaultChoices([opt], after)[0];
  });
}

/** `objects` mit den gewählten Live-Optionen (in der Reihenfolge der Optionen gemischt); -1 = keine Wahl */
export function applyOptions(objects: VisualObjects = {}, options: DwgTileOption[] = [], chosen: number[] = []): VisualObjects {
  const out: VisualObjects = { ...objects };
  options.forEach((o, i) => {
    const choice = o.choices[chosen[i] ?? -1];
    if (!choice) return;
    for (const [k, v] of Object.entries(choice.set)) out[k] = { ...out[k], ...v };
  });
  return out;
}

/** Sprache der Bedienelemente; Deutsch ist Standard */
export type DwgLang = 'de' | 'en';

const UI = {
  de: {
    all: 'Alle',
    loading: 'lädt …',
    valuesMissing: 'Werte fehlen',
    selected: (n: number) => `${n} gewählt`,
    filters: 'Filter',
    reset: 'Zurücksetzen',
    showEmpty: 'Leere Werte zeigen',
    collapseLabel: 'Filter-Panel einklappen',
    collapseTitle: 'Filter einklappen: Kacheln über die ganze Breite (Taste F)',
    openTitle: 'Filter-Panel öffnen (Taste F)',
    active: (n: number) => `${n} aktiv`,
    activeFilters: 'Aktive Filter',
    removeChip: (label: string, values: string) => `Filter ${label}: ${values} entfernen`,
    removeChipTitle: 'Filter entfernen (Alle)',
    noFilter: 'Alle Daten, kein Filter gewählt',
    fixedFilters: 'Feste Filter',
    onlyTile: (tile: string) => `nur ${tile}`,
    tileCount: (n: number) => `${n} Kacheln`,
    fixedTitle: (column: string, tiles: string[] | null) =>
      `Fester Filter aus der App-Spec (${column}), ${tiles ? `gilt für ${tiles.join(', ')}` : 'gilt für alle Kacheln der Seite'}`,
    range: (from: number, to: number) => `${from} bis ${to}`,
    searchLabel: 'Seite suchen',
    searchPlaceholder: 'Seite suchen, z. B. C21 oder Brücke',
    hits: (n: number) => `${n} Treffer`,
    pageCount: (n: number) => `${n} Seiten`,
    closeMenu: 'Seitenmenü schließen',
    openMenu: 'Seitenmenü öffnen',
    closeTitle: 'Schließen (Esc)',
    pages: 'Seiten',
    noMatch: 'Keine Seite passt zur Suche.',
    prevPage: (name: string) => `Vorige Seite: ${name}`,
    nextPage: (name: string) => `Nächste Seite: ${name}`,
    allPages: 'Alle Seiten',
    changePage: 'Seite wechseln',
    resolution: 'Auflösung',
    fullhd: 'Seite in Full HD (1920 px) aufbauen und als Ganzes skalieren',
    hd: 'Seite in HD (1280 px) aufbauen und als Ganzes skalieren: größere Schrift',
    fluid: 'Fließend',
    fluidTitle: 'Nur die Kacheln skalieren, Schrift bleibt gleich',
    headersTitle: 'Titelblöcke und Bedienleisten in den Grafiken zeigen',
    headers: (on: boolean) => `Kopfzeilen ${on ? 'an' : 'aus'}`,
    noPermission: 'Keine Berechtigung auf das Semantikmodell (Lesen und Erstellen nötig).',
    capacity: 'Die Fabric-Kapazität ist gerade ausgelastet. Bitte gleich neu laden.',
    dataMissing: 'Daten fehlen',
    retry: 'Erneut versuchen',
    clearFilter: 'Filter aufheben',
    drillTo: (page: string) => `Drill-through: ${page}`,
    drillMissing: (fields: string) => `Kein Wert für ${fields} an dieser Stelle`,
    drillBack: 'Zurück',
    drillBackTo: (page: string) => `Zurück zu ${page}`,
    drillChipTitle: 'Filter aus dem Drill-through, gilt nur auf dieser Seite',
    drillMenu: 'Kontextmenü',
    /**
     * Leerzustand der Kachel (null Zeilen): ein Wortlaut für App, ChartKitchen und P&L, Vorschlag aus dem UX-Review
     * vom 03.12.2026 (Paket 1), noch nicht bestätigt
     */
    noData: 'Keine Daten für die aktuelle Auswahl',
    resetFilters: 'Filter zurücksetzen',
    options: 'Optionen',
    showOptions: 'Optionen zeigen',
    hideOptions: 'Optionen ausblenden',
    phone: 'Handy',
    phoneTitle: 'Handy-Format: Seite im Hochformat, auf die Gerätebreite skaliert',
    savedFilters: 'Gespeicherte Filter',
    savedFilterTitle: (name: string, on: boolean) => (on ? `„${name}“ gilt, erneut klicken hebt ihn auf` : `Gespeicherten Filter „${name}“ anwenden`),
    views: 'Ansicht',
    switchVisual: 'Darstellung',
    table: 'Tabelle',
    imageMissing: 'Bild fehlt (src in der App-Spec)',
    placeholderNote: 'Von dwg nicht gebaut: Platzhalter aus MockupKitchen',
    menu: 'Menü',
    openBurger: 'Menü öffnen: Seiten, gespeicherte Filter, Filter',
    /** Zähler am Burger-Knopf: Slicer, die von der Vorgabe abweichen */
    burgerCount: (n: number) => `Filter, ${n} aktiv`,
    closeBurger: 'Menü schließen',
    blank: '(leer)',
    yes: 'Ja',
    no: 'Nein',
  },
  en: {
    all: 'All',
    loading: 'Loading …',
    valuesMissing: 'Values missing',
    selected: (n: number) => `${n} selected`,
    filters: 'Filters',
    reset: 'Reset',
    showEmpty: 'Show blank values',
    collapseLabel: 'Collapse filter panel',
    collapseTitle: 'Collapse filters: tiles use the full width (key F)',
    openTitle: 'Open filter panel (key F)',
    active: (n: number) => `${n} active`,
    activeFilters: 'Active filters',
    removeChip: (label: string, values: string) => `Remove filter ${label}: ${values}`,
    removeChipTitle: 'Remove filter (All)',
    noFilter: 'All data, no filter selected',
    fixedFilters: 'Fixed filters',
    onlyTile: (tile: string) => `only ${tile}`,
    tileCount: (n: number) => `${n} tiles`,
    fixedTitle: (column: string, tiles: string[] | null) =>
      `Fixed filter from the app spec (${column}), ${tiles ? `applies to ${tiles.join(', ')}` : 'applies to all tiles on the page'}`,
    range: (from: number, to: number) => `${from} to ${to}`,
    searchLabel: 'Search pages',
    searchPlaceholder: 'Search pages, e.g. C21 or bridge',
    hits: (n: number) => (n === 1 ? '1 match' : `${n} matches`),
    pageCount: (n: number) => (n === 1 ? '1 page' : `${n} pages`),
    closeMenu: 'Close page menu',
    openMenu: 'Open page menu',
    closeTitle: 'Close (Esc)',
    pages: 'Pages',
    noMatch: 'No page matches the search.',
    prevPage: (name: string) => `Previous page: ${name}`,
    nextPage: (name: string) => `Next page: ${name}`,
    allPages: 'All pages',
    changePage: 'Change page',
    resolution: 'Resolution',
    fullhd: 'Build the page at Full HD (1920 px) and scale it as a whole',
    hd: 'Build the page at HD (1280 px) and scale it as a whole: larger text',
    fluid: 'Fluid',
    fluidTitle: 'Scale the tiles only, text keeps its size',
    headersTitle: 'Show title blocks and toolbars inside the visuals',
    headers: (on: boolean) => `Headers ${on ? 'on' : 'off'}`,
    noPermission: 'No permission on the semantic model (read and build needed).',
    capacity: 'The Fabric capacity is busy right now. Please reload in a moment.',
    dataMissing: 'data missing',
    retry: 'Try again',
    clearFilter: 'Clear filter',
    drillTo: (page: string) => `Drill through: ${page}`,
    drillMissing: (fields: string) => `No value for ${fields} here`,
    drillBack: 'Back',
    drillBackTo: (page: string) => `Back to ${page}`,
    drillChipTitle: 'Filter from the drill-through, applies to this page only',
    drillMenu: 'Context menu',
    noData: 'No data for the current selection',
    resetFilters: 'Reset filters',
    options: 'Options',
    showOptions: 'Show options',
    hideOptions: 'Hide options',
    phone: 'Phone',
    phoneTitle: 'Phone format: portrait page, scaled to the device width',
    savedFilters: 'Saved filters',
    savedFilterTitle: (name: string, on: boolean) => (on ? `“${name}” applies, click again to clear it` : `Apply saved filter “${name}”`),
    views: 'View',
    switchVisual: 'Display',
    table: 'Table',
    imageMissing: 'Image missing (src in the app spec)',
    placeholderNote: 'Not built by dwg: placeholder from MockupKitchen',
    menu: 'Menu',
    openBurger: 'Open menu: pages, saved filters, filters',
    burgerCount: (n: number) => `Filters, ${n} active`,
    closeBurger: 'Close menu',
    blank: '(blank)',
    yes: 'Yes',
    no: 'No',
  },
};
export type DwgUiText = (typeof UI)['de'];

/** Texte der Bedienelemente je Sprache (Standard deutsch) */
export function uiText(lang: DwgLang = 'de'): DwgUiText {
  return UI[lang] ?? UI.de;
}

/** Gebietsschema der Visuals: ausdrücklich gesetzt, sonst aus der Sprache (de → de-DE, en → en-US) */
export function visualLocale(lang: DwgLang = 'de', locale?: string): string {
  return locale ?? (lang === 'en' ? 'en-US' : 'de-DE');
}
