# dwg · one app spec for a Fabric App and a Power BI report

dwg turns one JSON description of report pages (the app spec) into two things: a **Microsoft Fabric App** page
(Rayfin, React) and the **same report as a Power BI project** (PBIP/PBIR). Both use the custom visuals
**ChartKitchen byDatenWG** and **P&L Statement byDatenWG** with the same bindings and the same layout. You sketch the
pages together with Claude in **MockupKitchen**, a browser tool for report layouts, and Claude builds from the sketch.

This plugin brings the skill `dwg` and a local MCP server `dwg`. It is generated from the open source project
[Losveratos/dwg-cli](https://github.com/Losveratos/dwg-cli) (MIT), version {{VERSION}}. Tests, examples, the handbook
and the build tools of the visuals live there, not here.

## Install

In Claude Code 2.1.275 or later, one line installs the plugin from the dwg marketplace:

```
/plugin install dwg --marketplace Losveratos/dwg-cli
```

In older versions add the marketplace first: `/plugin marketplace add Losveratos/dwg-cli`, then
`/plugin install dwg@dwg-cli`. Start a new session (or `/reload-plugins`) afterwards.

## What you can ask for

- „Open my app spec in MockupKitchen.“ Claude opens the sketch, you both edit the same pages, and the button
  „Zurück an dwg“ / „Back to dwg“ writes the spec back to your project.
- „Check the spec against my semantic model.“ Rules for fields, scales, scenarios (actual, previous year, plan,
  forecast) and notation, inspired by IBCS.
- „Build the Fabric App pages“ or „Build the Power BI report from the spec.“
- „Deploy it to my workspace.“ Claude first shows the plan and only runs it after you confirm.

## Tools of the MCP server

| Tool | What it does |
| --- | --- |
| `kitchen_open`, `kitchen_attach` | open an app spec in MockupKitchen (inline where the client shows MCP Apps, else a URL on 127.0.0.1) |
| `kitchen_get_state`, `kitchen_apply`, `kitchen_wait` | read the sketch, change it live, wait for your click |
| `kitchen_handover` | write the sketch back as app spec to the path you named |
| `dwg_check` | check a spec, optionally against a semantic model (TMDL) |
| `dwg_build_app`, `dwg_build_pbip` | write the pages into a Rayfin app or a PBIP report |
| `dwg_deploy` | plan first; with `confirm: true` after your approval it deploys app and report |

## Requirements

- Node.js 20 or newer on the `PATH`. No `npm install`, the plugin has no package dependencies.
- Python 3 for the way back from MockupKitchen (`kitchen_handover`).
- Only for `dwg_deploy`: the Rayfin CLI inside your app, the Fabric CLI `fab`, and for the checks `te` and `pbir`.

## What the plugin runs, reads, writes and fetches

Everything runs on your machine. The plugin has no hooks and no telemetry, it stores no credentials and asks for
none.

- **Runs:** the MCP server `node dwg.mjs mcp --live` from the plugin folder. The server starts `node dwg.mjs …` again
  for check and build, and `python` with the bundled converter `mockup/vendor/skill/scripts` on handover. In a
  terminal session it may open your system browser with the local sketch URL.
- **Runs only in `dwg_deploy` with `confirm: true`:** your own installed tools `fab`, `rayfin`, `te` and `pbir`, with
  your own sign-in. dwg never sees tokens. Without `confirm` the tool only reads and prints the plan.
- **Fetches:** the MockupKitchen page and its scripts, styles and fonts from
  `https://datenwgknowledgekitchen.com` with plain GET requests. No spec, model or file content is sent there or
  anywhere else. The sketch itself stays in the local session.
- **Not called here:** the module `visuals/lib/release.mjs` can look up the latest released visual versions on
  `api.github.com` and the site above. Only the installer of the full repository calls it; this plugin does not.
- **Listens:** an HTTP server on `127.0.0.1` with a random port and a random token for the open sketch, with host and
  origin checks. It ends with the session.
- **Reads:** the app spec and, if you name it, the semantic model folder (TMDL) and the app or report folder.
- **Writes:** only to paths you or Claude name (app spec, Rayfin app, PBIP report), plus a draft backup of an open
  sketch in the temp folder (`dwg-mcp-entwurf`, `dwg-mockup-sessions`).
- **Bundled files:** the adapter `visuals/dist` contains the original, minified code of both visuals (it is copied
  into your app), and `visuals/pbiviz` holds the two released visual packages that `pbip register` puts into a
  report. Both visuals are published by Daten-WG; sources: [PowerBI-Kitchen-](https://github.com/Losveratos/PowerBI-Kitchen-).

## Limits

- Claude Code and Cowork on your machine. The server is local, so it does not run on claude.ai in the browser.
- Preview ({{VERSION}}). The skill text is German; Claude answers in your language.
- `dwg validate`, the installer, the browser tests and `dwg visuals build` need the full repository.

## License and contact

MIT, see `LICENSE`. Issues and questions: <https://github.com/Losveratos/dwg-cli/issues>. Docs of the visuals and
MockupKitchen: <https://datenwgknowledgekitchen.com>.
