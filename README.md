# PUI Roam

PUI Roam pairs [Pi Roam](https://github.com/earendil-works/pi)'s Coding app and Durable runtime with PUI's delegation, research, file search, model policy, session, goal review, usage, and workspace-control plugins.

This experimental distribution runs a local Pi Roam server with exact pinned dependencies, SHA-256-verified plugins, and reversible runtime overlays, without maintaining a Pi Roam fork or a custom desktop wrapper. Connect with Roam's native apps, a browser, or an installed PWA. See [Differences from Pi Web PUI](docs/differences-from-pui.md) for how PUI Roam compares to [Pi Web PUI](https://github.com/Anbeeld/PUI).

[![Support my work!](https://anbeeld.com/images/support.jpg)](https://anbeeld.com/support)

## Features

- **Use Roam's native apps, a browser, or a PWA.** Defaults to a named Pi (`pui-roam`) discoverable in Roam's desktop app and `pi-roam list`, with optional isolated directory mode (`PUI_ROAM_DIR`).
- **Parallelize work with subagents.** Give each child a descriptive name and choose `explorer`, `worker` or a [custom Markdown profile](plugins/pui-agents/README.md#custom-agent-profiles). The parent can update a child's model or thinking effort and collect reports. A persistent FIFO queue controls background work.
- **Work toward a goal.** Set a session objective with `/goal`; by default, the same model reviews proposed completion against evidence before closing.
- **Search the web without API keys.** Built-in `pi-web-access` MCP integration provides anonymous Exa search, DuckDuckGo fallback, source checking, and HTTP(S) fetching.
- **Automate the browser with Playwright.** Runs isolated headless Chrome per session worker via `@playwright/mcp`.
- **Search workspace files safely.** `pui_files` adds workspace-contained `ls`, `find`, and `grep` with regex, glob filtering, `.gitignore` rules, and secret exclusions through Roam's `ExecutionEnv`.
- **Run background commands natively.** Uses Roam's built-in `pi.terminals` daemon and Terminals pane for persistent interactive PTYs.
- **Ask before guessing and quote selections.** Bundles [`jalco.ask`](plugins/jalco-ask/README.md) for structured questions, confirmations, picks, text inputs, and `Cmd+L`/`Ctrl+L` Add to chat.
- **Discover skills and control tools per model.** Inspect available models with `model_list`, restrict tools or skills per model, tune Responses summary modes, and load extra repository skills on demand with `load_skill`.
- **Coordinate peer sessions in plain language.** Ask the agent to find a session by name, read a transcript, create a session and send its first message, steer work or request cancellation. The agent uses its existing permissions and can request [temporary access](docs/approval-routing-patch.md) when needed. Expiration notices steer active agents and stay in context for idle agents without starting a reply.
- **Take back an approval.** Open your account menu and choose **Your preferences → Temporary grants** to revoke access you granted, even if you can no longer open the workspace.
- **Name sessions automatically and recall compacted history.** Names new sessions before the first response and offers bounded `session_recall` across compactions.
- **Track provider usage and plan limits.** Shows Claude, Codex, and OpenCode Go plan limits in the [session footer](docs/usage-footer-patch.md) and **Usage** page, including key-only OpenCode Go file accounts, with optional Codex Fast priority mode.
- **[Find work by app](docs/app-navigation-patch.md).** Home shows the listed apps you can open, including Coding when you have access. By default, each standard sidebar shows its own projects and sessions. If a session belongs to another app, its project appears there as an expandable path without project actions.
- **[Move projects and sessions between apps](docs/app-navigation-patch.md).** Change the app for one project or up to 1,000 sessions with the same parent and source app. Review access changes before confirming. Standalone sessions stay standalone.
- **Assign [app roles](docs/app-roles-patch.md).** In **All people**, a Pi Owner can keep someone an Editor globally and make them an Admin across Coding projects and sessions, including private ones. Owners can also set default apps for custom workspace types.
- **[Limit a provider to selected apps](docs/app-roles-patch.md#provider-app-access).** All apps start checked under **App access**. A Pi Owner can reserve a sign-in for Coding by unchecking the other apps. The server checks the session's own app and workspace permissions.
- **[Translate built-in controls](docs/app-messages-patch.md).** Apps can customize labels, hints and screen-reader text for each language. Changing your Roam language updates open apps immediately.
- **Control shared workspaces and account access.** Lets Pi Owners hide models from pickers via [Model visibility](docs/model-visibility-patch.md), configure [Project defaults](docs/project-defaults-patch.md) separately from session sharing, and recover non-owner accounts via [Account recovery](plugins/pi-roam-user-recovery/README.md).
- **Maintain as one pinned distribution.** Verifies bundled Node `26.15.1` and Pi Roam `1.12.0`, tracks plugins with SHA-256 receipts, supports offline and idle-wait updates with rollback, and offers a standalone install plus opt-in OS login autostart.
- **[Update PUI Roam](#update-pui-roam)** from the command line or Pi Owner settings. Updates are manual by default. Choose an optional schedule in Roam or through your operating system.

## Requirements

- Windows, macOS, or Linux
- A recent Node.js installation with npm and install scripts enabled for `npm ci` (developed with Node 24 and npm 11; npm scripts execute the project's pinned private Node `26.15.1` and Pi Roam `1.12.0`)
- `git` and `npm` on PATH for `self-update`, including standalone installs and scheduled checks. Both are checked up front. `doctor` checks Git, which is also required by `update --auto --ref`.
- Google Chrome installed locally for Playwright browser automation (`pui_browser`)
- `systemd --user` on Linux only when enabling opt-in login autostart

## Install and first run

From a fresh checkout at the repository root, run these commands in order:

```sh
npm ci
npm run setup
npm run login
npm run doctor
```

Login starts the PUI-patched server and opens the one-time owner sign-in link in your default browser. Keep that link private. Configure a provider in Roam, select an account and model, and open a trusted project. The launcher does not migrate standalone Pi credentials or sessions.

### Choose your language

After signing in, open **Your settings → Preferences → Language and region → Language**. Leave **Browser language** selected to follow your browser, or choose English, French, German, Japanese, Korean, Russian (русский), Spanish, Simplified Chinese or Traditional Chinese. Your choice applies across open apps and follows your account.

The [translations plugin](plugins/pui-translations/README.md) comes with setup and updates. Changing the interface language leaves your conversations, agent instructions and slash commands unchanged.

### Target and install options

| Target / option | Effect |
| --- | --- |
| `--pi <name>` / `PUI_ROAM_PI` | Select a named Pi (defaults to `pui-roam`; `--pi` takes precedence). Names are 1–32 chars matching `[a-z0-9][a-z0-9_-]*`. Managed root is `~/.config/pi/server/<name>` (Linux honors `XDG_CONFIG_HOME`); Roam creates its separate data directory on first start. |
| `PUI_ROAM_DIR` | Set an absolute path before every command for an isolated directory instance (takes precedence over `PUI_ROAM_PI`, conflicts with explicit `--pi`, and does not register a named Pi). Use an empty directory for a new install or an existing managed root (including the previous default `~/.pui-roam`, expanded to an absolute path). |
| `npm run install:standalone [-- --dir <path> --repo <url>]` | Copy the app, plugins (excluding tests), assets, scripts, and `node_modules` into a self-contained runtime (`%LOCALAPPDATA%\pui-roam\app` on Windows, `~/.local/share/pui-roam/app` on macOS/Linux) with a `.pui-roam-runtime` marker and `pui-roam` / `pui-roam.cmd` shim. `--dir` selects only the application destination, not the instance root. Keep the destination separate from the checkout, managed root and Roam data. Use `--repo` to save a trusted update source. The Git checkout can then be removed. |
| `npm run autostart:enable [-- --app-dir <path>]` | Register an opt-in OS login launcher recording the active `PUI_ROAM_PI` or `PUI_ROAM_DIR` target with a SHA-256 integrity marker (Windows Startup VBS, macOS LaunchAgent, or Linux systemd user unit). |

Login autostart and [automatic updates](#automatic-updates) are independent. For a standalone copy, point each launcher at its app directory with `--app-dir`.

**Server and clients.** Setup refuses an unmanaged named Pi with existing config or data. Starting the server through PUI Roam uses its locally patched runtime; if `Roam.app` starts the Pi itself, it runs upstream Roam without local runtime patches. PUI Roam verifies its own pins strictly and accepts a running stable Roam server from `1.12.0` up to (excluding) `2.0.0`, reporting any difference from the pin.

**Security note.** Named Pis also load shared Pi plugins, and Roam can discover machine-level instructions, skills, and MCP configuration. Its tools can run local commands and access the network. Use a disposable project for evaluation and review permissions before delegating.

## Start, restart, update, diagnose, and remove

```sh
npm start
npm run restart
npm run login
npm run doctor
npm run stop
npm run update
npm run rollback
npm run remove
```

Pass `-- --pi <name>` on commands that select a Pi to target a non-default named Pi (for example, `npm start -- --pi work`).

- **Start and restart:** `npm start` launches the server and prints its loopback address. `npm run restart` verifies pins, restarts the running server, and rechecks loaded plugins. Use `npm run login` to sign in again, and finish active work before `npm run stop`.
- **Doctor:** Runs read-only checks on the running server, pinned runtime, plugin receipts, loaded plugins, managed runtime patches, optional JSON configs in `config/`, `.pui-runtime.json`, login autostart and OS update schedule status, partial recovery directories, and `git` availability.
- **Update (offline):** Stop the server first (`npm run stop`), run `npm ci` after changing checkout versions, then run `npm run update` to install the checkout's plugins and reapply managed runtime patches.
- **Update (idle-wait):** `npm run update -- --auto [--timeout 120] [--ref <tag|branch>]` (alias `--wait-idle`) optionally checks out a validated ref in a clean git checkout, waits until `pi-roam status` reports no active workers, stops the server, applies plugins and patches, and restarts the server automatically. If applying the new release or restarting fails after the plugin receipt changes, it attempts to roll back managed plugins and restart the prior server. Outcomes are logged to `.pui-releases/last.log`; check it if manual recovery is needed.
- **Rollback:** Swaps installed plugins with the last archived set while leaving the runtime, dependencies, sessions, and config unchanged.
- **Remove:** Archives managed plugins, removes `.pui-runtime.json`, and restores `.pui-original` runtime backups while preserving unrelated plugins and instance data. Use `rollback` to undo removal or `update` to reinstall.
- **Standalone and autostart removal:** `npm run uninstall:standalone` removes a standalone copy only when its `.pui-roam-runtime` marker is valid. `npm run autostart:disable` disables and removes the OS autostart entry only when its canonical SHA-256 integrity marker matches verbatim; user-modified or foreign entries are preserved.

After an offline update, rollback, or restoration, run `npm start` and `npm run doctor`. The check fails if a managed runtime patch or icon has drifted. Run `npm test` from the checkout for the automated test suite. See the [patch reference](docs/patches.md#lifecycle-locking-standalone-and-autostart) for locking and interrupted-maintenance recovery rules.

**Upgrading custom apps to v1.0.3.** If your app uses `appView.dictionary`, [group its messages by locale](docs/app-messages-patch.md#upgrading-to-v103) within each namespace. The old flat format is no longer supported.

**Upgrading custom apps to v1.0.2.** If your plugin only calls `appView`, [register the app](docs/app-navigation-patch.md#register-an-app-in-v102) with `appServer(self, id)` in the same plugin's server facet when you update the runtime. Use the ID of the web view. Without a matching registration the app is unavailable, even through a direct app link.

## Update PUI Roam

**Updates are manual by default.** A Pi Owner can open **Global → Settings → This Pi → PUI Roam updates**, choose **Check for updates**, then **Update now** when a newer release is available and maintenance is idle. The [Updates plugin](plugins/pui-updates/README.md) launches a detached process. Reconnect after the restart and reopen the panel to see the outcome.

From a clean Git checkout, check the latest stable `vX.Y.Z` tag and then install it with these commands.

```sh
npm run self-update -- --check
npm run self-update
```

For a standalone install, use `pui-roam self-update --check` and `pui-roam self-update`. The updater builds and verifies the release before stopping a running Pi. It waits for idle workers, switches the runtime and managed plugins, restarts a previously running server and runs `doctor`. A stopped Pi stays offline. A successful Git update leaves HEAD detached at the selected commit.

| Option | Effect |
| --- | --- |
| `--check` | Report the selected release without installing it. |
| `--json` | Return JSON. Use `npm run --silent self-update -- --check --json` to suppress npm's banner. |
| `--ref <tag-or-branch>` | Select a specific ref. For branches and non-release tags, the package version is checked during staging. |
| `--repo <url-or-path>` | Use a trusted, credential-free Git URL or absolute path. Defaults to checkout `origin` or the standalone copy's saved source, falling back to the PUI Roam repository for standalone installs. |
| `--timeout <seconds>` | Wait up to this long for idle workers (default 120 seconds). |
| `--force` | Allow the same or an older version. Ownership and collision checks still apply. |

Local custom plugins, `config/` and Roam data stay in place. If an unmanaged plugin conflicts with an incoming directory or manifest name, the update stops. If switching or verification fails, the updater attempts to restore the previous runtime and managed plugins. Check `.pui-releases/last.log` for recovery details.

### Automatic updates

Choose one schedule if you want automatic updates. Both start disabled.

- **In Roam**, turn on **Automatic updates** in the same Pi Owner panel. The running server checks every 24 hours by default, even with the browser closed. This works on Windows, macOS and Linux VPS hosts without systemd or cron. Turn it off in the panel.
- **Through the OS**, run `npm run autoupdate:enable` for daily checks or `npm run autoupdate:enable -- --interval 12` for a 12-hour interval. Options include `--interval` (1–168 whole hours), `--app-dir`, `--repo`, `--timeout` and `--pi`. Linux uses a systemd user timer with automatic crontab fallback, macOS a LaunchAgent and Windows a Scheduled Task. Run `npm run doctor` to inspect status and `npm run autoupdate:disable` to remove the managed schedule. Modified or foreign entries are preserved.

## Work across apps

New projects and sessions created from a standard app sidebar use that app. Older sessions without an assignment follow their project's app. Standalone sessions and top-level projects without an assignment default to Coding.

To move standalone sessions out of Coding, open one session's **Settings → Manage → Move…**. Under **Move to another app**, choose a destination and select the other sessions to include. Choose **Review access**, check the changes for people and providers, then confirm within two minutes. If no destinations appear, check the [transfer permissions](docs/app-roles-patch.md#moving-to-another-app) and whether another listed app is available.

The selected items open in the new app and keep their location and direct grants. When you transfer a project, descendants that inherit its app follow it. Those with their own assignment keep it. Changing **Opens with** alone leaves ownership and permissions unchanged.

For a combined sidebar, a Global Admin can turn on **Global → Settings → Apps → Show projects and sessions from all apps**. The switch applies to everyone on this Pi and leaves permissions unchanged.

Run the server through PUI Roam to enforce [app roles and provider restrictions](docs/app-roles-patch.md#storage-and-maintenance). Before switching to an unpatched server, review Global roles, direct grants and provider workspace scopes.

## Try a workflow

Send `/goal --tokens 10k Investigate the failing tests and verify a fix` in the composer. Ask the parent to delegate independent work, collect the reports, and verify the result.

The [goal strip](plugins/pui-goals/README.md#goal-strip) above the message field shows the objective, status and active time until the goal completes or stops. **Pause** sends `/goal pause` and **Continue** sends `/goal resume`. Send `/goal stop` to end the goal early. Use Roam's abort action to interrupt an in-flight call.

The [goal plugin](plugins/pui-goals/README.md) keeps state in the conversation. The same model reviews proposed completion against evidence. Automatic turns have no default cap; three turns without successful work pause the goal. Optional `pi-goal.json` in `config/` customizes defaults and continuation limits. Commands and generated reports can incur charges; a token budget is checked after each response and excludes the final report.

Every new [subagent spawn](plugins/pui-agents/README.md) requires a separate `profile`, even if the name starts with a role. Only existing children from older releases use name prefixes to recover a profile.

| Example name | Profile | Work | Available tools before further restrictions |
| --- | --- | --- | --- |
| `test-failures` | `explorer` | Inspect code and Git or research web sources | Read, file search, Bash, `load_skill`, and web research |
| `pagination-fix` | `worker` | Implement and test a decided change | Read, file search, Bash, `load_skill`, edit, and write |

Explorer's inspection-only rule is an instruction and cannot prevent writes through Bash. Neither built-in role receives browser tools. The parent uses `pui_collect` to retrieve child reports. Background admission defaults to 128 active and 512 queued per worker.

If a server restart [interrupts a foreground wait](plugins/pui-agents/README.md#interrupted-waits), the child's report can wake the parent even after its turn ends.

Ask “Create a session called Greeting and say hello there.” The answer stays in Greeting. If the sending agent has read access, ask it to “Read the latest reply in Greeting.”

To identify an existing session precisely, open its **…** menu in the Coding sidebar and choose **Copy ID**. Paste that ID into a request such as “Read the last three messages in session …”. [Peer session tools](plugins/pui-native/README.md) also accept local session links. The optional manual shortcuts stay out of slash autocomplete.

Background shell commands use Roam's native `pi.terminals` plugin directly. [File search](plugins/pui-files/README.md) provides workspace-contained regex and glob search honoring `.gitignore`.

## Components

PUI Roam builds on open-source projects from the Pi and Roam ecosystem. Thank you to everyone who builds, documents, reviews, and maintains them.

| Upstream project | Role in PUI Roam |
| --- | --- |
| [`@earendil-works/pi-roam`](https://github.com/earendil-works/pi) 1.12.0 | Local server, Coding app, Durable workers, and native Roam plugins |
| `node` 26.15.1 | Pinned private Node.js executable for CLI, standalone shims, and autostart |
| [`pi-web-access`](https://github.com/nicobailon/pi-web-access) 0.49.0 | Anonymous Exa search, DuckDuckGo fallback, and HTTP(S) fetching |
| [`@playwright/mcp`](https://github.com/microsoft/playwright-mcp) 0.0.88 | Isolated headless Chrome browser automation per session worker |
| [`jalco.ask`](plugins/jalco-ask/UPSTREAM.md) 0.3.0 | Blocking questions, confirmations, picks, inputs, and Add to chat |
| [`pi-roam-user-recovery`](plugins/pi-roam-user-recovery/UPSTREAM.md) 1.0.0 | Owner-issued single-use sign-in links for existing non-owners |
| [d0nperinion’s Russian catalogs](plugins/pui-translations/UPSTREAM.md) | Russian interface messages and built-in plugin descriptions adapted for Pi Roam 1.12.0 |
| [Jan Bureš's Usage](plugins/pui-usage/README.md) 0.1.0 (adapted) | Plan limit polling, Usage page, footer integration, and Codex Fast mode |
| [narumiruna auto-title](plugins/pui-session/README.md) (adapted) | First-prompt automatic session title generation |

See the [component reference](docs/components.md) for all 13 managed plugins and the repository layout.

## Configuration and patches

Optional settings live in `<managed-root>/config/`. Plugins locate this directory relative to their installation even after a desktop restart, and `pui-research` resolves MCP modules through `<managed-root>/.pui-runtime.json` with a fallback to a verified standalone install. Editing managed plugin copies directly causes receipt checks to fail.

- **[Patch reference](docs/patches.md):** managed runtime overlays, `.pui-original` backup/restore rules, optional JSON config schemas, icon artwork and macOS `Assets.car` rebuild steps, and lifecycle locking
- **[Component reference](docs/components.md):** upstream packages, managed plugins, and repository layout
- **[Differences from Pi Web PUI](docs/differences-from-pui.md):** architecture, workflow, and feature differences from Pi Web PUI

Key operational and security notes (see each plugin README for full schemas):

- **Account recovery ([`pi-roam-user-recovery`](plugins/pi-roam-user-recovery/README.md)):** enabled by default under **Global → Settings → This Pi → Account recovery**. Any Pi owner can create a single-use link that signs the holder in as an existing non-owner. Verify the recipient before sharing the link privately; links expire after ten minutes and preserve existing sessions.
- **Model policy and subagents ([`pui-policy`](plugins/pui-policy/README.md), [`pui-agents`](plugins/pui-agents/README.md)):** configure `model-policy.json`, `reasoning-summaries.json`, `subagents.json`, or custom Markdown profiles in `~/.pi/agent/agents/`, `<managed-root>/config/agents/`, or `<cwd>/.pi/agents/`. Children inherit the parent model by default (no shipped mappings; untouched retired defaults in `_pui.defaultMappings` are dropped automatically). Dynamic discovery may still show blocked tools, and skill rules cannot prevent an allowed shell from reading files.
- **Session titles and goals ([`pui-session`](plugins/pui-session/README.md), [`pui-goals`](plugins/pui-goals/README.md)):** title generation can send the first substantive prompt to configured fallback models and incur charges; set `{"schemaVersion":1,"enabled":false}` in `session-titles.json` to disable auto-titling while keeping `session_recall`. Configure goal defaults and continuation limits in `pi-goal.json`.
- **Research ([`pui-research`](plugins/pui-research/README.md)):** customize search/fetch routing in `web-search.json`, and remove retired providers before upgrading to `pi-web-access` `0.49.0`. Worker restarts clear browser state and cached results; private snapshots can remain in the OS temporary directory.
- **Usage and Codex Fast ([`pui-usage`](plugins/pui-usage/README.md)):** **Read plan limits** is enabled by default on new installations (upgrades preserve saved settings). While an owner views a session, the footer can query the selected sign-in's provider automatically; owners can turn off plan reads under **Usage** without disabling local cost tracking. Setting `PUI_ROAM_CODEX_FAST=1` before launch requests priority on Codex Responses calls, which can cost more and may be ignored by providers.

Live provider behavior, full queue saturation, and cancellation during a restart still need manual validation.

## Skill discovery

In a Git repository, [`pui-policy`](plugins/pui-policy/README.md) discovers extra repository skills in `.claude/skills`, `.github/skills`, `.gemini/skills`, and `.codex/skills` from the working directory up to the nearest `.git` boundary alongside Roam's native `.pi/skills` and `.agents/skills` paths. Discovered skills are merged into `<available_skills>` without duplicates and loaded on demand via `load_skill({ name, reference? })`.

Roam's `@skill` composer autocomplete still reflects only `pi.prompt`'s built-in `.pi/skills` and `.agents/skills` directories. Skill policy rules cannot prevent an allowed shell from reading files directly.

## License

PUI Roam is released under the [MIT License](LICENSE). Upstream dependencies and vendored or adapted plugins retain their own licenses; see the `UPSTREAM.md` and `LICENSE` files in [`plugins/jalco-ask`](plugins/jalco-ask/UPSTREAM.md), [`plugins/pi-roam-user-recovery`](plugins/pi-roam-user-recovery/UPSTREAM.md), [`plugins/pui-translations`](plugins/pui-translations/LICENSE), [`plugins/pui-usage`](plugins/pui-usage/LICENSE), and [`plugins/pui-session`](plugins/pui-session/LICENSE). PUI Roam is an independent, unofficial project not affiliated with or endorsed by Earendil or Pi; the PUI Roam icon is adapted from Pi's block logo.

## Looking for skills to add into PUI Roam?

- [AGENTS.md: Evidence, Parallelization, Validation](https://github.com/Anbeeld/AGENTS.md)
- [WRITING.md: AI Writing Rules](https://github.com/Anbeeld/WRITING.md)
- [PROMPTING.md: AI Instruction Designer](https://github.com/Anbeeld/PROMPTING.md)
- [RESUME.md: AI Resume/CV Rules](https://github.com/Anbeeld/RESUME.md)

[![Support my work!](https://anbeeld.com/images/support.jpg)](https://anbeeld.com/support)
