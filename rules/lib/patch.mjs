// JSON Patch nach RFC 6902 (add, remove, replace, move, copy, test) mit JSON Pointer nach RFC 6901 (~0 = ~, ~1 = /).
// Rein: applyPatch kopiert das Dokument und wirft bei ungültigen Pfaden oder einem fehlgeschlagenen test, das
// Original bleibt unberührt. applyPatches wendet die Patches mehrerer Befunde nacheinander an und überspringt einen
// Patch, der nach einem früheren nicht mehr passt, statt die Spec zu beschädigen.

const isObj = v => v !== null && typeof v === "object";
const clone = v => (v === undefined ? undefined : structuredClone(v));

/** Pointer-Zeichenkette in Segmente zerlegen; "" ist das ganze Dokument */
export function parsePointer(ptr) {
    if (typeof ptr !== "string") { throw new Error(`JSON Pointer muss eine Zeichenkette sein, nicht ${JSON.stringify(ptr)}.`); }
    if (ptr === "") { return []; }
    if (!ptr.startsWith("/")) { throw new Error(`JSON Pointer „${ptr}“ muss mit / beginnen.`); }
    return ptr.slice(1).split("/").map(s => {
        if (/~[^01]|~$/.test(s)) { throw new Error(`JSON Pointer „${ptr}“: ~ nur als ~0 oder ~1.`); }
        const token = s.replace(/~1/g, "/").replace(/~0/g, "~");
        // __proto__ würde den Prototyp statt einer Eigenschaft ändern
        if (token === "__proto__") { throw new Error(`JSON Pointer „${ptr}“: __proto__ ist als Schlüssel nicht erlaubt.`); }
        return token;
    });
}

/** Segmente zu einem Pointer zusammensetzen (Zahlen und Texte, mit ~0/~1-Escaping) */
export function formatPointer(...tokens) {
    return tokens.flat().map(t => `/${String(t).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

/** Array-Index nach RFC 6901: 0 oder Ziffern ohne führende Null; "-" nur, wenn erlaubt (hinter dem letzten Element) */
function arrayIndex(arr, token, ptr, { allowEnd = false } = {}) {
    if (token === "-" && allowEnd) { return arr.length; }
    if (!/^(0|[1-9][0-9]*)$/.test(token)) { throw new Error(`Pfad ${ptr}: „${token}“ ist kein Index der Liste.`); }
    const i = Number(token);
    if (i > arr.length || (!allowEnd && i === arr.length)) { throw new Error(`Pfad ${ptr}: Index ${i} liegt außerhalb der Liste (Länge ${arr.length}).`); }
    return i;
}

/** Elternknoten und letztes Segment; der Elternknoten muss existieren */
function locate(doc, ptr) {
    const tokens = parsePointer(ptr);
    if (!tokens.length) { return { parent: null, key: null, tokens }; }
    let node = doc;
    for (const t of tokens.slice(0, -1)) {
        if (Array.isArray(node)) { node = node[arrayIndex(node, t, ptr)]; }
        else if (isObj(node) && Object.prototype.hasOwnProperty.call(node, t)) { node = node[t]; }
        else { throw new Error(`Pfad ${ptr} gibt es nicht (bei „${t}“).`); }
        if (!isObj(node)) { throw new Error(`Pfad ${ptr} gibt es nicht (unter „${t}“ steht kein Objekt und keine Liste).`); }
    }
    return { parent: node, key: tokens[tokens.length - 1], tokens };
}

function getAt(doc, ptr) {
    const { parent, key } = locate(doc, ptr);
    if (parent === null) { return doc; }
    if (Array.isArray(parent)) { return parent[arrayIndex(parent, key, ptr)]; }
    if (!Object.prototype.hasOwnProperty.call(parent, key)) { throw new Error(`Pfad ${ptr} gibt es nicht.`); }
    return parent[key];
}

function deepEqual(a, b) {
    if (a === b) { return true; }
    if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) { return false; }
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/** eine Operation auf doc (wird verändert); gibt das (ggf. neue) Wurzeldokument zurück */
function applyOp(doc, op) {
    if (!isObj(op) || typeof op.op !== "string") { throw new Error(`Patch-Operation ${JSON.stringify(op)}: op fehlt.`); }
    const need = k => { if (!(k in op)) { throw new Error(`Patch-Operation ${op.op} ${op.path ?? ""}: ${k} fehlt.`); } };
    need("path");
    const add = (d, ptr, value) => {
        const { parent, key } = locate(d, ptr);
        if (parent === null) { return value; }
        if (Array.isArray(parent)) { parent.splice(arrayIndex(parent, key, ptr, { allowEnd: true }), 0, value); }
        else { parent[key] = value; }
        return d;
    };
    const remove = (d, ptr) => {
        const { parent, key } = locate(d, ptr);
        if (parent === null) { throw new Error("Das ganze Dokument lässt sich nicht entfernen."); }
        if (Array.isArray(parent)) { parent.splice(arrayIndex(parent, key, ptr), 1); }
        else {
            if (!Object.prototype.hasOwnProperty.call(parent, key)) { throw new Error(`Pfad ${ptr} gibt es nicht.`); }
            delete parent[key];
        }
        return d;
    };
    switch (op.op) {
        case "add": need("value"); return add(doc, op.path, clone(op.value));
        case "remove": return remove(doc, op.path);
        case "replace": {
            need("value");
            getAt(doc, op.path);                                    // muss existieren
            const { parent, key } = locate(doc, op.path);
            if (parent === null) { return clone(op.value); }
            if (Array.isArray(parent)) { parent[arrayIndex(parent, key, op.path)] = clone(op.value); } else { parent[key] = clone(op.value); }
            return doc;
        }
        case "move": {
            need("from");
            if (op.path !== op.from && op.path.startsWith(`${op.from}/`)) { throw new Error(`move: ${op.path} liegt unter ${op.from}.`); }
            if (op.path === op.from) { getAt(doc, op.from); return doc; }
            const value = getAt(doc, op.from);
            return add(remove(doc, op.from), op.path, value);
        }
        case "copy": need("from"); return add(doc, op.path, clone(getAt(doc, op.from)));
        case "test": {
            need("value");
            if (!deepEqual(getAt(doc, op.path), op.value)) { throw new Error(`test ${op.path}: Wert ist nicht ${JSON.stringify(op.value)}.`); }
            return doc;
        }
        default: throw new Error(`Patch-Operation „${op.op}“ gibt es nicht (add, remove, replace, move, copy, test).`);
    }
}

/** Patch (Liste von Operationen) auf eine Kopie anwenden; wirft, wenn eine Operation nicht passt */
export function applyPatch(doc, ops) {
    if (!Array.isArray(ops)) { throw new Error("Ein Patch ist eine Liste von Operationen."); }
    let out = clone(doc);
    for (const op of ops) { out = applyOp(out, op); }
    return out;
}

// ---- mehrere Patches nacheinander

const under = (p, q) => p === q || p.startsWith(`${q}/`) || q.startsWith(`${p}/`);

/** Pfade, die eine Operation liest oder schreibt */
const opPaths = op => [op.path, ...(op.op === "move" || op.op === "copy" ? [op.from] : [])].filter(p => typeof p === "string");

/**
 * Listen, deren Indizes eine Operation verschiebt (add/remove/move auf einem Listenelement), gemessen am Dokument
 * vor der Operation.
 */
function shiftedLists(doc, op) {
    const out = [];
    const check = ptr => {
        let tokens;
        try { tokens = parsePointer(ptr); } catch { return; }
        if (!tokens.length) { return; }
        try {
            const { parent } = locate(doc, ptr);
            if (Array.isArray(parent)) { out.push(formatPointer(tokens.slice(0, -1))); }
        } catch { /* meldet applyOp */ }
    };
    // Anhängen mit "-" verschiebt keinen vorhandenen Index
    if ((op.op === "add" || op.op === "copy") && !appendList(op)) { check(op.path); }
    if (op.op === "remove") { check(op.path); }
    if (op.op === "move") { check(op.from); if (!appendList(op)) { check(op.path); } }
    return out;
}

/** Liste, an die eine Operation mit "-" anhängt (add, copy, move), sonst null */
function appendList(op) {
    if (!["add", "copy", "move"].includes(op.op) || typeof op.path !== "string") { return null; }
    let tokens;
    try { tokens = parsePointer(op.path); } catch { return null; }
    return tokens.length && tokens[tokens.length - 1] === "-" ? formatPointer(tokens.slice(0, -1)) : null;
}

/**
 * Patches nacheinander anwenden. Alle Pfade beziehen sich auf das Original. Ein Patch wird übersprungen, wenn er
 * einen Pfad berührt, den ein früherer Patch schon geändert hat (gleich, darüber oder darunter), wenn er unter einer
 * Liste liegt, deren Indizes ein früherer Patch verschoben hat, oder wenn er auf dem Zwischenstand nicht passt.
 * Anhängen mit "-" verschiebt nichts: mehrere Patches dürfen an dieselbe Liste anhängen; nur wer die Liste selbst
 * (oder etwas darüber) ändert, kollidiert damit. Ein Patch gilt ganz oder gar nicht.
 * @param {object} doc Original (bleibt unverändert)
 * @param {Array<object[]>} patches
 * @returns {{ doc: object, applied: number[], skipped: Array<{ index: number, reason: string }> }}
 */
export function applyPatches(doc, patches) {
    let cur = clone(doc);
    const touched = [], shifted = [], appended = [];
    const applied = [], skipped = [];
    patches.forEach((ops, index) => {
        if (!Array.isArray(ops) || !ops.length) { skipped.push({ index, reason: "Patch ist leer oder keine Liste." }); return; }
        const paths = ops.flatMap(opPaths);
        const hit = paths.find(p => touched.some(t => under(p, t)) || appended.some(l => p === l || l.startsWith(`${p}/`)));
        if (hit != null) { skipped.push({ index, reason: `${hit || "/"} hat ein früherer Patch schon geändert.` }); return; }
        const moved = paths.find(p => shifted.some(s => p.startsWith(`${s}/`) && p !== `${s}/-`));
        if (moved != null) { skipped.push({ index, reason: `${moved}: ein früherer Patch hat die Liste darüber verschoben.` }); return; }
        let next = clone(cur);
        const shifts = [];
        try {
            for (const op of ops) { shifts.push(...shiftedLists(next, op)); next = applyOp(next, op); }
        } catch (e) { skipped.push({ index, reason: e.message }); return; }
        cur = next;
        applied.push(index);
        // geschrieben: path jeder Operation außer test, bei move auch die Quelle; Anhängen merkt sich nur die Liste
        for (const op of ops) {
            if (op.op === "test") { continue; }
            const list = appendList(op);
            if (list != null) { appended.push(list); } else { touched.push(op.path); }
            if (op.op === "move") { touched.push(op.from); }
        }
        shifted.push(...shifts);
    });
    return { doc: cur, applied, skipped };
}
