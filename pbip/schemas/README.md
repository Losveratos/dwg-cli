# PBIR schemas (vendored)

The JSON schemas `dwg validate` checks reports against, copied from
[microsoft/json-schemas](https://github.com/microsoft/json-schemas) (MIT, see [LICENSE](LICENSE)), branch `main`
as of 2026-10-23 (commit 5e1199a). Paths mirror `https://developer.microsoft.com/json-schemas/`.

dwg reads these files first, so validation works offline. A schema version that is not here is fetched from the
GitHub mirror once and cached in `pbip/test/.schema-cache/` (not committed).

Added later: `fabric/item/report/definition/reportExtension/1.0.0/schema.json` (report measures in
`definition/reportExtensions.json`, used by the shared scale per unit), branch `main` as of 2026-11-29 (commit 1abf6c6;
the file itself last changed in a45cebe, 2024-06-10).
