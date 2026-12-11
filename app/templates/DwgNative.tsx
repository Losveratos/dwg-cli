// dwg: Kacheln ohne Custom Visual (App-Spec visual table, text, image, placeholder). Die Tabelle fragt das
// Semantikmodell ab wie tableEx in Power BI (tableQuery aus vendor/dwg-native, dieselbe Quelle wie `dwg pbip pages`),
// mit den Filtern der Seite, der Kachel, der Slicer und dem Querfilter aus anderen Kacheln; sie filtert selbst nicht.
// Text (Markdown light), Bild (Data-URL aus `dwg app page`) und Platzhalter (Art aus MockupKitchen, die dwg nicht
// baut) brauchen keine Abfrage. Farben: Schrift der Kacheln (design.colors.tileInk) und Akzent (Tabellenkopf) aus
// der App-Spec, sonst die der Shell. Von `dwg app page` geschrieben, wird bei jedem Lauf ersetzt.

import { Fragment, useMemo, type CSSProperties, type ReactNode } from 'react';

import { useSemanticModelQuery } from '@/hooks/use-semantic-model-query';

import { formatValue, markdownBlocks, placeholderLabel, bareName, tableColumns, tableQuery, columnFormatOf, columnStats, columnFormatStyle, type ColumnFormat, type TextRun } from '../vendor/dwg-native/native.js';
import { daxLiteral, type DaxFilter } from '../vendor/dwg-visuals/dwg-visuals.js';
import { tileFilters, type DwgColors, type DwgLang, type DwgPageSpec, type DwgSelection, type DwgTileSpec, type DwgUiText } from './dwg-page';
import type { DwgTileColors } from './DwgPage';

const FONT = "'Geist', 'Segoe UI', system-ui, sans-serif";

export interface DwgNativeProps {
  tile: DwgTileSpec;
  page: DwgPageSpec;
  connection: string;
  selection: DwgSelection | null;
  extraFilters: DaxFilter[];
  /** Kopfzeilen der Visuals aus: Titel nur beim Platzhalter */
  hideHeaders: boolean;
  c: DwgTileColors;
  k: number;
  t: DwgUiText;
  lang: DwgLang;
  locale: string;
  colors?: DwgColors;
  onReset?: () => void;
}

/** Kachel table, text, image oder placeholder */
export function DwgNative(p: DwgNativeProps) {
  const { tile, c, k, hideHeaders } = p;
  const ink = p.colors?.tileInk ?? c.text;
  const title = tile.title && (!hideHeaders || tile.visual === 'placeholder') ? tile.title : null;
  let body: ReactNode = null;
  if (tile.visual === 'table') body = <NativeTable {...p} ink={ink} />;
  else if (tile.visual === 'text') body = <NativeText md={tile.text} ink={ink} k={k} />;
  else if (tile.visual === 'image') body = <NativeImage tile={tile} c={c} k={k} t={p.t} />;
  else body = <NativePlaceholder {...p} ink={ink} />;
  return (
    <div
      data-dwg-tile={tile.id}
      data-dwg-native={tile.visual}
      style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: 0, color: ink, font: `400 ${13 * k}px/${18 * k}px ${FONT}` }}
    >
      {title && (
        <div data-dwg-native-title="" style={{ flex: 'none', font: `600 ${14 * k}px/${20 * k}px ${FONT}`, marginBottom: Math.round(6 * k), color: ink }}>
          {title}
        </div>
      )}
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0 }}>{body}</div>
    </div>
  );
}

/** Ergebnisspalte ohne Anführungszeichen um den Tabellennamen: 'Sales Demo'[Country] und Sales Demo[Country] gleich */
const normColumn = (s: string) => s.replace(/^'((?:[^']|'')*)'(?=\[)/, (_m, n: string) => n.replace(/''/g, "'"));

function NativeTable({ tile, page, connection, selection, extraFilters, c, k, t, locale, colors, onReset, ink }: DwgNativeProps & { ink: string }) {
  const filters = useMemo(() => tileFilters(page, tile.id, selection, extraFilters), [page, tile.id, selection, extraFilters]);
  const query = useMemo(
    () => tableQuery(tile.bindings, { filters, sortBy: tile.sortBy, showItemsWithNoData: tile.showItemsWithNoData }, daxLiteral).query,
    [tile.bindings, tile.sortBy, tile.showItemsWithNoData, filters]
  );
  const { data, isLoading, error, refetch } = useSemanticModelQuery({ connection, query });
  const table = data?.status === 'success' ? data.table : undefined;
  const message = error ? error.message : data?.status === 'error' ? data.error.message : null;
  const cols = useMemo(() => tableColumns(tile), [tile]);
  const index = useMemo(() => {
    if (!table) return [];
    const names = table.columns.map((x) => normColumn(x.name));
    return cols.map((col, i) => {
      const at = names.indexOf(normColumn(col.key));
      return at >= 0 ? at : i;
    });
  }, [table, cols]);
  // Bedingte Formatierung je Spalte (columnFormats): Regel und Kennzahlen der Spalte für Balken und Farbskala
  const fmts = useMemo(() => cols.map((col) => columnFormatOf(tile as { columnFormats?: ColumnFormat[] }, col)), [tile, cols]);
  const stats = useMemo(() => (table ? fmts.map((f, i) => (f ? columnStats(table.rows.map((row) => row[index[i]])) : undefined)) : []), [table, fmts, index]);
  const cfColors = { good: colors?.variance?.good, bad: colors?.variance?.bad, accent: colors?.accent?.base };
  const line = Math.max(1, Math.round(k));
  const head: CSSProperties = {
    position: 'sticky',
    top: 0,
    background: colors?.accent?.soft ?? c.panel,
    color: ink,
    font: `600 ${12 * k}px/${16 * k}px ${FONT}`,
    padding: `${5 * k}px ${8 * k}px`,
    borderBottom: `${line}px solid ${colors?.accent?.base ?? c.border}`,
    whiteSpace: 'nowrap',
  };
  const cell: CSSProperties = { padding: `${4 * k}px ${8 * k}px`, borderBottom: `${line}px solid ${c.border}`, whiteSpace: 'nowrap' };
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'auto' }}>
      {table && table.rows.length > 0 && (
        <table data-dwg-table={tile.id} style={{ borderCollapse: 'collapse', width: '100%', fontVariantNumeric: 'tabular-nums' }}>
          <thead>
            <tr>
              {cols.map((col) => (
                <th key={col.key} scope="col" style={{ ...head, textAlign: col.measure ? 'right' : 'left' }}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {cols.map((col, i) => {
                  const cf = fmts[i] ? columnFormatStyle(fmts[i], row[index[i]], stats[i], cfColors) : {};
                  return (
                    <td
                      key={col.key}
                      data-dwg-cf={fmts[i]?.rule}
                      style={{ ...cell, textAlign: col.measure ? 'right' : 'left', ...(cf.background ? { background: cf.background } : {}), ...(cf.color ? { color: cf.color } : {}), ...(cf.fontWeight ? { fontWeight: cf.fontWeight } : {}) }}
                    >
                      {cf.icon && (
                        <span aria-hidden="true" style={{ color: cf.iconColor, marginRight: Math.round(4 * k) }}>
                          {cf.icon}
                        </span>
                      )}
                      {formatValue(row[index[i]], col.measure ? tile.formats?.[col.key] : undefined, locale)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {table && table.rows.length === 0 && !message && (
        <div data-dwg-empty={tile.id} style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', padding: Math.round(12 * k) }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: Math.round(10 * k) }}>
            <p style={{ margin: 0, font: `500 ${13 * k}px/${18 * k}px ${FONT}`, color: c.muted }}>{t.noData}</p>
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                style={{ font: `500 ${12 * k}px/${16 * k}px ${FONT}`, padding: `${4 * k}px ${12 * k}px`, borderRadius: 999, border: `${line}px solid ${c.accent}`, background: c.accentSoft, color: c.accentStrong, cursor: 'pointer' }}
              >
                {t.resetFilters}
              </button>
            )}
          </div>
        </div>
      )}
      {isLoading && <div style={{ position: 'absolute', top: 4, right: 4, font: `400 ${11 * k}px/${14 * k}px ${FONT}`, color: c.muted }}>{t.loading}</div>}
      {message && (
        <div role="alert" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', padding: Math.round(12 * k) }}>
          <div>
            <p style={{ margin: 0, fontWeight: 600 }}>
              {tile.title ?? tile.id}: {t.dataMissing}
            </p>
            <p style={{ margin: `${4 * k}px 0 ${8 * k}px`, color: c.muted }}>{message}</p>
            <button type="button" onClick={() => void refetch()} style={{ font: 'inherit', padding: `${2 * k}px ${10 * k}px`, border: `1px solid ${c.border}`, borderRadius: 6, background: c.surface, color: c.text }}>
              {t.retry}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Runs({ runs }: { runs: TextRun[] }) {
  return (
    <>
      {runs.map((r, i) => {
        const text = r.bold ? <strong>{r.text}</strong> : r.italic ? <em>{r.text}</em> : r.text;
        return <Fragment key={i}>{text}</Fragment>;
      })}
    </>
  );
}

/** Markdown light: Überschriften, Absätze, Aufzählung; aufeinander folgende Punkte bilden eine Liste */
function NativeText({ md, ink, k }: { md?: string; ink: string; k: number }) {
  const blocks = useMemo(() => markdownBlocks(md), [md]);
  const size = { h1: [20, 26, 600], h2: [16, 22, 600], h3: [14, 20, 600], p: [13, 19, 400], li: [13, 19, 400] } as const;
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === 'li') {
      const items = [];
      for (; i < blocks.length && blocks[i].type === 'li'; i++) items.push(blocks[i]);
      i--;
      out.push(
        <ul key={i} style={{ margin: `0 0 ${8 * k}px`, paddingLeft: Math.round(18 * k) }}>
          {items.map((x, n) => (
            <li key={n}>
              <Runs runs={x.runs} />
            </li>
          ))}
        </ul>
      );
      continue;
    }
    const [fs, lh, fw] = size[b.type];
    const Tag = b.type === 'p' ? 'p' : b.type;
    out.push(
      <Tag key={i} style={{ margin: `0 0 ${8 * k}px`, font: `${fw} ${fs * k}px/${lh * k}px ${FONT}`, color: ink }}>
        <Runs runs={b.runs} />
      </Tag>
    );
  }
  return (
    <div data-dwg-text="" style={{ position: 'absolute', inset: 0, overflow: 'auto', color: ink, font: `400 ${13 * k}px/${19 * k}px ${FONT}` }}>
      {out}
    </div>
  );
}

function NativeImage({ tile, c, k, t }: { tile: DwgTileSpec; c: DwgTileColors; k: number; t: DwgUiText }) {
  if (!tile.src) {
    return <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: c.muted, font: `400 ${12 * k}px/${16 * k}px ${FONT}` }}>{tile.alt ?? t.imageMissing}</div>;
  }
  return <img src={tile.src} alt={tile.alt ?? ''} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: tile.fit ?? 'contain' }} />;
}

/** Platzhalter: Art und Engine aus MockupKitchen, gebundene Felder und Notiz, gestrichelt gerahmt */
function NativePlaceholder({ tile, c, k, t, lang, ink }: DwgNativeProps & { ink: string }) {
  const roles = Object.entries(tile.roles ?? {}).filter(([, refs]) => refs?.length);
  return (
    <div
      data-dwg-placeholder={tile.kind ?? ''}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'auto',
        boxSizing: 'border-box',
        border: `${Math.max(1, Math.round(k))}px dashed ${c.border}`,
        borderRadius: Math.round(6 * k),
        padding: Math.round(10 * k),
        background: c.panel,
        color: ink,
      }}
    >
      <p style={{ margin: 0, font: `600 ${13 * k}px/${18 * k}px ${FONT}` }}>{placeholderLabel(tile, lang)}</p>
      {roles.length > 0 && (
        <dl style={{ margin: `${6 * k}px 0 0`, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: Math.round(8 * k), font: `400 ${12 * k}px/${17 * k}px ${FONT}` }}>
          {roles.map(([role, refs]) => (
            <Fragment key={role}>
              <dt style={{ color: c.muted }}>{role}</dt>
              <dd style={{ margin: 0 }}>{refs.map(bareName).join(', ')}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {tile.text && <p style={{ margin: `${6 * k}px 0 0`, font: `400 ${12 * k}px/${17 * k}px ${FONT}` }}>{tile.text}</p>}
      <p style={{ margin: `${8 * k}px 0 0`, font: `italic 400 ${11 * k}px/${15 * k}px ${FONT}`, color: c.muted }}>{t.placeholderNote}</p>
    </div>
  );
}
