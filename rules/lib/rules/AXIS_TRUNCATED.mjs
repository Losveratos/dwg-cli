// AXIS_TRUNCATED: Achsen, die nicht bei null beginnen oder nicht linear laufen (docs/notation.md, 3.2).
// Geprüft werden nur Eigenschaften, die im jeweiligen Visual wirken (ChartKitchen 1.58, P&L 1.8.4; Quelle: settings.ts
// und visual.ts im Kitchen-Stand 536970c). Die Achsengrenzen xMin, yMin, xMax, yMax und die Log-Schalter gelten dort nur
// im Scatter; auf Säulen oder Balken sind sie wirkungslos und ergeben deshalb keinen Befund.
import { effectiveObjects, templateOwns } from "../../../notation/lib/apply.mjs";
import { isObj, pageName, tileId, setProp } from "./_util.mjs";

const MULT = { k: 1e3, m: 1e6, b: 1e9 };
/** Achsengrenze als Zahl wie parseRefValue im Visual (Leerzeichen weg, Komma als Punkt, k/M/B-Suffix); null, wenn leer oder nicht lesbar */
function limitValue(v) {
    if (typeof v === "number") { return Number.isFinite(v) ? v : null; }
    if (typeof v !== "string") { return null; }
    const m = /^(-?\d*\.?\d+)([kKmMbB]?)$/.exec(v.trim().replace(/\s/g, "").replace(",", "."));
    if (!m) { return null; }
    const x = parseFloat(m[1]) * (m[2] ? MULT[m[2].toLowerCase()] : 1);
    return Number.isFinite(x) ? x : null;
}

/** Hinweis, wenn ein noch nicht angewandtes Template die Eigenschaft beim Laden überschreibt (templatePending) */
const TEMPLATE_HINT = "Das Template ist noch nicht angewandt (templateApplied fehlt oder weicht ab) und überschreibt die Eigenschaft beim Laden: Template ausschreiben (templateApplied setzen) oder Eigenschaft nach dem Template setzen.";

const BRIDGE_BREAK_HINT = "chart.bridgeBreak auf false setzen. Muss der Anker gekürzt werden, gehört der Bruch mit Begründung in notation.waive.";

export default {
    code: "AXIS_TRUNCATED",
    level: "warn",
    rule: "an IBCS CH 1 und CH 4.4/4.5 angelehnt",
    summary: "Gekürzte, gezoomte oder logarithmische Achsen (Achsenbruch, Zoom, Log, Kappung) werden gemeldet; Standard ist eine Achse ab null.",
    scope: "spec",
    check(ctx) {
        const out = [];
        const pages = Array.isArray(ctx.spec?.pages) ? ctx.spec.pages : [];
        pages.forEach((page, pi) => (Array.isArray(page?.tiles) ? page.tiles : []).forEach((tile, ti) => {
            if (!isObj(tile)) { return; }
            const eff = effectiveObjects(ctx.catalog, tile);
            const where = { page: pageName(page), tile: tileId(tile) };
            const name = `Kachel ${tileId(tile) ?? ti + 1}`;
            const add = f => out.push({ ...where, ...f });
            /** Patch auf eine Eigenschaft; gehört sie einem noch nicht angewandten Template, ohne Patch und mit Hinweis */
            const fix = (obj, prop, value, hint) => (templateOwns(ctx.catalog, tile, obj, prop)
                ? { patch: null, hint: `${hint} ${TEMPLATE_HINT}` } : { patch: setProp(ctx, pi, ti, tile, obj, prop, value), hint });

            if (tile.visual === "chartkitchen") {
                const chart = eff.chart ?? {}, scale = eff.scale ?? {};
                const orient = chart.orientation ?? "columns";
                // Brücke und Wasserfall: Summen-Anker mit Achsenbruch (visual.ts: nur intwaterfall, waterfall und catbridge als Säulen)
                // waterfall: bridgeBreak schneidet nur bei scale.wfAxisBreak off oder fehlend (visual.ts: on und auto gehen vor)
                const bridgeActs = orient === "intwaterfall" || (orient === "waterfall" && (scale.wfAxisBreak ?? "off") === "off")
                    || (orient === "catbridge" && chart.bridgeOrientation === "columns");
                if (chart.bridgeBreak === true && bridgeActs) {
                    add({ text: `${name}: chart.bridgeBreak ist an, die Summen-Anker der Brücke sind mit Achsenbruch gekürzt. Ihre Höhe sagt dann nichts mehr über das Verhältnis zu den Stufen.`,
                        ...fix("chart", "bridgeBreak", false, BRIDGE_BREAK_HINT) });
                }
                // Wasserfall-Achsenschnitt: wirkt nur in orientation waterfall
                if (orient === "waterfall" && scale.wfAxisBreak === "on") {
                    add({ text: `${name}: scale.wfAxisBreak steht auf on, der Wasserfall ist mit Achsenbruch gekürzt.`,
                        ...fix("scale", "wfAxisBreak", "off", "scale.wfAxisBreak auf off setzen (Achse ab null). Muss gekürzt werden, gehört der Bruch mit Begründung in notation.waive.") });
                } else if (orient === "waterfall" && scale.wfAxisBreak === "auto") {
                    add({ level: "info", text: `${name}: scale.wfAxisBreak steht auf auto. Die Achse beginnt bei null, der Leser kann sie per Schalter im Diagramm kürzen.`,
                        hint: "Nur ein Hinweis: Wird die Achse gekürzt, markiert das Visual den Bruch. Für Exporte und Druck off lassen.", patch: null });
                }
                // KPI-Karten: Bullet ohne Nullpunkt (wirkt nur mit chart.cardBullet und gebundenem benchmark)
                if (orient === "cards" && chart.cardBullet === true && chart.cardBulletZoom === true && tile.bindings?.benchmark) {
                    add({ level: "info", text: `${name}: chart.cardBulletZoom ist an, das Bullet der Karten beginnt nicht bei null (der Bruch am Balkenende ist markiert).`,
                        hint: "Nur ein Hinweis. Soll der Balken seine Länge ehrlich zeigen, chart.cardBulletZoom auf false setzen.", patch: null });
                }
                // Bestand und Fluss: Flüsse mit Faktor vergrößert
                if (orient === "stockflow" && chart.sfFlowZoom === true) {
                    add({ level: "info", text: `${name}: chart.sfFlowZoom ist an, die Flüsse sind mit einem Faktor vergrößert (an den Namen als ×f ausgewiesen).`,
                        hint: "Nur ein Hinweis: Der Faktor und das Skalenband machen die Lupe sichtbar. Ohne Lupe chart.sfFlowZoom auf false setzen.", patch: null });
                }
                // Kappung: scale.capOverflow steht in der Skalen-Karte von Säulen, Balken, Linie und Wasserfall (nicht Tabelle, Fläche, Bestand und Fluss)
                const area = orient === "columns" && chart.stackShape === "area";
                if (scale.capOverflow === true && ["columns", "bars", "line", "waterfall"].includes(orient) && !area) {
                    add({ level: "info", text: `${name}: scale.capOverflow ist an. Mit einem festen Maximum (scale.fixedMax, auch aus der Seitenskala) werden größere Werte gekappt und mit Doppelstrich markiert (die Beschriftung zeigt den echten Wert).`,
                        hint: "Nur ein Hinweis, die Kappung ist markiert. Ausreißer ehrlich zeigen: scale.capOverflow auf false setzen oder scale.fixedMax anheben.", patch: null });
                }
                // Scatter: Achsengrenzen und Log-Achsen (nur dort wirksam)
                if (orient === "scatter") {
                    for (const p of ["xLogScale", "yLogScale"].filter(k => scale[k] === true)) {
                        add({ text: `${name}: scale.${p} ist an, die ${p[0] === "x" ? "X" : "Y"}-Achse des Scatter ist logarithmisch.`,
                            ...fix("scale", p, false, `scale.${p} auf false setzen. Eine Log-Achse nur mit ausdrücklichem Hinweis im Titel verwenden und über notation.waive begründen.`) });
                    }
                    // das Visual zeichnet den Bruch, wenn der Bereich die Null nicht enthält: min > 0, oder min < 0 und max < 0
                    const cut = ["x", "y"].filter(a => {
                        const lo = limitValue(scale[`${a}Min`]), hi = limitValue(scale[`${a}Max`]);
                        return lo !== null && (lo > 0 || (lo < 0 && hi !== null && hi < 0));
                    }).map(a => `${a}Min`);
                    if (cut.length) {
                        add({ level: "info", text: `${name}: ${cut.map(p => `scale.${p} = ${JSON.stringify(scale[p])}`).join(" und ")}. Der Bereich der Scatter-Achse enthält die Null nicht (das Visual zeichnet einen Bruch).`,
                            hint: "Nur ein Hinweis. Für gleiche Achsen mehrerer Scatter ist ein fester Wert in Ordnung; sonst die Grenze leer lassen.", patch: null });
                    }
                }
            } else if (tile.visual === "pnl") {
                const col = eff.columns ?? {};
                // Pfeile für Ausreißer auch an Δ-Balken: wirkt nur mit Δ-Balken und gebundener Vergleichsrolle (py bzw. pl)
                const bind = tile.bindings ?? {};
                const bars = (col.dPyBar === true && Boolean(bind.py)) || (col.dPlBar === true && Boolean(bind.pl));
                if (col.capBars === true && bars) {
                    add({ level: "info", text: `${name}: columns.capBars ist an, Ausreißer an den Δ-Balken sind gekappt und mit Pfeil markiert.`,
                        hint: "Nur ein Hinweis, die Kappung ist markiert. Sollen die Balken ungekappt bleiben, columns.capBars auf false setzen.", patch: null });
                }
            }
        }));
        return out;
    },
};
