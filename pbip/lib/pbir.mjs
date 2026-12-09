// PBIR-Bausteine: Literale, Felder, Formatbereich-Objekte, Filter, Visual- und Seiten-JSON.
// Formen wie Power BI Desktop sie schreibt (abgeglichen mit „ChartKitchen byDatenWG Demo.Report“).
import crypto from "node:crypto";

export const SCHEMA = {
    page: "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/page/2.1.0/schema.json",
    pages: "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/pagesMetadata/1.1.0/schema.json",
    visual: "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/visualContainer/2.10.0/schema.json",
};

/** 20 Hex-Zeichen wie die Namen, die Desktop vergibt */
export const newName = () => crypto.randomBytes(10).toString("hex");

/** Literal für Formatbereich-Objekte (Zahlen als Double „D“, wie Desktop) */
export function lit(value) {
    let text;
    if (typeof value === "boolean") { text = String(value); }
    else if (typeof value === "number") { text = `${value}D`; }
    else { text = `'${String(value).replace(/'/g, "''")}'`; }
    return { expr: { Literal: { Value: text } } };
}

// Datum in der Spec: ISO-Text „2026-03-01“ oder „2026-03-01T00:00:00“ (wie der Konnektor ihn liefert)
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/;

/**
 * Passt ein Filter- oder Slicer-Wert der Spec zum Datentyp der Spalte (TMDL `dataType`)? Gibt den Grund zurück,
 * sonst null. Ohne Datentyp (Spalten berechneter Tabellen) wird nicht geprüft; null (leer) passt immer.
 */
export function valueProblem(value, dataType) {
    if (value === null || dataType == null) { return null; }
    const show = JSON.stringify(value);
    switch (dataType) {
        case "dateTime": {
            const m = typeof value === "string" ? ISO_DATE.exec(value) : null;
            const ok = m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
            return ok ? null : `${show} ist kein Datum (Spalte dateTime, Wert als ISO-Text wie "2026-03-01").`;
        }
        case "int64": return Number.isInteger(value) ? null : `${show} ist keine ganze Zahl (Spalte int64).`;
        case "double":
        case "decimal": return typeof value === "number" && Number.isFinite(value) ? null : `${show} ist keine Zahl (Spalte ${dataType}).`;
        case "string": return typeof value === "string" ? null : `${show} ist kein Text (Spalte string, Wert in Anführungszeichen: "${value}").`;
        case "boolean": return typeof value === "boolean" ? null : `${show} ist kein Wahrheitswert (Spalte boolean: true oder false).`;
        default: return null;
    }
}

/**
 * Literal für Filterwerte, passend zum Datentyp der Spalte (int64 → L, double → D, dateTime → datetime'…' wie
 * Desktop). Ohne Datentyp im TMDL (z. B. Spalten berechneter Tabellen wie 'Calender'[Year]) gelten ganze Zahlen als
 * int64. Ein Wert, der nicht zum Datentyp passt, wirft (valueProblem).
 */
export function filterLit(value, dataType) {
    const problem = valueProblem(value, dataType);
    if (problem) { throw new Error(problem); }
    if (value === null) { return { Literal: { Value: "null" } }; }
    if (typeof value === "boolean") { return { Literal: { Value: String(value) } }; }
    if (typeof value === "number") {
        return { Literal: { Value: dataType === "int64" || (dataType == null && Number.isInteger(value)) ? `${value}L` : `${value}D` } };
    }
    if (dataType === "dateTime") {
        const m = ISO_DATE.exec(value);
        return { Literal: { Value: `datetime'${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}'` } };
    }
    return { Literal: { Value: `'${String(value).replace(/'/g, "''")}'` } };
}

const COLOR_RX = /^#[0-9a-f]{6}$/i;

/** { chart: { orientation: "cards" } } → { chart: [{ properties: { orientation: {expr…} } }] } */
export function objects(spec = {}) {
    const out = {};
    for (const [obj, props] of Object.entries(spec)) {
        const properties = {};
        for (const [k, v] of Object.entries(props ?? {})) {
            if (v == null) { continue; }
            properties[k] = typeof v === "string" && COLOR_RX.test(v) && /color/i.test(k)
                ? { solid: { color: lit(v) } } : lit(v);
        }
        out[obj] = [{ properties }];
    }
    return out;
}

/** Feld im Format von queryState und Filtern; Bericht-Measures (reportExtensions.json) mit `Schema: "extension"` */
export function fieldExpr(f) {
    return { [f.node]: { Expression: { SourceRef: f.schema ? { Schema: f.schema, Entity: f.table } : { Entity: f.table } }, Property: f.name } };
}

/**
 * queryState aus aufgelösten Rollen: { role: [field, …] }.
 * `active` ist Drill-Zustand: Power BI fragt aus einer Rolle mit mehreren Feldern nur die aktiven ab, auch wenn das
 * Visual die Rolle nicht als drilldown erklärt (P&L `levels` [L1, L2] lieferte sonst nur L1). Deshalb nur für Rollen
 * aus capabilities.drilldown (`drillRoles`), dort die oberste Ebene. Anzeigenamen gelten je Feld (`'T'[Feld]`) oder je
 * Rolle (`[actual]`, wie die App sie liest).
 */
export function queryState(roles, { showAll = false, displayNames = {}, drillRoles = [] } = {}) {
    const state = {};
    for (const [role, entry] of Object.entries(roles)) {
        const projections = entry.fields.map((f, i) => {
            const p = { field: fieldExpr(f), queryRef: `${f.table}.${f.name}`, nativeQueryRef: f.name };
            // Schlüssel wie in der Spec ('T'[Feld]) oder normalisiert (T[Feld], wie die App sie liest), sonst je Rolle
            const name = displayNames[f.ref] ?? displayNames[`${f.table}[${f.name}]`]
                ?? (entry.fields.length === 1 ? displayNames[`[${role}]`] : undefined);
            if (name) { p.displayName = name; }
            if (drillRoles.includes(role) && i === 0) { p.active = true; }
            return p;
        });
        state[role] = { projections };
        if (showAll && entry.kind === "Grouping") { state[role].showAll = true; }
    }
    return state;
}

/** Kategorischer Filter „Spalte in (Werte)“, wie ihn der Filterbereich anlegt */
export function categoricalFilter(col, values, label) {
    return {
        name: newName(),
        ...(label ? { displayName: label } : {}),
        field: fieldExpr(col),
        type: "Categorical",
        filter: {
            Version: 2,
            From: [{ Name: "t", Entity: col.table, Type: 0 }],
            Where: [{
                Condition: {
                    In: {
                        Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: col.name } }],
                        Values: values.map(v => [filterLit(v, col.dataType)]),
                    },
                },
            }],
        },
        howCreated: "User",
    };
}

/**
 * Kachelrahmen wie in der App (DwgShell: 8 px Innenabstand, 1 px Rand #D9D6CC, Radius 9, weiße Fläche, dezenter
 * Schatten wie TILE_SHADOW dort). Ohne diese Angaben gilt der Innenabstand des Themes (Fluent2: 16/14/16/16 px), die
 * Visuals bekämen in Power BI eine kleinere Fläche als in der App: KPI-Karten 104 statt 116 px hoch, dann fällt die
 * zweite Δ-Zeile weg. Der Schatten liegt außen und ändert die Fläche nicht.
 */
export const TILE_FRAME = {
    padding: 8, border: "#D9D6CC", radius: 9, background: "#FFFFFF",
    shadow: { color: "#1F2328", transparency: 90, distance: 1, blur: 6, angle: 90 },
};

/** Seitengrund der App (DwgShell, hell) und Vorschlag für `pages[].background`: warmes, leicht graues Off-White */
export const PAGE_BACKGROUND = "#EDECE7";

/**
 * Kachelrahmen aus den Zonentönen (App-Spec `design`, app/lib/design.mjs resolveDesign) wie der Konverter von
 * MockupKitchen: Rahmen nur bei tileStyle border, Schatten nur bei shadow, flach ohne beides. k: Faktor der Seite
 * (Breite / Basis), Radius in Basis-px. Ohne design: TILE_FRAME.
 */
export function tileFrame(design, k) {
    if (!design) { return TILE_FRAME; }
    const t = design.tile;
    return { ...TILE_FRAME, background: t.bg, border: t.style === "border" ? t.line : null, radius: Math.round((t.radius ?? 6) * k),
        shadow: t.style === "shadow" ? { color: "#0F1E2E", transparency: 85, distance: 1, blur: 4, angle: 90 } : null };
}

export function visualContainer({ name, rect, z, tabOrder, visualType, state, objs, title, subtitle, filters, sortDefinition, frame = TILE_FRAME }) {
    const [x, y, width, height] = rect;
    const f = frame;
    // Containertitel nicht sichtbar, wie in der App (dort nur aria-label): sichtbare Titel stehen im Visual selbst
    // (ibcsTitle, titleBlock) und sehen so in beiden Zielen gleich aus. Der Text bleibt als Name des Visuals erhalten.
    const container = {
        title: [{ properties: { show: lit(false), ...(title ? { text: lit(title) } : {}) } }],
        padding: [{ properties: { top: lit(f.padding), bottom: lit(f.padding), left: lit(f.padding), right: lit(f.padding) } }],
        border: [{ properties: f.border ? { show: lit(true), color: { solid: { color: lit(f.border) } }, width: lit(1), radius: lit(f.radius) }
            : { show: lit(false), radius: lit(f.radius) } }],
        background: [{ properties: { show: lit(true), color: { solid: { color: lit(f.background) } }, transparency: lit(0) } }],
        dropShadow: [{ properties: f.shadow ? {
            show: lit(true), color: { solid: { color: lit(f.shadow.color) } }, position: lit("Outer"), preset: lit("Custom"),
            transparency: lit(f.shadow.transparency), shadowDistance: lit(f.shadow.distance), shadowBlur: lit(f.shadow.blur),
            shadowSpread: lit(0), angle: lit(f.shadow.angle),
        } : { show: lit(false) } }],
    };
    if (subtitle) { container.subTitle = [{ properties: { show: lit(false), text: lit(subtitle) } }]; }
    const visual = {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType,
            query: { ...(sortDefinition ? { sortDefinition } : {}), queryState: state },
            objects: objs,
            visualContainerObjects: container,
            drillFilterOtherVisuals: true,
        },
    };
    if (filters?.length) { visual.filterConfig = { filters }; }
    return visual;
}

export function pageJson({ name, displayName, width, height, background, filters, pageBinding, visibility }) {
    const page = {
        $schema: SCHEMA.page,
        name,
        displayName,
        displayOption: "FitToWidth",
        height,
        width,
    };
    if (filters?.length) { page.filterConfig = { filters }; }
    if (pageBinding) { page.pageBinding = pageBinding; }
    if (visibility) { page.visibility = visibility; }
    if (background) {
        page.objects = { background: [{ properties: { color: { solid: { color: lit(background) } }, transparency: lit(0) } }] };
    }
    return page;
}

/**
 * Drill-through-Seite (wie Desktop sie schreibt): je Feld ein Seitenfilter ohne Bedingung (howCreated Drillthrough) und ein
 * Parameter in pageBinding, der auf ihn zeigt. Power BI bietet die Seite dann im Kontextmenü jedes Visuals an, dessen
 * Datenpunkt das Feld trägt, und setzt den Filter beim Sprung. acceptsFilterContext None: „Alle Filter beibehalten“ aus.
 */
export function drillthroughPage(cols, { keepFilters = true } = {}) {
    const filters = cols.map(col => ({ name: newName(), field: fieldExpr(col), type: "Categorical", howCreated: "Drillthrough" }));
    const pageBinding = {
        name: newName(),
        type: "Drillthrough",
        parameters: filters.map(f => ({ name: newName(), boundFilter: f.name, fieldExpr: f.field })),
        ...(keepFilters ? {} : { acceptsFilterContext: "None" }),
    };
    return { filters, pageBinding };
}

/** Zurück-Knopf (Aktion Back, Symbol „back“ und Text), wie „Einfügen › Schaltflächen › Zurück“ in Desktop */
export function backButton({ name, rect, z, tabOrder, label, colors = {} }) {
    const [x, y, width, height] = rect;
    const dflt = { id: "default" };
    return {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType: "actionButton",
            objects: {
                icon: [{ properties: { show: lit(true), shapeType: lit("back"), lineColor: solid(colors.ink ?? "#1F2328") }, selector: dflt }],
                text: [{ properties: { show: lit(true) } }, { properties: { text: lit(label), fontColor: solid(colors.ink ?? "#1F2328") }, selector: dflt }],
                fill: [{ properties: { show: lit(true), fillColor: solid(colors.bg ?? "#FFFFFF"), transparency: lit(0) }, selector: dflt }],
                outline: [{ properties: { show: lit(true), lineColor: solid(colors.line ?? "#D9D6CC") }, selector: dflt }],
            },
            visualContainerObjects: {
                visualLink: [{ properties: { show: lit(true), type: lit("Back") } }],
                title: [{ properties: { show: lit(false) } }],
                background: [{ properties: { show: lit(false) } }],
                border: [{ properties: { show: lit(false) } }],
                dropShadow: [{ properties: { show: lit(false) } }],
            },
            drillFilterOtherVisuals: true,
        },
        howCreated: "InsertVisualButton",
    };
}

/** Filter „ist nicht leer“ auf eine Spalte (wie „(Leer)“ im Filterbereich abwählen) */
export function notBlankFilter(col) {
    return {
        Version: 2,
        From: [{ Name: "t", Entity: col.table, Type: 0 }],
        Where: [{
            Condition: {
                Not: {
                    Expression: {
                        In: {
                            Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: col.name } }],
                            Values: [[{ Literal: { Value: "null" } }]],
                        },
                    },
                },
            },
        }],
    };
}

const solid = color => ({ solid: { color: lit(color) } });

/** Rahmen und Fläche wie die Slicer im Demo-Report (ruhig, ohne Schatten) */
function quietContainer(border = TILE_FRAME.border, background = "#FFFFFF") {
    return {
        title: [{ properties: { show: lit(false) } }],
        background: [{ properties: { show: lit(true), color: solid(background), transparency: lit(0) } }],
        border: [{ properties: { show: lit(true), color: solid(border), width: lit(1), radius: lit(6) } }],
        dropShadow: [{ properties: { show: lit(false) } }],
    };
}

/**
 * Fläche (Form „Rechteck“) für Zonenbänder und Kanten, wie der Konverter von MockupKitchen sie setzt (shape.tileShape,
 * fill, ohne Umriss). `shadow`: Schatten nach unten rechts (Kopfband mit Kante „shadow“).
 */
export function shape({ name, rect, z, tabOrder, fill, shadow = null }) {
    const [x, y, width, height] = rect;
    return {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType: "shape",
            objects: {
                shape: [{ properties: { tileShape: lit("rectangle") } }],
                fill: [{ properties: { show: lit(true), fillColor: solid(fill), transparency: lit(0) } }],
                outline: [{ properties: { show: lit(false) } }],
            },
            visualContainerObjects: {
                title: [{ properties: { show: lit(false) } }],
                background: [{ properties: { show: lit(false) } }],
                border: [{ properties: { show: lit(false) } }],
                dropShadow: [{ properties: shadow ? { show: lit(true), preset: lit("BottomRight"), color: solid(shadow), transparency: lit(90) } : { show: lit(false) } }],
            },
            drillFilterOtherVisuals: true,
        },
    };
}

/**
 * Textfeld mit Absätzen: [{ text, size (pt), color, bold }] oder [{ runs: [{ text, size, color, bold }, …] }].
 */
export function textbox({ name, rect, z, tabOrder, paragraphs }) {
    const [x, y, width, height] = rect;
    return {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType: "textbox",
            objects: {
                general: [{
                    properties: {
                        paragraphs: paragraphs.map(p => ({
                            textRuns: (p.runs ?? [p]).map(r => ({
                                value: r.text,
                                textStyle: { fontSize: `${r.size ?? 11}pt`, color: r.color ?? "#1F2328", ...(r.bold ? { fontWeight: "bold" } : {}) },
                            })),
                        })),
                    },
                }],
            },
            visualContainerObjects: {
                background: [{ properties: { show: lit(false) } }],
                border: [{ properties: { show: lit(false) } }],
                dropShadow: [{ properties: { show: lit(false) } }],
            },
            drillFilterOtherVisuals: true,
        },
    };
}

/**
 * Nativer Slicer (Dropdown) auf eine Spalte. Einfach- oder Mehrfachauswahl, Startauswahl als Slicer-Filter,
 * Sync-Gruppe, damit die Auswahl über alle Seiten gilt (wie „Slicer synchronisieren“ in Desktop). `hideEmpty`:
 * Visual-Filter „ist nicht leer“, damit der Slicer keinen Eintrag (Leer) zeigt; die Daten filtert das nicht.
 */
export function slicerVisual({ name, rect, z, tabOrder, col, label, values = [], multi = false, hideEmpty = false, syncGroup, colors = {} }) {
    const [x, y, width, height] = rect;
    const objs = {
        data: [{ properties: { mode: lit("Dropdown") } }],
        selection: [{ properties: { singleSelect: lit(!multi), selectAllCheckboxEnabled: lit(Boolean(multi)) } }],
        header: [{ properties: { show: lit(true), textSize: lit(11), fontColor: solid(colors.head ?? "#374151"), bold: lit(true) } }],
        items: [{ properties: { textSize: lit(11), fontColor: solid(colors.ink ?? "#374151") } }],
    };
    if (values.length) {
        objs.general = [{ properties: { filter: { filter: categoricalFilter(col, values).filter } } }];
    }
    return {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType: "slicer",
            query: {
                queryState: {
                    Values: {
                        projections: [{
                            field: fieldExpr(col), queryRef: `${col.table}.${col.name}`, nativeQueryRef: col.name,
                            displayName: label, active: true,
                        }],
                    },
                },
            },
            objects: objs,
            visualContainerObjects: quietContainer(colors.line, colors.bg),
            syncGroup: { groupName: syncGroup, fieldChanges: true, filterChanges: true },
            drillFilterOtherVisuals: true,
        },
        filterConfig: { filters: [{ name: newName(), field: fieldExpr(col), type: "Categorical", ...(hideEmpty ? { filter: notBlankFilter(col) } : {}) }] },
    };
}
