// Mini-DAX für Tests: führt genau die Abfragen aus, die daxQuery() erzeugt, auf exportierten
// Tabellen eines Sternschemas (Faktentabellen, Dimensionen über n:1-Beziehungen). Mehrere Faktentabellen
// (z. B. GuV, Bilanz, Cashflow) gehen, solange eine Abfrage nur eine davon braucht: die Faktentabelle der Measures,
// sonst die, von der alle gruppierten Spalten erreichbar sind. Filter auf Tabellen ohne Beziehung zu ihr wirken
// wie in DAX nicht.
//   EVALUATE [CALCULATETABLE(][ADDMISSINGITEMS(…,] SUMMARIZECOLUMNS(<Spalten>, TREATAS({…}, <Spalte>), "<name>", <Ausdruck>, …)
//            [, …)] [, TREATAS(…))] [ORDER BY …]
//   ADDMISSINGITEMS über Spalten mehrerer Tabellen: je Tabelle ihre vorhandenen Kombinationen (innerhalb der äußeren
//   Filter auf diese Tabelle), dann das Kreuzprodukt, wie DAX.
// Ausdrücke: SUM('T'[C]), MAX('T'[C]), SUMX/AVERAGEX(VALUES('T'[C]), a * 'T'[C]), CALCULATE(<Ausdruck>, 'T'[C] = <Literal>, …),
//   in CALCULATE auch 'T'[C] <> <Literal>, KEEPFILTERS(…) und LASTNONBLANK('T'[C], <Ausdruck>) (semi-additive Bestände),
// DIVIDE(a, b[, alt]), a + b - c, Zahlen, [Measure] aus model.measures.
// Ergebnis im Format des Rayfin-Konnektors: { columns: [{name}], rows: [[…]] }. Alles andere wirft einen Fehler,
// damit ein Test nie stillschweigend etwas anderes rechnet als Power BI.

/** Teilt an Kommas (oder `sep`) auf oberster Ebene (Klammern, Strings, Tabellen- und Spaltennamen beachtet). */
export function splitTop(s, sep = ",") {
    const out = [];
    let depth = 0, cur = "", i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === '"' || c === "'" || c === "[") {
            const close = c === "[" ? "]" : c;
            let j = i + 1;
            while (j < s.length) {
                if (s[j] === close) { if (s[j + 1] === close) { j += 2; continue; } break; }
                j++;
            }
            cur += s.slice(i, j + 1);
            i = j + 1;
            continue;
        }
        if (c === "(" || c === "{") { depth++; }
        if (c === ")" || c === "}") { depth--; }
        if (c === sep && depth === 0) { out.push(cur.trim()); cur = ""; i++; continue; }
        cur += c;
        i++;
    }
    if (cur.trim()) { out.push(cur.trim()); }
    return out;
}

/** Zerlegt an + und - auf oberster Ebene: "a - b + c" → [{ sign: 1, term: "a" }, { sign: -1, term: "b" }, …]. */
export function splitSigned(s) {
    const out = [];
    let sign = 1, cur = "", depth = 0, i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === '"' || c === "'" || c === "[") {
            const close = c === "[" ? "]" : c;
            let j = i + 1;
            while (j < s.length) {
                if (s[j] === close) { if (s[j + 1] === close) { j += 2; continue; } break; }
                j++;
            }
            cur += s.slice(i, j + 1);
            i = j + 1;
            continue;
        }
        if (c === "(" || c === "{") { depth++; }
        if (c === ")" || c === "}") { depth--; }
        if ((c === "+" || c === "-") && depth === 0) {
            if (cur.trim()) { out.push({ sign, term: cur.trim() }); sign = 1; }
            if (c === "-") { sign = -sign; }
            cur = "";
            i++;
            continue;
        }
        cur += c;
        i++;
    }
    if (cur.trim()) { out.push({ sign, term: cur.trim() }); }
    return out;
}

/** "NAME( … )" → { name, args } für einen vollständigen Aufruf */
function call(s) {
    const m = /^\s*([A-Z]+)\s*\(([\s\S]*)\)\s*$/.exec(s);
    return m ? { name: m[1], args: splitTop(m[2]) } : null;
}

export function parseRef(s) {
    const m = /^\s*(?:'((?:[^']|'')+)'|([A-Za-z_][\w\- ]*?))?\s*\[((?:[^\]]|\]\])+)\]\s*$/.exec(s);
    if (!m) { return null; }
    const table = m[1] != null ? m[1].replace(/''/g, "'") : (m[2]?.trim() || null);
    return { table, col: m[3].replace(/\]\]/g, "]") };
}

function literal(s) {
    const t = s.trim();
    if (/^".*"$/s.test(t)) { return t.slice(1, -1).replace(/""/g, '"'); }
    if (/^TRUE\s*\(\s*\)$/.test(t)) { return true; }
    if (/^FALSE\s*\(\s*\)$/.test(t)) { return false; }
    if (/^BLANK\s*\(\s*\)$/.test(t)) { return null; }
    // Datum wie daxLiteral() es schreibt: DATE(j, m, t) [+ TIME(h, m, s)] → ISO-Text wie im exportierten Datensatz
    const d = /^DATE\((\d+),\s*(\d+),\s*(\d+)\)(?:\s*\+\s*TIME\((\d+),\s*(\d+),\s*(\d+)\))?$/.exec(t);
    if (d) {
        const p = i => (d[i] ?? "0").padStart(2, "0");
        return `${d[1]}-${p(2)}-${p(3)}T${p(4)}:${p(5)}:${p(6)}`;
    }
    if (/^-?\d+(\.\d+)?$/.test(t)) { return Number(t); }
    throw new Error(`Mini-DAX: Literal nicht unterstützt: ${t}`);
}

/**
 * model = { fact: "Utilization", tables: { Name: { columns: [..], rows: [[..]] } },
 *           relationships: [{ from: ["Utilization", "Employee"], to: ["Employees", "ID"] }], measures: { Name: "DAX" } }
 * fact ist die Standard-Faktentabelle; jede Tabelle, von der eine Beziehung ausgeht, ist ebenfalls eine.
 */
export function createEngine(model) {
    const tables = {};
    for (const [name, t] of Object.entries(model.tables)) {
        tables[name] = { ...t, idx: Object.fromEntries(t.columns.map((c, i) => [c, i])) };
    }
    const facts = [...new Set([model.fact, ...model.relationships.map(r => r.from[0])])];
    const rels = {};                      // Faktentabelle → Dimension → { fromIdx, dim, key }
    for (const r of model.relationships) {
        const [ft, fc] = r.from, [dt, dc] = r.to;
        const dim = tables[dt];
        const key = new Map(dim.rows.map(row => [String(row[dim.idx[dc]]), row]));
        (rels[ft] ??= {})[dt] = { fromIdx: tables[ft].idx[fc], dim, key };
    }
    let cur = model.fact;                 // Faktentabelle der laufenden Abfrage
    const reachable = table => table === cur || Boolean(rels[cur]?.[table]);

    /** Faktentabellen, die ein Ausdruck über Spalten und Measures liest */
    function factsOf(expr, seen = new Set()) {
        const out = new Set();
        for (const m of expr.matchAll(/(?:'((?:[^']|'')+)'\s*)?\[((?:[^\]]|\]\])+)\]/g)) {
            const table = m[1]?.replace(/''/g, "'"), col = m[2].replace(/\]\]/g, "]");
            if (table && facts.includes(table) && tables[table].idx[col] != null) { out.add(table); continue; }
            if (model.measures?.[col] && !(table && tables[table]?.idx[col] != null) && !seen.has(col)) {
                seen.add(col);
                for (const f of factsOf(model.measures[col], seen)) { out.add(f); }
            }
        }
        return out;
    }

    /** Getter für eine Spalte aus Sicht einer Faktzeile */
    function getter(ref) {
        if (facts.includes(ref.table)) {
            if (ref.table !== cur) { throw new Error(`Mini-DAX: '${ref.table}' ist nicht die Faktentabelle dieser Abfrage ('${cur}')`); }
            const i = tables[cur].idx[ref.col];
            if (i == null) { throw new Error(`Mini-DAX: Spalte ${ref.table}[${ref.col}] fehlt`); }
            return row => row[i];
        }
        const r = rels[cur]?.[ref.table];
        if (!r) { throw new Error(`Mini-DAX: keine Beziehung zu '${ref.table}'`); }
        const i = r.dim.idx[ref.col];
        if (i == null) { throw new Error(`Mini-DAX: Spalte '${ref.table}'[${ref.col}] fehlt`); }
        return row => { const d = r.key.get(String(row[r.fromIdx])); return d ? d[i] : null; };
    }

    function evaluate(expr, rows, ctx = new Map()) {
        const t = expr.trim();
        // Summe und Differenz auf oberster Ebene: a + b - c, auch -a (BLANK zählt wie in DAX als 0, nur BLANK ± BLANK bleibt BLANK)
        const terms = splitSigned(t);
        if (terms.length > 1 || terms[0].sign < 0) {
            let s = 0, any = false;
            for (const { sign, term } of terms) { const v = evaluate(term, rows, ctx); if (v != null) { s += sign * v; any = true; } }
            return any ? s : null;
        }
        if (/^-?\d+(\.\d+)?$/.test(t)) { return Number(t); }
        // Produkt auf oberster Ebene: a * b (z. B. [GuV AC] * 'dim-konten'[SignConvention] in SUMX)
        const factors = splitTop(t, "*");
        if (factors.length > 1) {
            let p = 1;
            for (const f of factors) { const v = evaluate(f, rows, ctx); if (v == null) { return null; } p *= v; }
            return p;
        }
        const ref = parseRef(t);
        if (ref && ctx.has(`${ref.table}[${ref.col}]`)) { return ctx.get(`${ref.table}[${ref.col}]`); }
        if (ref && !ref.table && model.measures?.[ref.col]) { return evaluate(model.measures[ref.col], rows); }
        if (ref && ref.table && model.measures?.[ref.col] && !tables[ref.table]?.idx[ref.col]) { return evaluate(model.measures[ref.col], rows); }
        const c = call(t);
        if (c?.name === "SUM") {
            const g = getter(parseRef(c.args[0]));
            let sum = 0, any = false;
            for (const r of rows) { const v = g(r); if (v != null && v !== "") { sum += Number(v); any = true; } }
            return any ? sum : null;
        }
        if (c?.name === "MAX") {
            const g = getter(parseRef(c.args[0]));
            let max = null;
            for (const r of rows) { const v = g(r); if (v != null && v !== "" && (max == null || Number(v) > max)) { max = Number(v); } }
            return max;
        }
        if (c?.name === "SUMX" || c?.name === "AVERAGEX") {
            // SUMX/AVERAGEX(VALUES(<Spalte>), <Ausdruck>): je Wert der Spalte den Ausdruck auf ihren Zeilen, die Spalte im Ausdruck = dieser Wert.
            // AVERAGEX mittelt wie DAX nur über nicht leere Ergebnisse.
            const v = call(c.args[0]);
            const vr = v?.name === "VALUES" ? parseRef(v.args[0]) : null;
            if (!vr?.table) { throw new Error(`Mini-DAX: ${c.name} nur über VALUES(<Spalte>): ${t}`); }
            const g = getter(vr), key = `${vr.table}[${vr.col}]`, groups = new Map();
            for (const r of rows) { const k = g(r); if (!groups.has(k)) { groups.set(k, []); } groups.get(k).push(r); }
            let sum = 0, n = 0;
            for (const [k, rs] of groups) {
                const x = evaluate(c.args[1], rs, new Map([...ctx, [key, k]]));
                if (x != null) { sum += Number(x); n++; }
            }
            return n ? (c.name === "SUMX" ? sum : sum / n) : null;
        }
        if (c?.name === "DIVIDE") {
            // DIVIDE(a, b [, alternativ]): BLANK oder Alternative, wenn b leer oder 0 ist
            const num = evaluate(c.args[0], rows, ctx), den = evaluate(c.args[1], rows, ctx);
            if (den == null || den === 0) { return c.args[2] != null ? evaluate(c.args[2], rows, ctx) : null; }
            return num == null ? null : num / den;
        }
        if (c?.name === "CALCULATE") {
            // Filter schneiden die Zeilen des Kontexts (wie KEEPFILTERS; KEEPFILTERS(…) selbst wird ausgepackt).
            // Jeder Filter wird wie in DAX im äußeren Kontext ausgewertet (rows), dann alle geschnitten.
            const preds = c.args.slice(1).map(f0 => {
                const kf = call(f0);
                const f = kf?.name === "KEEPFILTERS" ? kf.args[0] : f0;
                const ln = call(f);
                if (ln?.name === "LASTNONBLANK") {
                    // LASTNONBLANK(<Spalte>, <Ausdruck>): größter Wert der Spalte, für den der Ausdruck nicht leer ist
                    const g = getter(parseRef(ln.args[0])), groups = new Map();
                    for (const r of rows) { const k = g(r); if (!groups.has(k)) { groups.set(k, []); } groups.get(k).push(r); }
                    const keys = [...groups.keys()].filter(k => k != null)
                        .sort((a, b) => (typeof a === "number" ? b - a : String(b).localeCompare(String(a))));
                    const last = keys.find(k => evaluate(ln.args[1], groups.get(k)) != null);
                    return r => last !== undefined && g(r) === last;
                }
                const m = /^(.+?)\s*(<>|=)\s*(.+)$/s.exec(f);
                const fr = m && parseRef(m[1]);
                if (!fr) { throw new Error(`Mini-DAX: CALCULATE-Filter nicht unterstützt: ${f0}`); }
                const g = getter(fr), v = literal(m[3]);
                // DAX vergleicht BLANK wie den leeren Text: BLANK <> "x" ist wahr
                return m[2] === "=" ? (r => g(r) === v) : (r => g(r) !== v);
            });
            return evaluate(c.args[0], rows.filter(r => preds.every(p => p(r))));
        }
        throw new Error(`Mini-DAX: Ausdruck nicht unterstützt: ${t}`);
    }

    /** Faktentabelle einer Abfrage: die der Measures, sonst die erste, von der alle gruppierten Spalten erreichbar sind */
    function pickFact(groups, measures) {
        if (facts.length === 1) { return facts[0]; }
        const used = new Set(measures.flatMap(([, e]) => [...factsOf(e)]));
        if (used.size > 1) { throw new Error(`Mini-DAX: Measures aus mehreren Faktentabellen (${[...used].join(", ")})`); }
        if (used.size === 1) { return [...used][0]; }
        const hit = facts.find(f => groups.every(g => g.table === f || rels[f]?.[g.table]));
        if (!hit) { throw new Error(`Mini-DAX: keine Faktentabelle erreicht ${groups.map(g => g.table).join(", ")}`); }
        return hit;
    }

    function summarize(args) {
        const groups = [], treatas = [], measures = [];
        for (let i = 0; i < args.length; i++) {
            const a = args[i];
            if (a.startsWith('"')) {
                // IGNORE(<Measure>): Spalte ohne Einfluss auf die Zeilenmenge (BLANK-Zeilen werden nur nach den übrigen Measures entfernt)
                const name = literal(a), expr = args[++i], ig = /^\s*IGNORE\(([\s\S]*)\)\s*$/.exec(expr);
                measures.push(ig ? [name, ig[1], true] : [name, expr]);
                continue;
            }
            const c = call(a);
            if (c?.name === "TREATAS") {
                const vals = splitTop(c.args[0].trim().replace(/^\{|\}$/g, "")).map(literal);
                treatas.push({ ref: parseRef(c.args[1]), vals });
                continue;
            }
            const ref = parseRef(a);
            if (!ref?.table) { throw new Error(`Mini-DAX: Argument nicht unterstützt: ${a}`); }
            groups.push(ref);
        }
        cur = pickFact(groups, measures);
        // Filter auf Tabellen ohne Beziehung zur Faktentabelle wirken nicht (wie DAX, z. B. Kunde auf die Bilanz)
        const filters = treatas.filter(f => reachable(f.ref.table)).map(f => ({ g: getter(f.ref), vals: f.vals }));
        const rows = tables[cur].rows.filter(r => filters.every(f => f.vals.includes(f.g(r))));
        const gs = groups.map(getter);
        const buckets = new Map();
        for (const r of rows) {
            const key = gs.map(g => g(r));
            const k = JSON.stringify(key);
            if (!buckets.has(k)) { buckets.set(k, { key, rows: [] }); }
            buckets.get(k).rows.push(r);
        }
        const out = [];
        for (const { key, rows: rs } of buckets.values()) {
            const vals = measures.map(([, e]) => evaluate(e, rs));
            const counted = vals.filter((v, i) => !measures[i][2]);
            if (counted.length && counted.every(v => v == null)) { continue; }   // wie SUMMARIZECOLUMNS
            out.push([...key, ...vals]);
        }
        return {
            columns: [...groups.map(g => ({ name: `${g.table}[${g.col}]` })), ...measures.map(([n]) => ({ name: `[${n}]` }))],
            rows: out, groups,
        };
    }

    return {
        query(dax) {
            const body = dax.replace(/^\s*\/\/.*$/gm, "").trim();
            const m = /^EVALUATE\s+([\s\S]+?)(?:\s+ORDER BY\s+([\s\S]+))?$/.exec(body);
            if (!m) { throw new Error("Mini-DAX: keine EVALUATE-Abfrage"); }
            let c = call(m[1]);
            let result;
            // CALCULATETABLE(<Tabelle>, TREATAS(…), …): äußere Filter, gelten für die Abfrage und fürs Auffüllen
            let outerArgs = [];
            if (c?.name === "CALCULATETABLE") {
                outerArgs = c.args.slice(1);
                if (!outerArgs.every(a => call(a)?.name === "TREATAS")) { throw new Error("Mini-DAX: CALCULATETABLE nur mit TREATAS-Filtern"); }
                c = call(c.args[0]);
            }
            const outer = outerArgs.map(a => {
                const t = call(a);
                return { ref: parseRef(t.args[1]), vals: splitTop(t.args[0].trim().replace(/^\{|\}$/g, "")).map(literal) };
            });
            if (c?.name === "ADDMISSINGITEMS") {
                const inner = c.args.findIndex(a => /^\s*SUMMARIZECOLUMNS\(/.test(a));
                const showAll = c.args.slice(0, inner).map(parseRef);
                result = summarize([...call(c.args[inner]).args, ...outerArgs]);
                const pos = ref => result.groups.findIndex(g => g.table === ref.table && g.col === ref.col);
                const idx = showAll.map(pos);
                if (idx.some(i => i < 0)) { throw new Error("Mini-DAX: ADDMISSINGITEMS über eine Spalte, die nicht gruppiert ist"); }
                // je Tabelle die vorhandenen Kombinationen ihrer Spalten, Filter auf dieselbe Tabelle beachtet; dann Kreuzprodukt
                let combos = [[]];
                for (const table of [...new Set(showAll.map(r => r.table))]) {
                    const t = tables[table], refs = showAll.filter(r => r.table === table);
                    const fl = outer.filter(f => f.ref.table === table);
                    const seen = new Map();
                    for (const row of t.rows) {
                        if (!fl.every(f => f.vals.includes(row[t.idx[f.ref.col]]))) { continue; }
                        const vals = refs.map(r => row[t.idx[r.col]]);
                        seen.set(JSON.stringify(vals), vals);
                    }
                    combos = combos.flatMap(cmb => [...seen.values()].map(v => [...cmb, ...refs.map((r, i) => [pos(r), v[i]])]));
                }
                const width = result.columns.length;
                const keyOf = row => JSON.stringify(idx.map(i => row[i]));
                const have = new Set(result.rows.map(keyOf));
                for (const cmb of combos) {
                    const row = Array(width).fill(null);
                    for (const [i, v] of cmb) { row[i] = v; }
                    const k = keyOf(row);
                    if (have.has(k)) { continue; }
                    have.add(k);
                    result.rows.push(row);
                }
            } else if (c?.name === "SUMMARIZECOLUMNS") {
                result = summarize([...c.args, ...outerArgs]);
            } else {
                throw new Error(`Mini-DAX: ${c?.name ?? "Ausdruck"} nicht unterstützt`);
            }
            if (m[2]) {
                // <Spalte> oder <[Measure-Spalte]> mit ASC/DESC
                const keys = splitTop(m[2]).map(item => {
                    const [, expr, dir] = /^([\s\S]+?)(?:\s+(ASC|DESC))?\s*$/i.exec(item.trim());
                    const bareName = /^\[((?:[^\]]|\]\])+)\]$/.exec(expr.trim());
                    const i = bareName
                        ? result.columns.findIndex(c => c.name === `[${bareName[1]}]`)
                        : (r => result.groups.findIndex(g => g.table === r.table && g.col === r.col))(parseRef(expr));
                    if (i < 0) { throw new Error(`Mini-DAX: ORDER BY auf "${expr.trim()}", das nicht im Ergebnis steht`); }
                    return { i, sign: /^desc$/i.test(dir ?? "") ? -1 : 1 };
                });
                const cmp = (a, b) => (a == null ? -1 : b == null ? 1 : typeof a === "number" ? a - b : String(a).localeCompare(String(b)));
                result.rows.sort((a, b) => { for (const { i, sign } of keys) { const d = cmp(a[i], b[i]); if (d) { return sign * d; } } return 0; });
            }
            return { columns: result.columns, rows: result.rows };
        },
    };
}
