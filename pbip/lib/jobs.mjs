// Kacheln eines erzeugten Berichts so, wie Power BI sie dem Visual übergibt (gemeinsam für pbip/test/parity.mjs und
// den Skalen-Snapshot pbip/lib/snapshot.mjs):
//   1. Projektionen mit `active` (Drill-Zustand): Hat eine Rolle mit mehreren Feldern aktive Projektionen, fragt Power BI
//      nur diese ab, auch bei Visuals ohne drilldown-Capability (P&L `levels`: sonst kommt nur L1 an).
//   2. Anzeigename: `displayName` der Projektion, sonst der Name im Modell.
//   3. Format: Power BI gibt den Formatstring des Measures aus dem TMDL mit.
//   4. Viewport: Kachel minus Innenabstand und Rahmen des Visual-Containers (visualContainerObjects, sonst Theme;
//      Fluent2: 16/14/16/16 px).
//   5. Bericht-Measures (reportExtensions.json, `Schema: "extension"`): der Mini-DAX kann sie nicht rechnen. Die der
//      Skala (Annotation dwg.scale, pbip/lib/scale.mjs) rechnet der Harness nach: f · R, R aus den Abfragen der Terme im
//      Kontext der Seite (Slicer-Startauswahl, Seitenfilter), nur in Zeilen mit Wert im Schutz-Measure. Andere
//      Bericht-Measures: Fehler.
// Daten: Mini-DAX (app/test/minidax.mjs) auf exportierten Tabellen, Filter aus Slicer-Startauswahl, Seiten- und
// Visual-Filtern des Berichts.
import fs from "node:fs";
import path from "node:path";
import { VISUAL_KINDS } from "./report.mjs";
import { VALUE_ROLES, readExtensions, scaleNote } from "./scale.mjs";

const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const kindOf = type => Object.entries(VISUAL_KINDS).find(([, prefix]) => type.startsWith(prefix))?.[0];
const ref = f => `'${f.Expression.SourceRef.Entity.replace(/'/g, "''")}'[${f.Property}]`;

/** PBIR-Literal → JS-Wert ('text' → text, 2D → 2, 5L → 5, true → true) */
export function literal(v) {
    if (v === "null") { return null; }
    if (v === "true" || v === "false") { return v === "true"; }
    if (/^'.*'$/s.test(v)) { return v.slice(1, -1).replace(/''/g, "'"); }
    const m = /^(-?\d+(?:\.\d+)?)[DLM]?$/.exec(v);
    return m ? Number(m[1]) : v;
}
const exprValue = p => p?.expr?.Literal ? literal(p.expr.Literal.Value) : p?.solid?.color?.expr?.Literal ? literal(p.solid.color.expr.Literal.Value) : undefined;
export function plainObjects(objs = {}) {
    const out = {};
    for (const [o, arr] of Object.entries(objs)) {
        out[o] = {};
        for (const [k, v] of Object.entries(arr[0]?.properties ?? {})) { const x = exprValue(v); if (x !== undefined) { out[o][k] = x; } }
    }
    return out;
}
/** Kategorischer Filter (In) → { column, values } */
export function inFilter(f) {
    const cond = f?.Where?.[0]?.Condition?.In;
    if (!cond) { return null; }
    const ent = Object.fromEntries((f.From ?? []).map(x => [x.Name, x.Entity]));
    const c = cond.Expressions[0].Column;
    return { column: `'${ent[c.Expression.SourceRef.Source]}'[${c.Property}]`, values: cond.Values.map(v => literal(v[0].Literal.Value)) };
}

/** Innenabstand und Rahmen des Visual-Containers: Visual > benutzerdefiniertes Theme > Basis-Theme */
function containerBoxOf(reportDir) {
    const rj = readJson(path.join(reportDir, "definition", "report.json"));
    const themeFiles = [rj.themeCollection?.baseTheme, rj.themeCollection?.customTheme].filter(Boolean).map(t => {
        const pkg = rj.resourcePackages.find(p => p.type === t.type);
        const item = pkg?.items.find(i => i.name === t.name || i.name === `${t.name}.json`);
        return item ? readJson(path.join(reportDir, "StaticResources", pkg.name, item.path)) : {};
    });
    return (vco = {}) => {
        const pick = key => {
            let v = null;
            for (const th of themeFiles) { const x = th.visualStyles?.["*"]?.["*"]?.[key]?.[0]; if (x) { v = { ...v, ...x }; } }
            const own = vco[key]?.[0]?.properties;
            if (own) { v = { ...v, ...Object.fromEntries(Object.entries(own).map(([k, x]) => [k, exprValue(x)])) }; }
            return v ?? {};
        };
        const pad = pick("padding"), border = pick("border");
        const bw = border.show ? (border.width ?? 1) : 0;
        return { l: (pad.left ?? 0) + bw, r: (pad.right ?? 0) + bw, t: (pad.top ?? 0) + bw, b: (pad.bottom ?? 0) + bw };
    };
}

/** Größter Einzelwert der Wert-Rollen in einer Abfragetabelle (null ohne Wert) */
export function valueMax(visual, table, bindings, roles = VALUE_ROLES[visual] ?? []) {
    let max = null;
    for (const role of roles) {
        const col = bindings[role];
        if (typeof col !== "string") { continue; }
        const i = table.columns.findIndex(c => (c.name ?? c) === col);
        if (i < 0) { continue; }
        for (const r of table.rows) {
            const v = r[i];
            if (typeof v === "number" && Number.isFinite(v) && (max == null || v > max)) { max = v; }
        }
    }
    return max;
}

/** Bezugsgröße R aus den Termen einer Skalen-Annotation im Kontext `filters` (Slicer und Seitenfilter) */
export function referenceValue(terms, filters, { engine, daxQuery }) {
    let r = null;
    for (const t of terms) {
        const q = daxQuery(t.visual, t.bindings, { filters: [...filters, ...(t.filters ?? [])] });
        const m = valueMax(t.visual, engine.query(q.query), q.bindings, t.values);
        if (m != null && (r == null || m > r)) { r = m; }
    }
    return r;
}

/**
 * Hängt Spalten für Rollen mit festem Wert an eine Abfragetabelle (Snapshot und Bericht-Measures): `values` je Rolle,
 * gesetzt nur in Zeilen, in denen die Spalte `guardCol` einen Wert hat (wie IF ( NOT ISBLANK ( … ) ) im Measure).
 */
export function withRoleValues(table, bindings, values, guardCol) {
    const roles = Object.entries(values).filter(([, v]) => v != null);
    if (!roles.length) { return { table, bindings }; }
    const g = table.columns.findIndex(c => (c.name ?? c) === guardCol);
    const cols = [...table.columns, ...roles.map(([role]) => ({ name: `[${role}]` }))];
    const rows = table.rows.map(r => [...r, ...roles.map(([, v]) => (g < 0 || r[g] != null ? v : null))]);
    return { table: { ...table, columns: cols, rows }, bindings: { ...bindings, ...Object.fromEntries(roles.map(([role]) => [role, `[${role}]`])) } };
}

/**
 * Jobs für den Harness aus einem *.Report. `only`: Set der Template-Kennungen (erstes Wort des Seitennamens).
 * `extensions`: "value" rechnet Bericht-Measures der Skala nach, "omit" lässt sie weg (Snapshot, der selbst injiziert).
 * Je Job: page (Kennung), pageName, z, name, tile (Visual-Name), visual, table, bindings, objects, displayNames,
 * formats, levels, roles, width, height, filters (Kontext der Abfrage), scale ({ Rolle: { value, note } }).
 */
export function reportJobs(reportDir, { model, engine, daxQuery, only = null, extensions = "value" }) {
    const box = containerBoxOf(reportDir);
    const ext = readExtensions(reportDir);
    const extMeasure = (entity, name) => ext?.entities?.find(e => e.name === entity)?.measures?.find(m => m.name === name) ?? null;
    const jobs = [];
    const pagesDir = path.join(reportDir, "definition", "pages");
    for (const id of readJson(path.join(pagesDir, "pages.json")).pageOrder) {
        const pj = readJson(path.join(pagesDir, id, "page.json"));
        const template = pj.displayName.split(" ")[0];
        if (only && !only.has(template)) { continue; }
        const visuals = fs.readdirSync(path.join(pagesDir, id, "visuals")).map(v => readJson(path.join(pagesDir, id, "visuals", v, "visual.json")));
        const pageFilters = (pj.filterConfig?.filters ?? []).map(f => inFilter(f.filter)).filter(Boolean);
        const slicerFilters = visuals.filter(v => v.visual.visualType === "slicer")
            .map(v => inFilter(v.visual.objects?.general?.[0]?.properties?.filter?.filter)).filter(Boolean);
        for (const v of visuals) {
            const kind = kindOf(v.visual.visualType);
            if (!kind) { continue; }
            const bindings = {}, displayNames = {}, formats = {}, sortBy = {}, extRoles = {};
            let showAll = false;
            for (const [role, st] of Object.entries(v.visual.query.queryState)) {
                const act = st.projections.filter(p => p.active);
                const used = st.projections.length > 1 && act.length ? act : st.projections;
                showAll ||= Boolean(st.showAll);
                const refs = [];
                for (const p of used) {
                    if (p.field.Measure?.Expression?.SourceRef?.Schema === "extension") {
                        const m = p.field.Measure;
                        const def = extMeasure(m.Expression.SourceRef.Entity, m.Property);
                        if (!def) { throw new Error(`${pj.displayName}/${v.name}: Bericht-Measure '${m.Expression.SourceRef.Entity}'[${m.Property}] fehlt in reportExtensions.json.`); }
                        extRoles[role] = def;
                        continue;
                    }
                    if (p.field.Measure) {
                        const m = p.field.Measure;
                        refs.push(ref(m));
                        displayNames[`[${role}]`] = p.displayName ?? m.Property;
                        const fmt = model.tables.get(m.Expression.SourceRef.Entity)?.formats.get(m.Property);
                        if (fmt) { formats[`[${role}]`] = fmt; }
                    } else {
                        const c = p.field.Column;
                        refs.push(ref(c));
                        if (p.displayName) { displayNames[ref(c)] = p.displayName; }
                        const sb = model.tables.get(c.Expression.SourceRef.Entity)?.columns.get(c.Property)?.sortBy;
                        if (sb) { sortBy[ref(c)] = `'${c.Expression.SourceRef.Entity}'[${sb}]`; }
                    }
                }
                if (refs.length) { bindings[role] = refs.length === 1 ? refs[0] : refs; }
            }
            const visualFilters = (v.filterConfig?.filters ?? []).map(f => inFilter(f.filter)).filter(Boolean);
            const filters = [...slicerFilters, ...pageFilters, ...visualFilters];
            const q = daxQuery(kind, bindings, { filters, sortBy, showItemsWithNoData: showAll });
            let table = engine.query(q.query);
            let qb = q.bindings;
            const scale = {};
            if (extensions === "value" && Object.keys(extRoles).length) {
                const values = {};
                let guardCol = null;
                for (const [role, def] of Object.entries(extRoles)) {
                    const note = scaleNote(def);
                    if (!note) { throw new Error(`${pj.displayName}/${v.name}: Bericht-Measure „${def.name}“ (Rolle ${role}) kann der Harness nicht rechnen (keine Annotation dwg.scale).`); }
                    const r = referenceValue(note.terms, [...slicerFilters, ...pageFilters], { engine, daxQuery });
                    values[role] = r != null && r > 0 ? note.factor * r : null;
                    guardCol = qb[note.guard] ?? guardCol;
                    scale[role] = { value: values[role], r, note };
                }
                ({ table, bindings: qb } = withRoleValues(table, qb, values, guardCol));
            }
            const b = box(v.visual.visualContainerObjects);
            const levels = (v.visual.query.queryState.levels?.projections ?? []).map(p => ref(p.field.Column));
            jobs.push({ page: template, pageName: pj.displayName, z: v.position.z, tile: v.name, visual: kind, table, bindings: qb,
                objects: plainObjects(v.visual.objects), displayNames: { ...q.displayNames, ...displayNames }, formats,
                levels, roles: Object.keys(bindings), filters, scale,
                width: v.position.width - b.l - b.r, height: v.position.height - b.t - b.b });
        }
    }
    return jobs;
}
