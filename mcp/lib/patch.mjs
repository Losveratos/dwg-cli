// JSON Patch (RFC 6902) und JSON Merge Patch (RFC 7396) für kitchen_apply, ohne Paket.
// Die Eingabe bleibt unverändert, Fehler nennen die Operation und den Pfad.

const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const isObj = o => o !== null && typeof o === "object" && !Array.isArray(o);

/** "/pages/0/title" → ["pages", "0", "title"] (RFC 6901, ~1 und ~0) */
export function pointer(p) {
    if (p === "") { return []; }
    if (typeof p !== "string" || !p.startsWith("/")) { throw new Error(`Pfad „${p}“ muss mit / beginnen (JSON Pointer).`); }
    return p.slice(1).split("/").map(s => s.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function parentOf(doc, parts, op) {
    let o = doc;
    for (const k of parts.slice(0, -1)) {
        const next = Array.isArray(o) ? o[Number(k)] : o?.[k];
        if (next === undefined || next === null || typeof next !== "object") { throw new Error(`${op}: Pfad /${parts.join("/")} gibt es nicht (bei „${k}“).`); }
        o = next;
    }
    return o;
}

function arrayIndex(arr, key, op, path, forAdd) {
    if (forAdd && key === "-") { return arr.length; }
    if (!/^(0|[1-9]\d*)$/.test(key)) { throw new Error(`${op}: „${key}“ in ${path} ist kein Listenindex.`); }
    const i = Number(key);
    if (i > arr.length || (!forAdd && i >= arr.length)) { throw new Error(`${op}: Index ${i} in ${path} liegt außerhalb der Liste (Länge ${arr.length}).`); }
    return i;
}

function get(doc, path, op) {
    const parts = pointer(path);
    let o = doc;
    for (const k of parts) {
        o = Array.isArray(o) ? o[Number(k)] : isObj(o) ? o[k] : undefined;
        if (o === undefined) { throw new Error(`${op}: Pfad ${path} gibt es nicht.`); }
    }
    return o;
}

function remove(doc, path, op) {
    const parts = pointer(path);
    if (!parts.length) { throw new Error(`${op}: das ganze Dokument lässt sich nicht entfernen.`); }
    const parent = parentOf(doc, parts, op), key = parts.at(-1);
    if (Array.isArray(parent)) { const i = arrayIndex(parent, key, op, path, false); return parent.splice(i, 1)[0]; }
    if (!(key in parent)) { throw new Error(`${op}: Pfad ${path} gibt es nicht.`); }
    const v = parent[key]; delete parent[key]; return v;
}

function add(doc, path, value, op, replace = false) {
    const parts = pointer(path);
    if (!parts.length) { return value; }
    const parent = parentOf(doc, parts, op), key = parts.at(-1);
    if (Array.isArray(parent)) {
        const i = arrayIndex(parent, key, op, path, !replace);
        if (replace) { parent[i] = value; } else { parent.splice(i, 0, value); }
    } else {
        if (replace && !(key in parent)) { throw new Error(`${op}: Pfad ${path} gibt es nicht.`); }
        parent[key] = value;
    }
    return doc;
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** RFC 6902 auf eine Kopie anwenden. @returns {object} das neue Dokument */
export function applyPatch(doc, ops) {
    if (!Array.isArray(ops)) { throw new Error("patch muss eine Liste von Operationen sein (RFC 6902)."); }
    let out = clone(doc);
    ops.forEach((o, n) => {
        const op = `Operation ${n + 1} (${o?.op ?? "?"})`;
        if (!isObj(o) || typeof o.path !== "string") { throw new Error(`${op}: op und path fehlen.`); }
        switch (o.op) {
            case "add": if (!("value" in o)) { throw new Error(`${op}: value fehlt.`); } out = add(out, o.path, clone(o.value), op); break;
            case "replace": if (!("value" in o)) { throw new Error(`${op}: value fehlt.`); } out = add(out, o.path, clone(o.value), op, true); break;
            case "remove": remove(out, o.path, op); break;
            case "move": { if (typeof o.from !== "string") { throw new Error(`${op}: from fehlt.`); } if (o.path.startsWith(o.from + "/")) { throw new Error(`${op}: ${o.from} lässt sich nicht in sich selbst verschieben.`); } const v = remove(out, o.from, op); out = add(out, o.path, v, op); break; }
            case "copy": { if (typeof o.from !== "string") { throw new Error(`${op}: from fehlt.`); } out = add(out, o.path, clone(get(out, o.from, op)), op); break; }
            case "test": if (!equal(get(out, o.path, op), o.value)) { throw new Error(`${op}: ${o.path} hat nicht den erwarteten Wert.`); } break;
            default: throw new Error(`${op}: unbekannte Operation (add, remove, replace, move, copy, test).`);
        }
    });
    return out;
}

/** RFC 7396: Objekte zusammenführen, null löscht, Listen ersetzen */
export function mergePatch(doc, patch) {
    if (!isObj(patch)) { return clone(patch); }
    const out = isObj(doc) ? clone(doc) : {};
    for (const [k, v] of Object.entries(patch)) {
        if (v === null) { delete out[k]; } else { out[k] = mergePatch(out[k], v); }
    }
    return out;
}
