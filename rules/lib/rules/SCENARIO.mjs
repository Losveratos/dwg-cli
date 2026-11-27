// SCENARIO: Szenarien in Bindungen, Begriffen und Farben (docs/notation.md, 3.2 und 2.6).
// Fehler: Eine Kennzahl trägt im Namen ein anderes Szenario als ihre Rolle (Szenario-Aliasse aus notation.json, Rollen
// aus ROLE_SCEN in templates/lib/suggest.mjs). Mischnamen gelten nur als Paar aus scenarioPairs (AC mit FC), und nur in
// einer Rolle, deren Szenario zum Paar gehört. Nicht gewertet werden:
//   - Abweichungen (Δ, delta, Abw., parseMeasureName) und Mischnamen ohne Paar mit einem Trenner zwischen den Szenarien
//     („AC vs PL“, „PL-AC“, „AC/PL“, „AC % PL“, „AC zu PL“, „AC ggü PL“): das sind Abweichungen oder Quoten;
//   - schwache Aliasse („bu“, „soll“; „PL“ vor „Statement“ heißt P&L): ein Szenario, das nur über sie erkannt wird,
//     ergibt höchstens einen Hinweis, nie einen Fehler; neben einem starken Kürzel zählen sie nicht;
//   - eine FY-Kennzahl in einer Rolle ohne FY (das Szenario zählt, nicht das Gesamtjahr).
// Patch: Verschieben der Bindung in die freie Zielrolle samt Rollenschlüsseln "[rolle]" in displayNames und formats
// (ein verwaister Schlüssel der leeren Zielrolle wird vorher entfernt) und sortBy { measure: "<rolle>" }; eine
// Pflichtrolle (actual/ac und die Pflichtrollen des Templates) wird dabei nie leer, dann patch null mit Kandidat.
// Warnung: Auf einer Seite stehen für dasselbe Szenario zwei Begriffe (labels.label*): Patch remove der abweichenden
// Eigenschaft, dann gilt die Hausnotation. Eine Kachel färbt ein Szenario anders als die Hausfarbe (ChartKitchen
// colors.actualColor, previousYearColor, planColor gegen notation.colors AC/PY/PL): Warnung ohne Patch, denn ob die
// Farbe falsch ist oder die Hausfarbe fehlt, entscheidet der Autor. Ein abweichender Begriff ohne zweite Schreibweise
// auf der Seite ist Sache von NOTATION_OVERRIDE; welche Eigenschaften diese Regel beansprucht, liefert scenarioClaims().
import { parseRef } from "../../../pbip/lib/tmdl.mjs";
import { parseMeasureName, ROLE_SCEN, fieldsOf, refOf } from "../../../templates/lib/suggest.mjs";
import { effectiveObjects, templateObjects } from "../../../notation/lib/apply.mjs";
import { scenarioAliases, scenarioPair } from "../../../notation/lib/source.mjs";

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
/** Aliasse, die oft etwas anderes heißen („BU“ Geschäftsbereich, „Soll“ Buchhaltung): nie allein ein Fehler */
const WEAK = new Set(["bu", "soll"]);
/** Trenner zwischen zwei Szenarien: der Name nennt eine Abweichung oder Quote */
const SEPARATORS = new Set(["vs", "vs.", "versus", "-", "/", "%", "zu", "ggü", "ggü.", "gg."]);

/**
 * Szenarien eines Kennzahlnamens mit Stärke, in der Zerlegung von parseMeasureName („bis Ist“ ist eine Variante,
 * „FC2“ ist FC). Ergebnis: { use: Kürzel, über die entschieden wird, weak: nur schwache Aliasse, separated }.
 */
export function nameScenarios(name) {
    const s = ` ${String(name).toLowerCase()} `.replace(/\bbis\s+(ist|heute|dato)\b/g, " bisist ");
    const tokens = s.replace(/([-/%])/g, " $1 ").replace(/[_()]+/g, " ").replace(/([a-z])(\d+)\b/g, "$1 $2").split(/\s+/).filter(Boolean);
    const occ = [];
    tokens.forEach((t, i) => {
        const scen = TOKEN_SCEN[t];
        if (!scen) { return; }
        const strong = !WEAK.has(t) && !(t === "pl" && tokens[i + 1] === "statement");
        occ.push({ scen, strong, i, word: t === "pl" ? "PL Statement" : t });
    });
    const strong = [...new Set(occ.filter(o => o.strong).map(o => o.scen))];
    const weak = [...new Set(occ.filter(o => !o.strong).map(o => o.scen))];
    const use = strong.length ? strong : weak;
    const used = occ.filter(o => use.includes(o.scen) && (strong.length ? o.strong : true));
    const separated = used.some((a, k) => k > 0 && used[k - 1].scen !== a.scen &&
        tokens.slice(used[k - 1].i + 1, a.i).some(t => SEPARATORS.has(t)));
    const weakWords = [...new Set(occ.filter(o => !o.strong).map(o => o.word))];
    return { use, weak: !strong.length && weak.length > 0, weakWords, separated };
}

/** Stamm des Namens ohne starke Szenario-Kürzel und Gesamtjahr, Schreibweise bleibt („BU Nord Umsatz PL“ → „BU Nord Umsatz“) */
function stemOf(name) {
    return String(name).split(/\s+/).filter(w => {
        const t = w.toLowerCase();
        return w && !(TOKEN_SCEN[t] && !WEAK.has(t)) && t !== "fy" && t !== "gesamtjahr" && !/^[€$£#]+$/.test(w);
    }).join(" ").trim();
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

/**
 * Ops zum Verschieben einer Bindung von Rolle from nach to (to ist frei). Rollenschlüssel "[rolle]" in displayNames
 * und formats ziehen mit; ein Schlüssel "[to]" gehört zur leeren Zielrolle, ist verwaist und wird vorher entfernt.
 * sortBy { measure: "from" } (die bloße Rolle) folgt; "[from]" in sortBy ist ein Measure-Verweis und bleibt.
 */
function movePatch(ctx, pi, ti, tile, from, to) {
    const at = (...rest) => ctx.ptr.tile(pi, ti, ...rest);
    const ops = [{ op: "move", from: at("bindings", from), path: at("bindings", to) }];
    const moved = [];
    for (const obj of ["displayNames", "formats"]) {
        if (has(tile[obj], `[${to}]`)) { ops.push({ op: "remove", path: at(obj, `[${to}]`) }); }
        if (has(tile[obj], `[${from}]`)) { ops.push({ op: "move", from: at(obj, `[${from}]`), path: at(obj, `[${to}]`) }); moved.push(`${obj} "[${from}]"`); }
    }
    for (const [col, v] of Object.entries(isObj(tile.sortBy) ? tile.sortBy : {})) {
        if (isObj(v) && v.measure === from) { ops.push({ op: "replace", path: at("sortBy", col, "measure"), value: to }); moved.push("sortBy"); }
    }
    return { ops, moved };
}

const WAIVE_HINT = `Ist der Name so gewollt, notation.waive mit rule "SCENARIO", der Seite, der Kachel und einer Begründung setzen.`;

/** Fehler (bzw. Hinweis bei schwachen Aliassen): Szenario der Kennzahl passt nicht zur Rolle */
function bindingFindings(ctx) {
    const out = [];
    for (const row of ctx.applied.tiles ?? []) {
        const page = ctx.spec.pages[row.page];
        const tile = page?.tiles?.[row.tile];
        const roles = ctx.ROLES?.[row.visual];
        if (!isObj(tile) || !isObj(tile.bindings) || !roles) { continue; }
        const notation = ctx.notation(row.page);
        const pairs = notation.scenarioPairs ?? [];
        const required = requiredRoles(ctx.catalog, tile);
        const applied = ctx.applied.spec?.pages?.[row.page]?.tiles?.[row.tile] ?? tile;
        const cards = row.visual === "chartkitchen" && effectiveObjects(ctx.catalog, applied).chart?.orientation === "cards";
        for (const role of roles.order ?? Object.keys(tile.bindings)) {
            const want = ROLE_SCEN[role];
            const ref = firstRef(tile.bindings[role]);
            if (!want || roles.kind[role] !== "Measure" || !ref) { continue; }
            let parsedRef;
            try { parsedRef = parseRef(ref); } catch { continue; }
            const p = parseMeasureName(parsedRef.name);
            if (p.delta) { continue; }
            const n = nameScenarios(parsedRef.name);
            if (!n.use.length || (n.use.length === 1 && n.use[0] === want)) { continue; }
            const pair = n.use.length > 1 ? scenarioPair(n.use, notation) : null;
            if (pair?.includes(want)) { continue; }
            if (n.use.length > 1 && !pair && n.separated) { continue; }
            const label = `Kachel ${row.id ?? row.tile + 1}, Rolle ${role} (${want})`;
            const where = { level: n.weak ? "info" : "error", page: row.pageName, tile: row.id };
            if (n.weak) {
                out.push({
                    ...where,
                    text: `${label}: ${ref} enthält ${n.weakWords.map(w => `„${w}“`).join(" und ")}, das auch ${n.use.join(" oder ")} heißen kann; die Rolle zeigt ${want}. Ein eindeutiges Kürzel fehlt.`,
                    hint: `Meint der Name wirklich ${n.use.join(" oder ")}, die Kennzahl in die Rolle dafür legen. Sonst nichts tun; ` +
                        `ein eindeutiges Kürzel im Namen (${want}) macht den Hinweis überflüssig.`,
                    patch: null,
                });
                continue;
            }
            if (n.use.length > 1) {
                const pairText = pairs.map(x => x.join(" mit ")).join(", ") || "keine";
                out.push({
                    ...where,
                    text: pair
                        ? `${label}: ${ref} verbindet ${pair.join(" und ")}, die Rolle zeigt aber ${want}.`
                        : `${label}: ${ref} mischt die Szenarien ${n.use.join(", ")} im Namen; zulässig sind nur die Paare aus der Notation (${pairText}).`,
                    hint: pair
                        ? `Ein Paar ${pair.join(" und ")} gehört in eine Rolle mit ${pair.join(" oder ")}; für ${role} eine Kennzahl mit ${want} binden. ${WAIVE_HINT}`
                        : `Für ${role} eine Kennzahl mit genau einem Szenario (${want}) binden. ${WAIVE_HINT}`,
                    patch: null,
                });
                continue;
            }
            const scen = n.use[0];
            const to = targetRole(roles, scen, p.fy);
            const text = `${label}: ${ref} trägt laut Name das Szenario ${scen}, die Rolle zeigt ${want}. Die Werte erscheinen mit falscher Beschriftung und Füllung.`;
            // Ist-Rolle bewusst mit anderem Szenario (Karten mit FC als Hauptwert, eigener Anzeigename): Umbinden änderte die Aussage
            if (role === AC_ROLE[row.visual] && (cards || has(tile.displayNames, `[${role}]`))) {
                const p2 = pairs.find(x => x.includes(want) && x.includes(scen));
                const stem = stemOf(parsedRef.name);
                const pairName = p2 ? [stem, ...p2].filter(Boolean).join(" ") : null;
                out.push({
                    ...where, text,
                    hint: `Zeigt die Kachel ${scen} bewusst als Hauptwert, ${pairName ? `eine Kennzahl „${pairName}“ binden (zulässiges Paar ${p2.join(" mit ")}) oder ` : ""}` +
                        `notation.waive mit rule "SCENARIO", der Seite, der Kachel und einer Begründung setzen. Umbinden nach ${to ?? "einer anderen Rolle"} änderte die Aussage der Kachel.`,
                    patch: null,
                });
                continue;
            }
            if (!to) {
                out.push({ ...where, text, hint: `Das Visual hat keine Rolle für ${scen}${p.fy ? " (Gesamtjahr)" : ""}. Für ${role} eine Kennzahl mit ${want} binden.`, patch: null });
                continue;
            }
            const occupied = !free(tile.bindings[to]);
            if (occupied || required.has(role)) {
                const cand = candidate(ctx.model, p, want, parsedRef.table);
                const stem = stemOf(parsedRef.name);
                const instead = cand ?? `einer Kennzahl mit ${want}${stem ? ` zum Stamm „${stem}“` : ""}`;
                const hint = occupied
                    ? `Die Rolle ${to} ist schon mit ${firstRef(tile.bindings[to]) ?? "einem Feld"} belegt. Bindungen von Hand ordnen: ${role} mit ${instead} belegen.`
                    : `${role} ist Pflicht und darf nicht leer werden: ${ref} nach ${to} verschieben (samt "[${role}]" in displayNames und formats) und ${role} mit ${instead} belegen.`;
                out.push({ ...where, text, hint, patch: null });
                continue;
            }
            const { ops, moved } = movePatch(ctx, row.page, row.tile, tile, role, to);
            out.push({
                ...where, text,
                hint: `Die Bindung gehört in die Rolle ${to}, die frei ist. Der Patch verschiebt sie${moved.length ? ` samt ${moved.join(", ")}` : ""}.`,
                patch: ops,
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
/** Farbe als Hex-Text: Spec-Werte sind Text, PBIR-artige Werte { solid: { color } } */
export const colorOf = v => (typeof v === "string" ? v : isObj(v?.solid) && typeof v.solid.color === "string" ? v.solid.color : null);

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
                claim(x.row, { object: "colors", prop, scen, value, house });
            }
        }
    }
    return [...byTile.values()];
}

/** Warnungen: Begriffe (mit Patch) und Farben (ohne Patch) je Kachel getrennt */
function notationFindings(ctx) {
    const out = [];
    for (const { row, items } of scenarioClaims(ctx)) {
        const where = { level: "warn", page: row.pageName, tile: row.id };
        const kachel = `Kachel ${row.id ?? row.tile + 1}`;
        const labels = items.filter(i => i.object === "labels");
        const colors = items.filter(i => i.object === "colors");
        if (labels.length) {
            const ok = labels.every(i => i.removable);
            out.push({
                ...where,
                text: `${kachel}: ${labels.map(i => `${i.scen} heißt hier ${q(i.value)}, auf derselben Seite auch ${i.other.map(q).join(", ")} (Hausbegriff ${q(i.house)})`).join("; ")}. ` +
                    `Leser müssen dasselbe Szenario auf einer Seite am selben Begriff erkennen.`,
                hint: ok
                    ? `Die abweichenden Begriffe (${labels.map(i => `labels.${i.prop}`).join(", ")}) aus objects streichen, dann gilt die Hausnotation. Eigene Hausbegriffe gehören in notation.terms der Spec oder Seite.`
                    : `Der Begriff kommt aus dem Template und lässt sich nicht streichen: ${labels.filter(i => !i.removable).map(i => `labels.${i.prop} ausdrücklich auf ${q(i.house)}`).join(", ")} setzen.`,
                patch: ok ? labels.map(i => ({ op: "remove", path: ctx.ptr.tile(row.page, row.tile, "objects", "labels", i.prop) })) : null,
            });
        }
        if (colors.length) {
            out.push({
                ...where,
                text: `${kachel}: ${colors.map(i => `${i.scen} ist ${i.value} gefärbt statt in der Hausfarbe ${i.house} (colors.${i.prop})`).join("; ")}. ` +
                    `Leser müssen ein Szenario auf jeder Kachel an derselben Füllung erkennen.`,
                hint: `Soll die Farbe überall gelten, sie als Hausfarbe in notation.colors setzen (${colors.map(i => `"${i.scen}": "${i.value}"`).join(", ")}); ` +
                    `sonst ${colors.map(i => `colors.${i.prop}`).join(", ")} aus objects streichen.`,
                patch: null,
            });
        }
    }
    return out;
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
