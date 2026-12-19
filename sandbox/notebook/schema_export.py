# dwg sandbox · Schema-Export für ein Fabric-Lakehouse (Notebook, PySpark)
#
# Liest NUR Metadaten des angehängten Standard-Lakehouse: Tabellen, Spalten, Spark-Typen. Keine Zeilen, keine
# Statistik, kein count(). Das Delta-Schema kommt aus dem Transaktionslog (spark.read...schema startet keinen Job).
#
# Nutzung: Notebook mit dem Gold-Lakehouse als Standard-Lakehouse, Zelle mit diesem Skript ausführen. Die Zelle gibt
#   das JSON nur aus (stdout); in eine lokale Datei schema_export.json kopieren und lokal:
#   dwg sandbox schema --from-export schema_export.json --out schema.json
#   Standardmäßig schreibt das Skript nichts ins Lakehouse. Nur mit WRITE_FILE = True legt es OUT_REL an (dann liegt
#   die Datei für alle mit Zugriff auf das Lakehouse sichtbar unter Files/).
#
# Format (liest sandbox/lib/schema.mjs, readSchemaFromExport):
# {
#   "format": "dwg-sandbox-export",
#   "exportVersion": 1,
#   "lakehouse": "<Name des Lakehouse oder null>",
#   "tables": [
#     { "schema": "dbo" | null,                  # null bei Lakehouses ohne Schemas
#       "name": "kunde",                         # Ordnername unter Tables/
#       "columns": [ { "name": "KundeID", "type": "string", "nullable": true } ] }
#   ]
# }
# type ist Spark simpleString: string, bigint, int, smallint, tinyint, double, float, decimal(18,2), timestamp,
# timestamp_ntz, date, boolean. Keine Servernamen, keine IDs, keine Pfade außer den Tabellennamen.
import json
import os

ROOT = "/lakehouse/default/Tables"          # Einhängepunkt des Standard-Lakehouse im Notebook
WRITE_FILE = False                          # True: zusätzlich OUT_REL im Lakehouse schreiben
OUT_DIR = "/lakehouse/default/Files/dwg-sandbox"
OUT_REL = "Files/dwg-sandbox/schema_export.json"


def is_delta(path):
    return os.path.isdir(os.path.join(path, "_delta_log"))


def subdirs(path):
    return sorted(d for d in os.listdir(path) if os.path.isdir(os.path.join(path, d)) and not d.startswith((".", "_")))


def columns(rel):
    # nur das Schema, kein Lesen von Zeilen
    schema = spark.read.format("delta").load(f"Tables/{rel}").schema  # noqa: F821 (spark gibt es im Notebook)
    return [{"name": f.name, "type": f.dataType.simpleString(), "nullable": bool(f.nullable)} for f in schema.fields]


def lakehouse_name():
    try:
        return notebookutils.runtime.context.get("defaultLakehouseName")  # noqa: F821
    except Exception:
        return None


tables = []
for entry in subdirs(ROOT):
    full = os.path.join(ROOT, entry)
    if is_delta(full):
        tables.append({"schema": None, "name": entry, "columns": columns(entry)})
        continue
    # Lakehouse mit Schemas: Tables/<schema>/<tabelle>
    for t in subdirs(full):
        if is_delta(os.path.join(full, t)):
            tables.append({"schema": entry, "name": t, "columns": columns(f"{entry}/{t}")})

export = {"format": "dwg-sandbox-export", "exportVersion": 1, "lakehouse": lakehouse_name(), "tables": tables}
text = json.dumps(export, ensure_ascii=False, indent=2)

where = "nur Ausgabe"
if WRITE_FILE:
    try:
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(os.path.join(OUT_DIR, "schema_export.json"), "w", encoding="utf-8") as f:
            f.write(text + "\n")
    except OSError:
        notebookutils.fs.put(OUT_REL, text + "\n", True)  # noqa: F821
    where = f"Datei {OUT_REL}"

print(f"dwg sandbox: {len(tables)} Tabellen, {sum(len(t['columns']) for t in tables)} Spalten, {where}")
print(text)
