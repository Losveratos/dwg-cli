// dwg: App-Rahmen für eine ganze Spec. Kopfleiste oben (bleibt beim Scrollen stehen) mit Navigation (Gruppen,
// Seiten mit Template-Kennung) und Schaltern, darunter die Seite mit ihren Zonen nach dem Pixelraster
// (MockupKitchen): Kopf mit Seitentitel, festen Filtern der Spec (Chips, nicht klickbar) und Erklärtext, Filter-Panel links (Slicer, Werte per DAX), Kacheln,
// Fußleiste. Die Slicer-Auswahl wirkt per TREATAS auf alle Kacheln aller Seiten, zusammen mit dem Querfilter
// per Klick. Filterwechsel fragt die Kacheln der Seite neu ab, Seitenwechsel nur die neue Seite.
//
// Filter-Panel einklappen (Knopf im Panel oder Taste F): das Panel verschwindet, die Kacheln nutzen die ganze Breite,
// unter dem Seitenkopf steht eine Filterleiste mit den aktiven Slicern als Chips (× hebt einen Filter auf) und den
// festen Filtern der Spec (ohne ×); „Filter“ öffnet das Panel wieder. Der Zustand gilt je Browser (localStorage).
//
// Auflösung: „fullhd“ bzw. „hd“ baut die Seite in 1920 bzw. 1280 px auf und skaliert sie als Ganzes
// (Schriften, Abstände und Visuals im selben Verhältnis, Visuals rechnen in Seitenpixeln); unter
// MIN_STAGE_WIDTH scrollt sie waagerecht. Die Bühne passt sich der Fensterhöhe an (höchstens Seitenhöhe, mindestens
// MIN_FIT davon): die Kacheln werden über das Pixelraster neu verteilt, damit die ganze Seite ohne Scrollen sichtbar ist.
// „responsive“ skaliert nur die Kacheln. Unter 900 px wird gestapelt.
// „phone“ (Handy, MockupKitchen-Vorlage „Handy · Übersicht“): Seite 1080 px breit im Hochformat, auf die Gerätebreite
// skaliert (höchstens PHONE_MAX_WIDTH, auf breiten Bildschirmen mittig), senkrecht scrollbar. Kopf mit Burger-Knopf,
// Seitentitel und Ansichten-Schalter, darunter die Chip-Zeile der gespeicherten Filter, unten die Tab-Leiste (bis zu
// fünf Seiten). Das Burger-Menü liegt über der Seite: alle Seiten, gespeicherte Filter, Slicer. Der Burger-Knopf zählt
// die Slicer, die von der Vorgabe abweichen; die Chip-Zeile zeigt die aktiven Slicer als Chips mit × (wie die
// Filterleiste im Querformat), vor den gespeicherten Filtern.
// Gespeicherte Filter (app.savedFilters) stehen auch im Querformat als Chip-Zeile unter dem Seitenkopf; mit
// app.chipRow false (MockupKitchen ab 0.13) ohne Zeile: im Handy nur im Burger, im Querformat oben im Filter-Panel
// bzw. ohne Panel neben dem Seitentitel. Ansichten
// (Seiten mit gleicher viewGroup) sind eine Seite mit Umschalter, die Filter bleiben beim Wechsel.
// Sprache der Bedienelemente aus `app.lang` (Standard de, en möglich), Gebietsschema der Visuals aus `app.locale`
// (Standard aus lang: de-DE bzw. en-US), an ChartKitchen und P&L durchgereicht.
// Drill-through: Seiten mit `drillthrough` stehen nicht in Menü und Tabs. Eine Kachel mit `link` springt per
// Kontextmenü oder Knopf am Auswahl-Chip dorthin; die Werte wirken als TREATAS in allen Kacheln der Zielseite, im Kopf
// stehen „‹ Zurück“ und ein Chip. Seitenwechsel weg von der Zielseite hebt den Drill auf.
// Layout und Farben als Inline-Styles (ohne Tailwind lauffähig).
// Von `dwg app page` geschrieben, wird bei jedem Lauf ersetzt.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';

import { useSemanticModelQuery } from '@/hooks/use-semantic-model-query';

import type { DaxFilter, DaxValue } from '../vendor/dwg-visuals/dwg-visuals.js';
import {
  FILTER_BAR_H,
  PHONE_FACTOR,
  PHONE_WIDTH,
  RESOLUTION_WIDTH,
  applySavedFilter,
  columnType,
  drillLabel,
  findPage,
  fitHeight,
  formatSlicerValue,
  isEmptyValue,
  navGroups,
  pageId,
  navPages,
  pageLabel,
  pageRegion,
  phoneScale,
  sameValues,
  savedFilterActive,
  slicerChips,
  slicerDefaults,
  stagePage,
  slicerFilters,
  slicerQuery,
  slicerValues,
  stageScale,
  tabPages,
  toggleSlicerValue,
  uiText,
  valueText,
  viewRoot,
  viewsOf,
  type DwgAppSpec,
  type DwgColors,
  type DwgDesign,
  type DwgZoneTones,
  type DwgBox,
  type DwgLang,
  type DwgPageSpec,
  type DwgResolution,
  type DwgSlicerChip,
  type DwgSlicerSpec,
  type DwgSlicerState,
  type DwgUiText,
} from './dwg-page';
import { DwgPage, FixedFilterChips } from './DwgPage';

const FONT = "'Geist', 'Segoe UI', system-ui, sans-serif";

/**
 * Dezenter Schatten der Kacheln (hell): hebt die weißen Kacheln vom Seitengrund ab. Power BI zeichnet denselben Schatten
 * (pbip/lib/pbir.mjs TILE_FRAME.shadow: Farbe #1F2328, 90 % transparent, Abstand 1, Unschärfe 6).
 */
const TILE_SHADOW = '0 1px 6px rgba(31, 35, 40, 0.10)';

/**
 * Ruhige Flächen, ein Akzent (Daten-WG). Hell: warmer, leicht grauer Seitengrund #edece7, weiße Kacheln mit Rand #d9d6cc
 * und Schatten, wie der Power-BI-Bericht (TILE_FRAME, Seitenhintergrund der Spec). Dunkel passend zum Visual-Hintergrund #16191d.
 * accent für Linien, Ränder, Markierungen und freien Text; accentStrong für gefüllte Flächen mit onAccent und für Text in
 * aktiven Zuständen auf accentSoft (hell #A14720: Farbton von #A84A22, dunkler; weiß darauf 6,1:1, als Text auf
 * accentSoft über Kachel, Panel und Seitengrund mindestens 4,5:1; dunkel #D9774B).
 */
function palette(isDark: boolean) {
  return isDark
    ? {
        bg: '#0f1114',
        surface: '#16191d',
        panel: '#14171a',
        border: '#2c3138',
        text: '#e8eaed',
        muted: '#9aa0a6',
        accent: '#d9774b',
        accentSoft: 'rgba(217, 119, 75, 0.16)',
        accentStrong: '#d9774b',
        onAccent: '#14171a',
        tileShadow: 'none',
      }
    : {
        bg: '#edece7',
        surface: '#ffffff',
        panel: '#fbfaf7',
        border: '#d9d6cc',
        text: '#1f2328',
        muted: '#5f6368',
        accent: '#a84a22',
        accentSoft: 'rgba(168, 74, 34, 0.10)',
        accentStrong: '#a14720',
        onAccent: '#ffffff',
        tileShadow: TILE_SHADOW,
      };
}
type Palette = ReturnType<typeof palette>;

/**
 * Akzent der App-Spec (design.accent, MockupKitchen „Akzent“) statt des Daten-WG-Akzents, nur im hellen Modus wie die
 * Zonentöne: accent für Linien und Marken, strong für Text in aktiven Zuständen, soft als zehnprozentiger Hauch
 */
function withAccent(c: Palette, a: DwgColors['accent'] | null | undefined): Palette {
  if (!a) return c;
  const n = parseInt(a.base.slice(1), 16);
  return { ...c, accent: a.base, accentStrong: a.strong, accentSoft: `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, 0.10)` };
}

/** Farben der App-Spec als CSS-Variablen am Rahmen (für eigenen Code der App): --dwg-accent, --dwg-good, --dwg-data-1 … */
function colorVars(c: DwgColors | undefined): CSSProperties {
  if (!c) return {};
  const v: Record<string, string> = {};
  if (c.accent) v['--dwg-accent'] = c.accent.base;
  if (c.variance) Object.assign(v, { '--dwg-good': c.variance.good, '--dwg-bad': c.variance.bad });
  if (c.tileInk) v['--dwg-tile-ink'] = c.tileInk;
  c.dataColors?.forEach((x, i) => (v[`--dwg-data-${i + 1}`] = x));
  return v as CSSProperties;
}

// Zonentöne aus app.design (MockupKitchen-Oberflächen-Stil, nur im hellen Modus). Ohne design gilt überall die Palette
// der Shell, die Styles sind dann dieselben wie vorher.
const HEADER_SHADOW = '0 2px 6px rgba(15, 30, 46, 0.14)';
function zonePalettes(c: Palette, d: DwgDesign | undefined) {
  if (!d) {
    return { design: undefined, head: c, nav: c, filter: c, burger: c, tabs: c, tiles: c, pageBg: c.bg, line: c.border, footBg: undefined as string | undefined, footInk: c.muted };
  }
  const on = (z: DwgZoneTones): Palette => ({
    ...c,
    surface: z.bg,
    bg: z.field,
    border: z.line,
    text: z.ink,
    muted: z.muted,
    accent: z.accent ?? c.accent,
    accentStrong: z.activeInk ?? c.accentStrong,
    accentSoft: z.activeBg ?? c.accentSoft,
  });
  const filter: Palette = { ...c, bg: d.filter.bg, surface: d.filter.slicerBg, border: d.filter.slicerLine, text: d.filter.slicerInk, muted: d.filter.ink };
  return {
    design: d,
    head: on(d.header),
    nav: on(d.nav),
    filter,
    burger: { ...filter, surface: d.filter.bg, text: c.text },
    tabs: { ...c, surface: d.tile.bg, border: d.line, muted: d.footer.navInk },
    tiles: { ...c, surface: d.tile.bg, border: d.tile.line },
    pageBg: d.page ?? c.bg,
    line: d.line,
    footBg: d.footer.bg as string | undefined,
    footInk: d.footer.ink,
  };
}
type Zones = ReturnType<typeof zonePalettes>;
/** Kopfband: Grund und Kante darunter (Linie, Schatten oder keine); ohne design die Linie der Shell */
function headBand(z: Zones): CSSProperties {
  const d = z.design;
  if (!d) return { borderBottom: `1px solid ${z.line}` };
  return {
    background: d.header.bg,
    color: d.header.ink,
    borderBottom: d.header.rule === 'line' ? `1px solid ${d.line}` : 'none',
    boxShadow: d.header.rule === 'shadow' ? HEADER_SHADOW : undefined,
    zIndex: 3,
  };
}
/** Kachel: Grund, Rahmen oder Schatten, Radius (Basis-px mal k) */
function tileBox(z: Zones, c: Palette, k: number, radius: number, pad: number, line = 1, shadow = true): CSSProperties {
  const d = z.design;
  if (!d) return { background: c.surface, border: `${line}px solid ${c.border}`, borderRadius: Math.round(radius * k), padding: pad, ...(shadow ? { boxShadow: c.tileShadow } : {}) };
  return {
    background: d.tile.bg,
    border: `${line}px solid ${d.tile.style === 'border' ? d.tile.line : 'transparent'}`,
    borderRadius: Math.round((d.tile.radius ?? radius) * k),
    padding: pad,
    boxShadow: d.tile.shadow,
  };
}

/** Viele Werte: Liste bzw. Auswahlfeld statt Knöpfen */
const MAX_PILLS = 12;
const resolutions = (t: DwgUiText): { id: DwgResolution; label: string; title: string }[] => [
  { id: 'fullhd', label: 'FHD', title: t.fullhd },
  { id: 'hd', label: 'HD', title: t.hd },
  { id: 'responsive', label: t.fluid, title: t.fluidTitle },
];

/** Sprache und Gebietsschema für Texte und Werte im Rahmen */
interface Loc {
  t: DwgUiText;
  lang: DwgLang;
  locale?: string;
}

/** Einstellung je Browser merken (Auflösung, Kopfzeilen); ohne Speicher (privat, Tests) einfach nicht */
function stored<T extends string>(key: string, allowed: readonly T[]): T | null {
  try {
    const v = window.localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : null;
  } catch {
    return null;
  }
}
function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ohne Speicher */
  }
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const w = Math.floor(node.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    if (typeof ResizeObserver === 'undefined') {
      const frame = requestAnimationFrame(measure);
      window.addEventListener('resize', measure);
      return () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('resize', measure);
      };
    }
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** Knopf in Pillenform; `k` skaliert Schrift und Abstände (Bühne: Seitenpixel) */
function pill(c: Palette, active: boolean, k = 1): CSSProperties {
  return {
    font: `500 ${12 * k}px/${16 * k}px ${FONT}`,
    padding: `${4 * k}px ${9 * k}px`,
    borderRadius: 999,
    border: `${Math.max(1, Math.round(k))}px solid ${active ? c.accent : c.border}`,
    background: active ? c.accentSoft : c.surface,
    color: active ? c.accentStrong : c.text,
    cursor: 'pointer',
  };
}

interface SlicerProps {
  slicer: DwgSlicerSpec;
  /** Datentyp der Slicer-Spalte aus dem TMDL, wenn bekannt */
  type?: string;
  value: DaxValue[];
  connection: string;
  c: Palette;
  k: number;
  showEmpty: boolean;
  onChange: (next: DaxValue[]) => void;
  loc: Loc;
}

function DwgSlicer({ slicer, type, value, connection, c, k, showEmpty, onChange, loc }: SlicerProps) {
  const { t, lang, locale } = loc;
  const fmt = (v: DaxValue) => formatSlicerValue(v, lang, locale);
  const query = useMemo(() => slicerQuery(slicer), [slicer]);
  const { data, isLoading, error } = useSemanticModelQuery({ connection, query });
  const all = useMemo(() => (data?.status === 'success' ? slicerValues(data.table, slicer, type) : []), [data, slicer, type]);
  // leere Werte („(leer)“ aus Zeilen ohne Kunde/Produkt) ausblenden, außer gewünscht oder gerade gewählt
  const values = useMemo(
    () => (showEmpty || slicer.showEmpty ? all : all.filter((v) => !isEmptyValue(v) || value.some(isEmptyValue))),
    [all, showEmpty, slicer.showEmpty, value]
  );
  const message = error?.message ?? (data?.status === 'error' ? data.error.message : null);
  const isOn = (v: DaxValue) => value.some((x) => formatSlicerValue(x) === formatSlicerValue(v) && typeof x === typeof v);
  const summary = value.length === 0 ? t.all : value.length === 1 ? fmt(value[0]) : t.selected(value.length);
  const small = `400 ${12 * k}px/${16 * k}px ${FONT}`;

  return (
    <fieldset data-dwg-slicer={slicer.label} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <legend
        style={{
          display: 'flex',
          width: '100%',
          justifyContent: 'space-between',
          gap: 8 * k,
          padding: 0,
          marginBottom: 6 * k,
          font: `600 ${12 * k}px/${16 * k}px ${FONT}`,
          color: c.text,
        }}
      >
        <span>{slicer.label}</span>
        <span style={{ fontWeight: 400, color: c.muted }}>{summary}</span>
      </legend>
      {isLoading && <p style={{ margin: 0, font: small, color: c.muted }}>{t.loading}</p>}
      {message && (
        <p role="alert" style={{ margin: 0, font: small, color: c.accent }}>
          {t.valuesMissing}: {message}
        </p>
      )}
      {!isLoading && !message && values.length <= MAX_PILLS && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 * k }}>
          <button type="button" aria-pressed={value.length === 0} style={pill(c, value.length === 0, k)} onClick={() => onChange([])}>
            {t.all}
          </button>
          {values.map((v) => (
            <button
              key={`${typeof v}:${String(v)}`}
              type="button"
              data-value={valueText(v)}
              aria-pressed={isOn(v)}
              style={pill(c, isOn(v), k)}
              onClick={() => onChange(toggleSlicerValue(slicer, value, v))}
            >
              {fmt(v)}
            </button>
          ))}
        </div>
      )}
      {!isLoading && !message && values.length > MAX_PILLS && !slicer.multi && (
        <select
          aria-label={slicer.label}
          value={value.length ? String(values.findIndex((v) => isOn(v))) : ''}
          onChange={(e) => onChange(e.target.value === '' ? [] : [values[Number(e.target.value)]])}
          style={{
            width: '100%',
            font: `400 ${13 * k}px ${FONT}`,
            padding: `${6 * k}px ${8 * k}px`,
            borderRadius: 6 * k,
            border: `1px solid ${c.border}`,
            background: c.surface,
            color: c.text,
          }}
        >
          <option value="">{t.all}</option>
          {values.map((v, i) => (
            <option key={`${typeof v}:${String(v)}`} value={String(i)}>
              {fmt(v)}
            </option>
          ))}
        </select>
      )}
      {!isLoading && !message && values.length > MAX_PILLS && slicer.multi && (
        <div
          style={{
            maxHeight: 220 * k,
            overflowY: 'auto',
            border: `1px solid ${c.border}`,
            borderRadius: 6 * k,
            background: c.surface,
            padding: `${4 * k}px 0`,
          }}
        >
          {values.map((v) => (
            <label
              key={`${typeof v}:${String(v)}`}
              style={{ display: 'flex', gap: 8 * k, alignItems: 'center', padding: `${3 * k}px ${10 * k}px`, font: `400 ${13 * k}px/${18 * k}px ${FONT}`, color: c.text }}
            >
              <input
                type="checkbox"
                data-value={valueText(v)}
                checked={isOn(v)}
                onChange={() => onChange(toggleSlicerValue(slicer, value, v))}
                style={{ accentColor: c.accent }}
              />
              {fmt(v)}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** id des Filter-Panels (aria-controls der Knöpfe zum Ein- und Ausklappen) */
const PANEL_ID = 'dwg-filter-panel';
/** Tastenkürzel zum Ein- und Ausklappen (ohne Umschalt-, Strg-, Alt- und Meta-Taste, nicht in Eingabefeldern) */
const PANEL_KEY = 'f';
/** So oft darf die Bühne je Seite und Panelzustand für die gemeldete Höhe eines Visuals wachsen */
const NEED_STEPS = 3;

/** Linien-Icons ohne Bibliothek (die Vorlagen laufen auch ohne lucide-react) */
function Icon({ d, size }: { d: string; size: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
      <path d={d} />
    </svg>
  );
}
const ICON_COLLAPSE = 'M11 17l-5-5 5-5M18 17l-5-5 5-5';
const ICON_FILTER = 'M3 5h18l-7 8.5V19l-4 2v-7.5z';

function smallButton(c: Palette, k: number, active: boolean): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5 * k,
    font: `500 ${12 * k}px/${16 * k}px ${FONT}`,
    padding: `${4 * k}px ${8 * k}px`,
    borderRadius: 6 * k,
    border: `1px solid ${c.border}`,
    background: 'transparent',
    color: active ? c.accentStrong : c.muted,
    cursor: active ? 'pointer' : 'default',
    opacity: active ? 1 : 0.6,
    whiteSpace: 'nowrap',
  };
}

interface PanelProps {
  app: DwgAppSpec;
  state: DwgSlicerState;
  setState: (fn: (prev: DwgSlicerState) => DwgSlicerState) => void;
  defaults: DwgSlicerState;
  connection: string;
  c: Palette;
  k: number;
  style: CSSProperties;
  /** eingeklappt: bleibt eingehängt (keine neuen Abfragen der Werte), nur unsichtbar */
  collapsed: boolean;
  onCollapse: () => void;
  collapseRef: Ref<HTMLButtonElement>;
  loc: Loc;
  /** gespeicherte Filter im Panel (Chip-Zeile ausgeblendet, app.chipRow false) */
  saved?: ReactNode;
}

/** Filter-Panel: gespeicherte Filter (ohne Chip-Zeile), Slicer, Zurücksetzen, leere Werte einblenden, Einklappen */
function FilterPanel({ app, state, setState, defaults, connection, c, k, style, collapsed, onCollapse, collapseRef, loc, saved }: PanelProps) {
  const { t } = loc;
  const [showEmpty, setShowEmpty] = useState(false);
  const changed = app.slicers.some((s) => !sameValues(state[s.column] ?? [], defaults[s.column] ?? []));
  return (
    <aside
      id={PANEL_ID}
      aria-label={t.filters}
      data-dwg-filter-panel=""
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 16 * k, ...style, ...(collapsed ? { display: 'none' } : {}) }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 * k }}>
        <h2 style={{ margin: 0, marginRight: 'auto', font: `700 ${12 * k}px/${16 * k}px ${FONT}`, letterSpacing: '0.08em', textTransform: 'uppercase', color: c.muted }}>
          {t.filters}
        </h2>
        <button
          type="button"
          disabled={!changed}
          onClick={() => setState(() => defaults)}
          style={smallButton(c, k, changed)}
        >
          {t.reset}
        </button>
        <button
          ref={collapseRef}
          type="button"
          data-dwg-toggle="panel"
          aria-expanded={true}
          aria-controls={PANEL_ID}
          aria-keyshortcuts="F"
          aria-label={t.collapseLabel}
          title={t.collapseTitle}
          onClick={onCollapse}
          style={{ ...smallButton(c, k, true), color: c.text, padding: `${4 * k}px ${6 * k}px` }}
        >
          <Icon d={ICON_COLLAPSE} size={14 * k} />
        </button>
      </div>
      {saved && (
        <section aria-label={t.savedFilters} data-dwg-saved-in-panel="">
          <h3 style={{ margin: `0 0 ${6 * k}px`, font: `600 ${11 * k}px/${15 * k}px ${FONT}`, color: c.muted }}>{t.savedFilters}</h3>
          {saved}
        </section>
      )}
      {app.slicers.map((s) => (
        <DwgSlicer
          key={s.column}
          slicer={s}
          type={columnType(app.columnTypes, s.column)}
          value={state[s.column] ?? []}
          connection={connection}
          c={c}
          k={k}
          showEmpty={showEmpty}
          onChange={(next) => setState((prev) => ({ ...prev, [s.column]: next }))}
          loc={loc}
        />
      ))}
      <label style={{ display: 'flex', gap: 6 * k, alignItems: 'center', font: `400 ${12 * k}px/${16 * k}px ${FONT}`, color: c.muted }}>
        <input
          type="checkbox"
          data-dwg-toggle="empty"
          checked={showEmpty}
          onChange={(e) => setShowEmpty(e.target.checked)}
          style={{ accentColor: c.accent }}
        />
        {t.showEmpty}
      </label>
    </aside>
  );
}

interface BarProps {
  app: DwgAppSpec;
  page: DwgPageSpec;
  state: DwgSlicerState;
  setState: (fn: (prev: DwgSlicerState) => DwgSlicerState) => void;
  defaults: DwgSlicerState;
  c: Palette;
  k: number;
  isDark: boolean;
  /** Bühne: eine Zeile in fester Höhe (FILTER_BAR_H), sonst umbrechen */
  height?: number;
  onOpen: () => void;
  openRef: Ref<HTMLButtonElement>;
  loc: Loc;
}

/**
 * Filterleiste bei eingeklapptem Panel: „Filter“ öffnet das Panel, aktive Slicer als Chips mit × (hebt den Filter auf,
 * Auswahl „Alle“), feste Filter der Spec ohne ×, Zurücksetzen auf die Vorgaben.
 */
function FilterBar({ app, page, state, setState, defaults, c, k, isDark, height, onOpen, openRef, loc }: BarProps) {
  const { t, lang, locale } = loc;
  const chips = slicerChips(app.slicers, state, defaults, lang, locale);
  const changed = app.slicers.some((s) => !sameValues(state[s.column] ?? [], defaults[s.column] ?? []));
  const bar = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={bar}
      data-dwg-filterbar=""
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8 * k,
        flexWrap: height ? 'nowrap' : 'wrap',
        ...(height ? { height, overflow: 'hidden' } : { marginTop: 10 * k }),
      }}
    >
      <button
        ref={openRef}
        type="button"
        data-dwg-toggle="filter"
        aria-expanded={false}
        aria-controls={PANEL_ID}
        aria-keyshortcuts="F"
        title={t.openTitle}
        onClick={onOpen}
        style={{
          ...smallButton(c, k, true),
          font: `600 ${12 * k}px/${16 * k}px ${FONT}`,
          color: c.onAccent,
          background: c.accentStrong,
          borderColor: c.accentStrong,
        }}
      >
        <Icon d={ICON_FILTER} size={13 * k} />
        {t.filters}
        {chips.length > 0 && <span aria-label={t.active(chips.length)}>({chips.length})</span>}
      </button>
      <SlicerChipList
        chips={chips}
        onRemove={(column) => setState((prev) => ({ ...prev, [column]: [] }))}
        fallback={() => bar.current?.querySelector<HTMLButtonElement>('[data-dwg-toggle=filter]')}
        c={c}
        k={k}
        t={t}
        nowrap={!!height}
      />
      {chips.length === 0 && <span style={{ font: `400 ${11.5 * k}px/${15 * k}px ${FONT}`, color: c.muted, whiteSpace: 'nowrap' }}>{t.noFilter}</span>}
      <FixedFilterChips
        page={page}
        isDark={isDark}
        k={k * 0.95}
        colors={{ text: c.text, muted: c.muted, border: c.border, surface: c.surface }}
        style={{ flexWrap: height ? 'nowrap' : 'wrap' }}
        lang={lang}
        locale={locale}
      />
      {changed && (
        <button type="button" data-dwg-reset="" onClick={() => setState(() => defaults)} style={{ ...smallButton(c, k, true), marginLeft: 'auto' }}>
          {t.reset}
        </button>
      )}
    </div>
  );
}

/**
 * Aktive Slicer als Chips mit × (hebt den Filter auf, Auswahl „Alle“): Filterleiste im Querformat und Chip-Zeile im
 * Handy. Nach dem Entfernen wandert der Fokus zum nächsten Chip, sonst zum vorigen, sonst auf `fallback`.
 */
function SlicerChipList({
  chips,
  onRemove,
  fallback,
  c,
  k,
  t,
  nowrap,
  style,
}: {
  chips: DwgSlicerChip[];
  onRemove: (column: string) => void;
  fallback: () => HTMLElement | null | undefined;
  c: Palette;
  k: number;
  t: DwgUiText;
  nowrap?: boolean;
  style?: CSSProperties;
}) {
  const list = useRef<HTMLUListElement>(null);
  const remove = (column: string, index: number) => {
    onRemove(column);
    // der Knopf × verschwindet mit dem Chip
    requestAnimationFrame(() => {
      const left = [...(list.current?.querySelectorAll<HTMLButtonElement>('button[data-dwg-chip-remove]') ?? [])];
      (left[Math.min(index, left.length - 1)] ?? fallback())?.focus();
    });
  };
  const font = `500 ${11.5 * k}px/${15 * k}px ${FONT}`;
  return (
    <ul ref={list} aria-label={t.activeFilters} style={{ display: 'flex', flexWrap: nowrap ? 'nowrap' : 'wrap', gap: 6 * k, margin: 0, padding: 0, listStyle: 'none', minWidth: 0, ...style }}>
      {chips.map((chip, i) => (
        <li
          key={chip.column}
          data-dwg-filter-chip={chip.column}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2 * k,
            padding: `${1 * k}px ${2 * k}px ${1 * k}px ${9 * k}px`,
            borderRadius: 999,
            border: `${Math.max(1, Math.round(k * 0.8))}px solid ${chip.changed ? c.accent : c.border}`,
            background: chip.changed ? c.accentSoft : c.surface,
            color: c.text,
            font,
            whiteSpace: 'nowrap',
          }}
        >
          <span>
            <span style={{ color: c.muted }}>{chip.label}:</span> {chip.values}
          </span>
          <button
            type="button"
            data-dwg-chip-remove={chip.column}
            aria-label={t.removeChip(chip.label, chip.values)}
            title={t.removeChipTitle}
            onClick={() => remove(chip.column, i)}
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 20 * k,
              height: 20 * k,
              padding: 0,
              border: 0,
              borderRadius: 999,
              background: 'transparent',
              color: c.muted,
              font: `500 ${14 * k}px/1 ${FONT}`,
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Kopf der Seite: Kennung + Name, Gruppe, Ansichten-Schalter, feste Filter (rechts), Erklärtext; eingeklappt darunter die Filterleiste */
function PageHeader({
  page,
  c,
  k,
  isDark,
  style,
  bar,
  views,
  saved,
  loc,
}: {
  page: DwgPageSpec;
  c: Palette;
  k: number;
  isDark: boolean;
  style?: CSSProperties;
  /** Filterleiste (eingeklapptes Panel); die festen Filter stehen dann dort statt rechts neben dem Titel */
  bar?: ReactNode;
  /** Schalter der Ansichten dieser Seite */
  views?: ReactNode;
  /** gespeicherte Filter neben dem Titel (Chip-Zeile ausgeblendet, kein Filter-Panel) */
  saved?: ReactNode;
  loc: Loc;
}) {
  return (
    <div style={{ boxSizing: 'border-box', overflow: 'hidden', display: 'flex', flexDirection: 'column', ...style }}>
      <div style={{ margin: 0, display: 'flex', alignItems: 'baseline', gap: 12 * k, flexWrap: 'wrap' }}>
        <span data-dwg-title="" style={{ font: `700 ${15 * k}px/${20 * k}px ${FONT}`, letterSpacing: '-0.01em', color: c.text }}>
          {pageLabel(page.viewGroup ? { ...page, name: page.name.replace(/\s+·\s+[^·]+$/, '') } : page)}
        </span>
        {page.group && <span style={{ font: `600 ${11 * k}px/${16 * k}px ${FONT}`, letterSpacing: '0.04em', color: c.accent }}>{page.group}</span>}
        {views && <span style={{ alignSelf: 'center' }}>{views}</span>}
        {saved && <span style={{ alignSelf: 'center', minWidth: 0 }}>{saved}</span>}
        {!bar && (
          <FixedFilterChips
            page={page}
            isDark={isDark}
            k={k * 0.9}
            colors={{ text: c.text, muted: c.muted, border: c.border, surface: c.surface }}
            style={{ marginLeft: 'auto', alignSelf: 'center' }}
            lang={loc.lang}
            locale={loc.locale}
          />
        )}
      </div>
      {page.description && (
        <p data-dwg-description="" style={{ margin: `${3 * k}px 0 0`, font: `400 ${10.5 * k}px/${15 * k}px ${FONT}`, color: c.muted }}>
          {page.description}
        </p>
      )}
      {bar && <div style={{ marginTop: 'auto' }}>{bar}</div>}
    </div>
  );
}

/** id des Seitenmenüs (aria-controls von ☰ und der Anzeige der aktuellen Seite) */
const MENU_ID = 'dwg-page-menu';
const ICON_MENU = 'M4 6h16M4 12h16M4 18h16';
const ICON_PREV = 'M15 18l-6-6 6-6';
const ICON_NEXT = 'M9 18l6-6-6-6';

/** Name einer Seite ohne vorangestellte Template-Kennung */
const pageName = (p: DwgPageSpec) => (p.template ? pageLabel(p).slice(p.template.length).trim() || p.name : p.name);

interface MenuProps {
  groups: { group: string; pages: DwgPageSpec[] }[];
  page: DwgPageSpec;
  c: Palette;
  narrow: boolean;
  /** Platz unter der Kopfleiste (das Menü scrollt darin, die Seite nicht) */
  maxHeight: number;
  onClose: (focusToggle: boolean) => void;
  t: DwgUiText;
}

/**
 * Seitenmenü als Popup unter der Kopfleiste: alle Seiten nach Gruppen in Spalten, Suchfeld (Kennung, Name, Gruppe),
 * aktuelle Seite markiert. Auswahl, Esc und Klick daneben schließen es.
 */
function PageMenu({ groups, page, c, narrow, maxHeight, onClose, t }: MenuProps) {
  const [q, setQ] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    search.current?.focus();
  }, []);
  const needle = q.trim().toLowerCase();
  const shown = groups
    .map((g) => ({
      group: g.group,
      pages: needle ? g.pages.filter((p) => `${pageLabel(p)} ${g.group}`.toLowerCase().includes(needle)) : g.pages,
    }))
    .filter((g) => g.pages.length > 0);
  const total = shown.reduce((n, g) => n + g.pages.length, 0);
  const first = () => list.current?.querySelector<HTMLAnchorElement>('a[href]') ?? null;
  return (
    <div
      data-dwg-menu=""
      style={{
        position: 'absolute',
        top: '100%',
        left: narrow ? 8 : 16,
        right: narrow ? 8 : undefined,
        width: narrow ? undefined : 'min(1600px, calc(100vw - 32px))',
        maxHeight,
        overflowY: 'auto',
        boxSizing: 'border-box',
        marginTop: 6,
        padding: '14px 16px 16px',
        background: c.surface,
        border: `1px solid ${c.border}`,
        borderRadius: 10,
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.18)',
        zIndex: 30,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <input
          ref={search}
          type="search"
          value={q}
          aria-label={t.searchLabel}
          placeholder={t.searchPlaceholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              first()?.click();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              first()?.focus();
            }
          }}
          style={{
            flex: '1 1 auto',
            maxWidth: 360,
            font: `400 13px/18px ${FONT}`,
            padding: '6px 10px',
            borderRadius: 6,
            border: `1px solid ${c.border}`,
            background: c.bg,
            color: c.text,
          }}
        />
        <span style={{ font: `400 12px/16px ${FONT}`, color: c.muted }}>{needle ? t.hits(total) : t.pageCount(total)}</span>
        <button
          type="button"
          aria-label={t.closeMenu}
          title={t.closeTitle}
          onClick={() => onClose(true)}
          style={{ ...smallButton(c, 1, true), marginLeft: 'auto', color: c.text, font: `500 16px/16px ${FONT}`, padding: '4px 8px' }}
        >
          ×
        </button>
      </div>
      <nav
        ref={list}
        id={MENU_ID}
        aria-label={t.pages}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '14px 20px' }}
      >
        {shown.map((g) => {
          const here = g.pages.includes(page);
          return (
            <section key={g.group} aria-label={g.group}>
              <h2
                data-dwg-nav-group=""
                style={{
                  margin: '0 0 6px',
                  padding: '0 8px',
                  font: `700 11px/16px ${FONT}`,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: here ? c.accentStrong : c.muted,
                }}
              >
                {g.group}
              </h2>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                {g.pages.map((p) => {
                  const on = p === page;
                  return (
                    <li key={pageId(p)}>
                      <a
                        href={`#${pageId(p)}`}
                        aria-current={on ? 'page' : undefined}
                        title={pageLabel(p)}
                        onClick={() => onClose(false)}
                        style={{
                          display: 'flex',
                          gap: 8,
                          alignItems: 'baseline',
                          padding: '3px 8px',
                          borderRadius: 6,
                          textDecoration: 'none',
                          font: `${on ? 600 : 400} 13px/18px ${FONT}`,
                          color: on ? c.accentStrong : c.text,
                          background: on ? c.accentSoft : 'transparent',
                        }}
                      >
                        {p.template && <span style={{ flex: 'none', minWidth: 38, fontWeight: 700 }}>{p.template}</span>}
                        <span style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pageName(p)}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {shown.length === 0 && <p style={{ margin: 0, font: `400 13px/18px ${FONT}`, color: c.muted }}>{t.noMatch}</p>}
      </nav>
    </div>
  );
}

/** Gespeicherte Filter als Chip-Zeile (MockupKitchen: zones.chips.views): Klick wendet an, erneuter Klick hebt auf */
function SavedFilterChips({
  app,
  active,
  onApply,
  c,
  k,
  t,
  style,
}: {
  app: DwgAppSpec;
  /** Name des geltenden gespeicherten Filters */
  active: string | null;
  onApply: (name: string | null) => void;
  c: Palette;
  k: number;
  t: DwgUiText;
  style?: CSSProperties;
}) {
  const saved = app.savedFilters ?? [];
  if (!saved.length) return null;
  return (
    <div
      role="group"
      aria-label={t.savedFilters}
      data-dwg-saved-filters=""
      style={{ boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 8 * k, overflowX: 'auto', whiteSpace: 'nowrap', ...style }}
    >
      {saved.map((v) => {
        const on = active === v.name;
        return (
          <button
            key={v.name}
            type="button"
            data-dwg-saved={v.name}
            aria-pressed={on}
            title={t.savedFilterTitle(v.name, on)}
            onClick={() => onApply(on ? null : v.name)}
            style={{ ...pill(c, on, k), flex: 'none', fontWeight: on ? 600 : 500 }}
          >
            {v.name}
          </button>
        );
      })}
    </div>
  );
}

/** Schalter der Ansichten einer Seite (gleiche viewGroup): Links auf die Ansichten, die Filter bleiben */
function ViewSwitch({ views, page, c, k, t, style }: { views: DwgPageSpec[]; page: DwgPageSpec; c: Palette; k: number; t: DwgUiText; style?: CSSProperties }) {
  if (views.length < 2) return null;
  return (
    <nav aria-label={t.views} data-dwg-views="" style={{ display: 'flex', gap: 2 * k, padding: 2 * k, borderRadius: 8 * k, background: c.bg, border: `1px solid ${c.border}`, ...style }}>
      {views.map((v) => {
        const on = v === page;
        return (
          <a
            key={pageId(v)}
            href={`#${pageId(v)}`}
            data-dwg-view={v.viewLabel ?? v.name}
            aria-current={on ? 'page' : undefined}
            style={{
              font: `${on ? 600 : 500} ${12 * k}px/${16 * k}px ${FONT}`,
              padding: `${4 * k}px ${10 * k}px`,
              borderRadius: 6 * k,
              textDecoration: 'none',
              whiteSpace: 'nowrap',
              background: on ? c.surface : 'transparent',
              color: on ? c.accentStrong : c.muted,
              boxShadow: on ? `0 0 0 1px ${c.border}` : 'none',
            }}
          >
            {v.viewLabel ?? v.name}
          </a>
        );
      })}
    </nav>
  );
}

/** Tab-Leiste unten (bis zu TAB_MAX Seiten), aktive Seite in Akzentfarbe mit Strich oben */
function TabBar({ pages, current, c, k, t, style }: { pages: DwgPageSpec[]; current: DwgPageSpec; c: Palette; k: number; t: DwgUiText; style?: CSSProperties }) {
  return (
    <nav
      aria-label={t.pages}
      data-dwg-tabbar=""
      style={{ boxSizing: 'border-box', display: 'flex', alignItems: 'stretch', background: c.surface, borderTop: `1px solid ${c.border}`, ...style }}
    >
      {pages.map((p) => {
        const on = p === current;
        return (
          <a
            key={pageId(p)}
            href={`#${pageId(p)}`}
            data-dwg-tab={pageId(p)}
            aria-current={on ? 'page' : undefined}
            style={{
              flex: '1 1 0',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4 * k,
              textDecoration: 'none',
              color: on ? c.accentStrong : c.muted,
              borderTop: `${Math.max(2, Math.round(3 * k))}px solid ${on ? c.accent : 'transparent'}`,
              font: `${on ? 700 : 500} ${12 * k}px/${16 * k}px ${FONT}`,
            }}
          >
            <span aria-hidden style={{ width: 6 * k, height: 6 * k, borderRadius: 999, background: on ? c.accent : c.border }} />
            <span style={{ maxWidth: '92%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pageName(p)}</span>
          </a>
        );
      })}
    </nav>
  );
}

/** id des Burger-Panels (aria-controls des Knopfs im Kopf) */
const BURGER_ID = 'dwg-burger';

/**
 * Burger-Menü über der Seite (Handy): alle Seiten nach Gruppen, gespeicherte Filter und das Filter-Panel mit den Slicern.
 * Das Filter-Panel bleibt eingehängt, wenn das Menü zu ist (keine neuen Abfragen der Wertelisten).
 */
function BurgerPanel({
  app,
  page,
  open,
  onClose,
  saved,
  panel,
  c,
  t,
  lang,
}: {
  app: DwgAppSpec;
  page: DwgPageSpec;
  open: boolean;
  onClose: (focusToggle: boolean) => void;
  saved: ReactNode;
  panel: ReactNode;
  c: Palette;
  t: DwgUiText;
  lang: DwgLang;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('a[aria-current], a[href]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const root = viewRoot(app.pages, page);
  return (
    <div data-dwg-burger={open ? 'open' : 'closed'} style={open ? { position: 'fixed', inset: 0, zIndex: 40 } : { display: 'none' }}>
      <div aria-hidden onClick={() => onClose(false)} style={{ position: 'absolute', inset: 0, background: 'rgba(0, 0, 0, 0.32)' }} />
      <div
        ref={box}
        id={BURGER_ID}
        role="dialog"
        aria-modal="true"
        aria-label={t.menu}
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          width: 'min(360px, 88vw)',
          boxSizing: 'border-box',
          overflowY: 'auto',
          padding: '14px 16px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          background: c.surface,
          color: c.text,
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden style={{ flex: 'none', width: 6, height: 20, borderRadius: 2, background: c.accent }} />
          <strong style={{ font: `700 16px/20px ${FONT}`, marginRight: 'auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{app.name}</strong>
          <button
            type="button"
            data-dwg-burger-close=""
            aria-label={t.closeBurger}
            title={t.closeTitle}
            onClick={() => onClose(true)}
            style={{ ...smallButton(c, 1, true), color: c.text, font: `500 18px/18px ${FONT}`, padding: '4px 9px' }}
          >
            ×
          </button>
        </div>
        <nav aria-label={t.pages} data-dwg-burger-pages="">
          {navGroups(app.pages, lang).map((g) => (
            <section key={g.group} aria-label={g.group} style={{ marginBottom: 8 }}>
              <h2 style={{ margin: '0 0 4px', font: `700 11px/16px ${FONT}`, letterSpacing: '0.06em', textTransform: 'uppercase', color: c.muted }}>{g.group}</h2>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                {g.pages.map((p) => {
                  const on = p === root;
                  return (
                    <li key={pageId(p)}>
                      <a
                        href={`#${pageId(p)}`}
                        aria-current={on ? 'page' : undefined}
                        onClick={() => onClose(false)}
                        style={{
                          display: 'block',
                          padding: '8px 10px',
                          borderRadius: 8,
                          textDecoration: 'none',
                          font: `${on ? 600 : 400} 15px/20px ${FONT}`,
                          color: on ? c.accentStrong : c.text,
                          background: on ? c.accentSoft : 'transparent',
                        }}
                      >
                        {pageLabel(p)}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>
        {(app.savedFilters ?? []).length > 0 && (
          <section aria-label={t.savedFilters}>
            <h2 style={{ margin: '0 0 8px', font: `700 11px/16px ${FONT}`, letterSpacing: '0.06em', textTransform: 'uppercase', color: c.muted }}>{t.savedFilters}</h2>
            {saved}
          </section>
        )}
        {panel}
      </div>
    </div>
  );
}

interface ShellProps {
  app: DwgAppSpec;
  connection: string;
  isDark: boolean;
  /** Titel oben links (Standard: Name der Spec) */
  title?: string;
  subtitle?: string;
  /** rechts in der Kopfleiste, z. B. Umschalter hell/dunkel */
  actions?: ReactNode;
  /** Fußtext (Standard: footer der Spec) */
  footer?: ReactNode;
}

/** Drill-through, solange die Zielseite offen ist: Ausgangsseite (pageId) und die Filter der Drill-Felder */
interface DwgDrill {
  target: string;
  from: string;
  fromName: string;
  filters: DaxFilter[];
  label: string;
}

/** Zurück-Knopf und Chip der Drill-Filter im Seitenkopf einer Drill-through-Seite */
function DrillBar({ drill, c, k, t, style }: { drill: DwgDrill; c: Palette; k: number; t: DwgUiText; style?: CSSProperties }) {
  return (
    <span data-dwg-drillbar="" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 * k, flexWrap: 'wrap', ...style }}>
      <a
        href={`#${drill.from}`}
        data-dwg-drill-back=""
        aria-label={t.drillBackTo(drill.fromName)}
        title={t.drillBackTo(drill.fromName)}
        style={{ ...pill(c, false, k), display: 'inline-flex', alignItems: 'center', gap: 4 * k, textDecoration: 'none' }}
      >
        <Icon d={ICON_PREV} size={14 * k} />
        {t.drillBack}
      </a>
      <span data-dwg-drill-filter="" title={t.drillChipTitle} style={{ ...pill(c, true, k), cursor: 'default' }}>
        {drill.label}
      </span>
    </span>
  );
}

export function DwgShell({ app, connection, isDark, title, subtitle, actions, footer }: ShellProps) {
  const c = withAccent(palette(isDark), isDark ? null : app.colors?.accent);
  const zp = zonePalettes(c, isDark ? undefined : app.design);
  const lang: DwgLang = app.lang ?? 'de';
  const loc = useMemo<Loc>(() => ({ t: uiText(lang), lang, locale: app.locale }), [lang, app.locale]);
  const t = loc.t;
  const { ref, width } = useWidth();
  const [page, setPage] = useState(() => findPage(app, typeof window === 'undefined' ? '' : window.location.hash));
  const [state, setState] = useState<DwgSlicerState>(() => slicerDefaults(app.slicers, app.columnTypes));
  // Handy-Apps bleiben im Hochformat; im Querformat gilt die gemerkte Auflösung
  const phone = app.resolution === 'phone';
  const [resolution, setResolution] = useState<DwgResolution>(() =>
    phone ? 'phone' : (stored('dwg-resolution', ['fullhd', 'hd', 'responsive'] as const) ?? app.resolution ?? 'fullhd')
  );
  const [headers, setHeaders] = useState<boolean>(() => {
    const v = stored('dwg-visual-headers', ['on', 'off'] as const);
    return v ? v === 'on' : Boolean(app.visualHeaders);
  });

  // Drill-through: gilt, solange die Zielseite offen ist; jeder andere Seitenwechsel (Zurück, Menü, Link) hebt ihn auf
  const [drill, setDrill] = useState<DwgDrill | null>(null);
  useEffect(() => {
    const onHash = () => {
      const next = findPage(app, window.location.hash);
      setPage(next);
      setDrill((d) => (d && d.target === pageId(next) ? d : null));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [app]);
  const onDrill = useCallback(
    (target: DwgPageSpec, drillFilters: DaxFilter[]) => {
      const from = viewRoot(app.pages, page);
      setDrill({ target: pageId(target), from: pageId(page), fromName: pageLabel(from), filters: drillFilters, label: drillLabel(drillFilters, lang, app.locale) });
      setPage(target);
      if (typeof window !== 'undefined') window.location.hash = `#${pageId(target)}`;
    },
    [app.pages, app.locale, page, lang]
  );
  const activeDrill = drill && drill.target === pageId(page) ? drill : null;

  const defaults = useMemo(() => slicerDefaults(app.slicers, app.columnTypes), [app.slicers, app.columnTypes]);
  // gespeicherte Filter: setzen die Slicer (übrige auf Vorgabe) und ggf. weitere Filter; sie gelten, solange die
  // Slicer-Auswahl dazu passt (ein Slicer-Wechsel von Hand hebt sie auf)
  const [saved, setSaved] = useState<{ name: string; extra: DaxFilter[] } | null>(null);
  const savedSpec = saved ? (app.savedFilters ?? []).find((v) => v.name === saved.name) : undefined;
  const activeSaved = savedSpec && savedFilterActive(savedSpec, app.slicers, state, defaults, app.columnTypes) ? savedSpec.name : null;
  const applySaved = (name: string | null) => {
    const v = name ? (app.savedFilters ?? []).find((x) => x.name === name) : undefined;
    if (!v) {
      setState(() => defaults);
      setSaved(null);
      return;
    }
    const r = applySavedFilter(v, app.slicers, defaults, app.columnTypes);
    setState(() => r.state);
    setSaved({ name: v.name, extra: r.extra });
  };
  const extra = activeSaved && saved ? saved.extra : null;
  // Slicer, die von der Vorgabe abweichen (Zähler am Burger-Knopf); Zurücksetzen für den Leerzustand der Kacheln
  const changedCount = app.slicers.filter((s) => !sameValues(state[s.column] ?? [], defaults[s.column] ?? [])).length;
  const resetFilters = useCallback(() => setState(() => defaults), [defaults]);
  // eine Referenz je Auswahl: Theme, Fenstergröße, Auflösung und Kopfzeilen lösen keine neuen Abfragen aus
  const shellFilters = useMemo(
    () => [...slicerFilters(app.slicers, state, app.columnTypes), ...(extra ?? [])],
    [app.slicers, state, app.columnTypes, extra]
  );
  // auf einer Drill-through-Seite: Drill-Filter dazu (keepFilters false: nur sie)
  const keep = page.drillthrough?.keepFilters !== false;
  const filters = useMemo(
    () => (activeDrill ? [...(keep ? shellFilters : []), ...activeDrill.filters] : shellFilters),
    [activeDrill, keep, shellFilters]
  );
  const groups = navGroups(app.pages, lang);
  // Ansichten: Navigation zeigt die Hauptseite, der Schalter im Kopf die Ansichten
  const root = viewRoot(app.pages, page);
  const views = viewsOf(app.pages, page);
  const current = groups.find((g) => g.pages.includes(root)) ?? groups[0];
  const tabs = (app.navigation ?? (phone ? 'tabs' : 'menu')) === 'tabs' ? tabPages(app.pages) : [];
  const hasPanel = app.slicers.length > 0 && !phone;
  // Chip-Zeile ausgeblendet (MockupKitchen ab 0.13, app.chipRow false): gespeicherte Filter im Filter-Panel, ohne Panel
  // neben dem Seitentitel; im Handy nur im Burger-Menü
  const chipRow = app.chipRow !== false;
  const savedOff = !chipRow && (app.savedFilters ?? []).length > 0;
  const foot = footer ?? app.footer;
  const narrow = !phone && width > 0 && width < 900;
  const scaled = !phone && !narrow && resolution !== 'responsive' && Boolean(page.zones);
  // Kopfband in Zonentönen nur auf der Bühne (Full HD, HD); responsiv steht der Seitentitel auf dem Seitengrund
  const hc = scaled ? zp.head : c;

  // Filter-Panel ein- und ausklappen (Knopf, Taste F); Fokus wandert zum Gegenknopf, der Zustand gilt je Browser
  const [open, setOpen] = useState(() => stored('dwg-filter-panel', ['open', 'closed'] as const) !== 'closed');
  const collapsed = hasPanel && !open;
  const openRef = useRef<HTMLButtonElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const togglePanel = useCallback((focus: boolean) => {
    moveFocus.current = focus;
    setOpen((o) => {
      store('dwg-filter-panel', o ? 'closed' : 'open');
      return !o;
    });
  }, []);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (open ? collapseRef.current : openRef.current)?.focus();
  }, [open]);
  useEffect(() => {
    if (!hasPanel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== PANEL_KEY || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      // Fokus mitnehmen, wenn er im Panel bzw. auf einem der Knöpfe lag (sonst bleibt er, wo er ist)
      const inside = t && (t.closest(`#${PANEL_ID}`) || t.closest('[data-dwg-filterbar]'));
      togglePanel(Boolean(inside));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasPanel, togglePanel]);

  // Fensterhöhe unter der Kopfleiste: die Bühne passt sich ihr an, damit die ganze Seite ohne Scrollen sichtbar ist
  const topbar = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const measure = () => {
      const h = document.documentElement.clientHeight - (topbar.current?.offsetHeight ?? 0);
      if (h > 0) setRoom(h);
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver === 'undefined' || !topbar.current ? null : new ResizeObserver(measure);
    if (ro && topbar.current) ro.observe(topbar.current);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, []);

  // Bühne (fullhd/hd): Seite in Basisbreite, Zonen aus der Spec umgerechnet, als Ganzes skaliert
  // Seite in Bühnenpixeln: Zonen und Kacheln aus dem Pixelraster der Basisbreite (HD exakt im 1280er-Raster), auf die
  // Fensterhöhe eingepasst, eingeklappt ohne Filterzone
  const base = scaled ? RESOLUTION_WIDTH[resolution as 'fullhd' | 'hd'] : page.width;
  const sWidth = scaled && width > 0 ? stageScale(width, base) : 1;
  // unter MIN_STAGE_WIDTH scrollt die Bühne waagerecht: die Bildlaufleiste kostet Höhe
  const hScroll = scaled && width > 0 && Math.round(base * sWidth) > width ? 16 : 0;
  // Messungen einer vorigen Seite bzw. eines vorigen Panelzustands verwerfen (Schlüssel je Seite, Auflösung, Panel)
  const needKey = `${pageId(page)}|${base}|${collapsed ? 'zu' : 'auf'}`;
  const needKeyRef = useRef(needKey);
  useEffect(() => {
    needKeyRef.current = needKey;
  }, [needKey]);
  const [needs, setNeeds] = useState<{ key: string; steps: number; tiles: Record<string, number> }>({ key: '', steps: 0, tiles: {} });
  const onTileNeed = useCallback(
    (tile: string, h: number) => {
      if (needKeyRef.current !== needKey) return;
      setNeeds((prev) => {
        const same = prev.key === needKey;
        const cur = same ? prev.tiles : {};
        // höchstens NEED_STEPS Mal je Seite wachsen: ein Visual, das jede Höhe füllt, kann die Bühne nicht aufschaukeln
        if ((cur[tile] ?? 0) >= h || (same && prev.steps >= NEED_STEPS)) return prev;
        return { key: needKey, steps: (same ? prev.steps : 0) + 1, tiles: { ...cur, [tile]: Math.ceil(h) } };
      });
    },
    [needKey]
  );

  // Bühnenhöhe: auf das Fenster eingepasst (fitH), dazu die Höhe, die die Visuals melden (P&L, das trotz
  // layout.maximize einen Bildlauf braucht, z. B. ein hoher Baum). Dann wird die Bühne so viel höher, dass die Kachel
  // reicht, und skaliert etwas kleiner, damit sie ins Fenster passt. Je Seite, Auflösung und Panelzustand, nur wachsend.
  // Ein Memo mit den Rohwerten: dieselbe Seite behält ihr Objekt, Visuals rendern nur bei echten Änderungen neu.
  const { stage, fitH, needH } = useMemo(() => {
    const nominal = Math.round((page.height * base) / page.width);
    const fit = scaled ? fitHeight(room - hScroll, sWidth, nominal) : nominal;
    const fitted = scaled ? stagePage(page, base, app.chrome, { height: fit, collapsed }) : page;
    const content = fitted.zones?.content;
    let need = fit;
    if (scaled && content && needs.key === needKey) {
      let extra = 0;
      for (const [id, h] of Object.entries(needs.tiles)) {
        const t = fitted.tiles.find((x) => x.id === id);
        if (!t || h <= t.rect[3]) continue;
        // die Hauptkachel wächst um den fehlenden Betrag (absorbHeight); sonst wächst jede Rasterzeile anteilig
        const exact = h - t.rect[3] + 2;
        const grown = stagePage(page, base, app.chrome, { height: fit + exact, collapsed }).tiles.find((x) => x.id === id);
        extra = Math.max(extra, grown && grown.rect[3] >= h ? exact : Math.ceil(((h - t.rect[3]) * content.h) / t.rect[3]) + 2);
      }
      need = Math.min(fit + extra, Math.round(nominal * 1.6));
    }
    const staged = need > fit ? stagePage(page, base, app.chrome, { height: need, collapsed }) : fitted;
    return { stage: staged, fitH: fit, needH: need };
  }, [scaled, page, base, app.chrome, room, hScroll, sWidth, collapsed, needs, needKey]);
  // höhere Bühne: so weit kleiner skalieren, dass sie wieder ins Fenster passt (mittig)
  const s = needH > fitH && room > 0 ? Math.max(0.4, Math.min(sWidth, (room - hScroll) / needH)) : sWidth;
  const z = stage.zones;
  const f = 1;
  const k = base / 1280;
  const stageH = stage.height;
  const px = (b: DwgBox): CSSProperties => ({
    position: 'absolute',
    boxSizing: 'border-box',
    left: Math.round(b.x * f),
    top: Math.round(b.y * f),
    width: Math.round(b.w * f),
    height: Math.round(b.h * f),
  });
  const m = z ? Math.round((z.content.x - (z.filter ? z.filter.x + z.filter.w : 0)) * f) : 0;
  const oneCol = narrow || !hasPanel || collapsed;

  const chooseResolution = (r: DwgResolution) => {
    setResolution(r);
    store('dwg-resolution', r);
  };
  const toggleHeaders = () => {
    setHeaders((h) => {
      store('dwg-visual-headers', h ? 'off' : 'on');
      return !h;
    });
  };
  // Navigation: eine Zeile mit ☰ (Seitenmenü als Popup), aktueller Seite und vorige/nächste Seite
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback((focusToggle: boolean) => {
    setMenu(false);
    if (focusToggle) menuButton.current?.focus();
  }, []);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu(true);
    };
    const onDown = (e: MouseEvent) => {
      if (topbar.current && !topbar.current.contains(e.target as Node)) closeMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [menu, closeMenu]);
  // Burger-Menü (Handy): über der Seite, Fokus zurück auf den Knopf
  const [burger, setBurger] = useState(false);
  const burgerButton = useRef<HTMLButtonElement>(null);
  const closeBurger = useCallback((focusToggle: boolean) => {
    setBurger(false);
    if (focusToggle) burgerButton.current?.focus();
  }, []);
  const nav = navPages(app.pages);
  const at = nav.indexOf(root);
  const prev = at > 0 ? nav[at - 1] : null;
  const next = at >= 0 && at < nav.length - 1 ? nav[at + 1] : null;
  const cn = zp.nav;
  const step = (p: DwgPageSpec | null, dir: 'prev' | 'next') =>
    p ? (
      <a
        href={`#${pageId(p)}`}
        data-dwg-step={dir}
        aria-label={dir === 'prev' ? t.prevPage(pageLabel(p)) : t.nextPage(pageLabel(p))}
        title={pageLabel(p)}
        style={{
          display: 'grid',
          placeItems: 'center',
          flex: 'none',
          width: 30,
          height: 30,
          borderRadius: 6,
          border: `1px solid ${cn.border}`,
          color: cn.text,
        }}
      >
        <Icon d={dir === 'prev' ? ICON_PREV : ICON_NEXT} size={16} />
      </a>
    ) : (
      <span aria-hidden style={{ display: 'grid', placeItems: 'center', flex: 'none', width: 30, height: 30, borderRadius: 6, border: `1px solid ${cn.border}`, color: cn.border }}>
        <Icon d={dir === 'prev' ? ICON_PREV : ICON_NEXT} size={16} />
      </span>
    );
  const ctl = (on: boolean): CSSProperties => ({
    font: `500 12px/16px ${FONT}`,
    padding: '4px 8px',
    border: 0,
    borderRadius: 5,
    background: on ? cn.surface : 'transparent',
    color: on ? cn.accentStrong : cn.muted,
    boxShadow: on ? `0 0 0 1px ${cn.border}` : 'none',
    cursor: 'pointer',
  });

  if (phone) {
    // Handy: Seite in 1080 Seitenpixeln, k = 2,7 (logisch 400), als Ganzes auf die Gerätebreite skaliert
    const sp = phoneScale(width);
    const kp = PHONE_FACTOR;
    const pz = page.zones;
    const savedChips = (
      <SavedFilterChips app={app} active={activeSaved} onApply={applySaved} c={c} k={1} t={t} style={{ flexWrap: 'wrap', whiteSpace: 'normal' }} />
    );
    const panel = app.slicers.length ? (
      <FilterPanel
        app={app}
        state={state}
        setState={setState}
        defaults={defaults}
        connection={connection}
        c={zp.filter}
        k={1}
        collapsed={false}
        onCollapse={() => closeBurger(true)}
        collapseRef={collapseRef}
        loc={loc}
        style={{ padding: 0 }}
      />
    ) : null;
    const box = (b: DwgBox): CSSProperties => ({ position: 'absolute', boxSizing: 'border-box', left: b.x, top: b.y, width: b.w, height: b.h });
    const phoneChips = slicerChips(app.slicers, state, defaults, lang, app.locale);
    return (
      <div
        ref={ref}
        data-dwg-shell=""
        lang={lang}
        data-dwg-mode="phone"
        style={{ minHeight: '100vh', background: isDark ? '#08090b' : '#e7e6e0', color: c.text, font: `400 14px/20px ${FONT}`, ...colorVars(app.colors) }}
      >
        <div data-dwg-body="" style={{ display: 'flex', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: Math.round(PHONE_WIDTH * sp), height: Math.round(page.height * sp) }}>
            <div
              data-dwg-stage=""
              data-dwg-scale={sp.toFixed(3)}
              style={{ position: 'absolute', left: 0, top: 0, width: page.width, height: page.height, transform: `scale(${sp})`, transformOrigin: '0 0', background: zp.pageBg, overflow: 'hidden' }}
            >
              {pz && (
                <header
                  data-dwg-phone-header=""
                  style={{ ...box(pz.header), display: 'flex', alignItems: 'center', gap: 12 * kp, padding: `0 ${pz.content.x}px`, background: zp.head.surface, color: zp.head.text, ...headBand(zp) }}
                >
                  <button
                    ref={burgerButton}
                    type="button"
                    data-dwg-burger-toggle=""
                    aria-expanded={burger}
                    aria-controls={BURGER_ID}
                    aria-label={changedCount ? `${t.openBurger} (${t.burgerCount(changedCount)})` : t.openBurger}
                    title={changedCount ? `${t.openBurger} (${t.burgerCount(changedCount)})` : t.openBurger}
                    onClick={() => setBurger(true)}
                    style={{
                      position: 'relative',
                      display: 'grid',
                      placeItems: 'center',
                      flex: 'none',
                      width: 40 * kp,
                      height: 40 * kp,
                      borderRadius: 10 * kp,
                      border: `${Math.round(kp)}px solid ${zp.head.border}`,
                      background: zp.head.surface,
                      color: zp.head.text,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon d={ICON_MENU} size={22 * kp} />
                    {changedCount > 0 && (
                      <span
                        aria-hidden
                        data-dwg-burger-count=""
                        style={{
                          position: 'absolute',
                          top: -7 * kp,
                          right: -7 * kp,
                          minWidth: 18 * kp,
                          height: 18 * kp,
                          boxSizing: 'border-box',
                          padding: `0 ${5 * kp}px`,
                          borderRadius: 999,
                          border: `${Math.round(kp)}px solid ${zp.head.surface}`,
                          background: zp.head.accentStrong,
                          color: zp.head.onAccent,
                          font: `700 ${11 * kp}px/${16 * kp}px ${FONT}`,
                          textAlign: 'center',
                        }}
                      >
                        {changedCount}
                      </span>
                    )}
                  </button>
                  <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                    <h1 style={{ margin: 0, font: `500 ${10.5 * kp}px/${14 * kp}px ${FONT}`, color: zp.head.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title ?? app.name}</h1>
                    <h2 data-dwg-title="" style={{ margin: 0, font: `700 ${16 * kp}px/${21 * kp}px ${FONT}`, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {pageName(root)}
                    </h2>
                  </div>
                  {views.length > 0 && <ViewSwitch views={views} page={page} c={zp.head} k={kp * 0.85} t={t} style={{ flex: 'none' }} />}
                  {activeDrill && <DrillBar drill={activeDrill} c={zp.head} k={kp * 0.85} t={t} style={{ flex: 'none' }} />}
                  {actions && <div style={{ flex: 'none' }}>{actions}</div>}
                </header>
              )}
              {pz?.chips && (
                <div
                  data-dwg-phone-chips=""
                  style={{
                    ...box(pz.chips),
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8 * kp * 0.9,
                    padding: `0 ${pz.content.x}px`,
                    overflowX: 'auto',
                    whiteSpace: 'nowrap',
                    background: c.surface,
                    borderBottom: `1px solid ${c.border}`,
                  }}
                >
                  {phoneChips.length > 0 && (
                    <SlicerChipList
                      chips={phoneChips}
                      onRemove={(column) => setState((prev) => ({ ...prev, [column]: [] }))}
                      fallback={() => burgerButton.current}
                      c={c}
                      k={kp * 0.9}
                      t={t}
                      nowrap
                      style={{ flex: 'none' }}
                    />
                  )}
                  <SavedFilterChips app={app} active={activeSaved} onApply={applySaved} c={c} k={kp * 0.9} t={t} style={{ flex: 'none' }} />
                </div>
              )}
              <div style={{ position: 'absolute', left: 0, top: 0, width: page.width, height: page.height, pointerEvents: 'none' }}>
                <DwgPage
                  key={pageId(page)}
                  page={page}
                  connection={connection}
                  isDark={isDark}
                  filters={filters}
                  hideVisualHeaders={!headers}
                  lang={lang}
                  locale={app.locale}
                  colors={zp.tiles}
                  specColors={app.colors}
                  uiScale={kp * 0.85}
                  crossFilter={app.crossFilter !== false}
                  pages={app.pages}
                  onDrill={onDrill}
                  phone
                  fitVisuals
                  onResetFilters={changedCount ? resetFilters : undefined}
                  showFixedFilters={false}
                  fixedWidth={page.width}
                  chipStyle={
                    pz
                      ? { position: 'absolute', top: pz.footer.y - Math.round(14 * kp), right: pz.content.x, zIndex: 2, minHeight: 0, pointerEvents: 'auto' }
                      : undefined
                  }
                  tileStyle={{ ...tileBox(zp, c, kp, 8, Math.round(6 * kp), Math.round(kp), false), pointerEvents: 'auto' }}
                />
              </div>
              {pz && tabs.length > 0 && <TabBar pages={tabs} current={root} c={zp.tabs} k={kp} t={t} style={{ ...box(pz.footer), zIndex: 2 }} />}
            </div>
          </div>
        </div>
        <BurgerPanel app={app} page={page} open={burger} onClose={closeBurger} saved={savedChips} panel={panel} c={zp.burger} t={t} lang={lang} />
      </div>
    );
  }

  return (
    <div
      ref={ref}
      data-dwg-shell=""
      lang={lang}
      data-dwg-mode={narrow ? 'narrow' : scaled ? resolution : 'responsive'}
      data-dwg-panel={hasPanel ? (collapsed ? 'closed' : 'open') : undefined}
      style={{ display: 'flex', flexDirection: 'column', minHeight: '100%', background: c.bg, color: c.text, font: `400 14px/20px ${FONT}`, ...colorVars(app.colors) }}
    >
      <header
        ref={topbar}
        data-dwg-topbar=""
        style={{ position: 'sticky', top: 0, zIndex: 20, background: cn.surface, color: cn.text, borderBottom: `1px solid ${cn.border}` }}
      >
        <div style={{ position: 'relative', display: 'flex', flexWrap: narrow ? 'wrap' : 'nowrap', alignItems: 'center', gap: '8px 16px', padding: '10px 24px' }}>
          <button
            ref={menuButton}
            type="button"
            data-dwg-menu-toggle=""
            aria-expanded={menu}
            aria-controls={MENU_ID}
            aria-haspopup="true"
            aria-label={menu ? t.closeMenu : t.openMenu}
            title={t.allPages}
            onClick={() => setMenu((m) => !m)}
            style={{
              display: 'grid',
              placeItems: 'center',
              flex: 'none',
              width: 36,
              height: 36,
              borderRadius: 8,
              border: `1px solid ${menu ? cn.accent : cn.border}`,
              background: menu ? cn.accentSoft : cn.surface,
              color: menu ? cn.accentStrong : cn.text,
              cursor: 'pointer',
            }}
          >
            <Icon d={ICON_MENU} size={18} />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '0 1 auto', minWidth: 0, maxWidth: narrow ? '70%' : '30%' }}>
            <span aria-hidden style={{ flex: 'none', width: 8, height: 22, borderRadius: 2, background: cn.accent }} />
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, font: `700 17px/21px ${FONT}`, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {title ?? app.name}
              </h1>
              {subtitle && (
                <p
                  title={typeof subtitle === 'string' ? subtitle : undefined}
                  style={{ margin: 0, font: `400 12px/16px ${FONT}`, color: cn.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                >
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 auto', minWidth: 0 }}>
            {step(prev, 'prev')}
            <button
              type="button"
              data-dwg-current=""
              aria-expanded={menu}
              aria-controls={MENU_ID}
              title={t.changePage}
              onClick={() => setMenu((m) => !m)}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 8,
                minWidth: 0,
                maxWidth: '100%',
                padding: '6px 12px',
                borderRadius: 8,
                border: `1px solid ${cn.border}`,
                background: cn.bg,
                color: cn.text,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ flex: 'none', font: `600 11px/16px ${FONT}`, letterSpacing: '0.04em', color: cn.accent, whiteSpace: 'nowrap' }}>{current.group}</span>
              <span style={{ font: `500 13px/18px ${FONT}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                {root.template && <b style={{ fontWeight: 700 }}>{root.template} </b>}
                {pageName(root)}
              </span>
              {at >= 0 && (
                <span aria-hidden style={{ flex: 'none', color: cn.muted, font: `400 11px/16px ${FONT}` }}>
                  {at + 1}/{nav.length}
                </span>
              )}
            </button>
            {step(next, 'next')}
          </div>
          <div style={{ marginLeft: 'auto', flex: 'none', display: 'flex', alignItems: 'center', gap: 12 }}>
            <div role="group" aria-label={t.resolution} style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 7, background: cn.bg }}>
              {resolutions(t).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  data-dwg-resolution={r.id}
                  aria-pressed={resolution === r.id}
                  title={r.title}
                  onClick={() => chooseResolution(r.id)}
                  style={ctl(resolution === r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-dwg-toggle="headers"
              aria-pressed={headers}
              title={t.headersTitle}
              onClick={toggleHeaders}
              style={{ ...ctl(headers), boxShadow: `0 0 0 1px ${cn.border}` }}
            >
              {t.headers(headers)}
            </button>
            {actions}
          </div>
          {menu && <PageMenu groups={groups} page={root} c={cn} narrow={narrow} maxHeight={Math.max(240, room - 24)} onClose={closeMenu} t={t} />}
        </div>
      </header>

      {/* Ein Elementbaum für alle Modi (nur die Styles wechseln): DwgPage und die Slicer bleiben eingehängt,
          Auflösung, Fensterbreite und Kopfzeilen lösen deshalb keine neuen Abfragen aus. */}
      <div data-dwg-body="" style={scaled ? { overflowX: 'auto', overflowY: 'hidden' } : { flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={scaled ? { position: 'relative', width: Math.round(base * s), height: Math.round(stageH * s), margin: s < sWidth ? '0 auto' : undefined } : { flex: 1, display: 'flex', flexDirection: 'column' }}>
          <div
            data-dwg-stage={scaled ? '' : undefined}
            data-dwg-scale={scaled ? s.toFixed(3) : undefined}
            style={
              scaled
                ? {
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: base,
                    height: stageH,
                    transform: `scale(${s})`,
                    transformOrigin: '0 0',
                    background: zp.pageBg,
                    overflow: 'hidden',
                  }
                : {
                    flex: 1,
                    display: 'grid',
                    gridTemplateColumns: oneCol ? 'minmax(0, 1fr)' : '280px minmax(0, 1fr)',
                    gridTemplateRows: narrow ? 'auto auto 1fr auto' : 'auto 1fr auto',
                  }
            }
          >
            <PageHeader
              page={page}
              isDark={isDark}
              c={hc}
              k={scaled ? k : 1.25}
              loc={loc}
              views={
                views.length ? (
                  <ViewSwitch views={views} page={page} c={hc} k={scaled ? k * 0.9 : 1} t={t} />
                ) : activeDrill ? (
                  <DrillBar drill={activeDrill} c={hc} k={scaled ? k * 0.9 : 1} t={t} />
                ) : undefined
              }
              saved={
                savedOff && !hasPanel ? (
                  <SavedFilterChips app={app} active={activeSaved} onApply={applySaved} c={hc} k={scaled ? k * 0.9 : 1} t={t} />
                ) : undefined
              }
              bar={
                collapsed ? (
                  <FilterBar
                    app={app}
                    page={page}
                    state={state}
                    setState={setState}
                    defaults={defaults}
                    c={hc}
                    k={scaled ? k : 1}
                    isDark={isDark}
                    height={scaled ? Math.round(FILTER_BAR_H * k) : undefined}
                    onOpen={() => togglePanel(true)}
                    openRef={openRef}
                    loc={loc}
                  />
                ) : undefined
              }
              style={
                scaled && z
                  ? { ...px(z.header), padding: `${Math.round(9 * k)}px ${m}px ${collapsed ? Math.round(3 * k) : 0}px`, ...headBand(zp) }
                  : { gridColumn: oneCol ? '1' : '2', gridRow: narrow ? '2' : '1', padding: narrow ? '12px 12px 0' : '20px 24px 0', maxWidth: 1100 }
              }
            />
            {hasPanel && (
              <FilterPanel
                app={app}
                state={state}
                setState={setState}
                defaults={defaults}
                connection={connection}
                c={zp.filter}
                k={scaled ? k * 0.85 : 1}
                collapsed={collapsed}
                onCollapse={() => togglePanel(true)}
                collapseRef={collapseRef}
                loc={loc}
                saved={
                  savedOff ? (
                    <SavedFilterChips app={app} active={activeSaved} onApply={applySaved} c={zp.filter} k={scaled ? k * 0.85 : 1} t={t} style={{ flexWrap: 'wrap', whiteSpace: 'normal' }} />
                  ) : undefined
                }
                style={
                  scaled && z?.filter
                    ? { ...px(z.filter), padding: m, background: zp.filter.bg, borderRight: `1px solid ${zp.line}`, overflowY: 'auto' }
                    : {
                        gridColumn: '1',
                        gridRow: narrow ? '1' : '1 / span 2',
                        padding: 20,
                        background: zp.filter.bg,
                        borderRight: narrow ? 'none' : `1px solid ${zp.line}`,
                        borderBottom: narrow ? `1px solid ${zp.line}` : 'none',
                      }
                }
              />
            )}
            {scaled && z?.chips && (
              <SavedFilterChips
                app={app}
                active={activeSaved}
                onApply={applySaved}
                c={c}
                k={k * 0.9}
                t={t}
                style={{ ...px(z.chips), padding: `0 ${m}px`, borderBottom: `1px solid ${zp.line}`, background: zp.tiles.surface, zIndex: 2 }}
              />
            )}
            {/* Kachelfläche; auf der Bühne über die ganze Seite und durchlässig für Klicks ins Panel */}
            <div
              style={
                scaled
                  ? { position: 'absolute', left: 0, top: 0, width: base, height: stageH, pointerEvents: 'none' }
                  : { gridColumn: oneCol ? '1' : '2', gridRow: narrow ? '3' : '2', padding: narrow ? 12 : '12px 24px 24px', minWidth: 0 }
              }
            >
              {!scaled && chipRow && (
                <SavedFilterChips app={app} active={activeSaved} onApply={applySaved} c={c} k={1} t={t} style={{ flexWrap: 'wrap', whiteSpace: 'normal', marginBottom: 8 }} />
              )}
              <DwgPage
                key={pageId(page)}
                page={stage}
                connection={connection}
                isDark={isDark}
                filters={filters}
                hideVisualHeaders={!headers}
                lang={lang}
                locale={app.locale}
                colors={zp.tiles}
                specColors={app.colors}
                uiScale={scaled ? k * 0.85 : 1}
                crossFilter={app.crossFilter !== false}
                pages={app.pages}
                onDrill={onDrill}
                fitVisuals
                onResetFilters={changedCount ? resetFilters : undefined}
                onTileNeed={scaled ? onTileNeed : undefined}
                showFixedFilters={false}
                fixedWidth={scaled ? base : undefined}
                region={scaled ? undefined : pageRegion(page, true)}
                chipStyle={
                  scaled && z
                    ? { position: 'absolute', top: Math.round(z.footer.y * f) + Math.round(3 * k), right: m, zIndex: 2, minHeight: 0, pointerEvents: 'auto' }
                    : undefined
                }
                tileStyle={
                  scaled
                    ? { ...tileBox(zp, c, k, 6, Math.round(6 * k)), pointerEvents: 'auto' }
                    : tileBox(zp, c, 1, 8, 8)
                }
              />
            </div>
            {scaled && z && tabs.length > 0 && <TabBar pages={tabs} current={root} c={zp.tabs} k={k} t={t} style={{ ...px(z.footer), zIndex: 2 }} />}
            {foot && !(tabs.length > 0 && scaled) && (
              <footer
                style={
                  scaled && z
                    ? {
                        ...px(z.footer),
                        boxSizing: 'border-box',
                        padding: `0 ${m}px`,
                        display: 'flex',
                        alignItems: 'center',
                        borderTop: `1px solid ${zp.line}`,
                        background: zp.footBg,
                        font: `400 ${10 * k}px/${14 * k}px ${FONT}`,
                        color: zp.footInk,
                      }
                    : { gridColumn: '1 / -1', gridRow: narrow ? '4' : '3', padding: '10px 24px 16px', font: `400 12px/16px ${FONT}`, color: zp.footInk }
                }
              >
                {foot}
              </footer>
            )}
          </div>
        </div>
        {!scaled && tabs.length > 0 && <TabBar pages={tabs} current={root} c={zp.tabs} k={1} t={t} style={{ minHeight: 56, position: 'sticky', bottom: 0, zIndex: 5 }} />}
      </div>
    </div>
  );
}
