// dwg mockup export --app: die App-Spec aus einer Rayfin-App zurücklesen, die `dwg app page` gebaut hat.
//
// `dwg app page` schreibt je Seite packages/frontend/src/dwg/pages/<seite>.ts und je App src/dwg/apps/<app>.ts, beides
// mit einem JSON-Literal (JSON.stringify) hinter `export const page: DwgPageSpec =` bzw. `export const app: DwgAppSpec =`.
// Daraus entsteht wieder eine App-Spec: Seiten, Kacheln mit Lage, Rollen, Formatbereich, Filter, Links, Slicer,
// gespeicherte Filter, Navigation und Auflösung. Was dwg beim Bauen ableitet (Formate aus dem Modell, Zonen, Spaltentypen,
// Rahmenmaße), fällt weg und entsteht beim nächsten Bau neu. Die Gestaltung steht in der App nur aufgelöst (Farbwerte
// statt Einstellungen); sie kommt nicht zurück und steht als Hinweis da. MockupKitchen setzt beim Rahmen ohnehin die
// DatenWG-Gestaltung.
//
// Fremde Rayfin-Apps (ohne src/dwg) liest dwg nicht: das macht MockupKitchen genähert (assets/mockup/rayfin-import.js).
import fs from "node:fs";
import path from "node:path";

const FRONT = path.join("packages", "frontend", "src", "dwg");

/** JSON-Literal hinter `export const <name>: <Typ> =` aus einer von dwg erzeugten .ts-Datei */
function literalOf(text, name, file) {
    const m = new RegExp(`export const ${name}\\s*:\\s*\\w+\\s*=\\s*`).exec(text);
    if (!m) { throw new Error(`${file}: kein \`export const ${name}\` (nicht von dwg app page erzeugt?).`); }
    let body = text.slice(m.index + m[0].length).trim().replace(/;\s*$/, "");
    return { body, file };
}

/** Apps in src/dwg/apps (Dateiname ohne .ts) */
export function dwgAppsOf(appDir) {
    const dir = path.join(appDir, FRONT, "apps");
    if (!fs.existsSync(dir)) { return []; }
    return fs.readdirSync(dir).filter(f => f.endsWith(".ts")).map(f => f.slice(0, -3)).sort();
}

/**
 * App-Spec aus der Rayfin-App lesen.
 * @param {string} appDir Ordner der Rayfin-App (mit packages/frontend)
 * @param {{ app?: string }} [opts] Name der App in src/dwg/apps, nötig bei mehr als einer
 * @returns {{ spec: object, app: string, hints: string[], files: string[] }}
 */
export function readAppSpec(appDir, { app } = {}) {
    const apps = dwgAppsOf(appDir);
    if (!apps.length) {
        const front = path.join(appDir, "packages", "frontend", "src");
        throw new Error(fs.existsSync(front)
            ? `${appDir}: keine von dwg gebaute App (${FRONT}/apps fehlt). Fremde Rayfin-Apps liest MockupKitchen genähert ein (Bestehendes Projekt).`
            : `${appDir} ist keine Rayfin-App (packages/frontend/src fehlt).`);
    }
    const name = app ?? (apps.length === 1 ? apps[0] : null);
    if (!name) { throw new Error(`Mehrere Apps in ${FRONT}/apps: ${apps.join(", ")}. Eine mit --app-name wählen.`); }
    if (!apps.includes(name)) { throw new Error(`App „${name}“ fehlt in ${FRONT}/apps (da: ${apps.join(", ")}).`); }

    const hints = [];
    const files = [];
    const appFile = path.join(appDir, FRONT, "apps", `${name}.ts`);
    const appText = fs.readFileSync(appFile, "utf8");
    files.push(appFile);
    // import { page as p0 } from '../pages/<modul>';
    const modules = {};
    for (const m of appText.matchAll(/import\s*\{\s*page\s+as\s+(\w+)\s*\}\s*from\s*['"]\.\.\/pages\/([^'"]+)['"]/g)) { modules[m[1]] = m[2]; }
    const lit = literalOf(appText, "app", appFile);
    // "pages": [p0, p1] ist kein JSON: Bezeichner durch ihre Reihenfolge ersetzen
    const order = [];
    const json = lit.body.replace(/"pages"\s*:\s*\[([^\]]*)\]\s*(?=\}\s*$)/, (_, ids) => {
        ids.split(",").map(s => s.trim()).filter(Boolean).forEach(id => order.push(id));
        return '"pages": []';
    });
    let a;
    try { a = JSON.parse(json); } catch (e) { throw new Error(`${appFile}: App-Spec nicht lesbar (${e.message}).`); }

    const pages = order.map(id => {
        const mod = modules[id];
        if (!mod) { throw new Error(`${appFile}: Seite ${id} ohne Import.`); }
        const file = path.join(appDir, FRONT, "pages", `${mod}.ts`);
        if (!fs.existsSync(file)) { throw new Error(`${appFile}: Seite ${mod}.ts fehlt.`); }
        files.push(file);
        const pl = literalOf(fs.readFileSync(file, "utf8"), "page", file);
        let p;
        try { p = JSON.parse(pl.body); } catch (e) { throw new Error(`${file}: Seiten-Spec nicht lesbar (${e.message}).`); }
        return pageOf(p);
    });

    const spec = {
        name: a.name ?? name,
        ...pick(a, ["about", "lang", "locale", "footer", "resolution", "visualHeaders", "navigation", "savedFilters", "chipRow", "crossFilter"]),
        ...(a.gridBase ? { gridBase: a.gridBase } : {}),
        slicers: Array.isArray(a.slicers) ? a.slicers : [],
        pages,
    };
    if (spec.resolution === "fullhd") { delete spec.resolution; }
    if (spec.visualHeaders === false) { delete spec.visualHeaders; }
    if (a.design || a.colors) { hints.push("Gestaltung (Zonentöne, Farben) steht in der App nur aufgelöst und kommt nicht zurück; MockupKitchen nimmt die eigene bzw. die DatenWG-Gestaltung."); }
    const imgs = pages.reduce((n, p) => n + p.tiles.filter(t => t.visual === "image" && /^data:/.test(t.src ?? "")).length, 0);
    if (imgs) { hints.push(`${imgs} Bild(er) stehen als Data-URL in der App, nicht als Datei.`); }
    return { spec, app: name, hints, files };
}

const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

/** Seiten-Spec der App → Seite der App-Spec (ohne das, was dwg ableitet: zones, columnTypes, formats) */
function pageOf(p) {
    const page = {
        name: p.name,
        ...pick(p, ["id", "template", "group", "description", "viewGroup", "viewLabel", "width", "height", "background"]),
        ...(p.tab === false && !p.drillthrough ? { tab: false } : {}),
        ...(p.drillthrough ? { drillthrough: { fields: p.drillthrough.fields ?? [], ...(p.drillthrough.keepFilters === false ? { keepFilters: false } : {}) } } : {}),
        ...(Array.isArray(p.filters) && p.filters.length ? { filters: p.filters.map(stripType) } : {}),
        tiles: (p.tiles ?? []).map(tileOf),
    };
    if (page.width === 1920) { delete page.width; }
    if (page.height === 1080) { delete page.height; }
    return page;
}

const stripType = f => { const { type, ...rest } = f; return rest; };

function tileOf(t) {
    const { formats, scale, ...rest } = t;
    const out = { ...rest };
    if (Array.isArray(out.filters)) { out.filters = out.filters.map(stripType); if (!out.filters.length) { delete out.filters; } }
    if (Array.isArray(out.alternatives)) { out.alternatives = out.alternatives.map(a => { const { formats: f, ...r } = a; return r; }); }
    // Bild-, Text- und Leerkacheln tragen bindings {} nur für den Typ der App
    if (out.bindings && !Object.keys(out.bindings).length) { delete out.bindings; }
    return out;
}
