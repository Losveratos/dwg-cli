// dwg: seitenweite Skala in der App (Notation, docs/notation.md 4.3 und 4.4, Paket 2.5a). Ohne React: DwgPage hält eine
// ScaleCoordinator je Seite, die Kacheln melden nach jedem Rendern ihre Skalenmarken (K3, `<g data-icd="scale">` von
// ChartKitchen ab 1.60 und P&L ab 1.10), die Seite rechnet den gemeinsamen Maßstab je Gruppe (solveGroup) und gibt jeder
// Kachel die Skalen-Objekte (fixedMax, fixedVarMax, fixedMin). Von `dwg app page` geschrieben, wird bei jedem Lauf ersetzt.
//
// Ablauf je Gruppe und Grundkontext (Slicer, feste Filter, Seite, Kachelgröße):
//   1. Messung 1: Kacheln rendern nur mit ihren expliziten Objekten, unsichtbar (`hidden`), höchstens TIMEOUT_MS.
//   2. solveGroup: Zielmaßstab s(G) und Injektion je Kachel; die Kacheln werden sichtbar.
//   3. nachmessen, checkGroup; bleiben Abweichungen, nachführen (solveGroup mit s, previous, first), höchstens
//      MAX_MEASURES Messungen; was bleibt, steht in `problems` (Fall 5 oder 6) und in der Konsole.
//   4. Klick-Auswahl (Kreuzfilter) friert den Maßstab ein: auch die Kachel, die ihn vorgibt, bekommt ihr gemessenes
//      Maximum (und Minimum) fest. Sprengt eine Kachel danach ihr Maximum, misst die Gruppe im neuen Kontext neu;
//      beim Aufheben gilt wieder die Lösung des Grundkontexts.
//   5. Ändert sich nach dem Abschluss die Messung einer Kachel (Leser-Schalter im Visual wie YTD oder Vergleich, andere
//      Daten), misst die Gruppe neu; ein Speichern des Visuals ohne Wirkung auf die Achse (Auswahl, Menüs) nicht.
// Specs ohne Notation haben kein Feld `scale`: dann gibt es keine Gruppe und nichts ändert sich.

import {
  checkGroup,
  explicitScale,
  groupTiles,
  MAX_MEASURES,
  scaleObjects,
  solveGroup,
  unpadded,
  type ScaleInjection,
  type ScaleMeasure,
  type ScaleMember,
  type ScaleProblem,
  type VisualObjects,
} from '../vendor/dwg-visuals/dwg-visuals.js';
import type { DwgTileSpec } from './dwg-page';

/** Höchste Wartezeit auf Messung 1 aller Kacheln einer Gruppe (docs/notation.md 4.4) */
export const SCALE_TIMEOUT_MS = 1500;
/** Neue Messungen je Grundkontext ohne Kontextwechsel (Leser-Schalter, gesprengte Skala), gegen Endlosschleifen */
const MAX_REMEASURE = 3;

export interface ScaleAxes {
  base: ScaleMeasure | null;
  var: ScaleMeasure | null;
}

type Phase = 'measure' | 'follow' | 'done';

interface Solution {
  s: number | null;
  injected: Record<string, ScaleInjection>;
  last: Record<string, ScaleAxes>;
  /** Befunde beim Abschluss: dieselben Befunde bei der Prüfung verwerfen die Lösung nicht */
  problems: ScaleProblem[];
}

/** Kachel und Achse eines Befunds, als Schlüssel */
const where = (p: ScaleProblem) => `${p.tile}|${p.axis ?? 'path'}`;

interface Group {
  key: string;
  ids: string[];
  visual: Record<string, string>;
  explicit: Record<string, { fixed: boolean; fixedVar: boolean; fixedMin: boolean }>;
  phase: Phase;
  /** erhöht sich mit jeder neuen Injektion; Meldungen mit älterer Runde gelten nicht */
  round: number;
  injected: Record<string, ScaleInjection>;
  first: Record<string, ScaleAxes>;
  reports: Record<string, ScaleAxes>;
  /** letzte Messung je Kachel, auch nach dem Abschluss (für das Einfrieren) */
  last: Record<string, ScaleAxes>;
  /** Messung je Kachel beim Abschluss: weicht eine spätere davon ab, misst die Gruppe neu */
  settled: Record<string, ScaleAxes>;
  s: number | null;
  count: number;
  deadline: number | null;
  problems: ScaleProblem[];
  frozen: boolean;
  remeasured: number;
  /** angewandte Lösung aus dem Cache: scheitert ihre Prüfung, wird neu gemessen */
  restored: boolean;
}

export interface ScaleCoordinatorOptions {
  timeoutMs?: number;
  now?: () => number;
  /** Zeitgeber (Tests ersetzen ihn); Standard setTimeout */
  schedule?: (fn: () => void, ms: number) => unknown;
  /** Befunde nach dem Abschluss einer Gruppe (Standard: console.warn, wenn es welche gibt) */
  onProblems?: (group: string, problems: ScaleProblem[]) => void;
  /** Protokoll jeder Meldung und Injektion (Tests, Fehlersuche) */
  log?: (entry: Record<string, unknown>) => void;
}

const empty = (): ScaleInjection => ({ fixedMax: null, fixedVarMax: null, spanMax: null, fixedMin: null });

/** Hat sich eine Achse sichtbar geändert? Länge über 0,5 px, Domain über 1e-6 der Spanne, Pfad, Art oder Lupe */
function moved(a: ScaleAxes | undefined, b: ScaleAxes): boolean {
  if (!a) return false;
  const one = (x: ScaleMeasure | null, y: ScaleMeasure | null): boolean => {
    if (!x || !y) return !!x !== !!y;
    const span = Math.max(1e-12, Math.abs((x.max ?? 0) - (x.min ?? 0)));
    const near = (u: number | null, v: number | null, tol: number) => (u == null || v == null ? u === v : Math.abs(u - v) <= tol);
    return !near(x.len, y.len, 0.5) || !near(x.max, y.max, span * 1e-6) || !near(x.min, y.min, span * 1e-6) ||
      x.path !== y.path || x.kind !== y.kind || x.zoom !== y.zoom;
  };
  return one(a.base, b.base) || one(a.var, b.var);
}

/** Kacheln mit Skalengruppe von mindestens zwei Mitgliedern; ohne sie braucht die Seite keine Koordination */
export function scaleGroupsOf(tiles: DwgTileSpec[]): { group: string; tiles: DwgTileSpec[] }[] {
  return groupTiles(tiles).filter((g) => g.tiles.length > 1);
}

export class ScaleCoordinator {
  private groups: Group[] = [];
  private byTile = new Map<string, Group>();
  private context: string | null = null;
  /** Schlüssel der aktuellen Klick-Auswahl, null ohne Auswahl */
  private selection: string | null = null;
  /** Lösung je Grundkontext und Gruppe (Aufheben einer Auswahl, Zurückwechseln des Slicers) */
  private cache = new Map<string, Solution>();
  private listeners = new Set<() => void>();
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly schedule: (fn: () => void, ms: number) => unknown;
  private readonly onProblems: (group: string, problems: ScaleProblem[]) => void;
  private readonly log: (entry: Record<string, unknown>) => void;

  constructor(tiles: DwgTileSpec[], opts: ScaleCoordinatorOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? SCALE_TIMEOUT_MS;
    this.now = opts.now ?? (() => Date.now());
    this.schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.log = opts.log ?? (() => {});
    this.onProblems =
      opts.onProblems ??
      ((group, problems) => {
        if (problems.length) console.warn(`dwg Skala ${group}: ${problems.map((p) => `${p.tile}: ${p.text}`).join('; ')}`);
      });
    for (const g of scaleGroupsOf(tiles)) {
      const group: Group = {
        key: g.group,
        ids: g.tiles.map((t) => t.id),
        visual: Object.fromEntries(g.tiles.map((t) => [t.id, t.visual])),
        explicit: Object.fromEntries(g.tiles.map((t) => [t.id, explicitScale(t.visual, t.objects as never)])),
        phase: 'measure',
        round: 0,
        injected: {},
        first: {},
        reports: {},
        last: {},
        settled: {},
        s: null,
        count: 0,
        deadline: null,
        problems: [],
        frozen: false,
        remeasured: 0,
        restored: false,
      };
      this.groups.push(group);
      for (const id of group.ids) this.byTile.set(id, group);
    }
  }

  /** Hat die Seite überhaupt eine Gruppe? */
  get active(): boolean {
    return this.groups.length > 0;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  /** Grundkontext setzen (Slicer, feste Filter, Kachelgröße). Ein neuer Kontext misst neu oder nimmt die gemerkte Lösung. */
  setContext(key: string): void {
    if (key === this.context) return;
    this.context = key;
    for (const g of this.groups) {
      g.remeasured = 0;
      this.restoreOrMeasure(g);
    }
    this.changed();
  }

  /**
   * Klick-Auswahl: `key` beschreibt die Auswahl (null = keine). Eine Auswahl friert den Maßstab ein, jede neue Auswahl
   * bekommt wieder MAX_REMEASURE Neumessungen; aufheben nimmt die Lösung des Grundkontexts.
   */
  setSelection(key: string | null): void {
    if (key === this.selection) return;
    const was = this.selection;
    this.selection = key;
    for (const g of this.groups) {
      g.remeasured = 0;
      if (key !== null) {
        if (was === null) this.freeze(g);
      } else {
        g.frozen = false;
        this.restoreOrMeasure(g);
      }
    }
    this.changed();
  }

  /** Runde, mit der die Kachel gerade rendert (gehört in ihre Meldung) */
  round(tile: string): number {
    return this.byTile.get(tile)?.round ?? 0;
  }

  /** Unsichtbar während Messung 1, höchstens bis zur Frist */
  hidden(tile: string): boolean {
    const g = this.byTile.get(tile);
    return !!g && g.phase === 'measure' && g.deadline != null && this.now() < g.deadline;
  }

  /** Skalen-Objekte für die Kachel (zusätzlich zu ihren eigenen), leer ohne Injektion */
  objectsFor(tile: DwgTileSpec): VisualObjects {
    const g = this.byTile.get(tile.id);
    const inj = g?.injected[tile.id];
    if (!g || !inj) return {};
    return scaleObjects(tile.visual, inj.fixedMax, inj.fixedVarMax, tile.objects as never, inj.spanMax, inj.fixedMin) as VisualObjects;
  }

  /** Befunde dieser Kachel nach dem letzten Abschluss ihrer Gruppe */
  problems(tile: string): ScaleProblem[] {
    return (this.byTile.get(tile)?.problems ?? []).filter((p) => p.tile === tile);
  }

  /** Zustand für Tests und Fehlersuche */
  state(tile: string): { phase: Phase; round: number; s: number | null; count: number; frozen: boolean } | null {
    const g = this.byTile.get(tile);
    return g ? { phase: g.phase, round: g.round, s: g.s, count: g.count, frozen: g.frozen } : null;
  }

  /** Meldung einer Kachel nach dem Rendern: Runde, mit der sie gerendert hat, und ihre Achsen (tileAxes(readScale(el))) */
  report(tile: string, round: number, axes: ScaleAxes): void {
    const g = this.byTile.get(tile);
    // vor dem ersten Kontext (DwgPage setzt ihn nach dem Einhängen) und mit älterer Runde zählt nichts
    if (!g || this.context === null || round !== g.round) return;
    this.log({ tile, round, phase: g.phase, base: axes.base, var: axes.var });
    g.reports[tile] = axes;
    g.last[tile] = axes;
    if (g.phase === 'measure') {
      if (this.allReported(g)) this.solveFirst(g);
    } else if (g.phase === 'follow') {
      if (this.allReported(g)) this.follow(g);
    } else if (g.frozen) {
      // eingefroren: gesprengte Domain, oder die Kachel zeichnet trotz fester Domain in anderem Maßstab (ChartKitchen
      // teilt Basis und Δ-Panel nach den Daten auf, eine Auswahl verschiebt die Aufteilung): im Kontext neu messen;
      // nach MAX_REMEASURE Neumessungen bleibt es ein Befund
      if (this.burst(g, tile, axes) || this.drifted(g, tile)) {
        if (g.remeasured < MAX_REMEASURE) this.remeasure(g, false);
        else if (!g.problems.some((p) => p.tile === tile && p.axis === 'base')) {
          g.problems = [...g.problems, { case: 6, tile, axis: 'base', text: 'Skala nicht gleich: nach der Klick-Auswahl nicht mehr angeglichen (Grenze der Neumessungen)' }];
          this.onProblems(g.key, g.problems);
          this.changed();
        }
      }
    } else if (!g.first[tile] || moved(g.settled[tile], axes)) {
      // kam zu spät für Messung 1 (Frist abgelaufen) oder die Achse hat sich seit dem Abschluss geändert (Leser-Schalter);
      // nach MAX_REMEASURE Neumessungen im selben Kontext bleibt es ein Befund statt eines still falschen Bilds
      if (g.remeasured < MAX_REMEASURE) this.remeasure(g);
      else if (!g.problems.some((p) => p.tile === tile && p.axis === 'base')) {
        g.problems = [...g.problems, { case: 6, tile, axis: 'base', text: 'Skala nicht gleich: Darstellung geändert, nicht mehr angeglichen (Grenze der Neumessungen)' }];
        this.onProblems(g.key, g.problems);
        this.changed();
      }
    }
  }

  /** Frist abgelaufen: rechnen mit dem, was da ist (Messung 1 und Nachführung) */
  tick(): void {
    let any = false;
    for (const g of this.groups) {
      if (g.deadline == null || this.now() < g.deadline) continue;
      if (g.phase === 'measure') {
        any = true;
        this.solveFirst(g);
      } else if (g.phase === 'follow') {
        any = true;
        this.follow(g);
      }
    }
    if (any) this.changed();
  }

  // ------------------------------------------------------------------------------------------------ intern

  private member(g: Group, id: string, axes: ScaleAxes | undefined): ScaleMember {
    const e = g.explicit[id];
    return { id, visual: g.visual[id], base: axes?.base ?? null, var: axes?.var ?? null, fixed: e.fixed, fixedVar: e.fixedVar, fixedMin: e.fixedMin };
  }

  /** Frist für die laufende Runde setzen; der Zeitgeber ruft tick nur, wenn die Runde dann noch läuft */
  private arm(g: Group): void {
    g.deadline = this.now() + this.timeoutMs;
    const round = g.round;
    const phase = g.phase;
    this.schedule(() => {
      if (g.round === round && g.phase === phase) this.tick();
    }, this.timeoutMs + 10);
  }

  private allReported(g: Group): boolean {
    const need = g.phase === 'measure' ? g.ids : g.ids.filter((id) => g.first[id]);
    return need.every((id) => g.reports[id]);
  }

  private cacheKey(g: Group): string {
    return `${this.context}§${g.key}`;
  }

  private restoreOrMeasure(g: Group): void {
    const hit = this.cache.get(this.cacheKey(g));
    if (hit) {
      // gemerkte Lösung: anwenden und einmal prüfen (Kachelgröße und Daten wie damals)
      g.injected = { ...hit.injected };
      g.first = { ...hit.last };
      g.last = { ...hit.last };
      g.s = hit.s;
      g.count = MAX_MEASURES - 1;
      g.frozen = false;
      g.reports = {};
      g.phase = 'follow';
      g.restored = true;
      g.round++;
      this.arm(g);
      return;
    }
    this.measure(g);
  }

  private measure(g: Group): void {
    g.phase = 'measure';
    g.injected = {};
    g.first = {};
    g.reports = {};
    g.s = null;
    g.count = 0;
    g.frozen = false;
    g.restored = false;
    g.problems = [];
    g.round++;
    this.arm(g);
  }

  /**
   * Neu messen. `stale`: die Darstellung hat sich geändert (Leser-Schalter gilt für jeden Kontext), gemerkte Lösungen der
   * Gruppe sind dann alt. Unter einer Auswahl (gesprengt, verschoben) bleiben sie für das Aufheben stehen.
   */
  private remeasure(g: Group, stale = true): void {
    g.remeasured++;
    if (stale) for (const k of [...this.cache.keys()]) if (k.endsWith(`§${g.key}`)) this.cache.delete(k);
    this.measure(g);
    this.changed();
  }

  private solveFirst(g: Group): void {
    const ids = g.ids.filter((id) => g.reports[id]);
    g.first = Object.fromEntries(ids.map((id) => [id, g.reports[id]]));
    g.count = 1;
    g.deadline = null;
    const sol = solveGroup(ids.map((id) => this.member(g, id, g.reports[id])));
    g.s = sol.s;
    g.problems = sol.problems;
    const any = Object.values(sol.tiles).some((t) => t.fixedMax != null || t.fixedVarMax != null || t.fixedMin != null);
    if (sol.s == null || !any) {
      this.finish(g);
      this.changed();
      return;
    }
    g.injected = sol.tiles;
    g.reports = {};
    g.phase = 'follow';
    g.round++;
    this.arm(g);
    this.log({ group: g.key, round: g.round, s: g.s, injected: g.injected, problems: sol.problems });
    this.changed();
  }

  private follow(g: Group): void {
    const ids = g.ids.filter((id) => g.first[id]);
    const members = ids.map((id) => this.member(g, id, g.reports[id]));
    g.count++;
    const problems = checkGroup(members, g.s);
    const known = new Set((g.restored ? this.cache.get(this.cacheKey(g))?.problems ?? [] : []).map(where));
    if (g.restored && problems.some((p) => !known.has(where(p)))) {
      // gemerkte Lösung passt nicht mehr (Leser-Schalter, andere Kachelhöhe seit damals): verwerfen, neu messen;
      // Befunde, mit denen sie schon gespeichert wurde (feste Kachel, Lupe), zählen nicht
      this.cache.delete(this.cacheKey(g));
      this.measure(g);
      this.changed();
      return;
    }
    if (!problems.length || g.count >= MAX_MEASURES || g.restored) {
      g.problems = problems;
      this.finish(g);
      this.changed();
      return;
    }
    const previous: Record<string, Partial<ScaleInjection>> = {};
    for (const id of ids) previous[id] = g.injected[id] ?? empty();
    const sol = solveGroup(members, { s: g.s, previous, first: g.first });
    g.s = sol.s;
    g.injected = sol.tiles;
    g.reports = {};
    g.round++;
    this.arm(g);
    this.log({ group: g.key, round: g.round, s: g.s, injected: g.injected, problems });
    this.changed();
  }

  private finish(g: Group): void {
    g.phase = 'done';
    g.deadline = null;
    g.restored = false;
    g.settled = { ...g.last };
    if (this.selection === null) this.cache.set(this.cacheKey(g), { s: g.s, injected: { ...g.injected }, last: { ...g.last }, problems: [...g.problems] });
    this.onProblems(g.key, g.problems);
    if (this.selection !== null) this.freeze(g);
  }

  /**
   * Maßstab festhalten: jede ChartKitchen-Kachel ohne Maximum bekommt ihr gemessenes (und ein negatives Minimum). Die
   * Domain der ChartKitchen-Marke endet ohne Kopfraum am festen Wert, das gemessene Maximum hält den Maßstab also.
   * P&L nicht: dort enthält die Domain der Marke den Beschriftungsraum, ein Phantom so groß verschöbe den Maßstab.
   */
  private freeze(g: Group): void {
    if (g.phase !== 'done' || g.frozen) return;
    g.frozen = true;
    let changed = false;
    const next: Record<string, ScaleInjection> = { ...g.injected };
    for (const id of g.ids) {
      const base = g.last[id]?.base;
      if (g.visual[id] !== 'chartkitchen' || !base || base.max == null || g.explicit[id].fixed) continue;
      // die Marke ist gepolstert, fixedMax und fixedMin nicht (das Visual polstert selbst)
      const u = unpadded(g.visual[id], { lo: base.min ?? 0, hi: base.max }, base.kind);
      const inj = { ...(next[id] ?? empty()) };
      if (inj.fixedMax == null && u.hi > 0) {
        inj.fixedMax = u.hi;
        inj.spanMax = u.hi - u.lo;
        changed = true;
      }
      if (inj.fixedMin == null && u.lo < 0 && !g.explicit[id].fixedMin) {
        inj.fixedMin = u.lo;
        changed = true;
      }
      next[id] = inj;
    }
    if (changed) {
      g.injected = next;
      g.reports = {};
      g.round++;
    }
  }

  /** Weicht die Basis der Kachel nach dem Einfrieren mehr als 1 px über die Achse vom Gruppenmaßstab ab? */
  private drifted(g: Group, id: string): boolean {
    if (g.s == null || !g.first[id]) return false;
    // lag die Kachel schon beim Abschluss neben dem Maßstab (Lupensprung, feste Kachel), ändert eine Neumessung nichts
    if (g.problems.some((p) => p.tile === id && p.axis === 'base')) return false;
    const problems = checkGroup([this.member(g, id, g.last[id])], g.s);
    return problems.some((p) => p.axis === 'base');
  }

  /**
   * Gesprengt: die Daten der Kachel reichen über ihr festes Maximum bzw. unter ihr Minimum. Beide Visuals melden das
   * über `data-fixed` (1 nur, wenn die festen Werte und nicht die Daten die Domain bestimmen); ohne die Angabe
   * Vergleich der Domain mit dem festen Wert (Toleranz für die Rundung in scaleObjects).
   */
  private burst(g: Group, id: string, axes: ScaleAxes): boolean {
    const inj = g.injected[id];
    const b = axes.base;
    if (!inj || inj.fixedMax == null || !b) return false;
    if (b.fixed != null) return !b.fixed;
    if (b.max == null) return false;
    const span = Math.max(1e-9, b.max - (b.min ?? 0));
    return b.max > inj.fixedMax + span * 1e-4 || (inj.fixedMin != null && b.min != null && b.min < inj.fixedMin - span * 1e-4);
  }
}
