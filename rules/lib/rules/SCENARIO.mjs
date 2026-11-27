// SCENARIO: Szenarien in Bindungen, Begriffen und Farben (docs/notation.md, 3.2 und 2.6).
// Fehler: Eine Kennzahl trägt im Namen ein anderes Szenario als ihre Rolle (parseMeasureName gegen ROLE_SCEN aus
// templates/lib/suggest.mjs). Mischnamen gelten nur als Paar aus scenarioPairs (AC mit FC), und nur in einer Rolle,
// deren Szenario zum Paar gehört. Abweichungen (Δ, delta) sind keine Szenario-Werte und zählen nicht.
// Patch: Verschieben der Bindung in die freie Zielrolle samt Rollenschlüsseln in displayNames, formats und sortBy;
// eine Pflichtrolle (actual/ac und die Pflichtrollen des Templates) wird dabei nie leer, dann patch null mit Kandidat.
// Warnung: Auf einer Seite stehen für dasselbe Szenario zwei Begriffe (labels.label*), oder eine Kachel färbt ein
// Szenario anders als die Hausfarbe (ChartKitchen colors.actualColor, previousYearColor, planColor). Patch: remove der
// abweichenden Eigenschaft, dann gilt die Hausnotation. Ein abweichender Begriff ohne zweite Schreibweise auf der Seite
// ist Sache von NOTATION_OVERRIDE; welche Eigenschaften diese Regel beansprucht, liefert scenarioClaims().
import { parseRef } from "../../../pbip/lib/tmdl.mjs";
import { parseMeasureName, ROLE_SCEN, fieldsOf, refOf } from "../../../templates/lib/suggest.mjs";
import { effectiveObjects, templateObjects } from "../../../notation/lib/apply.mjs";
import { scenarioAliases } from "../../../notation/lib/source.mjs";
import { measureStem } from "../../../notation/lib/unit.mjs";

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const free = v => v == null || v === "" || (Array.isArray(v) && !v.length);
const firstRef = v => { const r = [].concat(v ?? [])[0]; return typeof r === "string" && r.trim() ? r : null; };
const q = v => (typeof v === "string" ? `„${v}“` : JSON.stringify(v));

/** Ist-Rolle je Visual: immer Pflicht */
const AC_ROLE = { chartkitchen: "actual", pnl: "ac" };
const FY_ROLES = new Set(["fcFy", "plFy"]);
/** Begriffe je Szenario (beide Visuals) */
const LABEL_PROPS = { AC: "labelAc", PY: "labelPy", PL: "labelPl", FC: "labelFc" };
/** Szenariofarben (nur ChartKitchen; P&L zeichnet sie fest) */
const COLOR_PROPS = { AC: "actualColor", PY: "previousYearColor", PL: "planColor" };

const TOKEN_SCEN = Object.fromEntries(Object.entries(scenarioAliases()).flatMap(([s, ts]) => ts.map(t => [t, s])));

/** Szenario-Kürzel, die ein Name nennt (für den Text bei Mischnamen) */
function scenariosIn(name) {
    const out = [];
    for (const t of name.toLowerCase().split(/[\s_\-/()]+/)) {
        const s = TOKEN_SCEN[t];
        if (s && !out.includes(s)) { out.push(s); }
    }
    return out;
}

/** Template-Eintrag der Kachel aus dem Katalog, sonst null */
function templateOf(catalog, tile) {
    const id = tile?.visual === "pnl" ? tile?.objects?.columns?.template : tile?.objects?.chart?.template;
    if (!id || !Array.isArray(catalog?.templates)) { return null; }
    return catalog.templates.find(x => x.visual === tile.visual && String(x.id).toLowerCase() === String(id).toLowerCase()) ?? null;
}

/** Pflichtrollen: die Ist-Rolle und was das Template als Pflicht führt */
function requiredRoles(catalog, tile) {
    const out = new Set([AC_ROLE[tile.visual]]);
    for (const r of templateOf(catalog, tile)?.roles ?? []) { if (r.need === "required") { out.add(r.role); } }
    return out;
}

/** Zielrolle für ein Szenario im Visual (prevForecast ist ein eigener Vergleich und nie Ziel) */
function targetRole(roles, scen, fy) {
    const cands = (roles?.order ?? []).filter(r => roles.kind[r] === "Measure" && ROLE_SCEN[r] === scen && r !== "prevForecast");
    const exact = cands.find(r => FY_ROLES.has(r) === fy);
    if (exact) { return exact; }
    // ChartKitchen kennt keine Gesamtjahr-Rollen: eine FY-Kennzahl gehört dann in die einfache Rolle
    return fy && !cands.some(r => FY_ROLES.has(r)) ? cands[0] ?? null : null;
}

/** Kennzahl im Modell mit demselben Stamm und dem gesuchten Szenario (wie die Vorschläge von dwg tile add) */
function candidate(model, parsed, scen, table) {
    if (!model) { return null; }
    let fields;
    try { fields = fieldsOf(model); } catch { return null; }
    const hits = fields.filter(f => f.node === "Measure" && !f.delta && f.scen !== "MIX" && !f.variants.length && f.fy === parsed.fy &&
        (f.scen ?? (scen === "AC" ? "AC" : null)) === scen && f.stem === parsed.stem);
    hits.sort((a, b) => Number(b.table === table) - Number(a.table === table) || Number(Boolean(b.scen)) - Number(Boolean(a.scen)) || a.name.localeCompare(b.name));
    return hits.length ? refOf(hits[0]) : null;
}

/** Ops zum Verschieben einer Bindung von Rolle from nach to, mit den Rollenschlüsseln `[rolle]` */
function movePatch(ctx, pi, ti, tile, from, to) {
    const at = (...rest) => ctx.ptr.tile(pi, ti, ...rest);
    const ops = [{ op: "move", from: at("bindings", from), path: at("bindings", to) }];
    for (const obj of ["displayNames", "formats"]) {
        if (has(tile[obj], `[${from}]`)) { ops.push({ op: "move", from: at(obj, `[${from}]`), path: at(obj, `[${to}]`) }); }
    }
    // sortBy nach Measure über die Rolle ({ "measure": "plan" }) folgt der Bindung
    for (const [col, v] of Object.entries(isObj(tile.sortBy) ? tile.sortBy : {})) {
        if (isObj(v) && (v.measure === from || v.measure === `[${from}]`)) {
            ops.push({ op: "replace", path: at("sortBy", col, "measure"), value: v.measure === from ? to : `[${to}]` });
        }
    }
    return ops;
}

/** Fehler: Szenario der Kennzahl passt nicht zur Rolle */
function bindingFindings(ctx) {
    const out = [];
    for (const row of ctx.applied.tiles ?? []) {
        const page = ctx.spec.pages[row.page];
        const tile = page?.tiles?.[row.tile];
        const roles = ctx.ROLES?.[row.visual];
        if (!isObj(tile) || !isObj(tile.bindings) || !roles) { continue; }
        const pairs = ctx.notation(row.page).scenarioPairs ?? [];
        const required = requiredRoles(ctx.catalog, tile);
        for (const role of roles.order ?? Object.keys(tile.bindings)) {
            const want = ROLE_SCEN[role];
            const ref = firstRef(tile.bindings[role]);
            if (!want || roles.kind[role] !== "Measure" || !ref) { continue; }
            let parsedRef;
            try { parsedRef = parseRef(ref); } catch { continue; }
            const p = parseMeasureName(parsedRef.name);
            if (p.delta || p.scen == null || p.scen === want) { continue; }
            if (p.scen === "MIX" && p.pair?.includes(want)) { continue; }
            const where = { level: "error", page: row.pageName, tile: row.id };
            const label = `Kachel ${row.id ?? row.tile + 1}, Rolle ${role} (${want})`;
            if (p.scen === "MIX") {
                const scens = scenariosIn(parsedRef.name);
                const pairText = pairs.map(x => x.join(" mit ")).join(", ") || "keine";
                out.push({
                    ...where,
                    text: p.pair
                        ? `${label}: ${ref} verbindet ${p.pair.join(" und ")}, die Rolle zeigt aber ${want}.`
                        : `${label}: ${ref} mischt die Szenarien ${scens.join(", ")} im Namen; zulässig sind nur die Paare aus der Notation (${pairText}).`,
                    hint: p.pair
                        ? `Ein Paar ${p.pair.join(" und ")} gehört in eine Rolle mit ${p.pair.join(" oder ")}, hier eine Kennzahl mit ${want} binden.`
                        : `Für ${want} eine Kennzahl mit genau einem Szenario binden, z. B. „${[measureStem(parsedRef.name), want].filter(Boolean).join(" ")}“.`,
                    patch: null,
                });
                continue;
            }
            const to = targetRole(roles, p.scen, p.fy);
            const text = `${label}: ${ref} trägt laut Name das Szenario ${p.scen}, die Rolle zeigt ${want}. Die Werte erscheinen mit falscher Beschriftung und Füllung.`;
            if (!to) {
                out.push({ ...where, text, hint: `Das Visual hat keine Rolle für ${p.scen}${p.fy ? " (Gesamtjahr)" : ""}. Für ${role} eine Kennzahl mit ${want} binden.`, patch: null });
                continue;
            }
            const occupied = !free(tile.bindings[to]);
            if (occupied || required.has(role)) {
                const cand = candidate(ctx.model, p, want, parsedRef.table);
                const instead = cand ? `${cand}` : `eine Kennzahl mit ${want}${p.stem ? ` zum Stamm „${p.stem}“` : ""}`;
                const hint = occupied
                    ? `Die Rolle ${to} ist schon mit ${firstRef(tile.bindings[to]) ?? "einem Feld"} belegt. Bindungen von Hand ordnen: ${role} mit ${instead} belegen.`
                    : `${role} ist Pflicht und darf nicht leer werden: ${ref} nach ${to} verschieben (samt "[${role}]" in displayNames und formats) und ${role} mit ${instead} belegen.`;
                out.push({ ...where, text, hint, patch: null });
                continue;
            }
            const patch = movePatch(ctx, row.page, row.tile, tile, role, to);
            const keys = ["displayNames", "formats"].filter(o => has(tile[o], `[${role}]`)).map(o => `${o} "[${role}]"`);
            if (patch.some(op => op.op === "replace")) { keys.push("sortBy"); }
            out.push({
                ...where, text,
                hint: `Die Bindung gehört in die Rolle ${to}, die frei ist. Der Patch verschiebt sie${keys.length ? ` samt ${keys.join(", ")}` : ""}.`,
                patch,
            });
        }
    }
    return out;
}

/** Szenarien, die eine Kachel zeigt: aus den gebundenen Szenario-Rollen, ein zulässiges Paar zählt beide */
function shownScenarios(tile, roles) {
    const out = new Set();
    for (const [role, v] of Object.entries(isObj(tile.bindings) ? tile.bindings : {})) {
        const want = ROLE_SCEN[role];
        const ref = firstRef(v);
        if (!want || !ref || roles?.kind?.[role] !== "Measure") { continue; }
        out.add(want);
        try { for (const s of parseMeasureName(parseRef(ref).name).pair ?? []) { out.add(s); } } catch { /* freier Ausdruck */ }
    }
    return out;
}

const termOf = (v, scen) => (v == null || String(v).trim() === "" ? scen : String(v).trim());
const colorOf = v => (typeof v === "string" ? v : isObj(v?.solid) && typeof v.solid.color === "string" ? v.solid.color : null);

/**
 * Eigenschaften, für die SCENARIO warnt: je Kachel { row, items: [{ object, prop, scen, value, house, other?, removable }] }.
 * Begriffe nur, wenn auf der Seite zwei Schreibweisen für dasselbe Szenario entstehen (Konzept 2.6), Farben immer,
 * wenn die Kachel das Szenario zeigt. NOTATION_OVERRIDE meldet diese Eigenschaften nicht noch einmal.
 */
export function scenarioClaims(ctx) {
    const byTile = new Map();
    const claim = (row, item) => {
        const k = `${row.page}|${row.tile}`;
        if (!byTile.has(k)) { byTile.set(k, { row, items: [] }); }
        byTile.get(k).items.push(item);
    };
    const rows = ctx.applied.tiles ?? [];
    const pages = [...new Set(rows.map(r => r.page))];
    for (const pi of pages) {
        const notation = ctx.notation(pi);
        const info = rows.filter(r => r.page === pi).map(row => {
            const tile = ctx.spec.pages[pi].tiles[row.tile];
            const applied = ctx.applied.spec?.pages?.[pi]?.tiles?.[row.tile] ?? tile;
            return { row, tile, eff: effectiveObjects(ctx.catalog, applied), tpl: templateObjects(ctx.catalog, tile), shown: shownScenarios(tile, ctx.ROLES?.[row.visual]) };
        });
        const removable = (x, object, prop) => has(x.tile.objects?.[object], prop) && !has(x.tpl?.[object], prop);
        // Begriffe: zwei Schreibweisen auf der Seite
        for (const [scen, prop] of Object.entries(LABEL_PROPS)) {
            const house = notation.terms?.[scen] ?? scen;
            const using = info.filter(x => x.shown.has(scen)).map(x => ({ ...x, term: termOf(x.eff.labels?.[prop], scen) }));
            const terms = [...new Set(using.map(x => x.term))];
            if (terms.length < 2) { continue; }
            for (const x of using.filter(u => u.term !== house)) {
                claim(x.row, { object: "labels", prop, scen, value: x.term, house, other: terms.filter(t => t !== x.term), removable: removable(x, "labels", prop) });
            }
        }
        // Farben: abweichend von der Hausfarbe (ChartKitchen)
        for (const x of info.filter(i => i.row.visual === "chartkitchen")) {
            for (const [scen, prop] of Object.entries(COLOR_PROPS)) {
                const house = notation.colors?.[scen];
                const value = colorOf(x.eff.colors?.[prop]);
                if (!house || !value || !x.shown.has(scen) || value.toLowerCase() === house.toLowerCase()) { continue; }
                claim(x.row, { object: "colors", prop, scen, value, house, removable: removable(x, "colors", prop) });
            }
        }
    }
    return [...byTile.values()];
}

function notationFindings(ctx) {
    return scenarioClaims(ctx).map(({ row, items }) => {
        const parts = items.map(i => (i.object === "labels"
            ? `${i.scen} heißt hier ${q(i.value)}, auf derselben Seite auch ${i.other.map(q).join(", ")} (Hausbegriff ${q(i.house)})`
            : `${i.scen} ist ${i.value} gefärbt statt in der Hausfarbe ${i.house} (colors.${i.prop})`));
        const ok = items.every(i => i.removable);
        return {
            level: "warn", page: row.pageName, tile: row.id,
            text: `Kachel ${row.id ?? row.tile + 1}: ${parts.join("; ")}. Leser müssen dasselbe Szenario auf einer Seite an einem Begriff und einer Füllung erkennen.`,
            hint: ok
                ? `Die abweichenden Eigenschaften (${items.map(i => `${i.object}.${i.prop}`).join(", ")}) aus objects streichen, dann gilt die Hausnotation.` +
                    (items.some(i => i.object === "labels") ? " Eigene Hausbegriffe gehören in notation.terms der Spec oder Seite." : "")
                : `Der Wert kommt aus dem Template und lässt sich nicht streichen: ${items.filter(i => !i.removable).map(i => `${i.object}.${i.prop}`).join(", ")} ausdrücklich auf ${items.filter(i => !i.removable).map(i => q(i.house)).join(", ")} setzen.`,
            patch: ok ? items.map(i => ({ op: "remove", path: ctx.ptr.tile(row.page, row.tile, "objects", i.object, i.prop) })) : null,
        };
    });
}

export default {
    code: "SCENARIO",
    level: "error",
    rule: "an IBCS UN 3.2 und UN 4.1 angelehnt",
    summary: "Jede Kennzahl steht in der Rolle ihres Szenarios, und ein Szenario hat auf einer Seite einen Begriff und eine Farbe.",
    scope: "spec",
    check(ctx) {
        if (!Array.isArray(ctx.spec?.pages)) { return []; }
        return [...bindingFindings(ctx), ...notationFindings(ctx)];
    },
};
