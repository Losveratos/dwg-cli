// Gestaltung der App-Spec (`design`): Oberflächen-Stil und Zonentöne wie MockupKitchen ab 0.15 (design.surface,
// design.zones). Gespeichert wird nur, was MockupKitchen speichert; abgeleitete Töne (Slicer-Kästen, Seitennamen in der
// Tab-Leiste, Untertitel im Kopfband) rechnet resolveDesign() mit denselben Formeln wie MockupKitchen (surfaceOf in
// assets/mockup/app.js), damit App, PBIP und MockupKitchen gleich aussehen. Ohne `design` gilt die Shell wie bisher.
//
//   "design": {
//     "surface": "calm",                         // Stil aus MockupKitchen, nur Information
//     "headerRule": "shadow",                    // Kante unter dem Kopfband: line | shadow | none
//     "tileStyle": "shadow", "cornerRadius": 8,  // Kachel: border | shadow | flat, Radius in Basis-px (1280 bzw. Handy 400)
//     "typography": { "mode": "manual" },        // Schrift in MockupKitchen von Hand; ohne Angabe automatisch
//     "colors": { "pageBackground": "#F2F3F5", "tileBackground": "#FFFFFF", "headerBackground": "#FFFFFF",
//                 "headerInk": "#1F2937", "panel": "#E6E8EC", "panelInk": "#3F4753", "rule": "#DADDE2",
//                 "tileBorder": "#E4E6EA", "navBackground": "#E6E8EC", "navInk": "#1F2937",
//                 "footerBackground": "#F2F3F5", "footerInk": "#4B5563", "tileInk": "#0F1E2E" },
//     "accent": "#2F6F85",                       // Akzent (MockupKitchen „Akzent“): Shell, Tabellenkopf, Theme
//     "variancePalette": "ibcs",                 // Abweichungsfarben: teal (Standard der Visuals) | ibcs
//     "nativePalette": "kitchen",                // Datenfarben nativer Visuals: pbi | neutral | kitchen | brand
//     "brand": { "name": "Marke", "colors": ["#123456", "#654321"] }   // Markenpalette (nativePalette brand)
//   }
// Oberfläche (surface bis colors außer tileInk) und Farben (accent, Paletten, tileInk) gelten getrennt: eine Spec nur
// mit Akzent ändert die Zonen der Shell nicht (resolveDesign null, resolveColors liefert die Farben).

export const SURFACES = ["kitchen", "fine", "calm", "contrast", "framed", "dark", "custom"];
export const HEADER_RULES = ["line", "shadow", "none"];
export const TILE_STYLES = ["border", "shadow", "flat"];
export const TYPO_MODES = ["auto", "manual"];
/** Farben, die eine Spec tragen kann (genau die, die MockupKitchen speichert) */
export const DESIGN_COLORS = ["pageBackground", "tileBackground", "headerBackground", "headerInk", "panel", "panelInk", "rule", "tileBorder",
    "navBackground", "navInk", "footerBackground", "footerInk"];
/** Helle Palette der Shell (palette() in app/templates/DwgShell.tsx; app/test/unit.mjs prüft den Gleichstand) */
export const SHELL_LIGHT = { bg: "#EDECE7", surface: "#FFFFFF", border: "#D9D6CC", text: "#1F2328", muted: "#5F6368", accent: "#A84A22" };
/** Farben ohne Zone: Schrift in den Kacheln (MockupKitchen „Schrift“) */
export const DESIGN_INKS = ["tileInk"];
export const VARIANCE_PALETTES = { teal: { good: "#1E8F9E", bad: "#D64541" }, ibcs: { good: "#3A9A5B", bad: "#C8412F" } };
/** Datenfarben nativer Visuals wie MockupKitchen (hell); brand: Markenpalette aus design.brand */
export const NATIVE_PALETTES = {
    neutral: ["#2F6F85", "#8C8C8C", "#3D3D3D", "#6B6B6B", "#7FA3B3", "#A6A6A6", "#262626", "#595959"],
    kitchen: ["#1E8F9E", "#0F5560", "#A8834A", "#5E7A8A", "#C25A2D", "#3E9C8F", "#7A6446", "#6F8793"],
    pbi: ["#118DFF", "#12239E", "#E66C37", "#6B007B", "#E044A7", "#744EC2", "#D9B300", "#D64550"],
    brand: null,
};
/** Vorgaben von MockupKitchen: gleich diesen Werten schreibt `mockup import` nichts in die Spec */
export const KITCHEN_DEFAULTS = { accent: "#C25A2D", variancePalette: "teal", nativePalette: "neutral", ink: "#0F1E2E" };
const SURFACE_KEYS = ["surface", "headerRule", "tileStyle", "cornerRadius", "typography", "colors"];
const COLOR_KEYS = ["accent", "variancePalette", "nativePalette", "brand"];
const DESIGN_KEYS = [...SURFACE_KEYS, ...COLOR_KEYS];
const HEX = /^#[0-9a-fA-F]{6}$/;
const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);

/** Prüfung für specProblems() */
export function designProblems(design) {
    if (design == null) { return []; }
    if (!isObject(design)) { return ["design muss ein Objekt sein."]; }
    const out = [];
    for (const k of Object.keys(design)) { if (!DESIGN_KEYS.includes(k)) { out.push(`design.${k} gibt es nicht (${DESIGN_KEYS.join(", ")}).`); } }
    if (design.surface != null && !SURFACES.includes(design.surface)) { out.push(`design.surface „${design.surface}“ gibt es nicht (${SURFACES.join(", ")}).`); }
    if (design.headerRule != null && !HEADER_RULES.includes(design.headerRule)) { out.push(`design.headerRule „${design.headerRule}“ gibt es nicht (${HEADER_RULES.join(", ")}).`); }
    if (design.tileStyle != null && !TILE_STYLES.includes(design.tileStyle)) { out.push(`design.tileStyle „${design.tileStyle}“ gibt es nicht (${TILE_STYLES.join(", ")}).`); }
    if (design.cornerRadius != null && !(Number.isInteger(design.cornerRadius) && design.cornerRadius >= 0 && design.cornerRadius <= 40)) { out.push("design.cornerRadius muss eine ganze Zahl von 0 bis 40 sein (Basis-px)."); }
    if (design.typography != null) {
        if (!isObject(design.typography) || Object.keys(design.typography).some(k => k !== "mode") || !TYPO_MODES.includes(design.typography.mode)) {
            out.push(`design.typography kennt nur mode (${TYPO_MODES.join(", ")}).`);
        }
    }
    if (design.colors != null) {
        if (!isObject(design.colors)) { out.push("design.colors muss ein Objekt sein."); }
        else {
            for (const [k, v] of Object.entries(design.colors)) {
                if (!DESIGN_COLORS.includes(k) && !DESIGN_INKS.includes(k)) { out.push(`design.colors.${k} gibt es nicht (${[...DESIGN_COLORS, ...DESIGN_INKS].join(", ")}).`); }
                else if (typeof v !== "string" || !HEX.test(v)) { out.push(`design.colors.${k} muss eine Farbe wie #1F2937 sein.`); }
            }
        }
    }
    if (design.accent != null && (typeof design.accent !== "string" || !HEX.test(design.accent))) { out.push("design.accent muss eine Farbe wie #2F6F85 sein."); }
    if (design.variancePalette != null && !VARIANCE_PALETTES[design.variancePalette]) { out.push(`design.variancePalette „${design.variancePalette}“ gibt es nicht (${Object.keys(VARIANCE_PALETTES).join(", ")}).`); }
    if (design.nativePalette != null && !(design.nativePalette in NATIVE_PALETTES)) { out.push(`design.nativePalette „${design.nativePalette}“ gibt es nicht (${Object.keys(NATIVE_PALETTES).join(", ")}).`); }
    if (design.brand != null) {
        const b = design.brand;
        if (!isObject(b) || Object.keys(b).some(k => k !== "name" && k !== "colors") || (b.name != null && typeof b.name !== "string")
            || !Array.isArray(b.colors) || !b.colors.length || b.colors.length > 8 || b.colors.some(c => typeof c !== "string" || !HEX.test(c))) {
            out.push("design.brand braucht colors (1 bis 8 Farben wie #123456), optional name.");
        }
    }
    if (design.nativePalette === "brand" && !design.brand) { out.push("design.nativePalette „brand“ braucht design.brand.colors."); }
    return out;
}

/** Hat die Gestaltung einen Oberflächen-Stil (Zonentöne)? Akzent, Paletten und tileInk allein zählen nicht. */
export function hasSurface(design) {
    if (!isObject(design)) { return false; }
    return SURFACE_KEYS.some(k => k !== "colors" && design[k] != null) || Object.keys(design.colors ?? {}).some(k => !DESIGN_INKS.includes(k));
}

/**
 * Farben der Gestaltung ohne Zonen: Akzent (base, kräftig, zart), Abweichungsfarben (good, bad), Datenfarben nativer
 * Visuals und Schrift in den Kacheln. Fehlt ein Wert, null (dann gilt die Shell bzw. das Visual). Ergebnis null, wenn
 * die Spec keinen davon setzt.
 */
export function resolveColors(design) {
    if (!isObject(design)) { return null; }
    const accent = HEX.test(design.accent ?? "") ? design.accent.toUpperCase() : null;
    const variance = VARIANCE_PALETTES[design.variancePalette] ?? null;
    const data = design.nativePalette === "brand" ? (design.brand?.colors ?? null) : NATIVE_PALETTES[design.nativePalette] ?? null;
    const tileInk = HEX.test(design.colors?.tileInk ?? "") ? design.colors.tileInk.toUpperCase() : null;
    if (!accent && !variance && !data && !tileInk) { return null; }
    return {
        accent: accent ? { base: accent, strong: mixHex(accent, "#000000", 0.18), soft: mixHex(accent, "#FFFFFF", 0.86) } : null,
        variance: variance ? { ...variance, palette: design.variancePalette } : null,
        dataColors: data ? data.map(c => c.toUpperCase()) : null,
        tileInk,
    };
}

// Wie MockupKitchen (assets/mockup/app.js): isDark nach Helligkeit, mixHex linear, autoInk nach Kontrast
export const isDarkHex = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) { return false; } const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 128; };
export const mixHex = (a, b, w) => {
    const p = h => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; };
    const x = p(a), y = p(b);
    return "#" + x.map((c, i) => Math.round(c + (y[i] - c) * w).toString(16).padStart(2, "0")).join("").toUpperCase();
};

/**
 * Alle Töne einer Gestaltung, mit den Ableitungen von MockupKitchen (surfaceOf). Fehlende Farben füllt `fallback`
 * (die helle Shell-Palette von dwg); eine Fläche ohne eigene Schrift bekommt die lesbarere (autoInk wie MockupKitchen).
 * Für Kopfband und Navigation dazu die Töne der Bedienelemente darauf: Feld, aktive Auswahl, Akzentschrift.
 * Ergebnis null ohne design und ohne Oberfläche (nur Akzent, Paletten oder tileInk: resolveColors).
 */
export function resolveDesign(design, fallback = SHELL_LIGHT) {
    if (!hasSurface(design)) { return null; }
    const c = design.colors ?? {};
    const pick = (k, f) => c[k] ?? f;
    const inkOn = (bgKey, inkKey, f) => c[inkKey] ?? (c[bgKey] ? autoInk(c[bgKey]) : f);
    // Bedienelemente auf einer Fläche: hell wie die Shell, dunkel mit weiß getönter Auswahl und heller Schrift
    const controls = (bg, ink, line) => {
        const dark = isDarkHex(bg);
        return { dark, muted: mixHex(ink, bg, 0.3), line: dark ? mixHex(bg, "#FFFFFF", 0.2) : line,
            field: dark ? mixHex(bg, "#FFFFFF", 0.08) : mixHex(bg, "#000000", 0.04),
            activeBg: dark ? "rgba(255, 255, 255, 0.16)" : null, activeInk: dark ? ink : null, accent: dark ? mixHex(design.accent ?? fallback.accent ?? "#A84A22", "#FFFFFF", 0.5) : null };
    };
    const line = pick("rule", fallback.border ?? "#D9D6CC");
    const hBg = pick("headerBackground", fallback.surface ?? "#FFFFFF");
    const hInk = c.headerInk ?? (c.headerBackground ? (autoInk(hBg) === "#F3F4F6" ? "#FFFFFF" : "#0F1E2E") : fallback.text ?? "#1F2328");
    const header = { bg: hBg, ink: hInk, ...controls(hBg, hInk, line), rule: design.headerRule ?? (isDarkHex(hBg) ? "none" : "line") };
    const fBg = pick("panel", fallback.bg ?? "#EDECE7");
    const fDark = isDarkHex(fBg);
    const filter = {
        bg: fBg, ink: inkOn("panel", "panelInk", fallback.muted ?? "#5F6368"), line,
        slicerBg: fDark ? mixHex(fBg, "#FFFFFF", 0.12) : "#FFFFFF",
        slicerLine: fDark ? mixHex(fBg, "#FFFFFF", 0.3) : c.panel ? mixHex(fBg, "#5B6472", 0.22) : (fallback.border ?? "#D9D6CC"),
        slicerInk: fDark ? "#E6E6E6" : "#374151",
    };
    const nBg = pick("navBackground", fallback.surface ?? "#FFFFFF");
    const nInk = c.navInk ?? (c.navBackground ? (autoInk(nBg) === "#F3F4F6" ? "#FFFFFF" : "#1F2937") : fallback.text ?? "#1F2328");
    const nav = { bg: nBg, ink: nInk, ...controls(nBg, nInk, line) };
    const ftBg = pick("footerBackground", fallback.bg ?? "#EDECE7");
    const footer = { bg: ftBg, ink: inkOn("footerBackground", "footerInk", fallback.muted ?? "#5F6368"), line, navInk: isDarkHex(ftBg) ? "#E6E6E6" : "#475569" };
    const style = design.tileStyle ?? "border";
    return {
        surface: design.surface ?? null, page: c.pageBackground ?? null,
        tile: { bg: pick("tileBackground", fallback.surface ?? "#FFFFFF"), line: pick("tileBorder", fallback.border ?? "#D9D6CC"), style, radius: design.cornerRadius ?? null, ink: c.tileInk ?? null,
            shadow: style === "shadow" ? "0 1px 4px rgba(15, 30, 46, 0.14)" : "none" },
        header, filter, nav, footer, line,
    };
}

// ---------------------------------------------------------------------------------------------------- MockupKitchen-Zustand
// Nachbau von surfaceOf, surfaceId, tileInk und typo() aus assets/mockup/app.js (MockupKitchen ab 0.15), für `dwg mockup
// export` (specOf schreibt design.colors, surface, headerRule und typography wie MK_EXPORT.buildSpec). d ist MK.state.design.
const relLum = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) { return 1; } const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255].map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0); };
export const contrastOf = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const autoInk = bg => (contrastOf("#1F2937", bg) >= contrastOf("#F3F4F6", bg) ? "#1F2937" : "#F3F4F6");
const HEXRX = /^#[0-9a-fA-F]{6}$/;
const up = h => String(h || "").toUpperCase();
const PAGE_BG = { light: "#F4F4F1", soft: "#EEF1F5", white: "#FFFFFF" };
export const pageBgOf = d => (d.pageBg === "custom" ? d.pageBgHex || "#F4F4F1" : PAGE_BG[d.pageBg] || PAGE_BG.light);
const LIGHT_INK = "#E6E6E6";
export function tileInkOf(d) {
    const bg = d?.tileBg || "#FFFFFF", ink = d?.ink || "#0F1E2E", r = contrastOf(ink, bg), rl = contrastOf(LIGHT_INK, bg);
    return r < 4.5 && rl > r ? LIGHT_INK : ink;
}
const deepen = (hex, ink, min) => { let c = hex; for (let i = 0; i < 12 && contrastOf(ink, c) < min; i++) { c = mixHex(c, "#000000", 0.08); } return c; };
const SURFACE_IDS = ["kitchen", "fine", "calm", "contrast", "framed", "dark"];
const PRESETS = {
    kitchen: () => ({ pageBg: "#F4F4F1", tileBg: "#FFFFFF", tile: "border", radius: 8, headerBg: "#FFFFFF", headerInk: "#0F1E2E",
        zones: { filterBg: "#ECEBE5", filterInk: "#555C66", navBg: "#0F1E2E", navInk: "#FFFFFF", footerBg: "#F4F4F1", footerInk: "#555C66", line: "#E3E1D8", tileLine: "#E1DFD6", headerRule: "line" } }),
    fine: () => ({ pageBg: "#FFFFFF", tileBg: "#FFFFFF", tile: "border", radius: 4, headerBg: "#FFFFFF", headerInk: "#111827",
        zones: { filterBg: "#F7F8FA", filterInk: "#4B5563", navBg: "#F7F8FA", navInk: "#374151", footerBg: "#FFFFFF", footerInk: "#4B5563", line: "#E6E8EB", tileLine: "#E6E8EB", headerRule: "line" } }),
    calm: () => ({ pageBg: "#F2F3F5", tileBg: "#FFFFFF", tile: "shadow", radius: 8, headerBg: "#FFFFFF", headerInk: "#1F2937",
        zones: { filterBg: "#E6E8EC", filterInk: "#3F4753", navBg: "#E6E8EC", navInk: "#1F2937", footerBg: "#F2F3F5", footerInk: "#4B5563", line: "#DADDE2", tileLine: "#E4E6EA", headerRule: "shadow" } }),
    contrast: d => { const h = deepen(d?.accent || "#C25A2D", "#FFFFFF", 4.6); return { pageBg: "#F5F5F3", tileBg: "#FFFFFF", tile: "border", radius: 6, headerBg: h, headerInk: "#FFFFFF",
        zones: { filterBg: "#FFFFFF", filterInk: "#4B5563", navBg: h, navInk: "#FFFFFF", footerBg: "#F5F5F3", footerInk: "#4B5563", line: "#E3E1DA", tileLine: "#E3E1DA", headerRule: "none" } }; },
    framed: () => ({ pageBg: "#EDF0F4", tileBg: "#FFFFFF", tile: "shadow", radius: 12, headerBg: "#FFFFFF", headerInk: "#0F1E2E",
        zones: { filterBg: "#F8FAFC", filterInk: "#475569", navBg: "#FFFFFF", navInk: "#334155", footerBg: "#EDF0F4", footerInk: "#475569", line: "#DCE1E8", tileLine: "#E1E5EB", headerRule: "shadow" } }),
    dark: () => ({ pageBg: "#F3F4F6", tileBg: "#FFFFFF", tile: "border", radius: 6, headerBg: "#0F1E2E", headerInk: "#FFFFFF",
        zones: { filterBg: "#E8EBEF", filterInk: "#3E4652", navBg: "#0F1E2E", navInk: "#FFFFFF", footerBg: "#F3F4F6", footerInk: "#4B5563", line: "#DDE1E6", tileLine: "#E2E5E9", headerRule: "none" } }),
};
/** Vorlage eines Stils als App-Spec-`design` (für Tests und Beispiele); accent nur für „contrast“ */
export function surfacePreset(id, accent) {
    const p = PRESETS[id]?.({ accent }); if (!p) { return null; }
    const z = p.zones;
    return { surface: id, headerRule: z.headerRule, tileStyle: p.tile, cornerRadius: p.radius,
        colors: { pageBackground: p.pageBg, tileBackground: p.tileBg, headerBackground: p.headerBg, headerInk: p.headerInk, panel: z.filterBg, panelInk: z.filterInk,
            rule: z.line, tileBorder: z.tileLine, navBackground: z.navBg, navInk: z.navInk, footerBackground: z.footerBg, footerInk: z.footerInk } };
}
const ZONE_KEYS = ["filterBg", "filterInk", "navBg", "navInk", "footerBg", "footerInk", "line", "tileLine", "headerRule"];
export function headerColorsOf(d) {
    const st = d.header || "light";
    if (st === "custom") { return { bg: d.headerBg || "#0F1E2E", ink: d.headerInk || "#FFFFFF" }; }
    if (st === "dark") { return { bg: "#0F1E2E", ink: "#FFFFFF" }; }
    if (st === "accent") { return { bg: d.accent || "#C25A2D", ink: "#FFFFFF" }; }
    return { bg: "#FFFFFF", ink: "#0F1E2E" };
}
function surfaceMatches(d, id) {
    const f = PRESETS[id]; if (!f) { return false; } const p = f(d);
    if (up(pageBgOf(d)) !== up(p.pageBg) || up(d.tileBg || "#FFFFFF") !== up(p.tileBg) || (d.tile || "border") !== p.tile || +(d.radius == null ? 8 : d.radius) !== p.radius) { return false; }
    const hc = headerColorsOf(d); if (up(hc.bg) !== up(p.headerBg) || up(hc.ink) !== up(p.headerInk)) { return false; }
    const z = d.zones || {}; if (!d.zones) { return id === "kitchen"; }
    return ZONE_KEYS.every(k => (k === "headerRule" ? (z[k] || "") === p.zones[k] : up(z[k]) === up(p.zones[k])));
}
export function mkSurfaceId(d) {
    d = d || {}; if (d.surface && d.surface !== "custom" && surfaceMatches(d, d.surface)) { return d.surface; }
    return SURFACE_IDS.find(id => surfaceMatches(d, id)) || "custom";
}
/** surfaceOf aus MockupKitchen: alle Zonen aufgelöst (ohne design.zones die Töne von vor 0.15) */
export function mkSurfaceOf(d) {
    d = d || {}; const z = d.zones && typeof d.zones === "object" ? d.zones : {};
    const page = pageBgOf(d), hc = headerColorsOf(d);
    const legacyF = isDarkHex(page) ? { bg: mixHex(page, "#FFFFFF", 0.1), line: mixHex(page, "#FFFFFF", 0.22), head: "#C9CED6" } : { bg: "#ECEBE5", line: "#E3E1D8", head: "#6B7280" };
    const line = HEXRX.test(z.line) ? z.line : legacyF.line;
    const fBg = HEXRX.test(z.filterBg) ? z.filterBg : legacyF.bg;
    const fInk = HEXRX.test(z.filterInk) ? z.filterInk : z.filterBg ? autoInk(fBg) : legacyF.head;
    const fDark = isDarkHex(fBg);
    const nBg = HEXRX.test(z.navBg) ? z.navBg : "#0F1E2E";
    const ftBg = HEXRX.test(z.footerBg) ? z.footerBg : page;
    const ftInk = HEXRX.test(z.footerInk) ? z.footerInk : z.footerBg ? autoInk(ftBg) : "#6B7280";
    const rule = HEADER_RULES.includes(z.headerRule) ? z.headerRule : (!isDarkHex(hc.bg) ? "line" : "none");
    return {
        style: mkSurfaceId(d), page,
        tile: { bg: d.tileBg || "#FFFFFF", line: HEXRX.test(z.tileLine) ? z.tileLine : "#E1DFD6" },
        header: { bg: hc.bg, ink: hc.ink, rule },
        filter: { bg: fBg, ink: fInk, line, slicerBg: fDark ? mixHex(fBg, "#FFFFFF", 0.12) : "#FFFFFF", slicerLine: fDark ? mixHex(fBg, "#FFFFFF", 0.3) : z.filterBg ? mixHex(fBg, "#5B6472", 0.22) : "#D9D6CC", slicerInk: fDark ? "#E6E6E6" : "#374151" },
        nav: { bg: nBg, ink: HEXRX.test(z.navInk) ? z.navInk : autoInk(nBg) === "#F3F4F6" ? "#FFFFFF" : "#1F2937" },
        footer: { bg: ftBg, ink: ftInk, navInk: isDarkHex(ftBg) ? "#E6E6E6" : "#475569" },
        line,
    };
}
/** zoneColorsOut und surfaceOut aus MK_EXPORT: Zonenfarben und Stil für design.colors bzw. design */
export function mkZoneColors(d) {
    if (!d.zones && !isDarkHex(pageBgOf(d))) { return {}; }
    const sf = mkSurfaceOf(d);
    const out = { panel: sf.filter.bg, panelInk: sf.filter.ink, rule: sf.line, slicerBackground: sf.filter.slicerBg, slicerBorder: sf.filter.slicerLine, slicerInk: sf.filter.slicerInk };
    if (!d.zones) { return Object.assign(out, { muted: sf.filter.ink }); }
    return Object.assign(out, { tileBorder: sf.tile.line, muted: sf.footer.ink, footerBackground: sf.footer.bg, footerInk: sf.footer.ink, footerNavInk: sf.footer.navInk, navBackground: sf.nav.bg, navInk: sf.nav.ink });
}
export function mkSurfaceOut(d) {
    if (!d.zones) { return {}; }
    const sf = mkSurfaceOf(d); return { surface: sf.style, headerRule: sf.header.rule };
}
// Schrift (typo, autoTileScale): automatisch aus Seitenbreite (k) und Kachelfläche, von Hand mit design.typo.mode „manual“
const TYPO_DEF = { scale: 1, title: 12, sub: 9.5, chart: 9 };
const TYPO_MIN_PX = { title: 14, sub: 12, chart: 10.7 };
const ceilHalf = x => Math.ceil(x * 2 - 1e-9) / 2;
export function mkTypoMode(d) { const t0 = d?.typo; if (!t0 || typeof t0 !== "object") { return "auto"; } if (t0.mode) { return t0.mode === "manual" ? "manual" : "auto"; } return ["title", "sub", "chart", "scale"].some(k => t0[k] != null) ? "manual" : "auto"; }
export function mkTypo(d, k) {
    const t0 = d?.typo || {};
    if (mkTypoMode(d) === "manual") { const o = { ...TYPO_DEF }; ["scale", "title", "sub", "chart"].forEach(key => { if (t0[key] != null && isFinite(+t0[key])) { o[key] = +t0[key]; } }); o.mode = "manual"; return o; }
    const sub = ceilHalf(Math.max(TYPO_DEF.sub, TYPO_MIN_PX.sub / k));
    return { scale: 1, title: ceilHalf(Math.max(TYPO_DEF.title, TYPO_MIN_PX.title / k, sub * 1.2)), sub, chart: ceilHalf(Math.max(TYPO_DEF.chart, TYPO_MIN_PX.chart / k)), mode: "auto" };
}
/** Kachel-Faktor bei Schrift automatisch (0,9 bis 1,2 aus der Fläche); rect in Canvas-px */
export function mkTileScale(d, k, rect) {
    if (mkTypoMode(d) !== "auto") { return 1; }
    const w = rect.w / k, h = rect.h / k, f = Math.pow(Math.max(1, w * h) / (380 * 240), 0.25);
    const t = mkTypo(d, k);
    const floor = Math.ceil(Math.max(0.9, ...Object.keys(TYPO_MIN_PX).map(key => TYPO_MIN_PX[key] / ((t[key] || 1) * k))) * 20 - 1e-9) / 20;
    return Math.max(floor, Math.round(Math.min(1.2, Math.max(0.9, Math.min(f, 0.16 * h / 12))) * 20) / 20);
}
