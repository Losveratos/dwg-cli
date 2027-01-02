# dwg cli

**One app spec, two targets:** describe report pages once in a JSON spec and get

- a **Fabric App** page (Rayfin, React) that renders the original custom visuals **ChartKitchen byDatenWG** and
  **P&L Statement byDatenWG** with live DAX from your semantic model, cross filtering included, and
- the **same report as a Power BI project** (PBIP/PBIR) with the same visuals, the same bindings and the same layout.

`dwg` is a working title. Version **0.1.1**, an early preview, **developed in public**: expect changes, and
feedback is welcome as an issue. Docs in English below; the detailed handbook and the
skill for Claude are in German ([`docs/handbuch.md`](docs/handbuch.md), [`skill/dwg`](skill/dwg/SKILL.md)).

![A P&L statement with the plan variance as an integrated waterfall, rendered by dwg as a Fabric App page](docs/img/app-t04b-pnl-waterfall.png)

## Why

Finance and controlling teams build the same report twice today: once in Power BI, and again when a page moves into a
Fabric App, an embedded portal or a custom web front end. The two copies drift apart, and nobody can say for sure that
they still show the same numbers.

dwg keeps **one description** of a page (which template, which fields, which layout) and generates both targets from
it, with the **same custom visuals** and the **same DAX semantics**. A parity test renders every tile the way Power BI
hands data to the visual and the way the app does, and fails if they differ. That makes it practical to

- move report pages into Fabric Apps step by step, without rebuilding them and without losing trust in the numbers,
- start from a workshop sketch in MockupKitchen instead of an empty canvas,
- let people and agents (Claude, via the included skill) build pages through the same commands and the same checks,
- keep finance notation consistent (scenarios AC, PY, PL, FC, variances in the same scale), inspired by IBCS.

## How it fits together

```mermaid
flowchart LR
    SPEC["App spec (JSON)<br/>checked by dwg lint"]
    MK["MockupKitchen<br/>sketch in the browser"] -->|mockup import| SPEC
    SPEC -.->|mockup export| MK
    CAT["Template catalog<br/>C01–C25 · T01A–12H · 11A"] -->|tile add + field suggestions| SPEC
    TMDL["Semantic model<br/>(TMDL)"] -.->|fields, sort columns| SPEC
    SPEC -->|app page| APP["Fabric App<br/>Rayfin · React"]
    SPEC -->|pbip pages| PBI["Power BI report<br/>PBIP / PBIR"]
    VIS["ChartKitchen + P#amp;L<br/>custom visuals"] --> APP
    VIS --> PBI
    APP <-.->|parity test| PBI
```

| Step | Command | Result |
| --- | --- | --- |
| Pick a template | `dwg templates` | 47 templates (24 ChartKitchen C01–C25, 23 P&L T01A–12H including balance sheet T05A, cash flow T05B and the ROI tree 11A) with required, recommended and optional data roles |
| Add a tile | `dwg tile add` | a tile from a template in your spec; missing fields are suggested from your model (TMDL) |
| Import a sketch | `dwg mockup import` | a [MockupKitchen](https://datenwgknowledgekitchen.com/mockup-kitchen.html) export becomes a spec |
| Sketch a spec | `dwg mockup export` | a spec becomes a MockupKitchen draft (open it there, change it, export, `mockup import --base` brings it back) |
| Sketch with the agent | `dwg mcp` | MockupKitchen inside Claude (or another MCP client): you and the agent edit the same sketch live, one click hands it over |
| Round trip | `dwg mockup open` | opens the spec in MockupKitchen in your browser; „Back to dwg“ writes the changed spec, no files by hand |
| Check | `dwg lint` | pixel grid and accessibility (contrast, minimum sizes, titles) |
| Fabric App | `dwg app page` | pages, DAX queries, navigation, filter panel and the visual adapter written into a Rayfin app |
| Power BI | `dwg pbip new · register · pages`, `dwg validate` | a PBIR report with the custom visuals registered, validated against the official schemas |

Everything can be tested **without Fabric**: a small DAX engine (Mini-DAX) answers the generated queries on demo data,
and a browser harness renders the real generated code with the real visuals.

## What comes out

All pictures below are produced by the test suite (`npm test`, `npm run test:showcase`) from the example specs on
synthetic data: real generated app code, real visuals, Mini-DAX instead of Fabric. Customers and products are
fictitious.

| | |
| --- | --- |
| ![Columns with prior-year variance, forecast months hatched](docs/img/app-c03-columns-py.png) | ![Small multiples per channel on the same scale](docs/img/app-c13-small-multiples.png) |
| **C03** columns with ΔPY and ΔPY% in the same scale, forecast hatched | **C13** small multiples per channel, one scale |
| ![Customer ranking with plan variance as bars and pins, month and year to date](docs/img/app-t02b-ranking.png) | ![Value cascades prior year and actual](docs/img/app-12a-value-cascades.png) |
| **T02B** customer ranking, month and _YTD blocks | **12A** value cascades PY and AC |
| ![MockupKitchen sketch of a sales page](docs/img/mockup-sketch.png) | ![The same page generated by dwg mockup import](docs/img/mockup-to-app.png) |
| **MockupKitchen** sketch in a workshop … | … and the page `dwg mockup import` builds from it |
| ![App frame with navigation, slicers and cross filtering](docs/img/app-shell-filter.png) | ![Cash-flow bridge from opening to closing balance, month and year to date](docs/img/app-t05b-cashflow.png) |
| **App frame**: navigation, filter panel, cross filtering by click, Full HD / HD / fluid, light and dark | **T05B** cash-flow bridge (P&L 1.7 stocks): opening balance, flows, closing balance, month and _YTD |

`tile add` explains every choice (CLI messages are German for now):

```text
$ node dwg.mjs tile add --spec app-spec.json --new-page "P&L" --template T04B --model "examples/showcase/ZlatyLev Showcase.SemanticModel"
T04B · GuV mit Δ-Wasserfall → Seite „P&L“, Kachel „t04b“ [27, 123, 1866, 894], Kennzahlen-Stamm „guv“
  levels          Pflicht    'Konto'[L1], 'Konto'[L2]                    Vorschlag
  ac              Pflicht    'Fakten'[GuV AC]                            Vorschlag    auch: 'Fakten'[GuV ± AC], …
  pl              Pflicht    'Fakten'[GuV PL bis Ist]                    Vorschlag    auch: 'Fakten'[GuV PL], …
  account         empfohlen  'Konto'[KontoID]                            Vorschlag
  rowType         empfohlen  'Konto'[RowType]                            Vorschlag
  …
```

It picked „PL bis Ist“ (plan up to the last actual month) on purpose: the template compares actuals year to date, and
the full-year plan would show −30 % on every row.

The same specs as Power BI reports are validated against the PBIR schemas in the tests. Screenshots from Power BI
Desktop and the service will follow.

## The family

dwg is the bridge between three tools of the Daten-WG Knowledge Kitchen. Each one lives in its own place; dwg ships
only the built pieces it needs (visuals, `.pbiviz`, converter, pixel grid) and rebuilds them from the source repo.

| Tool | What | Links |
| --- | --- | --- |
| **MockupKitchen** | sketch report pages in the browser, with your model's fields, export a spec for agents | [open the tool](https://datenwgknowledgekitchen.com/mockup-kitchen.html) |
| **ChartKitchen byDatenWG** | Power BI custom visual: columns, bars, bridges, scatter, cards, small multiples, stock and flow, Marimekko, templates C01–C25 | [docs](https://datenwgknowledgekitchen.com/chartkitchen-doku_en.html) · [download](https://datenwgknowledgekitchen.com/downloads/chartkitchen-byDatenWG-latest.pbiviz) |
| **P&L Statement byDatenWG** | Power BI custom visual: P&L / income statement, balance sheet and cash flow (stocks), variance waterfalls, value driver tree, templates T01A–12H, T05A/T05B and the ROI tree 11A | [docs](https://datenwgknowledgekitchen.com/pnl-doku_en.html) |
| Visual sources | source code of both visuals and MockupKitchen | [PowerBI-Kitchen-](https://github.com/Losveratos/PowerBI-Kitchen-) |
| Released visuals | all `.pbiviz` files in one place | [Power-BI-Custom-Visuals-byDatenWG](https://github.com/Losveratos/Power-BI-Custom-Visuals-byDatenWG) |
| **dwg cli** | one spec for Fabric App and Power BI | this repo |

## Requirements

- Node.js 20 or newer (22 recommended), git
- Python 3 for `dwg mockup import` only
- Chromium for the browser tests (the installer fetches it through Playwright)
- To deploy: a Rayfin app and the Rayfin CLI for the Fabric App, Fabric Git integration or the Fabric CLI (`fab`) for
  the report. dwg itself does not deploy.

## Install

```bash
git clone https://github.com/Losveratos/dwg-cli && cd dwg-cli
node install.mjs              # once; later: node dwg.mjs update | doctor
```

The installer checks Node, git and npm, runs `npm ci`, fetches Chromium, copies the Claude skill to
`~/.claude/skills/dwg` and runs a quick self test (`--full-test` runs everything, `--no-skill`, `--no-browser` skip
steps). Optionally `npm link` gives you a global `dwg` command; the examples below use `node dwg.mjs`.

## Use it in another Claude

dwg is also a Claude Code plugin. In any Claude Code session (terminal, desktop app, IDE), two lines:

```
/plugin marketplace add Losveratos/dwg-cli
/plugin install dwg@dwg-cli
```

Step by step with the output you should see, checks, first use, troubleshooting and links (German):
[`docs/plugin-installieren.md`](docs/plugin-installieren.md).

Then start a new session (or `/reload-plugins`) and say: *„Open specs/showcase.json in MockupKitchen.“* The plugin
brings the skill `dwg` and the MCP server `dwg` (tools `kitchen_open` … `dwg_deploy`, shown as
`mcp__plugin_dwg_dwg__…`). MockupKitchen comes from the live page, so no Kitchen clone is needed. From a shell:
`claude plugin marketplace add Losveratos/dwg-cli` and `claude plugin install dwg@dwg-cli` (`--scope project` writes
it into `.claude/settings.json` of the project, for the whole team).

- **Windows:** works for user names up to 33 characters. The longest path in the repo has 168 characters (custom
  visuals inside the example reports), Claude Code clones into `C:\Users\<name>\.claude\plugins\marketplaces\temp_…\`,
  and Git stops at 259 characters unless long paths are on. If the marketplace is reported as not found, run
  `git config --global core.longpaths true` once and add it again. macOS and Linux need nothing.
- **Needs:** Node 20 or newer on the `PATH`. No `npm install`: the MCP server, `mockup open`, `check`, `app page` and
  `pbip pages` run without packages. `dwg validate` needs them, and so does `dwg deploy` unless you add `--pbir`
  (non-commercial licence, see [LIZENZEN.md](LIZENZEN.md)): `npm ci --no-audit --no-fund` in the plugin folder; `node dwg.mjs doctor`
  there tells you.
- **To deploy:** the Rayfin CLI and an app for the Fabric App, the Fabric CLI `fab` for the report, `te` for the model
  check (see [Deploy](#deploy)); `pbir` only with `--pbir`. `mockup import` needs Python 3.
- **Updates:** `/plugin marketplace update dwg-cli`. The plugin has a fixed version (0.2.0); an update arrives when the
  version goes up, not with every commit on `main`. What belongs together: [RELEASES.md](RELEASES.md).
- **Claude Desktop (chat):** `node mcp/mcpb.mjs` builds `out/dwg-<version>.mcpb` (MCP bundle, not checked in), install it
  with a double click or Settings › Extensions › Advanced settings › Install Extension; MockupKitchen then shows
  inline in the chat. The skill for Desktop is `skill/dwg.zip`.

**Plugin directory of Anthropic:** `node mcp/directory.mjs --out <folder>` writes the slim plugin folder that is
submitted as a plugin bundle (about 125 files instead of 1300: server, generators, rules, adapter, skill, a README
that discloses what runs and what is fetched; no installer, tests, examples). It lives in
[Losveratos/dwg-claude-plugin](https://github.com/Losveratos/dwg-claude-plugin), generated from this repo;
`mcp/test/directory.mjs` checks it against the submission checklist. Steps: [`docs/plugin-einreichen.md`](docs/plugin-einreichen.md).

Working on dwg itself or on the visuals? Clone the repo and use the installer below instead; `dwg doctor` says when
both a plugin and the copied skill are installed.

## Quickstart (10 minutes, no Fabric needed)

```bash
# 1 · see the templates
node dwg.mjs templates
node dwg.mjs templates T04B --lang en

# 2 · build a spec from two templates on the example model (synthetic brewery data)
M="examples/showcase/ZlatyLev Showcase.SemanticModel"
node dwg.mjs tile add --spec quickstart/app-spec.json --new-page "Revenue" --template C03 --model "$M" --measure Umsatz
node dwg.mjs tile add --spec quickstart/app-spec.json --new-page "P&L" --template T04B --model "$M"
node dwg.mjs lint --spec quickstart/app-spec.json
node dwg.mjs check --spec quickstart/app-spec.json --model "$M"   # structure, roles and fields, no app and no report needed

# 3 · the same pages as a Power BI project
node dwg.mjs pbip new --out quickstart/Quickstart.Report --name Quickstart --model "$M" \
  --template "examples/Showcase.Report"
node dwg.mjs pbip register --report quickstart/Quickstart.Report \
  --pbiviz visuals/pbiviz/chartKitchenByDatenWG.1.63.0.0.pbiviz --pbiviz visuals/pbiviz/pnlByDatenWG.1.13.0.0.pbiviz
node dwg.mjs pbip pages --report quickstart/Quickstart.Report --spec quickstart/app-spec.json
node dwg.mjs validate quickstart/Quickstart.Report

# 4 · into a Fabric App (needs a Rayfin app with a fabric-semanticmodel connector)
node dwg.mjs app page --app <path to your Rayfin app> --spec quickstart/app-spec.json --connector <name> --model "$M"
```

The same steps in PowerShell (Windows):

```powershell
# 1 · see the templates
node dwg.mjs templates
node dwg.mjs templates T04B --lang en

# 2 · build a spec from two templates on the example model (synthetic brewery data)
$M = "examples/showcase/ZlatyLev Showcase.SemanticModel"
node dwg.mjs tile add --spec quickstart/app-spec.json --new-page "Revenue" --template C03 --model $M --measure Umsatz
node dwg.mjs tile add --spec quickstart/app-spec.json --new-page "P&L" --template T04B --model $M
node dwg.mjs lint --spec quickstart/app-spec.json

# 3 · the same pages as a Power BI project
node dwg.mjs pbip new --out quickstart/Quickstart.Report --name Quickstart --model $M `
  --template "examples/Showcase.Report"
node dwg.mjs pbip register --report quickstart/Quickstart.Report `
  --pbiviz visuals/pbiviz/chartKitchenByDatenWG.1.63.0.0.pbiviz --pbiviz visuals/pbiviz/pnlByDatenWG.1.13.0.0.pbiviz
node dwg.mjs pbip pages --report quickstart/Quickstart.Report --spec quickstart/app-spec.json
node dwg.mjs validate quickstart/Quickstart.Report

# 4 · into a Fabric App (needs a Rayfin app with a fabric-semanticmodel connector)
node dwg.mjs app page --app <path to your Rayfin app> --spec quickstart/app-spec.json --connector <name> --model $M
```

`tile add` prints which field it chose for each role, where it came from and the alternatives. If a suggestion is not
clear (several measure families, a structure axis), it stops and lists candidates instead of guessing; pass
`--measure <stem>` or `--<role> <field>` (`'Table'[Column]`, `Table.Column` or a unique name).

## Commands

| Command | |
| --- | --- |
| `install`, `update`, `doctor` | set up, update (`git pull`), check (incl. visual versions: adapter, `.pbiviz`, example reports, published) |
| `visuals build [--kitchen <path>]` | rebuild the visual adapter and the template catalog from the visual sources (Kitchen repo) |
| `visuals update [--kitchen <clone>] [--ref origin/main] [--dry-run] [--commit]` | bring a new visual release into this repo in one step: checkout under `.kitchen/`, adapter, `.pbiviz`, example reports, docs, CHANGELOG, `npm test` |
| `templates [<ID>] [--visual chartkitchen\|pnl] [--lang en] [--json]` | template catalog |
| `tile add --spec … (--page … \| --new-page … [--description …]) --template <ID> [--model …] [--measure …] [--<role> …] [--title …] [--rect x,y,w,h] [--dry-run]` | add a tile from a template; `--title` is the title line inside the visual |
| `app page --app … --spec … --connector … [--model …]` | write the pages into a Rayfin app; fonts ship locally, `fabscan.json` maps the connector to the model (`--model`) and lists the fixed filters the app shows (`visibleFilters`) for the governance scanner fabscan |
| `pbip new`, `pbip register`, `pbip pages [--prune \| --add-only] [--register]`, `pbip plan` | create a PBIP report, register the `.pbiviz`, write the pages. `--add-only` (also when the spec has `"deploy": { "addOnly": true }`): only new pages next to an existing report; dwg replaces a page only if it built it from this spec, stops on a page of someone else with the same name, and leaves `report.json` and the theme untouched. `--register` also registers ChartKitchen and P&L if the report lacks them. `plan` takes the same arguments, writes nothing and lists pages, visuals and problems (`--json`) |
| `validate [<X.Report>]` | validate a report against the PBIR schemas |
| `lint --spec … [--strict] [--json]` | pixel grid and accessibility |
| `check --spec … [--model …] [--report …] [--app …] [--notation] [--data …] [--json] [--strict] [--fix] [--only CODE,…]` | check a spec without an app or a report: structure (`SPEC`), roles and bindings per tile, with `--model` also the fields (`FIELD`); warnings for fixed year, month or date filters (`TIME_FILTER`, a slicer with a default is usually better) and, with `--app`, fonts loaded from third-party servers (`FONT`). `--notation` adds the notation rules (specs with `specVersion` 2 or a `notation` block; `--report`/`--app` for rules on the report and the app code, also without `--spec`), `--fix` applies their patches and writes the spec once. Findings with `code`, `page`, `tile`, `patch`; exit 0 without errors (`--strict`: without warnings), 1 on findings, 2 on call or read errors |
| `model check --model … [--spec …] [--json] [--strict]`, `model scaffold --model … [--plan \| --apply] [--accounts <chart.csv>] [--measure …] [--deltas]` | is the semantic model ready for P&L and ChartKitchen, and create what is missing (see [Preparing the model](#preparing-the-model)) |
| `mockup build`, `mockup import --in … --out … [--base <spec>]` | MockupKitchen building blocks and import; `--base` takes back what MockupKitchen cannot hold (format pane, sort, display names, filters, footer, ids, page sizes, image files) from the spec a `mockup export` started from. Native table, text and image become tiles `table`, `text`, `image`; every other kind (Gantt, Deneb, native card …) a `placeholder` that survives the round trip; accent, palettes and tile ink go to `design` |
| `mockup open --spec <spec> [--out <spec>] [--model …] [--kitchen <clone> \| --live] [--port <n>] [--no-browser] [--stay] [--keep]` | the round trip without files by hand: a small server on 127.0.0.1 with a random token serves MockupKitchen (Kitchen clone, else the live page through the same server) and the draft; „Back to dwg“ posts the export, dwg runs `mockup import --base` and writes the spec (in place without `--out`), then exits (`--stay` keeps it running). Moved tiles keep their id and format. Ctrl+C cancels. `--no-browser` only prints the address (for a browser inside the agent) |
| `mockup pull [--out <spec>] [--port <n> \| --spec <spec>] [--json]`, `mockup push --in <spec> [--port <n> \| --spec <spec>] [--if-rev <n>]` | live with an open `mockup open`: `pull` gives the current state of the page as app spec at any time (stdout without `--out`), `push` puts an app spec into the open page, which applies it at once (undo works). `--if-rev` only if nobody changed the state since that rev (else 409) |
| `deploy --spec … --workspace <ws> [--model <model> \| <ws>/<model>] [--app <Rayfin app>] [--pbip <project \| X.Report>] [--no-app] [--no-pbip] [--no-validate] [--pbir] [--refresh] [--add-only] [--plan \| --yes]` | the last step in one command: first build and check everything, then app and report into a workspace, onto a model that is already there (`<ws>/<model>` for a model in another workspace); release id and protocol per run. Without `--yes` only the plan, nothing changes (see [Deploy](#deploy)). `--add-only` passes on to `pbip pages` and checks page names in the plan |
| `mockup export --in <spec> --out <name.mockup.json \| mockup-spec.json \| name.zip> [--model …]` | a spec as MockupKitchen draft: `.mockup.json` opens in MockupKitchen 0.14 and later (File › Open; written for 0.15.1), `mockup-spec.json` is the export spec (specVersion 4), `.zip` both. Pages, grid, tiles with roles, frame (header, navigation, filter, footer, tab bar, burger), format and design (with `design` the surface style of MockupKitchen 0.15 and all zone colors); anything else as a hint |
| `mockup export --app <Rayfin app> [--app-name <name>] [--spec-out <spec>] --out <… \| ->` | the same from a Rayfin app that `app page` built (`src/dwg`): pages, tiles, roles, filters and slicers exactly, design not. `--spec-out` writes the app spec it read (later `--base`), `--out -` prints the draft to stdout (MockupKitchen „Existing project“ in the Claude app) |
| `fabric pull --workspace <ws> --report <name> --out <folder> [--model <name>] [--model-workspace <ws>] [--no-model] [--force] [--json]` | fetch a report (PBIR) and its semantic model (TMDL) from a Fabric workspace as a PBIP folder with your `fab` login, read only. Repeatable after a timeout (export into a temp folder first); `--force` fetches again and moves the old folder aside. `.dwg-fabric-pull.json` remembers time and a checksum, so `deploy --plan` warns that the report in the workspace gets replaced and compares it with the service. `--json` includes `modelWorkspace` |

Run `node dwg.mjs` for the full help.

### Round trip with MockupKitchen

```bash
node dwg.mjs mockup open --spec specs/showcase.json --out showcase.edit.json --kitchen ../PowerBI-Kitchen-
#   opens MockupKitchen with all 47 showcase pages; change something, click „Zurück an dwg“ / „Back to dwg“
node dwg.mjs app page --app <Rayfin-App> --spec showcase.edit.json --connector <name>
node dwg.mjs pbip pages --report <X.Report> --spec showcase.edit.json
```

1. A spec comes from dwg (`tile add`, templates) or from Claude.
2. `mockup open` exports it as MockupKitchen draft and opens `mockup-kitchen.html?dwg=<url>&token=…`. MockupKitchen
   loads the draft only from 127.0.0.1 or localhost; without the parameter it behaves as before.
3. Change pages, tiles, layout in MockupKitchen, then „Back to dwg“.
4. dwg merges the export with the original spec (`--base`) and writes it. What MockupKitchen cannot hold (format pane,
   sort, filters, ids, page sizes) comes from the original spec. Continue with `app page` / `pbip pages` and deploy.

#### Agent and human on the same page

While `mockup open` runs, an agent reads and writes the open page without the button:

```bash
node dwg.mjs mockup open --spec specs/showcase.json --out showcase.edit.json --no-browser   # in the background
node dwg.mjs mockup pull --out stand.json          # what the human sees right now, as app spec
#   change stand.json (dwg tile add, Claude …)
node dwg.mjs mockup push --in stand.json --if-rev 3  # the open page shows it within 1.5 s
```

The page sends every change as draft (after 0.8 s) and asks for a new agent state every 1.5 s while it is visible.
`pull`/`push` find the session via `%TEMP%/dwg-mockup-sessions/<port>.json` (address, token; removed at the end;
the folder is private to the user, dwg refuses a folder owned by someone else and addresses other than 127.0.0.1,
localhost or [::1]);
with several sessions `--port` or `--spec` picks one. HTTP under `/__dwg/` with header `X-DWG-Token`, 127.0.0.1 only:

| | |
|---|---|
| `GET state[?since=<rev>[&returns=<n>]]` | `{rev, origin, file, state, spec, returns, connected}`, 204 if nothing is newer; `origin` is `dwg`, `agent` or `page`, `returns` counts the handovers |
| `POST state` | `{appSpec}` or `{state}`, optional `ifRev`: new state for the page (409 if the rev moved on) |
| `GET app-spec` | current state as app spec (`mockup import --base`): `{rev, origin, file, appSpec, hints, moved, returns}` |
| `POST draft`, `POST return` | from the page: draft, and the handover of the button |

In Node the same is `openMockup({ …, onReady: h => h.getState() / h.setState() / h.getAppSpec() })`
(`mockup/lib/open.mjs`) and `pull`/`push` from `mockup/lib/session.mjs`. The session itself is `createLive()` (no HTTP,
`request(what, method, { query, body })` answers the API above) and `serveLive()` (HTTP and session file); `dwg mcp`
uses the same two, so `pull`/`push` also work on a page the agent opened with `kitchen_open`.

MockupKitchen with the round trip: Kitchen repo from version 0.15.1 (`assets/mockup/dwg-bridge.js`). Without a clone
dwg serves the live page through its own server, once the live page has the round trip. Fields a newer MockupKitchen
writes and this dwg does not know yet are dropped with a hint (`node dwg.mjs mockup build` brings them in).

### MockupKitchen inside Claude (MCP)

`dwg mcp` is a small MCP server (stdio, no extra package). The agent opens your spec in MockupKitchen, you both edit
the same sketch, and „Zurück an dwg“ / „Back to dwg“ writes the spec and tells the agent. Under the hood it is the
same session as `dwg mockup open` (same API, same session file): `mockup pull`/`push` work on a page opened through MCP,
and `kitchen_attach` lets the agent work on a page opened with `mockup open`.

Setup, one line for Claude Code (all projects: add `-s user`), then start a new session:

```bash
claude mcp add dwg -- node "<path>/dwg-cli/dwg.mjs" mcp
```

`node dwg.mjs mcp config` prints this line and the snippets below with your real paths filled in.

Claude Desktop (Settings › Developer › Edit Config, `claude_desktop_config.json`), VS Code (`.vscode/mcp.json`, key
`servers` instead of `mcpServers`) and other clients:

```json
{ "mcpServers": { "dwg": { "command": "node", "args": ["<path>/dwg-cli/dwg.mjs", "mcp"] } } }
```

Claude Desktop reads the config only at start: quit it fully (tray icon), then open it again.

Then ask: *„Open specs/showcase.json in MockupKitchen.“* MockupKitchen comes from your Kitchen clone (`DWG_KITCHEN`,
`../PowerBI-Kitchen-`, or `dwg mcp --kitchen <clone>`, version 0.15.1 or later), else from the live page (read only);
an older clone found on its own falls back to the live page with a hint. Relative paths count from
the folder the client starts the server in (Claude Code: the project), then from the dwg-cli folder; absolute paths
always work.

| Tool | What it does |
|---|---|
| `kitchen_open(spec, model?, out?)` | opens the spec: inline in the chat where the client shows MCP Apps, else a URL on 127.0.0.1; names the port for `mockup pull`/`push` |
| `kitchen_attach(port?, spec?)` | works on a page opened with `dwg mockup open` instead (without arguments: the only running one) |
| `kitchen_get_state(detail?, page?)` | the current sketch as app spec, including your unsaved edits (large specs: one page at a time) |
| `kitchen_apply(patch | merge | spec)` | the agent's change, live in the open page (JSON Patch, merge patch or whole spec); Ctrl+Z undoes it |
| `kitchen_wait(on?, timeout?)` | waits until you click „Zurück an dwg“ (or for any change); the agent then carries on by itself |
| `kitchen_handover(out?)` | after your click: path and findings of what dwg wrote (`--base`); without a click it writes the current sketch now. If the file changed meanwhile, it writes `<name>.aus-mockup.json` beside it |
| `dwg_check`, `dwg_build_app`, `dwg_build_pbip` | `dwg check`, `dwg app page` and `dwg pbip pages` with the result |
| `dwg_deploy(spec, workspace, model?, app?, pbip?, …, confirm?)` | `dwg deploy`: the plan; with `confirm: true` after that plan the deploy (see [Deploy](#deploy)) |

Unsaved edits are never dropped silently: `kitchen_open` on top of them is refused unless `replace=true`, and the last
draft is kept in the temp folder (`dwg-mcp-entwurf`), so `kitchen_open(..., resume=true)` picks it up after a crash.

Where it shows: Claude Desktop chat, VS Code (1.109+, `chat.mcp.apps.enabled`) and other MCP Apps hosts with local
servers render MockupKitchen inline, with a full screen button. ChatGPT and claude.ai on the web render MCP Apps too,
but only from remote (HTTPS) servers, not from this local one. Claude Code (terminal, desktop app, IDE)
does not render MCP Apps: `kitchen_open` returns the URL (the terminal also opens your browser, the desktop app's
browser pane takes the URL). Same tools, same session either way. `DWG_MCP_VIEW=browser|inline` forces one way,
`DWG_MCP_PORT` fixes the port of the session, `DWG_MCP_NO_BROWSER=1` never opens a browser.

Safety: in the browser it is the page of `mockup open` (127.0.0.1 only, random token, host and origin checks, not
embeddable). Inline the view is one self-contained HTML file (scripts, styles, fonts inlined, no outside requests);
MockupKitchen's own `dwg-bridge.js` sends the same requests, which the adapter passes to the server through the host
(app-only tool `kitchen_sync`), no HTTP. Only the button, `kitchen_handover` and the build tools write, and only to the
paths you or the agent name (plus the draft backup in the temp folder).

### Deploy

`dwg deploy` replaces the commands at the end of the round trip (`app page`, `rayfin up`, `pbip pages`, `fab import`,
rebind, refresh). Without `--yes` (or with `--plan`) it only prints the plan and changes nothing, not even locally:
pages, connector and its target, target items (app item, `<ws>.Workspace/<report>.Report`), rebind, refresh, the
result of `dwg check` and every command it would run. Problems in the plan (connector of the wrong type, `&` in the
app item name, an item name rayfin would refuse, errors in `dwg check`) stop it before anything runs.

```bash
node dwg.mjs deploy --spec specs/guv.json --workspace "<workspace>" --model "<model>" \
  --app <Rayfin app> --pbip <folder with X.Report and Y.SemanticModel>            # plan
node dwg.mjs deploy … --yes                                                        # run
```

With `--yes` it first builds and checks everything locally, and only then publishes, so a failed check leaves
nothing changed online. In this order, stopping at the first failure with the full output of the failing command:
`dwg check` (stops on errors), workspace and model IDs with `fab get … -q id`, the connector in `rayfin.yml` must
point to that model, `dwg app page`, `dwg pbip pages`, `dwg validate`, `te validate --errors-only` (skip with
`--no-validate`), with `--pbir` also `pbir validate` (pbir is licensed for non-commercial use only, see
[LIZENZEN.md](LIZENZEN.md)); then online: `rayfin up --workspace-id <id> --yes --json` (the Rayfin CLI from the app's
`node_modules`), `fab import` of a temporary copy whose `definition.pbir` points to the model `byConnection` (the
local report stays `byPath` for Desktop), `Rebind` through the Power BI API, and with `--refresh` a refresh of the
model. The end lists the IDs and links (app URL, report, model). `--no-app` and `--no-pbip` drop one side,
`--json` gives plan or result as JSON. The app item name follows rayfin (recorded in `rayfin/.deployments.json` for
the workspace, else the project id); `--item-name` sets it for a first deploy. Exit 0 done (or a clean plan), 1 on
problems or a failed step, 2 on call errors. Deploying needs `fab auth login`, `rayfin login` and `te` on the PATH
(`pbir` only with `--pbir`; `DWG_FAB`, `DWG_TE`, `DWG_PBIR` point to other programs).

Every run gets a release id (UTC time and a hash of the spec, e.g. `20261219-110742-3fa9c2d1`) and writes a protocol
to `.dwg/deploys/<release>.json` next to the spec, also when it stops: status (`ok`, `failed-local` = nothing
published, `partial`), every step with its state, what went online, IDs, links and how to resume. A deploy is not a
transaction: if the report import fails after `rayfin up`, the app is live and the report is not. The result says so
(„TEILWEISE VERÖFFENTLICHT“) and names the resume (the same command with `--no-app`). An older state is not restored
automatically.

In `dwg mcp` the same is the tool `dwg_deploy`: it always returns the plan first; `confirm: true` runs it, and only
with exactly the arguments of a clean plan before (one run per plan). The agent asks you before it confirms.

**Existing report (MockupKitchen „Existing project“, `fabric pull`):** with `--add-only`, or when the spec carries
`"deploy": { "addOnly": true }` (written by `mockup import` from `meta.addOnly`), the report only gets new pages: own
pages from the same spec are replaced (a second deploy works), a page of someone else with the same name is a problem
in the plan, the theme and `report.json` stay. `fab import -f` still replaces the report item in the workspace with the
local copy: for a folder from `fabric pull` the plan warns (`SERVICE_REPLACE`) and compares the report in the workspace
with the state at pull time (`fab export`, read only); if it changed, the plan has a problem and nothing runs (fetch
again with `--force`, then deploy). After the rebind the run remembers the new state for the next plan.
Framed pages are named „… (Standard)“, the same suffix in both languages; keep page and spec names once deployed,
dwg only replaces pages it built from the same spec. Needs MockupKitchen 0.16.0 or later.

## Working without real data (`dwg sandbox`)

Let an agent build the report and the semantic model without exposing real data, at most metadata. `dwg sandbox`
reads the **structure** of a TMDL model (Power BI) or a gold lakehouse (Fabric), generates **synthetic sample data**
with a fixed seed (Pareto customers, seasonality, scenarios AC/PY/PL/FC, a P&L with formula rows, a balanced balance
sheet, cash flow, liquidity, ROI) and deploys it to a sandbox workspace. At the end only the **connection** is swapped,
never data. On the showcase model, 47 of 48 showcase pages render with synthetic data instead of the original set.

```bash
node dwg.mjs sandbox doctor --workspace "Finance Sandbox"     # agent identity sees only sandbox workspaces?
node dwg.mjs sandbox build --model "Sales.SemanticModel" --out sandbox-data --from 2025-01 --to 2026-12 --actual-to 2026-08
node dwg.mjs sandbox up --model "Sales.SemanticModel" --data sandbox-data --workspace "Finance Sandbox" --yes
# … build pages with the agent …
node dwg.mjs sandbox swap --model "Sales.SemanticModel" --to real          # done by a person
node dwg.mjs sandbox promote --model "Sales.SemanticModel" --workspace "Finance" --yes
```

Guards: `up` only uploads a positively checked copy (one connection, swapped to the sandbox, roles removed) into
workspaces named like a sandbox; `swap --to real` refuses the sandbox connection or placeholders; `promote` and
`dwg deploy` block models marked as sandbox in real workspaces. Settings for teams and CLIs built on dwg come from a
`sandbox` block (`DWG_PROFILE`, `--config`) with `locked` values. Contract: [`sandbox/DESIGN.md`](sandbox/DESIGN.md),
German handbook chapter "Sandbox". Not yet verified against a live Fabric tenant (fab output formats, column types
after `fab table load`).

## Preparing the model

Good pages need a model that speaks the scenario notation. `dwg model check` says per point, with traffic light, plain
text and a fix, whether a model is there: date table (marked, month name with sort column, period, actual flag or
last actual date), scenario measures per KPI (AC, PY, PL, FC, „bis Ist“, full year, variances; names as in
`tile add`), sort columns for categories, an account dimension for P&L (L1..Ln, AccountID, SortOrder, RowType,
FormulaDef, SignConvention, DisplayInvert, VarianceInvert), a KPI dimension or calculation group for KPI cards, and
which of the 47 templates find their required fields. With `--spec` it lists per tile what is missing.

```bash
node dwg.mjs model check --model examples/showcase/"ZlatyLev Showcase.SemanticModel" --spec specs/showcase.json
node dwg.mjs model scaffold --model <X>.SemanticModel --accounts chart-of-accounts.csv      # the plan, nothing written
node dwg.mjs model scaffold --model <X>.SemanticModel --accounts chart-of-accounts.csv --apply
```

`scaffold` derives what it can: PY by swapping the scenario in the AC expression (`[GuV ± AC]` → `[GuV ± PY]`,
`'Fakten'[AC]` → `'Fakten'[PY]`), else by time intelligence; PL and FC only by swapping (no data, no measure);
„bis Ist“ over the actual flag or a helper „Letzter Ist-Tag“; full year; sort columns; marks the date table; a
calculation group `Kennzahl` with placeholder measures for ChartKitchen cards; an account table from a CSV chart of
accounts (levels from `ParentID` or `L1..Ln`, defaults with a note). `--apply` writes through the Tabular Editor CLI
(`te script`, about a minute per phase) and then runs `te validate --errors-only`. Direct Lake models get no
calculated columns or tables: dwg writes the chart of accounts as CSV for `fab table load` and names the steps.
Exit codes of `check`: 0 without red (`--strict`: without yellow), 1 otherwise, 2 on call or read errors.

## The spec

```json
{ "id": "revenue", "visual": "chartkitchen", "rect": [327, 123, 1566, 894],
  "bindings": { "category": "'Kalender'[Monatsname]", "actual": "'Fakten'[Umsatz AC]", "previousYear": "'Fakten'[Umsatz PY]" },
  "sortBy": { "'Kalender'[Monatsname]": "'Kalender'[Monat]" },
  "objects": { "chart": { "template": "C03", "orientation": "columns", "comparisonMode": "py" } } }
```

`bindings` map data roles to model fields, `objects` are the format pane settings exactly as in Power BI, `rect` is
the position on a 1920 × 1080 page. On top: `slicers` (filter panel), `resolution`, page `group`, `template` and
`description`. Full reference (German): [`skill/dwg/references/app-spec.md`](skill/dwg/references/app-spec.md).
Measures must be model measures for Power BI; free DAX expressions work in the app only.

**Drill-through:** a target page declares `"drillthrough": { "fields": ["'Sales Demo'[Country]"] }`, a source tile
`"link": { "page": "Landdetail" }`. In the app a right click on a data point (or the button next to the selection
chip) opens the target page filtered (TREATAS), with a chip and „Zurück“; the target has no tab. In Power BI the page
becomes a hidden drill-through page (`pageBinding`) with a back button, reached from the context menu of any visual
holding the field. `dwg check` reports `DRILL_FIELD`, `DRILL_SELECTION`, `DRILL_NO_SOURCE`; MockupKitchen links of kind
drill-through round-trip through `mockup import`/`export`.

## Repository

| Folder | |
| --- | --- |
| `dwg.mjs`, `install.mjs` | CLI entry and installer |
| `visuals/` | adapter `@dwg/visuals` (original ChartKitchen and P&L code outside Power BI, `daxQuery()`), committed `dist/` incl. `templates.json`, matching `.pbiviz` in `visuals/pbiviz/` (currently ChartKitchen 1.63.0.0 and P&L Statement 1.13.0.0, 47 templates; see RELEASES.md) |
| `templates/` | template catalog, field suggestions, `tile add` |
| `app/` | Fabric App generator and templates (`DwgPage`, `DwgShell`, `DwgVisual`), browser harness, Mini-DAX |
| `pbip/` | PBIP/PBIR generator, schema validation with the PBIR schemas in `pbip/schemas/` (from microsoft/json-schemas, MIT), parity test (Power BI vs. app) |
| `deploy/` | `dwg deploy`: plan and command chain (fab, te, pbir, rayfin), test with stand-ins |
| `layout/`, `mockup/` | pixel grid and MockupKitchen building blocks (generated from the Kitchen repo, do not edit) |
| `specs/`, `examples/` | example specs, models (TMDL) and reports; the showcase has one page per template |
| `skill/` | Claude skill `dwg` (Claude Code and as `dwg.zip` for Claude Desktop) |
| `docs/` | German handbook |

Everything dwg needs at runtime is in this repo: the built visuals, their `.pbiviz`, the template catalog, the PBIR
schemas, the MockupKitchen converter and the examples. The sources (see [The family](#the-family)) are needed only
to rebuild (`visuals build`, `mockup build`).

### A new visual release

When ChartKitchen or P&L ship a new version, one command brings it in:

```bash
node dwg.mjs visuals update --kitchen <clone of PowerBI-Kitchen->        # default: origin/main after git fetch
node dwg.mjs visuals update --kitchen <clone> --ref chartkitchen-1.57.0.0 --dry-run    # a tag, and first only the plan
```

It checks the Kitchen state out under `.kitchen/` (a detached git worktree, ignored by git, so chunk hashes do not
depend on where the clone lives), rebuilds the adapter and the template catalog, copies the `.pbiviz` into
`visuals/pbiviz/`, registers them in the example reports, lifts the file names in README, docs and skill, adds a
CHANGELOG line and runs `npm test`. Nothing is committed unless you pass `--commit`. `node dwg.mjs doctor` tells
you when a newer version is published than the adapter has, and when `.pbiviz` or example reports drift from it.

## Tests

```bash
npm test               # adapter, generators, templates, Mini-DAX, app pages and shell in the browser, PBIR schemas, parity
                       # mockup/test/open-browser.mjs needs a Kitchen clone with dwg-bridge.js (DWG_KITCHEN), else skipped
                       # mcp/test/mcp.mjs: MCP client over stdio and the view in a sandboxed iframe (needs a Kitchen clone)
                       # deploy/test/deploy.mjs: plan and command chain of dwg deploy with stand-ins, no Fabric access
                       # model/test/unit.mjs: model check and scaffold on fixtures; model/test/apply.mjs: --apply (needs te, else skipped)
npm run test:showcase  # renders all 47 showcase pages, screenshots in app/test/out/showcase/
npm run test:all       # also rebuilds the adapter from the Kitchen repo
```

## Known limitations (0.1)

- `dwg deploy` expects the semantic model in the workspace already (it neither imports nor creates models) and an
  existing report folder (`pbip new` first). Its chain is tested with stand-ins for `fab`, `te`, `pbir` and `rayfin`.
- `tile add` places the first tile on an empty page; further tiles need `--rect`. Format options such as
  `numbers.scaling` or titles are edited in the spec.
- Field suggestions read names from the TMDL: scenarios AC/PY/PL/FC/BM by name, calendar and account columns by name.
  Format strings (percent vs. amount), RLS/OLS roles and scenario semantics beyond names are not read yet.
- The app does not use the model's format strings yet; Power BI does.
- Cross filtering in the app: one selection at a time, per column (TREATAS). No bookmarks.
- Drill-through takes its values from the visual's selection: ChartKitchen category and small multiples (not the
  series), P&L account key or first level. Deeper P&L levels cannot be drilled in the app yet.
- CLI output is German, the documentation is English.
- The browser tests run against a mini DAX engine on exported data. The response shape of the Fabric connector is
  assumed, not checked against a live workspace.
- Private custom visuals need the tenant setting for organizational or SDK visuals until they are listed in AppSource.

## Contributing

Issues with a command, the spec you used and what you expected help most. For pull requests: run `npm test`
first; generated files (`visuals/dist/`, `layout/pixelgrid.mjs`, `mockup/vendor/`) come from the Kitchen repo and are
not edited by hand. A guided test in German is in [`TESTEN.md`](TESTEN.md).

## License

MIT, see [LICENSE](LICENSE). The visuals and templates are inspired by IBCS®; IBCS® is a registered trademark of the
IBCS Institute. dwg and the visuals are not certified by the IBCS Association. All numbers in the examples are
synthetic.
