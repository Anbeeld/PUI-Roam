# PUI Roam components

PUI Roam pairs Pi Roam's Coding app and Durable runtime with PUI plugins and targeted runtime overlays. It maintains no Pi Roam fork and compiles no separate desktop wrapper; users connect through Roam's native clients, a browser, or an installed PWA.

Managed runtime patches, optional configuration schemas, icons, and lifecycle ownership are documented in [patches.md](patches.md). Intentional differences from Pi Web PUI are documented in [differences-from-pui.md](differences-from-pui.md).

## Upstream components

Pinned runtime and dependency versions live in [`package.json`](../package.json). Vendored and adapted plugins carry their upstream revisions and licenses inside their plugin directories.

| Capability | Upstream project | Version / source | Notes |
| --- | --- | --- | --- |
| Coding app & Durable runtime | [`@earendil-works/pi-roam`](https://github.com/earendil-works/pi) | `1.12.0` | Local server, Durable workers, native `pi.coding`, `pi.subagents`, `pi.terminals`, `pi.providers`, `pi.prompt`, `pi.context`, and `pi.agent-to-agent` |
| Bundled Node.js runtime | `node` (npm) | `26.15.1` | Private Node executable used by npm scripts, standalone shims, and autostart entries |
| Web search & fetch | [`pi-web-access`](https://github.com/nicobailon/pi-web-access) | `0.49.0` | Lazy MCP server providing anonymous Exa search, DuckDuckGo fallback, and HTTP(S) fetching |
| Browser automation | [`@playwright/mcp`](https://github.com/microsoft/playwright-mcp) | `0.0.88` | Lazy MCP server driving isolated headless Chrome per session worker |
| Structured questions & selection quoting | [`jalco.ask`](../plugins/jalco-ask/UPSTREAM.md) | `0.3.0` | Vendored MIT plugin for blocking questions/confirmations and `Cmd+L`/`Ctrl+L` Add to chat |
| Owner-assisted account recovery | [`pi-roam-user-recovery`](../plugins/pi-roam-user-recovery/UPSTREAM.md) | `1.0.0` | Vendored MIT plugin letting Pi owners issue single-use sign-in links for existing non-owners |
| Russian interface | [d0nperinion’s Pi fork](../plugins/pui-translations/UPSTREAM.md) | `1bd0c10` | MIT catalogs adapted for Pi Roam 1.12.0 |
| Usage & plan limits | [Jan Bureš's Usage](../plugins/pui-usage/README.md) | `0.1.0` | Adapted MIT plugin (`local.usage`) with session footer limits, OpenCode Go key-only reading, and Codex Fast mode |
| Automatic session titles | [narumiruna auto-title](../plugins/pui-session/README.md) | Adapted MIT | Adapted title routines inside `pui.session` alongside compaction recall |

## Managed plugins

All plugins under `plugins/` are mirrored into `<managed-root>/plugins/` and verified by SHA-256 receipts in `.pui-releases/active.json`.

| Capability | Plugin directory (`plugin.json` name) | Optional config | Documentation |
| --- | --- | --- | --- |
| Subagent delegation & profiles | `pui-agents` (`pui.agents`) | `config/subagents.json`, `agents/*.md` | [pui-agents README](../plugins/pui-agents/README.md), [native spawn patch](subagent-profiles-patch.md) |
| Workspace file search | `pui-files` (`pui.files`) | None | [pui-files README](../plugins/pui-files/README.md) |
| Session goals & evidence review | `pui-goals` (`pui.goals`) | `config/pi-goal.json` | [pui-goals README](../plugins/pui-goals/README.md) |
| Owner-controlled model visibility | `pui-model-visibility` (`pui.model-visibility`) | Stored in plugin table | [pui-model-visibility README](../plugins/pui-model-visibility/README.md), [model-visibility-patch.md](model-visibility-patch.md) |
| Peer session tools & Copy ID | `pui-native` (`pui.native`) | None | [pui-native README](../plugins/pui-native/README.md), [approval-routing-patch.md](approval-routing-patch.md) |
| Model catalog, policy, skills & summaries | `pui-policy` (`pui.policy`) | `config/model-policy.json`, `config/reasoning-summaries.json` | [pui-policy README](../plugins/pui-policy/README.md) |
| Web research & browser automation | `pui-research` (`pui.research`) | `config/web-search.json` | [pui-research README](../plugins/pui-research/README.md) |
| Automatic titles & compaction recall | `pui-session` (`pui.session`) | `config/session-titles.json` | [pui-session README](../plugins/pui-session/README.md) |
| Russian catalogs & translated plugin descriptions | `pui-translations` (`pui.translations`) | None | [pui-translations README](../plugins/pui-translations/README.md), [interface translations](patches.md#interface-translations) |
| Pi Owner updates & automatic checks | `pui-updates` (`pui.updates`) | Schedule stored in plugin database | [pui-updates README](../plugins/pui-updates/README.md) |
| Usage, plan limits & Codex Fast | `pui-usage` (`local.usage`) | `PUI_ROAM_CODEX_FAST=1` | [pui-usage README](../plugins/pui-usage/README.md), [usage-footer-patch.md](usage-footer-patch.md), [usage-provider-patch.md](usage-provider-patch.md) |
| Structured questions & Add to chat | `jalco-ask` (`jalco.ask`) | None | [jalco-ask README](../plugins/jalco-ask/README.md), [UPSTREAM.md](../plugins/jalco-ask/UPSTREAM.md) |
| Owner-assisted account recovery | `pi-roam-user-recovery` (`pi-roam-user-recovery`) | None | [pi-roam-user-recovery README](../plugins/pi-roam-user-recovery/README.md), [UPSTREAM.md](../plugins/pi-roam-user-recovery/UPSTREAM.md) |

## Repository layout

```text
PUI-Roam/
|-- AGENTS.md, CLAUDE.md          repository instructions
|-- README.md                     user guide
|-- CHANGELOG.md                  release notes
|-- LICENSE                       MIT license
|-- .github/FUNDING.yml           GitHub sponsor link
|-- package.json                  pinned runtime/dependencies and CLI scripts
|-- package-lock.json             exact dependency lockfile
|-- assets/icons/                 logo.json, generated PNGs/SVG, and macOS Icon Composer assets
|-- plugins/
|   |-- jalco-ask/                vendored structured questions and Add-to-chat plugin
|   |-- pi-roam-user-recovery/    vendored owner-assisted account recovery plugin
|   |-- pui-agents/               Explorer/Worker roles, custom profiles, routing, Durable queue
|   |-- pui-files/                bounded workspace ls/find/grep via ExecutionEnv
|   |-- pui-goals/                /goal commands, composer strip, continuation limits, same-model review
|   |-- pui-model-visibility/     owner-controlled model picker filtering
|   |-- pui-native/               peer discovery, transcript reads, session actions and Copy ID
|   |-- pui-policy/               model_list, model-policy, reasoning summaries, load_skill
|   |-- pui-research/             lazy pi-web-access and Playwright MCP servers
|   |-- pui-session/              first-prompt auto-titles and session_recall
|   |-- pui-translations/         Russian catalogs and localized managed plugin titles and descriptions
|   |-- pui-updates/              Pi Owner update checks, detached updates and in-server schedule
|   `-- pui-usage/                plan limits, Usage page, footer widget, Codex Fast mode
|-- scripts/
|   |-- roam.js                   main CLI entry point for setup, launch, doctor, and maintenance
|   |-- lifecycle.js              locking, SHA-256 receipts, staged publish, idle-wait update, rollback
|   |-- archive.js                archived release membership verification
|   |-- target.js                 named Pi (--pi / PUI_ROAM_PI) and PUI_ROAM_DIR target resolver
|   |-- config-schemas.js         validators for optional <managed-root>/config/*.json files
|   |-- branding.js               runtime patcher, verifier, and .pui-original restorer
|   |-- subagent-profiles.js      spawn schema, profile keys, delegation prompts and interrupted wait recovery
|   |-- icons.js                  logo grid runs and web icon install/verify/restore helper
|   |-- generate-icons.js         deterministic PNG and macOS vector generator and checker
|   |-- approval-routing.js       initiator-preferred approval routing overlay
|   |-- elevation-fallback.js     rerouting when no elevation recipient can answer
|   |-- grant-revoke.js           original approver checks for revoking a specific grant
|   |-- role-grants.js            temporary grants, role resolution and expiry notices
|   |-- role-requests.js          role-scoped ask_elevation request handling overlay
|   |-- role-ui.js                temporary access tool and UI overlay
|   |-- app-registry.js           appServer registration, plugin identity and per-person app list
|   |-- app-registry-settings.js  registered app checks for role, type and provider settings
|   |-- app-gate.js               web view matching, Home tiles, app switcher and direct links
|   |-- app-role-management.js    owner controls for stored app roles and workspace type mappings
|   |-- app-roles.js              server-side role inheritance, discovery and live access updates
|   |-- app-role-ui.js            All people settings and Share labels for inherited app roles
|   |-- app-ownership.js          stored app assignments and inheritance for live and archived work
|   |-- app-boundary.js           app restrictions on top-level workspace actions
|   |-- app-boundary-ui.js        workspace action controls and inherited Admin guidance
|   |-- app-write-policy.js       creation, move, archive, restore and removal checks across apps
|   |-- app-action-ui.js          live workspace actions, creation choices and move destinations
|   |-- app-transfer.js           app transfer permissions, access previews and confirmation
|   |-- app-transfer-ui.js        app destinations, bulk session selection and access review in Move
|   |-- provider-apps.js          per-account app restrictions for model discovery and agent use
|   |-- provider-app-ui.js        provider App access checkboxes and clearing unavailable draft models
|   |-- app-provider-policy.js    destination model previews and provider checks during creation
|   |-- provider-move.js          provider access losses in move previews
|   |-- ui-translations.js        translations for PUI controls in Roam's built-in catalogs
|   |-- generate-russian-ui.js    writes the managed plugin's Russian runtime additions
|   |-- app-messages.js           per-app dictionaries for built-in controls by locale
|   |-- app-navigation.js         navigation assignments, sidebar paths, pins and archives
|   |-- app-navigation-settings.js  Global Admin switch for sidebars on this Pi
|   |-- app-navigation-web.js     app-aware workspace creation and navigation hooks
|   |-- project-policy.js         workspace project sharing defaults policy overlay
|   |-- project-identity.js       authenticated call-initiator attribution overlay
|   |-- project-web.js            Project defaults UI controls overlay
|   |-- model-visibility.js       model picker and settings visibility overlay
|   |-- goal-strip.js             optional goal strip above the session message field
|   |-- usage-footer.js           session footer cost/limits hook overlay
|   |-- usage-provider.js         OpenCode Go file-configured account helper overlay
|   |-- self-update.js            release discovery, staged builds, runtime swaps and recovery
|   |-- autoupdate.js             OS update schedules and SHA-256 ownership checks
|   |-- standalone.js             self-contained runtime copy and launcher shim helper
|   `-- autostart.js              OS login autostart registration with SHA-256 integrity markers
|-- tests/                        lifecycle, patch, icon, standalone, autostart, and integration tests
`-- docs/                         patch references, component reference, and Pi Web PUI comparison
```

## Validation

Run the full automated suite from the repository root:

```sh
npm test
```

Verify generated icon assets match [`assets/icons/logo.json`](../assets/icons/logo.json) without modifying files:

```sh
npm run check:icons
```

On macOS 26+, `node --test tests/pui-mac-icon.test.js` also inspects the compiled [`assets/icons/macos/Assets.car`](../assets/icons/macos/Assets.car) catalog via `assetutil`.

## Runtime pins

`package.json` pins exact versions for `@earendil-works/pi-roam` (`1.12.0`), bundled `node` (`26.15.1`), `pi-web-access` (`0.49.0`), and `@playwright/mcp` (`0.0.88`). Update `package.json`, `package-lock.json`, `README.md`, `docs/components.md`, `docs/patches.md`, and any affected patch docs together whenever a pin changes.
