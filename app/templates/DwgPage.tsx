// dwg: eine Seite aus der App-Spec. Jede Kachel fragt das Semantikmodell per DAX ab
// (daxQuery), ein Klick in einer Kachel filtert die anderen (TREATAS), der Filter-Chip
// hebt die Auswahl auf. Feste Filter der Spec (Seite und Kacheln) stehen als nicht klickbare Chips davor
// (FixedFilterChips; DwgShell zeigt sie im Seitenkopf). Filter von außen (Slicer im Filter-Panel von DwgShell) gelten für
// alle Kacheln. Mit `fixedWidth` liegt die Seite in Bühnenpixeln (DwgShell skaliert sie als Ganzes),
// sonst skaliert sie auf die gemessene Breite. Kacheln mit `options` bekommen rechts ein einklappbares Panel mit
// Live-Optionen (Formatbereich, ohne neue Abfrage). Kacheln mit `alternatives` (Visual-Wechsel) bekommen oben rechts
// einen Schalter, jede Fassung fragt beim Wechsel neu ab. `phone` legt den Schriftfaktor 2,7 unter die Objekte der
// Visuals (Handy-Format). Sprache der Bedienelemente `lang` (Standard de), Gebietsschema der
// Visuals `locale` (Standard aus lang). Kacheln mit Skalengruppe (Notation, Feld `scale`) bekommen einen gemeinsamen
// Maßstab je Einheit (dwg-scale.ts, docs/notation.md 4.4). Liefert eine Abfrage null Zeilen, zeichnet die Kachel das
// Visual nicht (dessen Startseite richtet sich an Berichtsautoren), sondern einen Satz für Leser und „Filter zurücksetzen“.
// Kacheln ohne Custom Visual (table, text, image, placeholder) zeichnet DwgNative; Abweichungsfarben der App-Spec
// (specColors.variance) bekommen ChartKitchen und P&L, wenn die Kachel keine eigenen setzt.
// Drill-through (`tile.link`, mit `onDrill`): Rechtsklick auf einen Datenpunkt öffnet ein Menü mit der Zielseite, der
// Filter-Chip einer Auswahl in dieser Kachel bekommt daneben einen Knopf; beide rufen onDrill mit den Werten der Drill-Felder.
// Von `dwg app page` geschrieben, wird bei jedem Lauf ersetzt.

import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { useSemanticModelQuery } from '@/hooks/use-semantic-model-query';

import { daxQuery, readScale, tileAxes, type DaxFilter, type SelectionKey, type VisualObjects } from '../vendor/dwg-visuals/dwg-visuals.js';
import {
  applyOptions,
  defaultChoices,
  drillFieldNames,
  drillFilters,
  drillTarget,
  fixedChipText,
  fixedFilterChips,
  fitToTile,
  isNativeKind,
  pageHeight,
  pageRegion,
  persistedChoices,
  phoneFonts,
  selectionLabel,
  tileBox,
  tileFilters,
  switchIndexOf,
  tileVariant,
  uiText,
  variantLabels,
  visualLocale,
  withoutHeaders,
  withVariance,
  type DwgBox,
  type DwgColors,
  type DwgCustomTileSpec,
  type DwgFixedChip,
  type DwgLang,
  type DwgPageSpec,
  type DwgSelection,
  type DwgTileSpec,
  type DwgUiText,
} from './dwg-page';
import { ScaleCoordinator, type ScaleAxes } from './dwg-scale';
import { DwgNative } from './DwgNative';
import { DwgVisual } from './DwgVisual';

const FONT = "'Geist', 'Segoe UI', system-ui, sans-serif";

/** Farben der Bedienelemente in den Kacheln (Optionen-Panel); DwgShell reicht ihre Palette durch */
export interface DwgTileColors {
  surface: string;
  panel: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  /** Text in aktiven Zuständen auf accentSoft (Kontrast mindestens 4,5:1) */
  accentStrong: string;
}
const TILE_COLORS: Record<'light' | 'dark', DwgTileColors> = {
  light: { surface: '#ffffff', panel: '#fbfaf7', border: '#d9d6cc', text: '#1f2328', muted: '#5f6368', accent: '#a84a22', accentSoft: 'rgba(168, 74, 34, 0.10)', accentStrong: '#a14720' },
  dark: { surface: '#16191d', panel: '#14171a', border: '#2c3138', text: '#e8eaed', muted: '#9aa0a6', accent: '#d9774b', accentSoft: 'rgba(217, 119, 75, 0.16)', accentStrong: '#d9774b' },
};

/** Überlauf eines Visuals bis zu dieser Höhe gilt als Rundung (P&L füllt die Kachel mit layout.maximize) */
const NEED_TOLERANCE = 4;

/**
 * Überlauf des Inhalts eines Visuals mit eigenem Bildlauf (P&L: .pnl-root) in Layoutpixeln: Unterkante des letzten
 * Blocks ohne dessen Innenabstand gegen die sichtbare Höhe. scrollHeight zählte den Innenabstand unter der Fußnote mit.
 */
function contentOverflow(root: HTMLElement): number {
  const last = root.lastElementChild as HTMLElement | null;
  if (!last) return 0;
  const box = root.getBoundingClientRect();
  const k = root.offsetHeight > 0 ? box.height / root.offsetHeight : 1;
  const pad = parseFloat(getComputedStyle(last).paddingBottom) || 0;
  const bottom = (last.getBoundingClientRect().bottom - box.top) / (k || 1) + root.scrollTop - pad;
  return Math.round(bottom - root.clientHeight);
}

function friendly(message: string, t: DwgUiText): string {
  if (/401|403|forbidden|permission|unauthori/i.test(message)) return t.noPermission;
  if (/capacity|429|throttl/i.test(message)) return t.capacity;
  return message;
}

/** Optionen einer Kachel: angewandte und gedrückte Wahl, dazu der letzte Klick (Adapter verwirft dafür Gespeichertes) */
interface OptionState {
  applied: number[];
  shown: number[];
  forget: { set: VisualObjects; n: number } | null;
}

interface OptionsPanelProps {
  tile: DwgTileSpec;
  /** gedrückte Wahl je Option (-1: keine passt zu dem, was das Visual gerade zeigt) */
  shown: number[];
  choose: (option: number, choice: number) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  c: DwgTileColors;
  k: number;
  t: DwgUiText;
}

/** Live-Optionen rechts neben dem Visual; eingeklappt bleibt eine schmale Leiste „Optionen“ */
function OptionsPanel({ tile, shown, choose, open, setOpen, c, k, t }: OptionsPanelProps) {
  const options = tile.options ?? [];
  if (!open) {
    return (
      <button
        type="button"
        data-dwg-options-toggle={tile.id}
        aria-expanded={false}
        aria-label={t.showOptions}
        title={t.showOptions}
        onClick={() => setOpen(true)}
        style={{
          flex: `0 0 ${Math.round(30 * k)}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 0,
          border: 0,
          borderLeft: `1px solid ${c.border}`,
          background: c.panel,
          color: c.accent,
          cursor: 'pointer',
          font: `600 ${12 * k}px/${16 * k}px ${FONT}`,
          letterSpacing: '0.06em',
        }}
      >
        <span style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', whiteSpace: 'nowrap' }}>‹ {t.options}</span>
      </button>
    );
  }
  return (
    <aside
      aria-label={t.options}
      data-dwg-options={tile.id}
      style={{
        flex: `0 0 ${Math.round(220 * k)}px`,
        boxSizing: 'border-box',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 14 * k,
        padding: `${10 * k}px ${12 * k}px`,
        borderLeft: `1px solid ${c.border}`,
        background: c.panel,
        color: c.text,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 * k }}>
        <h3 style={{ margin: 0, font: `700 ${12 * k}px/${16 * k}px ${FONT}`, letterSpacing: '0.08em', textTransform: 'uppercase', color: c.muted }}>
          {t.options}
        </h3>
        <button
          type="button"
          data-dwg-options-toggle={tile.id}
          aria-expanded
          aria-label={t.hideOptions}
          title={t.hideOptions}
          onClick={() => setOpen(false)}
          style={{
            font: `500 ${12 * k}px/${16 * k}px ${FONT}`,
            padding: `${3 * k}px ${8 * k}px`,
            borderRadius: 6 * k,
            border: `1px solid ${c.border}`,
            background: 'transparent',
            color: c.accent,
            cursor: 'pointer',
          }}
        >
          ›
        </button>
      </div>
      {options.map((o, i) => (
        <div key={o.id} role="group" aria-label={o.label} data-dwg-option={o.id}>
          <p style={{ margin: `0 0 ${5 * k}px`, font: `600 ${12 * k}px/${16 * k}px ${FONT}`, color: c.text }}>{o.label}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 * k }}>
            {o.choices.map((ch, j) => {
              const on = shown[i] === j;
              return (
                <button
                  key={ch.label}
                  type="button"
                  data-choice={ch.label}
                  aria-pressed={on}
                  onClick={() => choose(i, j)}
                  style={{
                    font: `500 ${12 * k}px/${16 * k}px ${FONT}`,
                    padding: `${4 * k}px ${9 * k}px`,
                    borderRadius: 999,
                    border: `${Math.max(1, Math.round(k))}px solid ${on ? c.accent : c.border}`,
                    background: on ? c.accentSoft : c.surface,
                    color: on ? c.accentStrong : c.text,
                    cursor: 'pointer',
                  }}
                >
                  {ch.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </aside>
  );
}

interface TileProps {
  tile: DwgCustomTileSpec;
  page: DwgPageSpec;
  connection: string;
  selection: DwgSelection | null;
  extraFilters: DaxFilter[];
  clearToken: number;
  isDark: boolean;
  hideHeaders: boolean;
  fit: boolean;
  onSelect: (tile: string, keys: SelectionKey[]) => void;
  onNeed?: (tile: string, height: number) => void;
  c: DwgTileColors;
  k: number;
  t: DwgUiText;
  locale: string;
  /** seitenweite Skala (nur Kacheln mit Skalengruppe): Koordination der Seite */
  scale?: ScaleCoordinator | null;
  /** Handy-Format: Schriftfaktor 2,7 für die Visuals */
  phone: boolean;
  /** Leerzustand: Filter zurücksetzen (Slicer der Shell auf die Vorgabe, Querfilter weg); ohne: kein Knopf */
  onReset?: () => void;
  /** Abweichungsfarben der App-Spec, wenn die Kachel keine eigenen setzt */
  variance?: DwgColors['variance'];
  /** Kontextmenü des Visuals (Rechtsklick auf einen Datenpunkt), nur bei Kacheln mit Drill-through */
  onContextMenu?: (keys: SelectionKey[], pos: { x: number; y: number }) => void;
}

/** Zustand der Skala als Text am DOM (Tests, Fehlersuche): Phase, Messungen, Runde, Befunde */
function scaleStateText(scale: ScaleCoordinator, tile: string): string {
  const st = scale.state(tile);
  const axes = [...new Set(scale.problems(tile).map((p) => p.axis ?? 'path'))];
  // s: Zielmaßstab der Gruppe (px je Einheit), gegen den die Koordination jede Kachel über ihre eigene Achse prüft
  return st
    ? `${st.phase} ${st.count}/${st.round}${st.frozen ? ' frozen' : ''}${st.s != null ? ` s:${st.s.toExponential(6)}` : ''}${axes.length ? ` problems:${axes.join(',')}` : ''}`
    : '';
}

/** Skalen-Objekte über die Objekte der Kachel legen (je Objekt die Eigenschaften der Skala ersetzen) */
function withScale(objects: VisualObjects | undefined, patch: VisualObjects): VisualObjects | undefined {
  const keys = Object.keys(patch);
  if (!keys.length) return objects;
  const out: VisualObjects = { ...(objects ?? {}) };
  for (const k of keys) out[k] = { ...(out[k] ?? {}), ...patch[k] };
  return out;
}

function DwgTile({ tile, page, connection, selection, extraFilters, clearToken, isDark, hideHeaders, fit, onSelect, onNeed, c, k, t, locale, scale, phone, onReset, variance, onContextMenu }: TileProps) {
  const wrap = useRef<HTMLDivElement>(null);
  // Skala: Runde der Injektion, mit der das Visual gerade rendert, und die Skalen-Objekte (als Text verglichen, damit
  // ein Neuzeichnen der Seite ohne neue Werte das Visual nicht neu rendert)
  const scaleRound = useRef(0);
  const scaleOn = !!scale && scale.active;
  scaleRound.current = scaleOn ? scale!.round(tile.id) : 0;
  const scalePatch = scaleOn ? scale!.objectsFor(tile) : {};
  const scaleKey = JSON.stringify(scalePatch);
  const scaleHidden = scaleOn && scale!.hidden(tile.id);
  // Höhe, die das Visual meldet: Läuft die P&L-Tabelle über ihre Kachel (Bildlauf im Visual), braucht die Kachel
  // ihre Höhe plus den Überlauf (Layoutpixel, also Seitenpixel auch auf der skalierten Bühne)
  const measure = () =>
    requestAnimationFrame(() => {
      const root = wrap.current?.querySelector<HTMLElement>('.pnl-root');
      const section = wrap.current?.parentElement;
      if (!onNeed || !root || !section) return;
      const over = contentOverflow(root);
      // bis NEED_TOLERANCE px sind Rundung beim Füllen (layout.maximize), kein fehlender Inhalt
      if (over > NEED_TOLERANCE) onNeed(tile.id, section.offsetHeight + over + NEED_TOLERANCE);
    });
  // nach dem Rendern: Skalenmarken lesen (zwei Frames später, P&L zeichnet Tabellenkörper nach) und melden. Nur mit
  // Daten der aktuellen Abfrage: während einer neuen Abfrage zeigt das Visual noch die alten (stale)
  const scaleStale = useRef(true);
  /** hat das Visual mit den aktuellen Daten schon gerendert? (sonst gibt es nichts zu messen) */
  const scaleRendered = useRef(false);
  const reportScale = () => {
    if (!scaleOn || scaleStale.current) return;
    scaleRendered.current = true;
    const round = scaleRound.current;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const axes: ScaleAxes = tileAxes(readScale(wrap.current));
        scale!.report(tile.id, round, axes);
      })
    );
  };
  const filters = useMemo(
    () => tileFilters(page, tile.id, selection, extraFilters),
    [page, tile.id, selection, extraFilters]
  );
  const q = useMemo(
    () =>
      daxQuery(tile.visual, tile.bindings, {
        filters,
        sortBy: tile.sortBy,
        showItemsWithNoData: tile.showItemsWithNoData,
      }),
    [tile, filters]
  );
  const { data, isLoading, error, refetch } = useSemanticModelQuery({ connection, query: q.query });
  const table = data?.status === 'success' ? data.table : undefined;
  scaleStale.current = isLoading || !table;
  if (scaleStale.current) scaleRendered.current = false;
  // neue Runde der Skala ohne neue Objekte für diese Kachel (z. B. die Kachel, die den Maßstab vorgibt): das Visual
  // rendert nicht neu, die Kachel meldet ihre Marken trotzdem für die neue Runde
  const roundNow = scaleOn ? scale!.round(tile.id) : 0;
  useEffect(() => {
    if (scaleRendered.current) reportScale();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundNow]);
  // Fehler beim Rendern (z. B. Ergebnis passt nicht zu den Rollen), je Abfrage
  const [renderError, setRenderError] = useState<{ query: string; message: string } | null>(null);
  const message = error
    ? friendly(error.message, t)
    : data?.status === 'error'
      ? friendly(data.error.message, t)
      : renderError?.query === q.query
        ? renderError.message
        : null;
  const displayNames = useMemo(() => ({ ...q.displayNames, ...tile.displayNames }), [q.displayNames, tile.displayNames]);
  // Live-Optionen, Kopfzeilen aus, Kachel füllen: nur Formatbereich-Overrides, keine neue Abfrage. Was das Visual
  // selbst speichert (Bedienleiste, auf- und zugeklappte Zeilen), führt der Adapter darüber (persistProperties);
  // eine Wahl im Optionen-Panel gewinnt für ihre Eigenschaften, auch ein erneuter Klick auf die geltende Wahl (forget).
  // applied: angewandte Wahl je Option (geht in objects); shown: gedrückter Knopf (-1, wenn das Visual selbst einen Wert
  // gespeichert hat, zu dem keine Wahl passt; applied bleibt dann, damit der gespeicherte Wert nicht verloren geht).
  const [choices, setChoices] = useState<OptionState>(() => {
    const start = defaultChoices(tile.options ?? [], tile.objects);
    return { applied: start, shown: start, forget: null };
  });
  const [optionsOpen, setOptionsOpen] = useState(true);
  const objects = useMemo(() => {
    const own = withVariance(tile.visual, tile.objects, variance);
    const withOptions = tile.options?.length ? applyOptions(own, tile.options, choices.applied) : own;
    const o0 = hideHeaders ? withoutHeaders(tile.visual, withOptions) : withOptions;
    const o = phone ? phoneFonts(tile.visual, o0) : o0;
    // Handy: P&L ohne layout.maximize, sonst schrumpft es den Text bis 9 Seitenpixel (auf dem Gerät gut 3 px) und hebt
    // den Schriftfaktor auf; die Zeilen laufen dann in der Kachel
    const fitted = fit && !(phone && tile.visual === 'pnl') ? fitToTile(tile.visual, o) : o;
    return withScale(fitted, JSON.parse(scaleKey) as VisualObjects);
  }, [hideHeaders, fit, phone, tile.visual, tile.objects, tile.options, choices.applied, scaleKey, variance]);
  const choose = (option: number, choice: number) =>
    setChoices((prev) => ({
      applied: prev.applied.map((x, n) => (n === option ? choice : x)),
      shown: prev.shown.map((x, n) => (n === option ? choice : x)),
      forget: { set: tile.options?.[option]?.choices[choice]?.set ?? {}, n: (prev.forget?.n ?? 0) + 1 },
    }));
  // Speichert das Visual selbst eine Eigenschaft, die eine Option steuert, zeigt das Panel die passende Wahl
  const seen = useRef<VisualObjects>(objects ?? {});
  useEffect(() => {
    seen.current = objects ?? {};
  }, [objects]);
  const onPersist = tile.options?.length
    ? (next: VisualObjects) => {
        const before = seen.current;
        seen.current = next;
        setChoices((prev) => {
          const shown = persistedChoices(tile.options ?? [], prev.shown, before, next);
          const applied = shown.map((x, n) => (x >= 0 ? x : prev.applied[n]));
          const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, n) => x === b[n]);
          return same(shown, prev.shown) && same(applied, prev.applied) ? prev : { ...prev, applied, shown };
        });
      }
    : undefined;
  // null Zeilen (Filter ohne Treffer): Leerzustand statt Visual. Mit Skala meldet die Kachel leere Achsen, damit die
  // übrigen Kacheln der Gruppe nicht auf die Frist warten
  const empty = !!table && table.rows.length === 0 && !message;
  useEffect(() => {
    if (empty) reportScale();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty, q.query, roundNow]);
  // Leser-Schalter im Visual (YTD, Vergleich, Ansicht …) erkennt die Skala an der nächsten Messung (dwg-scale.ts)
  const pnlNeed = onNeed && tile.visual === 'pnl' ? measure : null;
  const onRendered = pnlNeed || scaleOn ? () => { pnlNeed?.(); reportScale(); } : undefined;

  return (
    <div ref={wrap} style={{ position: 'relative', display: 'flex', width: '100%', height: '100%' }} data-dwg-tile={tile.id}>
      <div
        style={{ position: 'relative', flex: '1 1 auto', minWidth: 0, height: '100%', visibility: scaleHidden ? 'hidden' : undefined }}
        data-dwg-scale={scaleOn ? (scaleHidden ? 'measure' : 'shown') : undefined}
        data-dwg-scale-state={scaleOn ? scaleStateText(scale!, tile.id) : undefined}
      >
        {table && !empty && (
          <DwgVisual
            visual={tile.visual}
            table={table}
            bindings={q.bindings}
            displayNames={displayNames}
            formats={tile.formats}
            columnTypes={page.columnTypes}
            objects={objects}
            isDark={isDark}
            locale={locale}
            clearToken={clearToken}
            onSelect={(keys) => onSelect(tile.id, keys)}
            onContextMenu={onContextMenu}
            onPersist={onPersist}
            forget={choices.forget}
            onRendered={onRendered}
            onError={(err) => setRenderError({ query: q.query, message: err instanceof Error ? err.message : String(err) })}
          />
        )}
        {empty && (
          <div
            data-dwg-empty={tile.id}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              boxSizing: 'border-box',
              padding: Math.round(12 * k),
              textAlign: 'center',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: Math.round(10 * k) }}>
              <p style={{ margin: 0, font: `500 ${13 * k}px/${18 * k}px ${FONT}`, color: c.muted }}>{t.noData}</p>
              {onReset && (
                <button
                  type="button"
                  onClick={onReset}
                  style={{
                    font: `500 ${12 * k}px/${16 * k}px ${FONT}`,
                    padding: `${4 * k}px ${12 * k}px`,
                    borderRadius: 999,
                    border: `${Math.max(1, Math.round(k))}px solid ${c.accent}`,
                    background: c.accentSoft,
                    color: c.accentStrong,
                    cursor: 'pointer',
                  }}
                >
                  {t.resetFilters}
                </button>
              )}
            </div>
          </div>
        )}
        {isLoading && (
          <div
            className="rounded-full bg-accent px-300 py-100 text-100 text-accent-foreground"
            style={{ position: 'absolute', top: 8, right: 8 }}
          >
            {t.loading}
          </div>
        )}
        {message && (
          <div
            role="alert"
            className="p-400 text-center text-200"
            style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}
          >
            <div>
              <p className="mb-200 font-semibold">
                {tile.title ?? tile.id}: {t.dataMissing}
              </p>
              <p className="mb-300 text-foreground/70">{message}</p>
              <button type="button" className="rounded-md border border-border px-300 py-100" onClick={() => void refetch()}>
                {t.retry}
              </button>
            </div>
          </div>
        )}
      </div>
      {tile.options?.length ? (
        <OptionsPanel tile={tile} shown={choices.shown} choose={choose} open={optionsOpen} setOpen={setOptionsOpen} c={c} k={k} t={t} />
      ) : null}
    </div>
  );
}

const NO_FILTERS: DaxFilter[] = [];

interface ChipProps {
  page: DwgPageSpec;
  isDark: boolean;
  /** Skalierung von Schrift und Abständen (Bühne der Shell) */
  k?: number;
  /** Farben, Standard nach isDark */
  colors?: { text: string; muted: string; border: string; surface: string };
  style?: CSSProperties;
  /** Sprache und Gebietsschema der Texte (Standard de, de-DE) */
  lang?: DwgLang;
  locale?: string;
}

/**
 * Feste Filter aus der App-Spec (page.filters, tile.filters) als Chips, nicht klickbar: Sie gelten immer und
 * stehen nur in der Spec. Wer sie ändern können soll, braucht einen Slicer mit Vorgabe (spec.slicers, default).
 */
export function FixedFilterChips({ page, isDark, k = 1, colors, style, lang = 'de', locale }: ChipProps) {
  const chips = useMemo(() => fixedFilterChips(page, lang, locale), [page, lang, locale]);
  if (!chips.length) return null;
  const c = colors ?? (isDark
    ? { text: '#e8eaed', muted: '#9aa0a6', border: '#2c3138', surface: '#16191d' }
    : { text: '#1f2328', muted: '#5f6670', border: '#d0d4d9', surface: '#ffffff' });
  return (
    <ul
      aria-label={uiText(lang).fixedFilters}
      data-dwg-fixed-filters=""
      style={{ display: 'flex', flexWrap: 'wrap', gap: 6 * k, margin: 0, padding: 0, listStyle: 'none', ...style }}
    >
      {chips.map((chip: DwgFixedChip) => {
        const { text, scope, title } = fixedChipText(chip, lang);
        return (
          <li
            key={`${chip.column}|${chip.values}|${scope ?? ''}`}
            data-dwg-fixed-filter={chip.column}
            title={title}
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 4 * k,
              padding: `${2 * k}px ${8 * k}px`,
              border: `1px solid ${c.border}`,
              borderRadius: 999,
              background: c.surface,
              color: c.text,
              font: `500 ${11 * k}px/${15 * k}px 'Geist', 'Segoe UI', system-ui, sans-serif`,
              whiteSpace: 'nowrap',
              cursor: 'default',
            }}
          >
            {text}
            {scope && <span style={{ fontWeight: 400, color: c.muted }}>· {scope}</span>}
          </li>
        );
      })}
    </ul>
  );
}

interface PageProps {
  page: DwgPageSpec;
  connection: string;
  isDark: boolean;
  /** Filter für alle Kacheln, z. B. aus den Slicern; gleiche Referenz behalten, sonst fragen alle neu ab */
  filters?: DaxFilter[];
  /** sichtbarer Seitenbereich in Seitenpixeln (Standard: ganze Seite), z. B. ohne Rahmen-Zonen der Shell */
  region?: DwgBox;
  /** feste Breite in Bühnenpixeln statt Messen (Auflösungsmodus der Shell); Kacheln auf ganze Pixel */
  fixedWidth?: number;
  /** Rahmen und Fläche je Kachel (z. B. aus DwgShell), zusätzlich zu den Tailwind-Klassen */
  tileStyle?: CSSProperties;
  /** Lage des Filter-Chips (z. B. absolut im Kopf der Bühne); Standard: Zeile über den Kacheln */
  chipStyle?: CSSProperties;
  /** Titelblöcke und Bedienleisten der Visuals ausblenden */
  hideVisualHeaders?: boolean;
  /** feste Filter der Spec als Chips in der Chip-Zeile zeigen (DwgShell zeigt sie im Seitenkopf und setzt false) */
  showFixedFilters?: boolean;
  /** Visuals füllen ihre Kachel (P&L: layout.maximize, siehe fitToTile); DwgShell setzt true */
  fitVisuals?: boolean;
  /**
   * Meldet die Höhe, die eine Kachel braucht, wenn ihr Visual mehr Platz will als sie hat (P&L mit Bildlauf):
   * Kachel-id und nötige Höhe in Seitenpixeln. DwgShell vergrößert damit die Bühne.
   */
  onTileNeed?: (tile: string, height: number) => void;
  /** Sprache der Bedienelemente (Standard: de) */
  lang?: DwgLang;
  /** Gebietsschema der Visuals (Standard aus lang: de-DE bzw. en-US) */
  locale?: string;
  /** Farben und Maßstab der Bedienelemente in den Kacheln (Optionen-Panel), z. B. aus DwgShell */
  colors?: DwgTileColors;
  /** Farben der App-Spec (Akzent, Abweichungsfarben, Schrift der Kacheln), z. B. aus DwgShell (app.colors) */
  specColors?: DwgColors;
  uiScale?: number;
  /** Querfilter per Klick in ein Visual (Standard: an) */
  crossFilter?: boolean;
  /** Handy-Format: Schriftfaktor 2,7 für ChartKitchen und P&L (Spec-Werte gehen vor) */
  phone?: boolean;
  /**
   * Filter von außen auf die Vorgabe zurücksetzen (Slicer der Shell); nur setzen, wenn sie davon abweichen. Der Knopf
   * im Leerzustand ruft es auf und hebt dazu den Querfilter der Seite auf.
   */
  onResetFilters?: () => void;
  /**
   * Drill-through (Kacheln mit `link`): alle Seiten der App, um die Zielseite zu finden, und der Sprung dorthin mit den
   * Filtern der Drill-Felder. Ohne onDrill kein Menü.
   */
  pages?: DwgPageSpec[];
  onDrill?: (target: DwgPageSpec, filters: DaxFilter[], tile: DwgTileSpec) => void;
}

interface SwitchProps {
  tile: DwgTileSpec;
  labels: string[];
  index: number;
  onChange: (index: number) => void;
  c: DwgTileColors;
  k: number;
  t: DwgUiText;
}

/** Schalter des Visual-Wechsels oben rechts in der Kachel: eine Pille je Fassung, die gezeigte in Akzentfarbe */
function VariantSwitch({ tile, labels, index, onChange, c, k, t }: SwitchProps) {
  return (
    <div
      role="group"
      aria-label={`${t.switchVisual}: ${tile.title ?? tile.id}`}
      data-dwg-variants={tile.id}
      style={{
        position: 'absolute',
        top: Math.round(4 * k),
        right: Math.round(4 * k),
        zIndex: 3,
        display: 'flex',
        gap: Math.round(2 * k),
        padding: Math.round(2 * k),
        borderRadius: 999,
        background: c.surface,
        border: `1px solid ${c.border}`,
      }}
    >
      {labels.map((label, i) => (
        <button
          key={label}
          type="button"
          data-dwg-variant={label}
          aria-pressed={i === index}
          onClick={() => onChange(i)}
          style={{
            font: `500 ${11 * k}px/${14 * k}px ${FONT}`,
            padding: `${2 * k}px ${8 * k}px`,
            borderRadius: 999,
            border: 0,
            background: i === index ? c.accentSoft : 'transparent',
            color: i === index ? c.accentStrong : c.muted,
            cursor: 'pointer',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

interface DrillMenuState {
  tile: DwgTileSpec;
  target: DwgPageSpec;
  /** null: der Datenpunkt trägt keinen Wert für die Drill-Felder (Eintrag gesperrt, mit Grund) */
  filters: DaxFilter[] | null;
  /** Lage im Fenster (clientX/Y des Rechtsklicks) */
  x: number;
  y: number;
}

/**
 * Kontextmenü des Drill-through an der Stelle des Rechtsklicks: ein Eintrag je Zielseite. Über ein Portal im body, weil die
 * Shell die Seite per CSS-Transform skaliert (fixed hinge sonst an der Bühne). Esc, Klick daneben und Scrollen schließen es.
 */
function DrillMenu({ menu, c, t, onClose, onGo }: { menu: DrillMenuState; c: DwgTileColors; t: DwgUiText; onClose: () => void; onGo: (m: DrillMenuState) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // jüngstes onClose (die Seite reicht je Rendern eine neue Funktion): Listener nur einmal je Menü
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onClose = () => close.current();
    box.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    // Tooltip des Visuals (dwg-tip im body) ausblenden, solange das Menü offen ist
    const hide = document.createElement('style');
    hide.textContent = '.dwg-tip{display:none !important}';
    document.head.appendChild(hide);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
      hide.remove();
    };
  }, []);
  if (typeof document === 'undefined') return null;
  const off = !menu.filters;
  const left = Math.max(4, Math.min(menu.x, window.innerWidth - 260));
  const top = Math.max(4, Math.min(menu.y, window.innerHeight - 80));
  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={t.drillMenu}
      data-dwg-drill-menu={menu.tile.id}
      style={{ position: 'fixed', left, top, zIndex: 1000, minWidth: 200, maxWidth: 260, padding: 4, borderRadius: 8,
        background: c.surface, border: `1px solid ${c.border}`, boxShadow: '0 6px 20px rgba(15,30,46,0.18)', font: `400 13px/18px ${FONT}` }}
    >
      <button
        type="button"
        role="menuitem"
        data-dwg-drill={menu.target.name}
        disabled={off}
        title={off ? t.drillMissing(drillFieldNames(menu.target.drillthrough!.fields)) : undefined}
        onClick={() => onGo(menu)}
        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, borderRadius: 6, background: 'transparent',
          color: off ? c.muted : c.text, cursor: off ? 'default' : 'pointer', font: 'inherit' }}
      >
        {t.drillTo(menu.target.name)}
        {off && <span style={{ display: 'block', fontSize: 11, color: c.muted }}>{t.drillMissing(drillFieldNames(menu.target.drillthrough!.fields))}</span>}
      </button>
    </div>,
    document.body
  );
}

export function DwgPage({
  page,
  connection,
  isDark,
  filters = NO_FILTERS,
  region,
  fixedWidth,
  tileStyle,
  chipStyle,
  hideVisualHeaders = false,
  showFixedFilters = true,
  fitVisuals = false,
  onTileNeed,
  lang = 'de',
  locale,
  colors,
  specColors,
  uiScale = 1,
  crossFilter = true,
  phone = false,
  onResetFilters,
  pages,
  onDrill,
}: PageProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selection, setSelection] = useState<DwgSelection | null>(null);
  // seitenweite Skala: nur mit Skalengruppen (Notation); neu zeichnen, wenn die Koordination etwas ändert
  const scale = useMemo(() => {
    const w = typeof window === 'undefined' ? undefined : (window as unknown as { __dwgScaleLog?: unknown[] }).__dwgScaleLog;
    const c = new ScaleCoordinator(page.tiles, w ? { log: (e) => w.push(e) } : {});
    return c.active ? c : null;
  }, [page.tiles]);
  const [, scaleTick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => scale?.subscribe(scaleTick), [scale]);
  const [clearToken, setClearToken] = useState(0);
  const t = uiText(lang);
  const loc = visualLocale(lang, locale);
  const c = colors ?? TILE_COLORS[isDark ? 'dark' : 'light'];

  useEffect(() => {
    const node = box.current;
    // auch mit fixedWidth messen: beim Wechsel in den fließenden Modus ist die Breite dann schon da
    if (!node) return;
    // Breite 0 (Seite kurz unsichtbar) ignorieren: sonst hängen die Kacheln aus und fragen neu ab
    const measure = () => {
      const w = Math.floor(node.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    if (typeof ResizeObserver === 'undefined') {
      // z. B. jsdom in Tests: einmal messen und auf Fenstergröße reagieren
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

  // gewählte Fassung je Kachel (Visual-Wechsel); 0 = die Kachel selbst
  const [variants, setVariants] = useState<Record<string, number>>({});
  const onSelect = (tile: string, keys: SelectionKey[]) => {
    if (crossFilter) setSelection(keys.length ? { tile, keys } : null);
  };
  const clear = () => {
    setSelection(null);
    setClearToken((n) => n + 1);
  };
  // Leerzustand: Querfilter aufheben und die Filter von außen zurücksetzen; nichts davon aktiv, dann kein Knopf
  const resetAll = selection || onResetFilters
    ? () => {
        if (selection) clear();
        onResetFilters?.();
      }
    : undefined;
  const w = fixedWidth ?? width;
  const narrow = !fixedWidth && w > 0 && w < 900;
  // Grundkontext der Skala: Slicer und Kachelgröße (Seite = eigene Koordination); eine Klick-Auswahl friert ein
  const scaleContext = useMemo(() => JSON.stringify([filters, w, narrow]), [filters, w, narrow]);
  useEffect(() => {
    if (scale && w > 0) scale.setContext(scaleContext);
  }, [scale, scaleContext, w]);
  useEffect(() => {
    scale?.setSelection(selection ? JSON.stringify(selection) : null);
  }, [scale, selection]);
  const area = region ?? pageRegion(page);
  const label = selectionLabel(selection, lang, locale);
  // Drill-through: Menü am Rechtsklick (Lage im Fenster) und Knopf neben dem Chip einer Auswahl in einer Kachel mit link
  const [menu, setMenu] = useState<DrillMenuState | null>(null);
  const targetOf = (tile: DwgTileSpec) => (onDrill && pages ? drillTarget(pages, tile) : null);
  const selTile = selection ? page.tiles.find((x) => x.id === selection.tile) : undefined;
  const selTarget = selTile ? targetOf(selTile) : null;
  const selDrill = selTarget && selection ? drillFilters(selection.keys, selTarget.drillthrough!.fields) : null;
  const box0 = (tile: DwgTileSpec) => {
    const b = tileBox(tile, page, w, 900, area);
    return fixedWidth
      ? { ...b, left: Math.round(b.left ?? 0), top: Math.round(b.top ?? 0), width: Math.round(b.width), height: Math.round(b.height) }
      : b;
  };

  return (
    <div className="flex flex-col gap-300">
      <div className="flex min-h-[32px] flex-wrap items-center gap-200" aria-live="polite" style={chipStyle}>
        {showFixedFilters && <FixedFilterChips page={page} isDark={isDark} lang={lang} locale={locale} />}
        {label && (
          <button
            type="button"
            className="rounded-full border border-primary px-300 py-100 text-200 text-primary"
            title={t.clearFilter}
            onClick={clear}
          >
            {label} ×
          </button>
        )}
        {selTile && selTarget && selDrill && (
          <button
            type="button"
            data-dwg-drill-chip={selTile.id}
            className="rounded-full px-300 py-100 text-200"
            style={{ border: `1px solid ${c.accent}`, background: c.accentSoft, color: c.accentStrong, cursor: 'pointer' }}
            onClick={() => onDrill?.(selTarget, selDrill, selTile)}
          >
            {t.drillTo(selTarget.name)} →
          </button>
        )}
      </div>
      {menu && <DrillMenu menu={menu} c={c} t={t} onClose={() => setMenu(null)} onGo={(m) => { setMenu(null); if (m.filters) onDrill?.(m.target, m.filters, m.tile); }} />}
      <div
        ref={box}
        style={
          narrow
            ? { display: 'flex', flexDirection: 'column', gap: 12 }
            : { position: 'relative', height: Math.round(pageHeight(page, w, area)), ...(fixedWidth ? { width: fixedWidth } : {}) }
        }
      >
        {w > 0 &&
          page.tiles.map((tile) => {
            const labels = variantLabels(tile, tile.visual === 'pnl' ? 'P&L' : tile.visual === 'table' ? t.table : 'ChartKitchen');
            const index = Math.min(variants[tile.id] ?? switchIndexOf(tile), Math.max(0, labels.length - 1));
            const shown = tileVariant(tile, index);
            return (
            <section
              key={tile.id}
              aria-label={tile.title ?? tile.id}
              data-dwg-variant-index={labels.length ? index : undefined}
              className="overflow-hidden rounded-lg border border-border bg-card p-200"
              style={{ ...tileStyle, ...box0(tile), boxSizing: 'border-box' }}
            >
              {labels.length > 0 && (
                <VariantSwitch
                  tile={tile}
                  labels={labels}
                  index={index}
                  onChange={(i) => {
                    setVariants((prev) => ({ ...prev, [tile.id]: i }));
                    // die Auswahl einer anderen Fassung passt nicht mehr: Querfilter dieser Kachel aufheben
                    setSelection((sel) => (sel?.tile === tile.id ? null : sel));
                  }}
                  c={c}
                  k={uiScale}
                  t={t}
                />
              )}
              {isNativeKind(shown.visual) ? (
              <DwgNative
                key={`${tile.id}:${index}`}
                tile={shown}
                page={page}
                connection={connection}
                selection={selection}
                extraFilters={filters}
                hideHeaders={hideVisualHeaders}
                c={c}
                k={uiScale}
                t={t}
                lang={lang}
                locale={loc}
                colors={specColors}
                onReset={resetAll}
              />
              ) : (
              <DwgTile
                key={`${tile.id}:${index}`}
                tile={shown as DwgCustomTileSpec}
                page={page}
                connection={connection}
                selection={selection}
                extraFilters={filters}
                clearToken={clearToken}
                isDark={isDark}
                hideHeaders={hideVisualHeaders}
                fit={fitVisuals}
                onSelect={onSelect}
                onNeed={onTileNeed}
                c={c}
                k={uiScale}
                t={t}
                locale={loc}
                scale={scale}
                phone={phone}
                onReset={resetAll}
                variance={specColors?.variance}
                onContextMenu={
                  targetOf(tile)
                    ? (keys, pos) => {
                        const target = targetOf(tile)!;
                        setMenu({ tile, target, filters: drillFilters(keys, target.drillthrough!.fields), x: pos.x, y: pos.y });
                      }
                    : undefined
                }
              />
              )}
            </section>
            );
          })}
      </div>
    </div>
  );
}
