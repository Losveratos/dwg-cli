# Changelog

## Unreleased

- **`dwg pbip plan` and `pbip pages --register` (02.01.2027).** `pbip plan` takes the same arguments as `pbip pages`, writes
  nothing and says what would happen: new and replaced pages, pages that stay, visuals to register, hints and the reason
  if it can't be done (`--json`; exit 0 = works, 1 = does not). `pages --register` also registers ChartKitchen and
  P&L Statement from `visuals/pbiviz` if the spec needs them and the report lacks them; registered versions stay as they
  are. `dwg deploy` does this by itself and names it in the plan (`plan.pbip.registers`); before, a deploy into a report
  without these visuals stopped. MockupKitchen 0.18 uses both for "Into my Power BI project".
  Tests: `pbip/test/unit.mjs`, `deploy/test/deploy.mjs`.

- **Visuals:** adapter, `.pbiviz` and example reports on ChartKitchen 1.63.0.0 (from 1.62.0.0) and P&L 1.13.0.0 (from 1.12.0.0).
  Corrections only, no new option, no change to templates or specs. Apps and reports show other numbers where 1.62/1.12
  were wrong: formulas with blank accounts, FY outlook with a column category, losses in % of revenue (now with a minus),
  AC plus FC in one month for costs, the variance bridge with new and discontinued categories, Δ panels in small tiles.
  To update an app, run `app page` again and redeploy; for a report, register the new `.pbiviz`.
- **Fixes from the Kitchen review (01.01.2027).**
  - `fabric list` recognises Fabric Apps by their documented item type `AppBackend`; before, the app list stayed empty.
  - `fabric pull --update` also compares the semantic model (`modelHash` in `.dwg-fabric-pull.json`, `modelChanged` in
    the result). If only the model changed, only the model is replaced (old one moved aside); a model that could not be
    read the first time is fetched later; if it can't be read now, the earlier copy stays. The model is exported on
    every update for this; `--no-model` skips it.
  - MockupKitchen 0.17 vendored (Kitchen `main` 76ebc0f): `mockup import` accepts mockups with Deneb tiles again instead
    of stopping at the schema. dwg does not build Deneb, so they become placeholders with kind, engine and roles; the
    hint names the way in Power BI and the Deneb settings that are not carried over. New golden spec `pbi-deneb`.
  - Tests: `fabric/test/list.mjs`, `fabric/test/pull.mjs`, `mockup/test/unit.mjs`.

- **Bind a workspace in MockupKitchen: `fabric status`, apps in `fabric list`, `fabric pull --update` (22.12.2026).**
  `dwg fabric status --json` says whether `fab` is installed and signed in (with account), each with a sentence and
  the next step, never an exception. `fabric list --workspace` now reads all items in one call and returns reports and
  Fabric Apps (Rayfin, "App (preview)"); the workspace only holds the built app, so `--local <dir>[;<dir>]` finds the
  source folder whose `rayfin/.deployments.json` names this workspace and item (or `rayfin.yml` id = item name).
  `fabric pull --update` refreshes a bound copy: a new target as usual, an earlier dwg pull only when the report
  changed in the workspace (old folder moved aside as with `--force`), otherwise nothing changes (`unchanged: true`).
  Tests: `fabric/test/status.mjs`, `list.mjs`, `pull.mjs`.

- **`dwg fabric list` (21.12.2026).** Lists the workspaces your `fab` login can see, or with `--workspace <name|id>` the
  reports in one, through the Fabric REST API (`fab api workspaces`, `workspaces/<id>/items?type=Report`, all pages).
  Read only. `--json` for MockupKitchen, which now lets you pick workspace and report from lists before `fabric pull`.
  Test: `fabric/test/list.mjs` with a fake `fab`.

- **MockupKitchen 0.16.0 vendored (21.12.2026).** `mockup build` from Kitchen `main` after the December review
  (018de9f); the vendored files are unchanged, only the source in `mockup/vendor/manifest.json` moves to `main`.

- **`--add-only` keeps the theme and allows a second deploy (21.12.2026).** `report.json`, the theme and
  `reportExtensions.json` stay untouched; deviation colors, accent and font go into the new visuals, `nativePalette`
  only with a hint. Pages dwg built from the same spec (annotation `dwg.spec`) are replaced; a page of someone else
  with the same name stops the run before anything is written.
- **Spec fields `deploy.addOnly` and `pages[].framedFrom`, both ways (21.12.2026).** `mockup import` turns MockupKitchen
  `meta.addOnly` into `"deploy": { "addOnly": true }` and keeps `framedFrom` (also with `--base`); `pbip pages`,
  `deploy` and `app page` honour it without a flag; the deploy plan names the old page. `mockup export` now writes
  both back (`meta.addOnly` and `pages[].framedFrom` in the export spec, `source.pbir` and `framedFrom` in the working
  file), so a round trip Kitchen → dwg → Kitchen keeps the origin. The converter gets both fields, since the vendored
  schema knows them; they are only removed for an older schema copy that does not.
- **`app page` into an existing app (21.12.2026).** With `deploy.addOnly` it only adds files: `index.html`, `App.tsx`,
  the router and `fabscan.json` of a third-party app stay, files under `src/dwg/` from another spec stop the run, and
  the result lists what to wire up by hand.
- **`fabric pull` is repeatable, deploy warns before replacing (21.12.2026).** Temp folder first, a timeout leaves the
  target unchanged, `--force` moves the old folder aside, `.dwg-fabric-pull.json` remembers time, model with workspace
  and checksum. If the report is already in the target, the message names both ways: a new folder with the date
  (`--out <dir>-2026-12-21`) or `--force`. `deploy --plan` warns `SERVICE_REPLACE`, compares the report in the
  workspace (`fab export`, read only) and blocks if it changed; after the rebind the run remembers the new state.
- **Model in another workspace (21.12.2026).** `deploy --model "<ws>/<model>"`; `fabric pull --json` returns
  `modelWorkspace` and prints the matching `--model`.
- **Session folder checked (21.12.2026).** `dwg-mockup-sessions` is used only if it is owned by the current user and
  is no symlink (POSIX 0700); sessions with a non-local API are ignored.
- **`mockup export`: no tiles dropped, clean page ids (21.12.2026).** Tiles closer than the grid gap (Fabric apps:
  16 px at 18 px) no longer count as overlapping: their shared edges snap to a grid line (1/12 to 1/96 of the content,
  else one of the edges), with a hint; only real overlap drops a tile (back with `--base`). Before, two of three tiles
  of such a page were lost. Page ids with spaces or special characters, longer than 128 characters or only dots are
  cleaned like tile ids (`_`, unique regardless of case, stable), links, views and the current page follow; MockupKitchen
  no longer replaces them with random ids, and `--base` brings the spec's ids back.
- **`mockup import` skips old pages under `meta.addOnly` (21.12.2026).** A page that MockupKitchen read from the report
  (`pbir`, no `framedFrom`) stays in the report unchanged; dwg no longer builds it again, which made the add-only
  deploy stop at its own old page. Links from such pages are dropped with the page, `--base` matches built pages by
  name. A hint names each skipped page.
- **`mockup build`: skill converter and schema with the add-only contract (21.12.2026).** `meta.addOnly: false` (sent by
  MockupKitchen live mode) switches the origin rule off.
- **MCP app bundle strips the page's Content Security Policy (21.12.2026).** MockupKitchen now ships a meta CSP; the
  bundle inlines its scripts, so the tag is removed there.
- **`visuals update` only uses the Kitchen clone you name (21.12.2026).** With `--kitchen` or `DWG_KITCHEN` set, a
  wrong path stops the command instead of falling back to `../PowerBI-Kitchen-` (and running `git fetch` there). The
  release test no longer touches a clone next to the repo.
- **Docs (21.12.2026).** Handbook (MockupKitchen 0.16.0, existing report and app, Fabric pull, what the round trip
  keeps), README command rows, skill flow M „Bestehender Bericht oder App“, deploy flow renamed to L, `skill/dwg.zip`
  rebuilt. The plugin directory README has the one-line install (`/plugin install dwg --marketplace
  Losveratos/dwg-cli`) that `claude plugin validate` asks for.

- **`dwg fabric pull`: report from a Fabric workspace as PBIP (19.12.2026).** `dwg fabric pull --workspace <ws>
  --report <name> --out <dir>` exports the report and its semantic model with `fab export` (your `fab` login, read
  only) and writes a `.pbip` next to them. The model is found through the report's connection (also in another
  workspace, by name or via the API when only the id is known), or set with `--model`; `--no-model` skips it. The
  report is switched to `byPath`, the original connection is kept as `definition.pbir.fabric`. Meant for MockupKitchen
  "Aus Fabric holen" in the Claude app. Test: `fabric/test/pull.mjs` with a fake `fab`.

- **`dwg mockup export --app`: read a Rayfin app built by dwg (19.12.2026).** Reads `src/dwg/apps/*.ts` and
  `src/dwg/pages/*.ts` (the JSON literals `dwg app page` writes) back into an app spec and turns it into a MockupKitchen
  state: pages, tiles, layout, roles, format pane, filters, links and slicers come back exactly; the design does not (the
  app only holds it resolved, there is a hint). `--app-name` picks one of several apps, `--spec-out` writes the read spec
  (use it as `--base` later), `--out -` prints the working file to stdout (with `--json` including hints) for MockupKitchen
  in the Claude app. Third-party Rayfin apps are approximated by MockupKitchen itself. Test: `mockup/test/fromapp.mjs`.

- **`--add-only`: framed pages next to the old ones (19.12.2026).** `dwg pbip pages --add-only` and
  `dwg deploy --add-only` (MCP: `add_only` on `dwg_build_pbip` and `dwg_deploy`) only add pages. If a page of the
  spec already exists in the report, nothing is written and the command names the conflicting pages; the deploy plan
  reports it as a problem before any step runs. Cannot be combined with `--prune`. Meant for pages that MockupKitchen
  framed from an existing report (suffix " (Standard)"), so the original pages stay untouched.

## v0.2.0 (19.12.2026)

- **`dwg deploy`: first check, then publish (19.12.2026).** The run now builds and checks everything locally (`dwg
  check`, `app page`, `pbip pages`, `dwg validate`, `te validate`) before anything goes online (`rayfin up`, `fab
  import`, rebind, refresh). A failed check leaves the workspace unchanged; before, the app was already published when
  the report check failed. The plan marks the line „ab hier online“.
- **Release id and protocol per deploy.** Every run gets a release id (UTC time plus spec hash) and writes
  `.dwg/deploys/<release>.json` next to the spec, also on failure: status `ok`, `failed-local` or `partial`, each step
  with its state, what went online, IDs, links and the resume (`--no-app` after a failed report import). The text result
  says „TEILWEISE VERÖFFENTLICHT“ when only part went online. A deploy is not a transaction; nothing is rolled back.
- **`pbir` only with `--pbir`.** pbir-cli is licensed for non-commercial use only (no paid consulting or development).
  `dwg deploy` no longer calls it by default; `dwg validate` checks the PBIR schemas. Without the npm packages (plugin
  without `npm ci`) the plan asks for `npm ci` or `--pbir`. MCP `dwg_deploy` has `pbir: true`.
- **LIZENZEN.md:** licence matrix of all components and external tools, what works in paid projects without pbir.
- **RELEASES.md and releases.json:** one source for versions, status, „tested with“, template count, PBIR schemas and
  the five levels of parity (structure, rendering, data, interaction, service) with their evidence.
  `test/releases.mjs` checks them against `package.json`, `plugin.json`, `visuals/dist` and the docs.
- **Fixed plugin version.** `.claude-plugin/plugin.json` carries `0.2.0`; an update arrives with a new version, no
  longer with every commit on `main`.
- **Handbuch: „Welche Datei führt“.** Which file leads, what Desktop may change, what the next build overwrites, what
  the round trip loses without `--base`. README and handbook now name ChartKitchen 1.62.0.0 and P&L 1.12.0.0.

### Earlier, unreleased until 0.2.0

- **`dwg sandbox`: build with an agent without real data (18.12.2026).** Structure from a TMDL model or a gold
  lakehouse (`schema`, also `fab table schema` or a metadata-only notebook export), metadata scan with approval of
  DAX literals (`scan`), a reviewable data profile (`profile`), deterministic synthetic data with finance structures
  (`generate`, `check`, `build` for all of it), a TMDL model when there is none (`model`, Direct Lake or CSV import),
  a sandbox in Fabric with a positively checked model copy (`up`), and at the end `swap --to real`, `promote` (model to
  the real workspace) and `doctor` (agent identity, local data copies). Settings from a `sandbox` block with `locked`
  values, so CLIs built on dwg can bring their own rules. `dwg deploy` now blocks sandbox models in real workspaces
  (`SANDBOX_DATA`, override `--allow-sandbox-data`, not via MCP). The showcase browser test takes `--data`.

- **`dwg fabric serve`: semantic models with the Fabric CLI sign-in (13.12.2026).** A small read-only MCP server over
  stdio for StoryKitchen and other agents. Every request runs as `fab api -A powerbi …`, so it reuses `fab auth login`
  and never sees a token: `find_models` (semantic models in the workspaces you can access, by name and workspace),
  `execute_dax` (DAX via the `executeQueries` REST API, works without capacity, i.e. with Pro) and `fab_status`.
  `dwg fabric check` tests the sign-in in the terminal. Claude Desktop entry: server `dwg-fabric`, command `node`,
  args `[<dwg>/dwg.mjs, fabric, serve]`. Test: `fabric/test/serve.mjs` with a stand-in `fab`.

- **Column formats in the Power BI report (11.12.2026).** `dwg pbip pages` now writes the conditional formatting of a
  native table into `tableEx`: data bars (`columnFormatting`), colour scale (`backColor` with `linearGradient2`), sign
  colour (`fontColor`, red below 0, green above), threshold from the note (`backColor` rule) and accent background.
  Icons, bold, thresholds without a number and Δ columns stay a hint to set by hand. Checked against the PBIR schemas.

- **Column formats from MockupKitchen (11.12.2026).** MockupKitchen 0.15.2 lets you set conditional formatting per
  table column (`analysis.columnFormats`). dwg now carries it through:
  - App spec: `columnFormats` on a `table` tile (`field` from `rows`/`values`, `rule` one of dataBars, colorScale,
    icons, signColor, threshold, background, bold, optional `note`). `dwg check` validates field and rule.
  - App: the native table draws each rule per cell (bars by magnitude, colour scale, ● icons by sign, sign colour,
    threshold from the note such as "unter -5 %", accent background, bold), colours from `design`.
  - `mockup import`: native tables take the formats; Δ columns and ChartKitchen/P&L tiles get a hint listing the
    rules. `mockup export` brings them back as `analysis.columnFormats`. PBIP: a hint to set them in Power BI.
  - Vendored skill and schema refreshed with `dwg mockup build` (MockupKitchen branch with the new field).

- **dwg as a Claude Code plugin (09.12.2026).** Another Claude Code gets dwg with two lines:
  `/plugin marketplace add Losveratos/dwg-cli`, then `/plugin install dwg@dwg-cli`.
  - `.claude-plugin/marketplace.json` (marketplace `dwg-cli`, plugin from the repo root) and `plugin.json`: skill from
    `skill/` (the one source `skill/dwg`, no copy), MCP server `dwg` as `node ${CLAUDE_PLUGIN_ROOT}/dwg.mjs mcp --live`.
    No pinned version, so every commit on `main` is an update. No `.mcp.json` in the root (it would act as a project
    server when the repo itself is opened).
  - No `npm install` needed for the MCP server, `mockup open`, `check`, `app page`, `pbip pages`. `dwg validate` loads
    ajv with a clear message when packages are missing; `dwg deploy` with a report then skips `dwg validate`, says so
    in the plan and relies on `pbir validate` (with `--no-validate` on top it stops in the plan).
  - **Plugin directory of Anthropic:** `node mcp/directory.mjs --out <folder> [--name] [--check]` writes the slim
    plugin folder for a submission as plugin bundle (claude.ai/directory/manage): 123 files instead of 1344, skill
    under `skills/dwg`, `plugin.json` with version, `package.json` without dependencies, no lockfile, no installer,
    tests, examples or build tools, README in English that discloses what the plugin runs, fetches and writes
    (`mcp/directory/README.md`). `dwg doctor`, `dwg validate` and the visuals tools say that they need the full repo.
    A literal NUL character in `pbip/lib/report.mjs` became `\u0000` (the file counted as binary). Test
    `mcp/test/directory.mjs` (29 checks from the submission checklist, server started from the folder). Guide:
    `docs/plugin-einreichen.md`. The folder is published as `Losveratos/dwg-claude-plugin`.
  - Page `docs/plugin-installieren.md`: both ways to install (plugin, clone), the output to expect, checks, first use,
    troubleshooting, links.
  - `dwg mcp` started by the plugin resolves relative paths from the project (`CLAUDE_PROJECT_DIR`), then the dwg folder.
  - `dwg doctor`: new step for the plugin (installed scopes and versions from `installed_plugins.json`, running as
    plugin, skill twice); without packages as plugin a hint, not an error; `dwg install` from a plugin folder does not
    copy the skill to `~/.claude/skills`.
  - `node mcp/mcpb.mjs [--out <file>] [--validate]` (`npm run mcpb`): MCP bundle for Claude Desktop, manifest 0.3, Node
    server with `--live`, without tests, docs and examples (2 MB); release artifact, not checked in.
  - Windows: Claude Code clones the marketplace with Git, which stops at 259 characters without long paths. The
    showcase report moved from `examples/showcase/ZlatyLev Showcase.Report` to `examples/Showcase.Report` (byPath
    `../showcase/ZlatyLev Showcase.SemanticModel`, the model stays): the longest path drops from 186 to 168 characters,
    so the install works for user names up to 33 characters instead of 15. `mcp/test/plugin.mjs` keeps it at 168;
    `git config --global core.longpaths true` is the documented fallback.
  - Skill: section on the plugin install (`${CLAUDE_PLUGIN_ROOT}`). README „Use it in another Claude“, handbook
    „In einem anderen Claude nutzen“. Test `mcp/test/plugin.mjs` in `npm test`.

- **Tiles without a custom visual and colors from MockupKitchen (09.12.2026).** Native table, text, image and every
  other kind MockupKitchen sketches no longer vanish on the way back.
  - New `tiles[].visual` values: `table` (App: own query via `tableQuery` in `app/lib/native.mjs`, header in the
    accent, formats from the model; PBIP: `tableEx` with display names and sort by a value; also as a Visual-Wechsel
    alternative), `text` (Markdown light; PBIP textbox), `image` (`src` relative to the spec; App data URL, PBIP
    `RegisteredResources`), `placeholder` (kind, engine, roles of anything dwg does not build: Gantt, Deneb, native
    card, matrix …; a labelled box in App and report, kept on the round trip). New template `DwgNative.tsx`.
  - `design.accent`, `variancePalette`, `nativePalette`, `brand`, `colors.tileInk` work without a surface style: App
    accent, CSS variables (`--dwg-accent`, `--dwg-good`, `--dwg-data-1` …), variance colors for ChartKitchen and P&L;
    PBIP theme `dwg-theme.json` on top of the report's theme (removed again when the spec has no colors).
  - `mockup export`/`import`: all MockupKitchen kinds in the catalog, colors both ways (Kitchen and shell defaults are
    dropped), content changes and kind changes carried by `--base`. `check`: hints `PLACEHOLDER`, `IMAGE`, field check
    for text and placeholder.
  - Tests: `app/test/kacheln.mjs` (browser, 15 checks), PBIR structure and schema in `pbip/test/unit.mjs`, round trip in
    `mockup/test/export.mjs`. Not yet checked in Power BI Desktop: two CustomTheme items side by side, `altText` on
    the image visual.
- **`dwg deploy`: the last step of the round trip in one command (09.12.2026).** New command
  `dwg deploy --spec <spec> --workspace <ws> [--model <model in the workspace>] [--app <Rayfin app>] [--pbip <project |
  X.Report>] [--plan | --yes]` (`deploy/lib/deploy.mjs`). It replaces `app page`, `rayfin up`, `pbip pages`,
  `fab import`, rebind and refresh.
  - Default is the plan: pages, connector and its target, target items (app item as rayfin would name it, from
    `rayfin/.deployments.json` or the project id; `<ws>.Workspace/<report>.Report`), rebind, refresh, the result of
    `dwg check` and every command. It only reads, also nothing local. Problems stop it before anything runs: connector
    missing or of the wrong type, no connector target, `&` in the app item name, `--item-name` other than the item
    rayfin recorded for the workspace, no report, report without `--model`, errors in `dwg check`.
  - `--yes`: `dwg check` (stops on errors), IDs with `fab get … -q id`, the connector must point to the model,
    `dwg app page`, `rayfin up --workspace-id <id> --yes --json` (Rayfin CLI from the app's `node_modules`, no npx or
    shell), `dwg pbip pages`, `dwg validate`, `te validate --errors-only`, `pbir validate`, `fab import` of a
    temporary copy with `byConnection semanticmodelid=<id>` (absolute path, the local report stays `byPath`, `.pbi`
    left out), `Rebind` through `fab api -A powerbi` (body written ASCII-safe), with `--refresh` a model refresh.
    Ends with IDs and links (app URL, portal, report, model). A failing step stops the run with the full output of the
    command, not only its last line. `--no-app`, `--no-pbip`, `--no-validate`, `--connector`, `--item-name`,
    `--report`, `--local-model`, `--json`. Exit 0, 1 (problems or failed step), 2 (call errors).
  - `dwg mcp`: new tool `dwg_deploy`. Without `confirm` it returns the plan; `confirm: true` runs only with exactly
    the arguments of a clean plan before, one run per plan.
  - Tests: `deploy/test/deploy.mjs` (50 checks, in `npm test`): plan output and that it changes nothing, problems,
    the chain with stand-ins for `fab`, `te`, `pbir` and `rayfin` (`deploy/test/fake-runner.mjs`, `DWG_DEPLOY_RUNNER`
    for tests only) while the dwg steps run for real on copies, aborts (check, import with full message, rayfin,
    connector on another model), switches, CLI and the MCP tool. No Fabric access in tests.
- **`dwg model check` and `dwg model scaffold`: get the semantic model ready for P&L (09.12.2026).** New folder
  `model/` with its own TMDL reader (follows the tab indentation: tables, columns, measures, calculation groups,
  partitions, relationships, storage mode).
  - `model check --model <X.SemanticModel> [--spec <spec>] [--json] [--strict]`: traffic light, plain text and fix per
    point: date table (marked, month name sorted, period, actual flag or last actual date), scenario measures per KPI
    (AC, PY, PL, FC, „bis Ist“, PL FY, FC FY, ΔPY, ΔPL, in a table: have, scaffold can add, missing base), sort
    columns, P&L account dimension (L1..Ln, ID, SortOrder, RowType, FormulaDef, SignConvention, DisplayInvert,
    VarianceInvert), KPI dimension or calculation group for cards, the 47 templates with their required fields, and
    with `--spec` per tile which fields are missing. Exit 0 without red, 1 otherwise, 2 on call or read errors.
  - `model scaffold --model … [--plan | --apply] [--accounts <csv>] [--measure …] [--kpi …|--no-kpi] [--deltas]`:
    plan by default, `--apply` writes with `te script` and runs `te validate --errors-only`. Scenarios by swapping the
    scenario in the AC expression, PY else by time intelligence, PL and FC never invented; „bis Ist“, full year, sort
    columns, date table marked (or created with `CALENDARAUTO`), calculation group `Kennzahl` for ChartKitchen cards,
    account table from a CSV chart of accounts (levels from ParentID, sort per level, M `#table` partition). Direct
    Lake: no calculated objects, the chart of accounts is written as CSV for `fab table load`.
  - Fixtures `model/test/fixtures/` (Unvollstaendig, Vollstaendig, kontenplan.csv, spec.json), tests
    `model/test/unit.mjs` (24 checks, in `npm test`) and `model/test/apply.mjs` (needs te, skipped without).
    `templates/lib/suggest.mjs` exports `COLUMN_RULES` and `LEVEL_RX`.
- **Drill-through in App, Power BI and MockupKitchen (09.12.2026).** New spec fields `pages[].drillthrough
  { fields, keepFilters? }` (target) and `tiles[].link { page }` (source), shared logic in `app/lib/drill.mjs`.
  - App (`DwgPage`, `DwgShell`): right click on a data point opens a menu „Drill-through: <page>“ (from the visual's
    `showContextMenu`), after a click a button next to the selection chip. The target page gets the values as TREATAS
    in every tile, a chip „Feld: Wert“ and „‹ Zurück“ in the header; it has no tab and is not in the menu. Slicers
    stay unless `keepFilters: false`.
  - Power BI (`pbip pages`): hidden drill-through page (`pageBinding` type Drillthrough, drill filters,
    `HiddenInViewMode`, `keepFilters: false` sets `acceptsFilterContext: None`) with a back button in the header; one
    warning on what the visuals offer in the context menu.
  - `dwg check`: structure errors, `DRILL_FIELD`, `DRILL_SELECTION`, `DRILL_NO_SOURCE`, fields against the model.
  - MockupKitchen: `mockup import` takes drill-through links (`links[]`, else `visual.link`) instead of a hint, with
    `--base` fields and `keepFilters` stay; navigation links remain a hint. `mockup export` writes `visual.link`,
    `links[]`, `interaction.drillThrough` and page role drill.
  - Tests: `app/test/drill.mjs` (13: spec, check, app output, round trip, PBIR) and `app/test/drill-e2e.mjs`
    (browser, 18 checks: menu, jump, query, chip, back, P&L, direct call).
- **Round trip app spec ↔ MockupKitchen without losses (09.12.2026).** Found with a management cockpit in `mockup open`
  and `mockup pull`; synthetic copy as fixture `mockup/test/rundweg/cockpit.app.json`, new test `mockup/test/rundweg.mjs`.
  - `mockup export` writes the kinds MockupKitchen draws on its own since 0.11: stacked area (`areastack`), indexed
    series lines (`lineidx`), cumulative line (`cumline`, with `cumulativeKind`), Marimekko, scatter time path
    (`scatpath`, with play and arrow); small multiples for scatter and bubble share. Before, they arrived as plain
    columns, lines or bars, and series or multiples were reported as lost. `catbridge` stays `wfint` as the converter
    maps it.
  - `import --base`: when roles of a tile are changed in MockupKitchen and its kind stays, roles without a place there
    (card per category, P&L account roles, forecast in stacks and index lines, series in scatter, multiples in the time
    path) are kept from the base spec, with a hint. Before, they were dropped.
  - No more false hint „weder eine `fcFlag`-Spalte … noch eine `forecast`-Kennzahl“ when a forecast measure is bound
    (the converter only checks `fcFlag`); a scenario with FC and no forecast still reports it.
  - `MK_VERSION` 0.15.1 (work file version 2 and specVersion 4 unchanged since 0.14).

- **Visuals (09.12.2026):** adapter, `.pbiviz` and example reports on ChartKitchen 1.62.0.0 (from 1.61.0.0) and P&L
  1.12.0.0 (from 1.11.0.0), with `dwg visuals update` from Kitchen main 0f1c3886.

- **`dwg mcp` and `dwg mockup open` share one session (08.12.2026).** The live state now lives only in `createLive()`
  (`mockup/lib/open.mjs`, no HTTP, `request()` answers the `/__dwg/` API) and `serveLive()` (HTTP, session file).
  `mockup open` is built from the two; `dwg mcp` uses them too instead of its own state, view server and sync.
  - The browser view of `dwg mcp` is now the page of `mockup open` (`mockup-kitchen.html?dwg=…&token=…`, with
    MockupKitchen's `dwg-bridge.js`). Inline in the chat the bundle keeps `dwg-bridge.js`; `mcp/ui/adapter.js` gives
    it a stand-in address and passes its requests (`state`, `draft`, `return`) through the app-only tool `kitchen_sync`.
    One client protocol for browser and chat, the button is „Zurück an dwg“ in both, and it writes at once.
  - Every MCP session writes the session file, so `dwg mockup pull|push --port <n>` work on a page opened with
    `kitchen_open` (the port is in its answer). New tool `kitchen_attach(port?, spec?)`: the agent works on a page
    opened with `dwg mockup open` (get state, apply, wait, hand over through the session).
  - `kitchen_handover` reports what the click wrote, or writes the current state itself without a click.
  - API additions, backwards compatible: `returns` and `connected` in `GET state`, `origin` and `returns` in
    `GET app-spec`, `GET state?since=<rev>&returns=<n>`. `kitchenSource({ fallbackLive })`: a Kitchen clone found on
    its own that is older than 0.15.1 leads to the live page with a hint. The page of `mockup open` cannot be framed.
  - Removed: `mcp/lib/view-server.mjs`, the session logic of `mcp/lib/session.mjs` (now `LocalKitchen` and
    `RemoteKitchen` over the shared session), the sync loop of the adapter, the Kitchen reader of `bundle.mjs`.
  - Tests: `mcp/test/mcp.mjs` 74 checks, new mixed cases (MCP open, then `mockup pull` and `push` on the command line,
    `kitchen_get_state` sees it; `mockup open`, then `kitchen_attach`, apply, wait, hand over); `open-browser.mjs`
    unchanged and green. Both need a Kitchen clone from 0.15.1 (`DWG_KITCHEN`), else they skip.

- **`dwg mcp`: MockupKitchen inside Claude and other agents (08.12.2026).** New command `dwg mcp [--kitchen <clone> |
  --live]`, an MCP server over stdio without any package (`mcp/`). Setup is one line:
  `claude mcp add dwg -- node <path>/dwg.mjs mcp` (or the `mcpServers` snippet for Claude Desktop, VS Code and others).
  Tools `kitchen_open`, `kitchen_get_state`, `kitchen_apply` (JSON Patch, merge patch or whole spec, live in the open
  page), `kitchen_wait` (returns when the human clicks hand over), `kitchen_handover` (`mockup import --base`, writes
  the spec, returns the path and the first lint findings), `dwg_check`, `dwg_build_app`, `dwg_build_pbip`; names in
  English, descriptions in German and English. `dwg mcp config` prints the setup line and snippets with real paths.
  - Unsaved edits are kept: `kitchen_open` over them needs `replace=true`, the last draft is saved in the temp folder
    (`dwg-mcp-entwurf`) and `resume=true` continues it. Relative paths fall back from the client's folder to dwg-cli.
    `ping`, `kitchen_sync` and `kitchen_wait` run beside the queue of model tools; unknown methods answer -32601.
    `DWG_MCP_VIEW`, `DWG_MCP_PORT`, `DWG_MCP_NO_BROWSER` steer the view.
  - `kitchen_get_state` without `page` gives one line per page (47 pages under 12 kB instead of 60 kB of JSON). After
    the hand over click the page says „the agent takes it from here“ when a `kitchen_wait` is running.
  - The view is MockupKitchen as one self-contained HTML file (`mcp/lib/bundle.mjs`: scripts, styles and fonts inlined
    from the Kitchen clone or the live page, without `dwg-bridge.js` and the website parts) plus `mcp/ui/adapter.js`.
    MCP Apps hosts (Claude Desktop chat, VS Code) show it inline as `ui://dwg/kitchen.html`
    (`text/html;profile=mcp-app`); the adapter speaks the MCP Apps postMessage protocol (`ui/initialize`,
    `tools/call` of the app-only tool `kitchen_sync`, `ui/message` on hand over, `ui/request-display-mode`).
    Clients without MCP Apps (Claude Code) get a URL on 127.0.0.1 (`mcp/lib/view-server.mjs`: token in the URL
    fragment and as header, host and origin checks, JSON only, strict CSP, nothing else served).
  - Sync: the page sends its draft (export spec and work file) about every 1.5 s when changed; the agent's changes carry
    a revision the page picks up; a draft based on an older revision is not taken. Start page, setup wizard and tour stay
    closed also with MockupKitchen before 0.15.1. Results carry `structuredContent` only for MCP Apps clients (Claude
    Code would show the JSON instead of the text), else the data is in `_meta["dwg/data"]`.
  - Reuses `tagState`, `identityMap`, `applyIdentity`, `fitToSchema` and `openBrowser` from `mockup open`.
  - Test `mcp/test/mcp.mjs` (in `npm test`): MCP client over stdio with the showcase spec (open, get_state, apply,
    page draft, handover with `--base`, second round with `kitchen_wait`, protected target, unsaved refuse, rescue and
    resume, view server security) and Playwright: the view in a sandboxed
    iframe with a mini host, and as URL (live apply, edit in the page, hand over button, reload, no outside requests).

- **`dwg mockup open`: round trip with MockupKitchen without files by hand (08.12.2026).** New command
  `dwg mockup open --spec <app-spec.json> [--out …] [--model …] [--kitchen <clone> | --live] [--port] [--no-browser]
  [--stay] [--keep]` (`mockup/lib/open.mjs`). It exports the spec as MockupKitchen draft, starts a small server on
  127.0.0.1 only (random port, random token as header `X-DWG-Token`, host check against DNS rebinding, foreign origins
  rejected, only `mockup-kitchen.html`, the legal pages and `assets/` without dot files), and opens
  `mockup-kitchen.html?dwg=<url>&token=…`. MockupKitchen 0.15.1 (`dwg-bridge.js`) loads the draft and shows
  „Zurück an dwg“ / „Back to dwg“, which posts the export spec and the work file. dwg runs `mockup import --base`
  with the spec as it was when opened and writes the result (the spec itself without `--out`; next to it as
  `.aus-mockup.json` if the file changed meanwhile), prints hints and `dwg lint`, and exits (`--stay`: keeps running).
  Ctrl+C exits with 130 and leaves the spec untouched. Without a Kitchen clone the live page is served through the same
  server (read only, same origin, so no local network prompt).
  - Live in both directions, so an agent works next to the human on the same open page: `dwg mockup pull` gives the
    current state of the page as app spec at any time, `dwg mockup push --in <spec> [--if-rev <n>]` puts an app spec
    into the open page, which applies it at once (`mockup/lib/session.mjs`). The page sends each change as draft and
    polls `GET state?since=<rev>` every 1.5 s while visible. API under `/__dwg/`: `GET state[?since]`, `POST state`,
    `GET app-spec`, `POST draft`, `POST return`; `onReady` handle with `getState`, `setState`, `getAppSpec` for Node.
    Session file `%TEMP%/dwg-mockup-sessions/<port>.json` (mode 600, removed at the end). `--no-browser` for the
    browser inside an agent.
  - Moved tiles keep their identity: MockupKitchen ties a tile to its leaf, so dragging a tile onto another swapped
    ids, format pane and filters. dwg now tags every sketch with `dwgId` and renames the leaf ids in the returned export
    before the import (`identityMap`, `applyIdentity`). A copied tile counts as new, the original keeps its id.
  - Fields a newer MockupKitchen writes that the vendored skill schema does not know yet (MockupKitchen 0.15:
    `visuals[].typography.auto`) are dropped with a hint instead of failing the import (`fitToSchema`). Once
    `mockup build` brings the new schema, nothing is dropped.
  - Test `mockup/test/open-browser.mjs` (in `npm test`, skipped without a Kitchen clone with `dwg-bridge.js`): server
    security, open, drag a tile onto another, reload, foreign address, „Back to dwg“, spec checked against the original,
    Ctrl+C.
- **Zone colors from MockupKitchen surface styles (`design`, 08.12.2026).** `dwg mockup build` took the schema,
  converter and contract fixtures from Kitchen main d2cfa39 (MockupKitchen with surfaces, UHD, automatic type); the
  golden hashes in `mockup/test/unit.mjs` follow the new fixtures. New optional `design` block in the app spec, checked
  by `dwg check` (`app/lib/design.mjs`): `surface`, `headerRule` (line, shadow, none), `tileStyle`, `cornerRadius` (base
  px), `typography.mode` and the colors MockupKitchen stores (`pageBackground`, `tileBackground`, `headerBackground`,
  `headerInk`, `panel`, `panelInk`, `rule`, `tileBorder`, `navBackground`, `navInk`, `footerBackground`, `footerInk`).
  Derived tones (slicer boxes, tab bar labels, header subtitle) use the formulas of MockupKitchen `surfaceOf`.
  - **Fabric App:** top bar and page menu take the nav colors, the header band its color with an edge line or shadow,
    the filter area, footer, tab bar edge, tiles (border, shadow or flat, radius) and page background follow the style;
    on the phone the header, tab bar and burger. Light mode only. Without `design` every style is the same as before.
  - **PBIP:** shape bands behind the tiles for header, filter area and footer, 1-px edges, a drop shadow on the header
    band, text, slicer, tile container and page background colors as in the app. `pbir validate --all` passes.
  - **`mockup export` / `mockup import`:** `design.surface`, `design.headerRule`, `colors.panelInk`, `footerInk`,
    `navBackground`, `navInk` and `typography.mode` go both ways; the export also writes the automatic type sizes and
    `visuals[].typography` with `auto: true` like MockupKitchen (recomputed there from the tile size, so the import
    does not store them; a manual factor per tile is a hint). With `--base` an unchanged style keeps the spec's own
    `design`, a changed one is taken over. Round trips stay exact (20 specs with `--base`, styled specs also without).
  - **Tests:** `app/test/design.mjs` (browser, 17 checks: shell without design, „Ruhig grau“, „Dunkler Kopf“,
    phone), new cases in `mockup/test/export.mjs`, `app/test/unit.mjs`, `pbip/test/unit.mjs`; `export-browser.mjs`
    compares design, zone colors and tile type with MockupKitchen main.

- **`dwg mockup export`: a spec back into MockupKitchen, and `mockup import --base` (08.12.2026).** New command
  `dwg mockup export --in <app-spec.json> --out <name.mockup.json | mockup-spec.json | name.zip> [--model …]`, the
  reverse of `mockup import` (`mockup/lib/export.mjs`). `.mockup.json` is the MockupKitchen 0.14 work file (`MK.state`
  version 2, File › Open). `mockup-spec.json` is the export spec (specVersion 4, hash like MockupKitchen; MockupKitchen
  itself does not open an export spec, `mockup import` reads it). `.zip` holds both, like „Alles als ZIP herunterladen“.
  Tile positions become fractions in the pitch space of the dwg grid (denominators 1, 12, 24, 48, 96, else the pitch)
  and a MockupKitchen grid layout with integer weights. MockupKitchen returns the fractions as `visuals[].cell`, so
  the import places tiles on the same pixels.

  Mapping:

  | dwg | MockupKitchen |
  |---|---|
  | pages, `description`, `tab: false` | pages, question, role detail |
  | `viewGroup`, `viewLabel` | views (`viewOf`) |
  | `pixelFree` | `pixelFree` |
  | ChartKitchen `chart.orientation` and bound roles | kind, the reverse of the converter's CK_ROLE |
  | P&L template or period | pnlmega |
  | P&L T05A/B | pnlbs |
  | P&L view tree or sankey | pnltree, pnlsankey |
  | references (plan, previousYear, forecast) | by field name, else by the tile scenario |
  | `alternatives` | visual switch |
  | slicers | filter zone left, burger on the phone, list or dropdown, default and alias |
  | `navigation`, `resolution` | header navigation, tab bar, burger; landscape, or phone 1080 × 1920 @ 400 |
  | `savedFilters`, `chipRow` | chip views |
  | `footer` | footer text |
  | `name` | header title |
  | dwg shell colours and `pages[].background` | `design` |

  `--base <app-spec.json>` on `mockup import` brings back what MockupKitchen cannot hold. For each tile whose kind,
  roles and options are unchanged in MockupKitchen, it keeps the base tile. If the fractions are unchanged, it keeps
  the base rect. Changed tiles come from MockupKitchen, and the format pane and display names of fields that are
  still bound stay. Pages keep `group`, `template`, `filters`, `notation` and their own size. The spec keeps
  `footer`, `visualHeaders`, `notation`, `specVersion` and `crossFilter`. Overlapped tiles return.

  Known losses without `--base`:
  - `objects`, `sortBy`, `displayNames`, tile and page filters, `formats`, `measure`, `options`
  - page `group`, `template`, `background`, `notation`, `visualHeaders`
  - P&L account roles (`account`, `accountName`, `sortOrder`, `formulaDef`, `signConvention`, `displayInvert`, `varianceInvert`, `comment`, `fcFy`, `plFy`)
  - card `category`, stacked-column `forecast`, scatter `previousYear` and `xPrevious`
  - `crossFilter: false`
  - different page sizes (MockupKitchen has one canvas size)
  - tile ids that repeat across pages (prefix `p<page>_`)
  - overlapping tiles
  - tiles outside the content area (pushed in)

  Every loss is a hint. The design zone tones from the MockupKitchen surface styles (`design.surface`, `headerRule`,
  `colors.panelInk`, `footerInk`, `navBackground`, `navInk`) are not written yet. They wait for the Kitchen merge and
  `dwg mockup build`, because the vendored schema rejects them today.

  Tests:
  - `mockup/test/export.mjs`: 17 specs, namely `specs/*.json`, `rahmen-spec` and the app specs of the contract and 0.13.2 goldens. With `--base` they come back unchanged. Without it, structure, position and bindings stay apart from the reported losses. Also changes coming through, ZIP, overlap and phone.
  - `mockup/test/export-browser.mjs`: Playwright against the Kitchen repo, 8 specs. The work file opens with no console errors and the same page and tile counts. `MK_EXPORT.buildSpec()` matches the dwg export in pages, ids, kinds, roles, fractions, options, zones, shell, design and canvas. That export, imported with `--base`, gives the original spec. Skipped without `DWG_KITCHEN`.

- **App: filter state on the phone and an empty state for readers (UX review 03.12.2026, DA-1, DA-2).** Phone format:
  the burger button counts the slicers that differ from their default (badge, accessible name „Filter, 1 aktiv“ /
  „Filters, 1 active“), and the chip row shows the active slicers as chips with ×, like the filter bar in landscape
  (only where the page has a chip row, i.e. with saved filters). A tile whose query returns no rows no longer renders
  the visual (its landing page speaks to report authors) but says „Keine Daten für die aktuelle Auswahl“ / „No data
  for the current selection“ with a „Filter zurücksetzen“ / „Reset filters“ button (slicers to their defaults, cross
  filter cleared). The wording is shared with ChartKitchen and P&L (confirmed 03.12.2026). Tests in
  `app/test/phone.mjs` and `app/test/shell.mjs` (test data: Poland only in 2025).

- **`dwg check` green means both generators run (UX review 03.12.2026, DW-1 to DW-4).** With `--model`, `check` now
  runs the same value check as `app page` and `pbip pages` (`checkValues` in `app/lib/app.mjs`, `pbip pages` uses it
  too instead of its own copy): values in page and tile filters, slicer defaults and saved filters that do not match
  the column type (`"2026"` on int64, `7` on text) are errors with the new code `VALUE_TYPE`; before, `check` ended with
  exit 0 and `pbip pages` stopped. Fields of `alternatives` and `savedFilters` are checked against the model too. A
  free DAX expression as a measure is a hint `DAX_MEASURE` („nur App, `pbip pages` lehnt ab“), not an error.
  `pbip pages` builds all pages in memory before it writes: an aborted run leaves the report unchanged (before, the
  page folder was deleted first, `pages.json` kept the old id and the next run made `validate` fail). Every page from
  dwg carries the annotation `dwg.spec` (name of the spec) in `page.json`; at the end `pbip pages` names the pages in
  the report that are not in the spec („Nicht in der Spec: …“), and the new `--prune` removes those with the mark of
  the same spec. Pages built by hand, pages from older runs without mark and pages of another spec are only reported,
  never deleted. `check --notation --strict` on a spec without notation now ends with
  exit 1 (nothing was checked), the hint names the next step (`"specVersion": 2`); without `--strict` still exit 0.
  Skill: new section „Notation und Skala“ with one command per step, slicers before `tile add` and the recipe for a
  slicer added later, `app-spec.md` lists `specVersion`, `notation`, `formats`, `scale`, `scaleGroup` and the roles
  `bubbleShare`, `bubbleSizePrevious`, `scaleMax`, `scaleVarMax`. Tests: `app/test/unit.mjs` (value types, DAX hint),
  `pbip/test/unit.mjs` (abort, stale pages and `--prune`), `rules/test/engine.mjs` (`--notation --strict`).

- **specVersion 4 (MockupKitchen 1.0, contract, 01.12.2026).** `dwg mockup build` takes the skill converter (reads 1 to
  4, hash with views and visual switch from v4) from the Kitchen 0.14.0 release stand (`claude/mk10-3b-doku` 14f9e90,
  contains wave 2a; the old converter rejects v4) and, new, the five golden specs of the contract
  (`tests/mockup/contract.fixtures` → `mockup/test/contract/`, hashes in the manifest, so `--check` and the CI compare
  them too). `dwg mockup import` checks `meta.specVersion` itself before the converter runs: 3 and 4 are read, 1 and 2
  with a hint, 5 and up or a missing version stop with a clear message. `x-*` fields are ignored. 5 new tests: agreed
  `specHash` per golden spec (export and vendored Python agree), import and `dwg lint` 0/0/0 for each, app phone pixel
  equal, version check. CI: Kitchen ref configurable with the repository variable `KITCHEN_REF` (default `main`).
  Docs and skill now say specVersion 3 and 4 instead of „up to 0.9“.

- **MockupKitchen 0.10 to 0.13.2 (01.12.2026).** `dwg mockup build` takes gridcheck.js and the skill converter from
  Kitchen main e9e810f (0.13.2; the manifest names `origin/main` for a detached checkout). The converter now gets the
  mockup spec as exported: the copy with `footer`/`off` for `tabs`/`burger` is gone, since the skill handles tabs,
  burger, saved filters and phone itself since Kitchen 0.13.0; alternatives of a visual switch are still added as extra
  tiles because the converter builds the shown one only. `dwg mockup import` reads: chip row off
  (`app.shell.chipRow: false`, `zones.chips.on: false`) as the new spec field `chipRow: false` (no chip row reserved,
  phone tiles now pixel equal to the mockup instead of 82 px lower and 16 to 42 px shorter; saved filters stay in the
  burger, in landscape at the top of the filter panel or next to the page title); `switchIndex` as the new tile field
  `switchIndex` (switch order as in the mockup, shown variant selected on load; if dwg cannot build the shown variant
  the tile starts with the first buildable one, with a hint); `pages[].pixelFree` and `visuals[].pixelFree` as
  `pixelFree` on page and tile (position from `cell`, from `rect` when there is no cell, no rounding to 1/24) and
  `dwg lint` skips the grid checks there like MockupKitchen (overlap and content area still apply); `meta.skill`
  (hint only for an unknown value or `mockup-to-powerbi` with target app); warnings `SAVED_FILTER_*` and `BOOKMARKS_*`
  are not repeated, dwg says itself what it drops. `--in` also takes the MockupKitchen export ZIP
  (`<Name>-fabric-app-export.zip`, stored or deflate). Converter hints about features newer than ChartKitchen 1.47 are
  dropped (dwg ships 1.61). New real exports from MockupKitchen 0.13.2 under `mockup/test/mk0132/` (app landscape with
  burger with and without chip row, phone with and without chip row, free page and tile, export ZIP; generator
  `erzeugen.mjs`), 9 new tests in `mockup/test/unit.mjs`, browser test `app/test/mockup-0132.mjs` in `npm test`
  (phone tiles pixel equal on all pages, chip row, burger, switch order).
- **CI.** New job „MockupKitchen-Bausteine aktuell“: checks out Kitchen main (sparse) and runs `mockup build --check`
  against it, so a newer Kitchen stand never goes unnoticed. `app/test/scale-e2e.mjs` was red on Linux since 29.11.:
  after a click selection the P&L tile `guv-12h` (not frozen, label space in its domain) ended 0.4 % below the target
  scale with the Linux fonts, under 1 px over its short axis; the test took the smallest measured scale as reference
  and so put 1.4 px on the long ChartKitchen axis of `kanaele`. After a selection the test now checks against the
  coordinator's target scale like DwgPage does (`data-dwg-scale-state` carries `s:`).
- **`dwg mockup import`: language, variance colours, slicer labels (01.12.2026, MockupKitchen 0.12.1).** Three gaps
  from a rehearsal with an English mockup. Language: the import reads `meta.lang`; an English mockup gives `lang:
  "en"` in the spec (shell and visuals in English, numbers en-US) and the skill converter runs with `--lang en`
  instead of a fixed `--lang de`. German stays the default and is not written. Colours: the converter writes
  `colors.goodColor`/`badColor` from `design.varianceColors` as hex text, and the import passed them on. The app hands
  objects to the visual unchanged, ChartKitchen expects a fill (`{ solid: { color } }`) and drew every variance black.
  The import now leaves both out. It does not convert to the fill form, because `dwg pbip pages` turns hex text into a
  fill itself and would write the object as the literal `'[object Object]'`; and the MockupKitchen default (palette
  teal, #1E8F9E/#D64541) is the default of the visual, so nothing is lost. Another palette is left out too and named in
  one hint. Slicer labels: the export has no label per slicer; the import looked for `alias` on the slicer entry, where
  MockupKitchen never writes it. It now takes the alias from the field profile (`fields[].alias`, „Called by the
  business“), otherwise the column name from the model. dwg does not translate column names; for an English mockup
  the slicers without an alias are listed in one hint (set an alias in MockupKitchen or `slicers[].label` in the spec).
  New: `langOf`, `skillArgs` in `mockup/lib/import.mjs`, fixture `mockup/test/beispiel/mockup-spec-en.json` (two
  pages, C04, C03, T03A, trimmed export), three tests in `mockup/test/unit.mjs`. Browser test with the data set
  `budapest`: variances red and teal again, shell in English. Still open in the app: hex colours in `objects` reach the
  visual as text (rendered: black); a notation writes its house colours the same way (read from the code, not rendered).
- **Both lint findings fixed (29.11.2026, rebased on the accent #A84A22 from main).** Text in active states sits on
  the tinted `accentSoft`, which `dwg lint` never checked: #A84A22 there over the page background #EDECE7 is only
  4.24:1. `palette()` in `DwgShell.tsx` gets `accentStrong` (light #A14720, hue of #A84A22, darker; white on it
  6.11:1, as text on `accentSoft` over tile, panel and page at least 4.52:1; dark mode keeps #D9774B, 4.52:1). Filled
  accent areas with white text (the „Filter“ button) and text in active states (current page in menu and burger,
  selected slicer values and options, tabs, view and visual switch, saved filter chips, resolution switch) use it; the
  accent stays for lines, borders, markers and free text. `dwg lint` now checks `onAccent` on `accentStrong` and
  `accentStrong` on `accentSoft` (composited over surface, panel and page). Showcase card row: 2/12 gave 1566 × 134
  px, 1 px under the minimum height 135 at Full HD; all 47 pages now use 5/24 (cards 1566 × 172, main tile from 5/24,
  1566 × 704). `ZlatyLev Showcase.Report` regenerated with `dwg pbip pages`. `dwg lint --spec specs/showcase.json`:
  no findings.
- **Phone format, tab bar, burger, saved filters, views and visual switch (29.11.2026, MockupKitchen 0.7 to 0.9).**
  `dwg mockup import` reads `canvas.base`/`form: "phone"` and `app.shell.resolution: "phone"` (spec `resolution:
  "phone"`, pages 1080 × 1920, rects kept as in the mockup), `app.shell` (navigation, filter panel, saved filters,
  cross filter), `zones.chips.views`, `zones.footer.navPosition: "tabs"`, `meta.target`, views (`viewGroup`) and
  `visuals[].alternatives`; `customVisualProps` and `chartKitchenProps` come through the skill converter. The converter
  gets a copy without `tabs`/`burger` (its schema does not know them yet) and with the alternatives as extra tiles.
  New spec fields: `resolution: "phone"`, `navigation` (`menu`, `tabs`), `savedFilters`, `crossFilter`,
  `pages[].viewGroup`/`viewLabel`/`tab`, `tiles[].alternatives`/`switchLabel`. The grid uses `pixelgrid.zones(…, { base:
  400 })` for phone pages (factor 2.7: header and tab bar 151, margin 52, gutter 32, pitch 84); saved filters add a
  chip row of 30 base px below the header, tabs make the landscape footer 56 base px. `DwgShell` gets a phone mode
  (page scaled to the device width, at most 540 px, vertical scroll, header with burger, page title and view switch,
  chip row, tab bar, burger panel with all pages, saved filters and slicers), saved filter chips and tabs in
  landscape too, a view switch in the page header and a visual switch per tile (`DwgPage`). Phone fonts:
  ChartKitchen `labels.fontScale` × 2.7 (max 300), P&L `fontPreset` uhd with zoom 160 (capped at 2.2 by the visual) and
  no `layout.maximize`. `dwg lint` checks minimum tile sizes with the page factor (warning below 432 × 243 on phone).
  `dwg pbip pages` builds phone pages without slicers and says what only the app has. `pixelgrid.js` from the Kitchen
  branch `claude/pixelgrid-base` (option `base`). New: `mockup/test/beispiel/mockup-spec-handy.json` (MockupKitchen
  0.9.0, generator `handy-erzeugen.mjs`), `app/test/phone.mjs` in `npm test`, installer option `--skill-repo`.
- **Shared scale per unit in Power BI (notation package 2.5b, 29.11.2026).** `dwg scale snapshot --spec <file>
  [--report <X.Report>]` renders the tiles of every scale group in the parity harness the way Power BI hands them to
  the visual (throwaway report from the spec, container viewport, start context from slicer defaults, page and tile
  filters), measures them (K3) and runs the solver loop up to four measurements, injecting through the new roles
  `scaleMax`/`scaleVarMax` (K1) like Power BI. It writes `<spec>.scale.json` with a factor per tile on the group's
  reference value R (largest single value of the value roles in the group's queries) and the remaining findings (case
  5/6). `dwg pbip pages` picks the file up next to a notation spec (`--scale`, `--no-scale`), writes one report measure
  per tile and role to `definition/reportExtensions.json` (`IF ( NOT ISBLANK ( <first value measure> ), f * R )`, R via
  `ALLSELECTED` over all category and sort columns of the group, so the scale follows slicers) and binds it with
  `Schema: "extension"`; `fixedMin` stays a static object. Stale snapshots (tile fingerprint changed) are not bound.
  `dwg validate` checks report measures against the vendored reportExtension 1.0.0 schema and the model. The parity
  harness is shared (`pbip/lib/jobs.mjs`, `pbip/lib/harness.mjs`), recomputes scale report measures and checks equal px
  per unit (finding 5). Example spec: "Negative Werte" equal after two measurements, the other groups equal on the
  base axis but with case 6 from the visuals. The solver no longer injects `fixedVarMax` into a P&L tile whose variance
  is magnified (path `reduced`): its phantom labels shrank the whole group to a third. Path and lens are compared per
  visual. Not yet checked in Power BI Desktop. Tests: `pbip/test/scale.mjs`, `pbip/test/scale-run.mjs`.
- **Page-wide scale in the app (notation package 2.5a, 29.11.2026).** Tiles of a scale group (`tiles[].scale` from
  `applyNotation`, only for notation specs) share one scale per unit at runtime: `app/templates/dwg-scale.ts`
  (`ScaleCoordinator`) collects the scale marks (K3) after each render, measurement 1 is hidden (at most 1.5 s), then
  `solveGroup` injects `fixedMax`/`fixedVarMax`/`fixedMin` and follows up to four measurements. Solutions are kept per
  slicer context; a click selection freezes the scale and measures again if a tile drifts. ChartKitchen pads its domain
  by 2 % per side, so the solver now works on unpadded values (`unpadded`). Problems that remain (lens jump, narrow
  variance panel) are reported per tile (`data-dwg-scale-state`, console). Tests: `app/test/scale-coord.mjs`,
  `app/test/scale-e2e.mjs` (example spec `specs/notation.json`, real visuals). After the review: a remembered solution
  whose check fails is dropped and measured again, a changed display drops all remembered solutions of the group, the
  follow-up has a deadline, every new click selection gets its own remeasurements (then a finding), padding follows
  `data-kind`, the P&L waterfall view counts as base, the report measure DAX checks the relationship path and uses
  only the top level of drill roles; the browser tests pin the expected findings per page.
- **Showcase on ChartKitchen 1.60 and P&L 1.10 (29.11.2026).** The main tiles carry the new template switches from the
  catalog (C02, C13, C14 to C16 `highlightTarget`, C18, C23, C24, C25; every P&L template `reportMonth`, the forecast
  templates `minuend`; 11A `treeFill`). C14 highlights "Praha Premium 13°" with an ellipse around the variance, 11A
  rings `ROI@2026`. `showcase-spec.mjs` checks highlight addresses (`row@period[@scenario]`, ChartKitchen categories)
  and that P&L tiles in millions or thousands keep their own decimals. Report regenerated.
- **Visuals: ChartKitchen 1.61.0.0 (from 1.60.0.0) and P&L 1.11.0.0 (from 1.10.0.0), release candidates
  (29.11.2026).** Adapter, `.pbiviz` and example reports from a local Kitchen integration of PR #95 (1c03abf with the title fix B1, SHA-256
  d12b543b…de6e) and the P&L RC (PR #96, da0210f, package unchanged, SHA-256 f047f583…eae2). Template catalog: C03 and C04 write
  `scale.capOutliers = pins`, C05, C06, C12 and C17 `chart.multiplesSameScale`; P&L templates unchanged. With the
  showcase spec of 1.60 every visual renders pixel-identical (47 pages, app harness and Power BI harness). Showcase
  spec, where the reference sheets ask for it: C02 sorted by total with `ibcsTitle.sortInTitle` (02A, 02B, 02D;
  02C and 02E sort by the first series, where `sortInTitle` writes nothing), C25 `sortInTitle` (02F), the 1.61
  template values in C03 to C17, T01C and T02F `columns.topN = 3` with `topNLabel` "Other ({0})" (largest customers
  per channel plus a rest row, like the "Other" rows of T01C and T02F; only the channel Handel has more than three).
  After the template check: T03B `numbers.marginRel` like T03A (the sheet shows the relative margin change), 11A
  without `style.fontZoom` 130 (the tree was cut at the bottom in the Power BI harness, `treeFill` never shrinks
  below factor 1). Report regenerated with `dwg pbip pages`.
- **Visuals: ChartKitchen 1.60.0.0 (from 1.58.0.0, includes 1.59) and P&L 1.10.0.0 (from 1.8.4.0, includes 1.9) (29.11.2026).**
  Adapter, `.pbiviz` and example reports from Kitchen 9a6248f. New in the visuals: ellipse around single numbers
  (`chart.highlightTarget`, addresses in `chart.highlight` and `columns.highlight` such as `ROI@2026`), reporting month
  in P&L (`columns.reportMonth`), `columns.treeFill`, scale marks `<g data-icd="scale">` (K3), roles
  `scaleMax`/`scaleVarMax` (K1) and `fixedMin` (K2) in both visuals. Follow-ups in dwg: the warning about scaling
  commas (`FORMAT_SCALING_COMMA`, `dwg check` code `FORMAT`) only fires for ChartKitchen before 1.60 (1.60 divides
  itself and takes the decimals from the format; P&L still ignores format strings); the P&L warning without AC no longer
  says "until the reporting month is selectable". `tileAxes` reads `data-panel` (base = `main`, Δ = `abs` in
  ChartKitchen, `delta`/`bridge` in P&L; marks with an axis break do not count); `solveGroup` pins a negative minimum
  from measurement 1 as `fixedMin` instead of reporting case 6 "negative values", `scaleObjects` writes it.
- **`dwg check` speaks findings; rule engine for the notation layer (package 2.2, `docs/notation.md` 3.1).** Every
  message of `dwg check` is a finding like in `dwg lint` (`level`, `code`, `page`, `tile`, `text`, `hint`, plus `patch`,
  `rule`, `waived`): codes `SPEC`, `FIELD`, `TIME_FILTER` and `FONT` (both warnings, so `--strict` fails on
  them as before), same sentences as before. `--json` is now
  `{ pages, tiles, findings, counts: { error, warn, info, waived } }` (was `problems`/`warnings`). New options
  `--notation` (rules from `rules/lib/rules/<CODE>.mjs`, only for specs with `specVersion` 2 or a `notation` block),
  `--report`, `--data`, `--fix` (applies all JSON patches, RFC 6902 in `rules/lib/patch.mjs`, writes the spec, checks
  again), `--only CODE,…`; exceptions in `notation.waive` need a `reason`. Exit codes: 0 no errors (`--strict`: no
  warnings either), 1 findings above the threshold, 2 call or read errors (was 1).
  `--json` also carries `notes`. Unknown options and unknown `--only` codes exit 2. `--fix` runs up to ten rounds and
  writes once, never when the patches create new `SPEC`/`FIELD` errors. Unused exceptions are reported as
  `WAIVE_UNUSED`; crashed rules cannot be waived. A rule may declare `scope: ["report", "app"]`; files starting with
  `_` in the rule folder are helpers.
  Tests: `rules/test/engine.mjs` and the fixture runner `rules/test/run.mjs`, both in `npm test`.
- **Showcase in English, calmer page background (27.11.2026).** `specs/showcase.json` gets `lang: "en"` (controls in
  English, visuals in `en-US`), English page names, navigation groups, descriptions, chart titles, measure display
  names and slicer labels; bound columns get English display names (`displayNames` per field, the model stays German).
  Data values (beers, regions, channels, P&L accounts, month names) stay as in the model. New optional `label` on page
  and tile filters: text of the fixed filter chip in the app and display name of the filter card in Power BI. Look:
  the shell paints a warm light gray page background `#edece7` (was `#f4f4f1`), the filter panel sits on it like the
  slicers in Power BI, tiles stay white with a stronger border `#d9d6cc` and a soft shadow; PBIP writes the same frame
  (`TILE_FRAME` with drop shadow) and the showcase pages and theme use the same background. All apps built with the
  shell get the new look; the example specs (GuV, Budapest, Spike) and the GuV example report use the same background.
  Accent `#a84a22` instead of `#c25a2d` (WCAG AA: 4.8:1 as text on the page background, 5.7:1 for white on accent). The showcase report is regenerated (all pages new, English names). `showcase-e2e.mjs` reads
  the navigation and the sort chip in the language of the spec.

- **English apps, visual locale and live options per tile (27.11.2026, from the Budapest demo).** The spec gets
  `lang` (`de` default, `en`) for all controls of `DwgShell` and `DwgPage` (filter panel and bar, page menu, top bar,
  messages, `aria-label`s; one text table `uiText` in `dwg-page.ts`) and `locale` for the visuals: ChartKitchen and
  P&L render with the host locale `de-DE`, `en-US` (default from `lang`) or the given one; slicer values and chips use it
  too. German stays the default for every other app. Tiles can have `options`: a collapsible panel next to the visual
  with buttons, each choice merges `set` over `objects` without a new query; the start choice is the most specific
  choice whose values are all in `objects`. The adapter now lets a new value from the app win over what the visual
  persisted earlier for the same property (`dropOverridden` in `mount.ts`), and the new handle method `forget(objects)`
  drops persisted values for a clicked choice even when `objects` stay the same (`DwgVisual` prop `forget`). When the
  visual persists a property an option controls, the panel shows the matching choice or none. The P&L toolbar keeps its
  own reader state (`state.uiState`): the panel does not show it, a different choice in the panel wins over it.
  PBIP ignores `lang`, `locale` and `options`. New: `specs/budapest-demo.json`,
  Budapest demo set for Mini-DAX (`app/test/datasets/budapest`), `app/test/budapest.mjs` (control values) and
  `app/test/budapest-e2e.mjs` (browser checks on all three pages with the model's format strings: English texts, no
  German words, en-US control values, options panel, P&L toolbar, filter panel, slicer, cross filter), both in `npm test`. Visual code unchanged (ChartKitchen 1.58.0.0,
  P&L 1.8.4.0); the chunk files got new hashes from the rebuild.
- **Visuals ChartKitchen 1.58.0.0 and P&L 1.8.4.0 (25.11.2026, Kitchen 536970c).** Adapter, template catalog,
  `.pbiviz` (byte-identical with the Kitchen `dist/` packages) and both example reports. New in the catalog: every
  template writes `labels.roundedZero` (ChartKitchen) or `numbers.roundedZero` (P&L) = `plain`, a variance that rounds
  to zero is shown as 0,0 like the reference sheets; the visual default stays `signed` (+0,0). Scatter templates (C09,
  C10, C18, C23, C24) switch off `scatterScenarioTag` (no „(AC)“ at the Y axis) and `scatterTypeTitle`; C01, C02, C05,
  C07 and C25 switch off `panelTypeTitles`. The showcase spec sets `roundedZero: "plain"` itself in every tile of both
  visuals (context cards and 11A included) and the new template switches on its main tiles; `showcase-spec.mjs` checks
  both. The showcase report is regenerated from the spec. `dwg doctor` reports 1.58.0.0 / 1.8.4.0 as published.

- **App number formats from the model (24.11.2026).** `dwg app page --model` writes the format string of each bound
  measure from the TMDL into the page spec (`formats`, key `[role]`), as Power BI passes it to the visual as
  `source.format`. Before, the app formatted without a format and showed 8978 where Power BI shows 8.978 (showcase C14).
  A tile's own `formats` entry wins, under `[role]` or under the measure in any spelling (`'T'[M]`, `T[M]`, `[M]`); an
  entry under the measure is also written under the role key, which is the key the visual finds. TMDL format strings
  are unquoted only when the whole value is a quoted TMDL string (`""` becomes `"`). Limit: dynamic format strings
  (`formatStringDefinition`) are not evaluated in the app, the values show without a format; `app page --model` prints
  a hint per measure, the way out is a fixed format in the tile's `formats`. The parity test passes the model formats
  in app mode too and fails on numbers of four or more digits without a thousands separator (Befund 4).
  `showcase-e2e.mjs` takes `--out <dir>`.

- **`visibleFilters` per spec (25.11.2026).** An app can get its pages from several specs with their own connectors
  (e.g. the dwg spike app: demo model and utilisation model). Each `app page` run now replaces only the
  `"source": "dwg"` entries for the pages it writes; entries of other pages and own entries stay. Before, the second
  run removed the visible filters of the first.

- **fabscan.json lists the fixed filters as `visibleFilters` (24.11.2026, for fabscan 0.6.2).** fabscan kept reporting
  the fixed spec filters of dwg apps (TREATAS in the `.dax` files, e.g. year and month of the GuV spec,
  `'Kalender'[Ist] = true`) as QRY-HARDCODED warnings, although the app shows them as chips. `dwg app page` now writes
  every fixed filter from `pages[].filters` and `tiles[].filters` into `<app>/fabscan.json`, one entry per filter and
  page: `{ "column", "values", "file": "packages/frontend/src/dwg/pages/<page>.dax", "source": "dwg" }`, exactly as the
  `.dax` file holds it (page and tile filter on the same column are two TREATAS, so two entries). Date values become
  `DATE(…)` in the query, so their entry has no `values`. Slicers are not listed (they are not in the `.dax` files).
  This also happens without `--model`; without fixed filters and without `--model` no new file appears. Entries with
  `"source": "dwg"` are replaced on every run, own entries (objects or DAX text) stay; the key disappears when nothing
  is left. fabscan 0.6.2 (Kitchen PR #74) reads `<app>/fabscan.json` per app and turns matching findings into ℹ.

- **App shell: collapsible filter panel, whole page in the window (23.11.2026).** `DwgShell` gets a collapse button
  in the filter panel (and the key F): the panel disappears and the tiles use the full width (pixel grid without the
  filter zone, `stagePage(..., { collapsed })`). Below the page header a filter bar then shows the active slicers as
  chips („Jahr: 2026“) with × to clear one (selection „Alle“), the fixed filters of the spec without ×, „Filter“ to
  reopen the panel and „Zurücksetzen“. The state is kept per browser (`localStorage` `dwg-filter-panel`), toggling
  sends no query; ARIA `aria-expanded`/`aria-controls`, focus moves to the counterpart button, × has an `aria-label`.
  In `fullhd`/`hd` the stage fits the window height below the top bar (`fitHeight`: at most the page height, at least
  60 %); the main tile (largest area) absorbs the difference alone (`absorbHeight`), so KPI cards keep their height and
  the whole page is visible without scrolling (1920 × 1080 and 1366 × 768). Layouts where a tile only partly overlaps
  the main tile's band fall back to an even squeeze on the grid. P&L tiles run with `layout.maximize` in the app (`fitToTile`, PBIP
  unchanged); if a P&L still needs more room (it scrolls, e.g. the ROI tree 11A), the tile reports its height and the
  stage grows by that amount and scales down a little to stay in the window (at most three steps per page, up to 4 px
  overflow count as rounding of the fill). Navigation moves into one top bar row (58 px instead of up to four rows): a ☰ button opens a page
  menu as a popup with all pages grouped in columns, a search field (code, name, group) and the current page marked;
  selecting, Esc and a click outside close it. Next to it the current page (group, code, name, position such as
  „12/47“) and ‹ › for the previous and next page. New helpers `slicerChips`,
  `templateCount`, `stageChrome`. Tests: shell 74 checks (was 46), Vitest for the new helpers, `showcase-e2e.mjs`
  checks fit, P&L overflow and clipped ChartKitchen labels per page and takes `--panel closed` and `--dark`. The showcase subtitle counts the
  templates from the spec (47) instead of the hard-coded 30.
- **Showcase review fixes (23.11.2026).** C24 gets small multiples per country (sheet 10G): the catalog lists the
  optional role `multiples` for C24, bubble size and share show in thousand hl via `formats`. C20: the liquidity
  measures are semi-additive (flows summed, cash = last month with a value, also across years); Mini-DAX understands
  `KEEPFILTERS`, `<>` and `LASTNONBLANK` inside `CALCULATE`, the liquidity fixture holds 2025 and 2026. 11A: larger
  tree (`layout.maximize`, `fontZoom`), invested capital includes leases so the capital turnover moves
  (0.86 · 0.96 · 0.84). T01D: levels Sorte and Produkt. C18: plan 2026 redistributed between customers of the same
  channel and region (all sums unchanged). C23 multiples per channel with log axes, C22 and C14 units, texts of
  T02E/T02F. Model rebuilt with te 0.8.1.1, `te validate` clean.
- **Showcase with all 47 templates (ChartKitchen 1.57, P&L 1.8.3).** `specs/showcase.json` has 17 new pages, one per
  new template: C07, C14 to C25, T01C, T01D, T02D and the ROI tree 11A, sorted into the navigation groups (new group
  „ChartKitchen · Rangfolgen“ for C14 to C16). Existing page ids and hash links stay. Every tile takes the template
  switches from the catalog (`template` = `templateApplied`, dotted presets under `objects.scale` for C18, C23 and C24),
  required roles are bound. New data from the model extension: C18 binds `Umsatz ΔPL %` and `Umsatz ΔPY %`, C20 the
  `Liquiditaet` tables (row type tokens stock/inflow/outflow), C24 the `Markt` tables (bubble share = own sales), 11A
  the `Rendite` tables with years as period and no slicer. T01D shows the full year without a period: with a period the
  month block would be August, where forecast equals actual. The 19 existing P&L template pages now carry the 1.8
  switches `structureTotal` and `keepBlockOrder` as in the catalog. The example report `ZlatyLev Showcase.Report` has
  all 47 pages in the order of the spec (validated against the PBIR schemas).
- **Tests for 47 pages.** `showcase-spec.mjs` knows the 1.57 presets (incl. `CK_SCALE`), the 1.8 switches, the view
  preset 11A (no `columns.template`, view in `state.uiState`) and checks that groups stand together.
  `templates/test/unit.mjs` finds the showcase tile by `page.template` (11A has no template object); `rowType` in
  ChartKitchen, `bubbleShare` and the C18 variance measures count as user input there. `showcase-e2e.mjs` also matches
  11A and measures the Δ scale correctly for the C19 year column (forecast part on top of AC) and the horizontal C17
  bridge (PY bar thinner than AC). The parity test checks a P&L tile in tree view (11A) by its cards (one per
  account) instead of L1 group rows, which the tree does not have.
- **Template catalog ready for P&L 1.8 and ChartKitchen 1.57.** `visuals/templates.mjs` now knows the P&L gallery's
  view presets (`VIEW_PRESETS`, P&L 1.8: ROI tree 11A). Such a tile has no mega template: its catalog entry carries
  `view: "tree"`, the card switches in `columns` (no `template`) and the view in `state.uiState`
  (`{"view":"tree","treeV":2}`), with its own roles (levels and AC required; PL, period, row type and formula
  recommended). The P&L hub is bundled with `export *`, so `VIEW_PRESETS` is optional and older P&L versions build as
  before. Probe: the current sources (ChartKitchen 1.53, P&L 1.7) give a byte-identical `templates.json`; P&L 1.8.3
  (Kitchen `main`) with ChartKitchen 1.57 (branch `claude/ck-ibcs-backlog-4`) builds 47 templates (24 + 23), 17 of them
  new. The release itself (`visuals update`) follows once ChartKitchen 1.57 is live.
- **ChartKitchen catalog entries fixed for 1.57 (review).** Preset keys with a dot (`scale.refLine`, `scale.xRefLine`
  in C18 and C24) now go to their own object (`objects.scale`), as the visual splits them; before they landed as unknown
  `chart` properties and the reference lines were missing. Roles that `TEMPLATE_NEEDS` does not name are added from the
  visual's AGENT-GUIDE: C23 `series` (one path per unit), C24 `bubbleSize` and `bubbleShare` required (otherwise no pie
  segments), C18 `series`/`bubbleSize`/`multiples`, C20 `series`, `fcFlag`, `lineMeasure`. 11A requires `rowType` and
  `formulaDef` (without them the tree falls back to a plain hierarchy). `tile add` never picks a ChartKitchen `rowType`
  on its own (the P&L account table's row type is a different contract), it only lists candidates. A gallery tile
  without mega preset and view preset fails with a clear message. New catalog check: no property name with a dot.

Three findings from fabscan 0.6.0 on the four dwg apps (Fabric-Apps-Demo, 19 Nov 2026):

- **Fonts ship with the app (fabscan SEC-CDN, 4 of 4 apps).** The Rayfin app template loads Geist and JetBrains Mono
  from fonts.googleapis.com. `dwg app page` now copies both fonts (woff2, latin + latin-ext, with `OFL-*.txt`) to
  `src/vendor/dwg-fonts/`, removes the links to font services (stylesheet and `preconnect`) from
  `packages/frontend/index.html` and links `/src/vendor/dwg-fonts/dwg-fonts.css` there instead; Vite bundles CSS and
  woff2 into `dist/assets/` (checked with a Vite build). Idempotent, a second run leaves `index.html` alone.
  **`dwg check --app <Rayfin-App>`** (also without `--spec`) reports remaining references to font services in
  `index.html` and under `src/` (Google Fonts, Typekit, Bunny Fonts, Fontsource CDNs and others).
- **Fixed filters are visible (fabscan QRY-HARDCODED, 3 of 4 apps).** `pages[].filters` and `tiles[].filters` used to
  end up silently in every query. The app now shows them as non-clickable chips: in the page header of `DwgShell`
  (right of the title), in the chip row of a plain `DwgPage` (`showFixedFilters`, default on). Ranges of whole numbers
  read „Month: 1 bis 8“; a tile filter names its tile („nur Umsatz“) unless all tiles share it. `dwg check` adds
  **hints** for fixed year, quarter, month, week or date values (by column name, with `--model` also `dateTime`
  columns) with the matching slicer and `default`, and says when the column is a slicer too (both apply, the slicer
  cannot leave the fixed value). Flags like `'Kalender'[Ist] = true` and scenario filters do not count. Hints do not
  change the exit code unless `--strict`; `--json` gains `warnings`. Before this there were slicers with `default`
  (filter panel, PBIP slicer) but nothing that pointed to them.
- **The model is findable for checks (fabscan LIN-NO-MODEL, 2 of 4 apps).** `dwg app page --model` writes
  `fabscan.json` into the app folder: `{ "connectors": { "<app folder>:<connector>": "<model name>" }, "models":
  ["<folder that holds the model, relative to the app>"] }` (fabscan looks for `*.SemanticModel` folders inside
  `models` entries, so the entry is the model's parent folder). The model name is the `displayName` from `.platform`,
  as fabscan reads it. Existing entries stay; a broken file is an error with the file name.

Fixes from the first public review (fresh clone, full test run, code review):

- **Visual state survives app updates.** The adapter keeps the `persistProperties` packets a visual writes and replays
  them on top of new spec objects; an `update()` with the same objects leaves the state alone. Before, ChartKitchen lost
  the card sort chip on every theme switch or new query. The showcase run now checks this.
- **`tile add` without `--model`** requires the mandatory roles (alternatives like `account` + `parent` instead of
  `levels` count); unknown roles are an error. Before it wrote a tile without any field. The catalog lists `parent` for
  the P&L statement templates.
- **`displayNames` and `formats` per field** accept the spec key (`'T'[Field]`), the normalized key (`T[Field]`) or
  the role key (`[actual]`) in the app and in Power BI alike.
- **`tile add` writes the title into the visual** (`ibcsTitle.kpi`, `titleBlock.measureLine`, `--title` sets it) and
  no container title; new specs start with `visualHeaders: true`. `--description` sets the page's explanatory text.
  Power BI containers no longer show `title`/`subtitle` (they stay as the visual's name), so both targets render the
  same.
- **`dwg check --spec <file> [--model <X.SemanticModel>] [--json]`** checks a spec without a Rayfin app and without a
  report: structure, filters, roles and bindings per tile (`daxQuery`), with `--model` also the fields. One line per
  problem with page and tile, exit 1 on problems.
- **`checkSpec` covers the gaps** that used to end in a `TypeError` or in invalid DAX: `pages`/`tiles` must be lists,
  pages need a `name`, tiles a unique `id`, a `visual` spelled `chartkitchen` or `pnl` and `bindings` as an object;
  `filters` on pages and tiles need `column` and at least one value. `dwg app page` shows these messages too. An unknown
  visual in `pbip pages` is reported as unknown instead of "register first".
- `visuals build` produces the same chunk hashes regardless of the checkout path.
- **Dates in filters are handled the same everywhere.** One format in `visuals/src/dax.ts`: slicer values (ISO text
  from the connector), clicks (a `Date` from the visual) and spec values all go through `filterValue`, compare by the
  ISO timestamp (`valueKey`) and become `DATE(y, m, d)` in DAX, `+ TIME(h, m, s)` when there is a time. Before, the
  slicer sent `TREATAS({"2026-03-01T00:00:00"}, …)` as text, the click `DATE(…)` without the time, and a slicer plus a
  click on the same date column never intersected, so the tile filtered on BLANK. In PBIP, filter and slicer values
  on a `dateTime` column are written as `datetime'2026-03-01T00:00:00'` like Desktop does (was a text literal).
- **Column types from the TMDL.** `dwg app page --model` writes `columnTypes` (TMDL `dataType` of the columns a page
  uses) into the page and app spec; query results carry no types. With a known type only `dateTime` columns turn ISO
  text into dates, a text column with values like `2026-01-01` stays text. Without `--model` ISO text still counts as
  a date.
- **Filter and slicer values are checked against the column's `dataType`** (`dwg app page --model`, `dwg pbip pages`):
  `default: [2026]` on a text column, a non-ISO date or `2.5` on an int64 column is an error instead of silently
  matching nothing (`filterLit(2.5, "int64")` wrote `2L`). New browser test `app/test/dates.mjs`.
- Error messages name the file: a missing or broken spec says `Spec <file> nicht gefunden` / `Spec <file>: <JSON error>`
  (`app page`, `lint`, `tile add`, `pbip pages`); the same for `mockup import --in`, a missing report
  (`pbip pages`, `pbip register`), template report or model folder (`pbip new`).
- `templates --visual foo` lists the valid values (`chartkitchen`, `pnl`) and exits 1 instead of printing an empty list.
- `install.mjs --no-skill` no longer claims Claude Code finds the skill in the repo; it says how to copy `skill/dwg` by hand.
- README: Quickstart also as PowerShell block (checked by running it), `TESTEN.md` part 3 likewise; known limitations
  mention German CLI output and the mini DAX behind the browser tests.
- CI caches the Playwright browser (key from the Playwright version in `package-lock.json`) and cancels superseded
  runs per branch.

- README: why dwg exists, how it fits together (diagram), a gallery of real test screenshots (showcase pages, a
  MockupKitchen sketch next to the page dwg builds from it, the app frame) and the family of tools with links.
- `app/test/showcase-e2e.mjs --spec <file> --name <folder>` renders any spec on the showcase model.
- **`dwg visuals update`** brings a new visual release into the repo in one step: Kitchen state as a detached worktree
  under `.kitchen/` (so the adapter's chunk hashes no longer depend on where the Kitchen clone lives), adapter and
  template catalog, `.pbiviz` into `visuals/pbiviz/`, example reports re-registered, file names in README, docs and
  skill, this CHANGELOG line, `npm test`; `--dry-run` shows the plan, `--commit` commits. `dwg doctor` compares the
  adapter with the `.pbiviz`, the example reports and the published version (Share repo, Kitchen `latest.json`).
  Found on the first run: the GuV example report still carried ChartKitchen 1.51.1.0 and P&L 1.4.2.0.
- `dwg check` reads the spec with the same file-name errors as the other commands.
- **Visuals:** adapter, `.pbiviz` and example reports on ChartKitchen 1.58.0.0 (from 1.53.0.0, via 1.57.0.0) and P&L 1.8.4.0
  (from 1.7.0.0, via 1.8.3.0).
- **P&L 1.7 balance sheet and cash flow:** the catalog has 19 P&L templates (T05A balance sheet at the reporting date,
  T05B cash-flow bridge, group `balance`) and writes `statement.stockMode` (T05A `allStock`, T05B `auto`); period is
  recommended for both, the row type is required for T05B (opening and closing balance need the `stock`/`opening`
  tokens). The showcase has 30 pages: new tables 'Bilanzkonto'/'Bilanz' and 'Cashflowkonto'/'Cashflow' derived from
  the P&L (assets = liabilities every month, closing cash = cash in the balance sheet), 13 new measures, fixed measure
  lineage tags. `tile add` picks the account table linked to the measure's table when a model has several.
- **`showItemsWithNoData` with filters:** the app query wraps ADDMISSINGITEMS in CALCULATETABLE with the filters, so it
  only fills in items inside them (before: periods of other years, accounts outside a tile filter or a click came back
  as empty rows). Mini-DAX fills in across several tables and handles several fact tables.

## 0.1.1 (2026-10-23) · public

- The repository is public, developed in public.
- PBIR schemas for `dwg validate` ship in `pbip/schemas/` (from microsoft/json-schemas, MIT); validation works
  offline, unknown schema versions are still fetched once.
- README: what is in the repo, contributing; tester guide for the public repo.

## 0.1.0 (2026-10-23) · first release as its own repo

dwg moves out of the Fabric Apps demo repo into `dwg-cli`, with a fresh history.

- **Commands:** `templates`, `tile add`, `app page`, `pbip new · register · pages`, `validate`, `lint`,
  `mockup build · import`, `visuals build`, `install · update · doctor`.
- **Visuals:** adapter built from ChartKitchen byDatenWG 1.52.3.0 and P&L Statement byDatenWG 1.5.3.0; the matching
  `.pbiviz` files ship in `visuals/pbiviz/`.
- **Templates:** catalog of the 28 templates generated from the visual code (`visuals/dist/templates.json`), roles as
  required, recommended or optional; `tile add` suggests fields from the TMDL (measure stem and scenario AC, PY, PL,
  FC, BM; calendar, level and P&L logic columns; „PY/PL bis Ist“ when actuals YTD are compared without a period).
  Unit prefixes (€, #) are ignored in measure stems, the P&L period prefers a month with year.
- **Examples:** spike, P&L (GuV) and the showcase with one page per template; showcase customers are fictitious,
  the data generator reproduces the same numbers.
- **Tests:** browser tests generate the pages into a minimal app themselves (`app/test/minimal-app.mjs`), no real
  Rayfin app needed. GitHub Action runs `npm test` and the showcase run.
- Not carried over: the utilisation test case (third-party sample model), deployed apps and workspace IDs.
