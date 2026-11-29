// Hilfen für die Regelmodule. Dateien mit _ am Anfang lädt die Engine nicht als Regel.

export const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
/** Anzeigename der Seite wie in den Befunden, sonst null */
export const pageName = page => (typeof page?.name === "string" && page.name ? page.name : null);
/** id der Kachel, sonst null */
export const tileId = tile => (typeof tile?.id === "string" && tile.id ? tile.id : null);

/** Eigenschaft in tile.objects setzen: add, wo sie fehlt (ggf. samt Objekt), sonst replace */
export function setProp(ctx, pi, ti, tile, obj, prop, value) {
    if (!isObj(tile.objects)) { return [{ op: "add", path: ctx.ptr.tile(pi, ti, "objects"), value: { [obj]: { [prop]: value } } }]; }
    if (!isObj(tile.objects[obj])) { return [{ op: "add", path: ctx.ptr.tile(pi, ti, "objects", obj), value: { [prop]: value } }]; }
    const op = tile.objects[obj][prop] !== undefined ? "replace" : "add";
    return [{ op, path: ctx.ptr.tile(pi, ti, "objects", obj, prop), value }];
}
