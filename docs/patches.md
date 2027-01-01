# PUI Roam patches

PUI Roam owns the runtime overlays, plugin receipts, configuration schemas, icon pipeline, and lifecycle wrappers that compose Pi Roam `1.12.0` with PUI plugins without maintaining a fork. The [component reference](components.md) lists upstream packages, managed plugins, and the repository layout.

## Managed files and state

Each managed instance lives at `<managed-root>`: by default `~/.config/pi/server/<name>` for a named Pi (Linux honors `XDG_CONFIG_HOME`, and `<name>` defaults to `pui-roam`), or the absolute directory set in `PUI_ROAM_DIR`. The directory contains:

- `<managed-root>/.pui-roam`: dedicated instance marker (`1\n`); setup refuses an unmanaged named Pi with existing config or data, and directory mode requires an empty directory on first setup.
- `<managed-root>/.pui-runtime.json`: JSON pointer (`{ schemaVersion: 1, modulesDir }`) refreshed on `setup`, `update`, `rollback`, `start`, `restart`, and `login`, and deleted on `remove`, so `pui-research` locates MCP dependencies even after Roam.app restarts without launcher environment variables.
- `<managed-root>/.pui-busy/owner.json`: active operation lock recording `{ pid, command, startedAt }`. A stale lock is reclaimed automatically only when the recorded PID is provably dead (`ESRCH`) and no partial `release-*` or `.pui-install-*` recovery directory exists.
- `<managed-root>/.pui-releases/`: release state containing `active.json` (SHA-256 plugin receipts), archived `release-*` snapshots for `rollback`, and `last.log` (recorded on `setup`, `update`, `rollback`, `remove`, `--auto` updates and `self-update` maintenance).
- `<managed-root>/plugins/<plugin>/`: exact copies of the 13 managed plugins under `plugins/`, verified against `active.json` before startup and maintenance. The [peer session tools](../plugins/pui-native/README.md) use `pui-native` worker and server facets. Its web facet adds **Copy ID** through Roam’s session menu extension point without a runtime patch or slash suggestions.
- `<managed-root>/config/`: optional user-owned JSON configuration files and custom agent profiles (`agents/*.md`). PUI Roam never overwrites user config files; `doctor` validates existing optional JSON files against `scripts/config-schemas.js`.
- `node_modules/@earendil-works/pi-roam/`: exact-match runtime overlays applied by [`scripts/branding.js`](../scripts/branding.js). Existing modified files are backed up once as `<file>.pui-original`; newly added icon files are marked with `<file>.pui-created`.
- Standalone runtime directory (opt-in): `%LOCALAPPDATA%\pui-roam\app` on Windows or `~/.local/share/pui-roam/app` on macOS/Linux (or `--dir <path>`), containing `.pui-roam-runtime` (`owner: "pui-roam-standalone"`, `schemaVersion: 1`, optional `repoUrl`) and a launcher shim (`pui-roam.cmd` / `pui-roam`).
- OS login autostart entry (opt-in): Windows Startup `PUI-Roam.vbs`, macOS `~/Library/LaunchAgents/com.pui.roam.plist`, or Linux `~/.config/systemd/user/pui-roam.service`, each carrying a canonical SHA-256 integrity marker (`pui-roam-autostart-v1`).

## Managed runtime patches

`npm run setup` and `npm run update` apply [`scripts/branding.js`](../scripts/branding.js) against the pinned `@earendil-works/pi-roam` `1.12.0` tree while preserving Pi Roam's package version `1.12.0` for plugin peer checks. Before writing any file, the patcher verifies every exact upstream anchor across all overlays; an anchor mismatch aborts without partial writes. On later updates, overlays replay from each file's pristine `.pui-original` backup.

Restart the PUI-launched server after updating so Roam rebuilds its web bundle. Starting the same Pi directly from upstream `Roam.app` runs upstream Roam without these local runtime patches. `npm run doctor` checks every managed overlay and icon and exits with an error on drift. It leaves the affected files untouched. Offline `npm run remove` restores all `.pui-original` backups and deletes `.pui-created` icon files. Plugin-only `npm run rollback` leaves runtime overlays in place.

### Feature overlays

Each behavioral runtime overlay has a dedicated contract covering scope, permissions, maintenance, and upgrade steps:

- **[Subagent profiles and recovery](subagent-profiles-patch.md)** require an explicit profile at spawn, store its key with the child conversation, align Pi's prompts with PUI delegation rules and recover missed reports after interrupted foreground waits.
- **[App registration](app-navigation-patch.md)** pairs a plugin's server-side `appServer(self, id)` declaration with its `appView`. Existing web-only apps need this declaration to open. Home and the app switcher show listed apps available to the current person. The server validates app choices for settings, creation and transfers.
- **[App roles](app-roles-patch.md)** add one inheritance step below Global. The nearest explicit assignment determines the app, with the top-level workspace type supplying the default. Pi Owners manage roles and custom type mappings in **All people**. An explicit **None** blocks the app for people without Global Admin. The server checks app restrictions alongside workspace permissions for creation, moves, archiving, restoration and removal.
- **[Provider app access](app-roles-patch.md#provider-app-access)** restricts individual accounts within their workspace scope. Unrestricted accounts show every app checked. Clearing the last checkbox blocks every app. The server checks the destination app for new projects and sessions and the session's own app for agent requests. Move previews include provider access lost at the destination.
- **[Project and session navigation by app](app-navigation-patch.md)** scopes the tree, pins and archives to the current app by default. Projects in other apps appear only as paths to accessible descendants. Global Admins can enable a combined view for everyone. Updates restore the original `plugins/sessions/sessions-here.ts` so the local session switcher uses the same rules as the tree.
- **[App transfers](app-navigation-patch.md)** add an access review to **Move**. Confirmation changes the app assignment and **Opens with** for selected items. Their parent, direct grants and explicit assignments on descendants stay intact. Editing **Opens with** separately never transfers ownership.
- **[App-specific messages](app-messages-patch.md)** let apps override built-in labels, hints and accessible names by locale. For each key, Roam checks the app's `appView.dictionary` for the current locale and its parents before using the standard catalogs.
- **[Temporary agent access and approval routing](approval-routing-patch.md)** supports all four roles in `ask_elevation` and stores lower-role grants in `pui-role-grants`. The eligible turn initiator gets first choice. If no recipient can answer, eligible people at the target can respond. Approvers can revoke their own grants from account preferences even if they lose workspace access or an Admin grant outlives its request. Access expiry steers an active run or adds a passive transcript entry to the next turn’s context.
- **[Project defaults](project-defaults-patch.md)** ([`project-policy.js`](../scripts/project-policy.js), [`project-identity.js`](../scripts/project-identity.js), [`project-web.js`](../scripts/project-web.js)): adds **Project defaults** above **Session defaults** in Global and project settings, stores workspace preferences in `pui-project-defaults`, and attributes private project creation to the initiating person.
- **[Model visibility](model-visibility-patch.md)** ([`model-visibility.js`](../scripts/model-visibility.js) + [`pui-model-visibility`](../plugins/pui-model-visibility/README.md)): lets Pi Owners hide specific models per provider kind from everyone's pickers while keeping existing sessions and full model details intact.
- **[Goal strip](../plugins/pui-goals/README.md#goal-strip)** ([`goal-strip.js`](../scripts/goal-strip.js)) adds the optional `pui.goals.strip-v1` component after existing notices in the header of `plugins/transcript/session-composer.tsx`. The composer passes `session`, `conversation` and its own `send` callback. The plugin reads goal state under session access checks and sends commands to the agent with `whenBusy: "steer"`. Without the plugin or an unresolved goal, the header stays unchanged.
- **[Usage footer hook](usage-footer-patch.md)** ([`usage-footer.js`](../scripts/usage-footer.js)): exposes `local.usage.cost-v1` inside `plugins/transcript/figures.tsx` so [`pui-usage`](../plugins/pui-usage/README.md) can render plan percentages above Roam's native cost breakdown, with automatic fallback when the plugin is absent.
- **[OpenCode Go plan limits helper](usage-provider-patch.md)** ([`usage-provider.js`](../scripts/usage-provider.js)): adds `puiGoKeyBinding` in `plugins/providers/contract.server.ts` so Usage can authorize plan-limit reads for standard `apiKey`-only OpenCode Go entries in `models.json`.

### Interface translations

Roam accepts one catalog per namespace and locale. [The translation overlay](../scripts/ui-translations.js) merges PUI wording into the built-in `plugins/translations/web.ts` catalogs before registration for `de`, `es`, `fr`, `ja`, `ko`, `zh-Hans` and `zh-Hant`. The managed [Russian plugin](../plugins/pui-translations/README.md) merges the same keys into its [adapted Russian catalogs](../plugins/pui-translations/UPSTREAM.md), which already carry PUI branding on Home and onboarding.

When changing a runtime message, update the English text in its feature overlay and the eight translations in `scripts/ui-translations.js`. From the repository root, run `npm exec -- node scripts/generate-russian-ui.js` to regenerate [runtime.ts](../plugins/pui-translations/runtime.ts). This keeps the installed plugin independent of the checkout. For a managed plugin's own messages, update its local catalogs and keep its title and description in [plugin-texts.ts](../plugins/pui-translations/plugin-texts.ts) in sync with its manifest.

Run `npm test`. The [coverage check](../tests/translation-coverage.test.js) compares each locale with the patched English runtime (3,537 keys in 41 namespaces) and checks titles and descriptions for 44 built-in and 13 managed plugins. The [plugin UI](../tests/plugin-ui.test.js) and [Ask and Usage](../tests/ask-usage-localization.test.js) tests check the plugins’ own catalogs separately. These checks cover interface messages. Agent prompts, tool instructions, logs and user content retain their original text.

### Branding, labels, and PUI Roam mark

[`scripts/branding.js`](../scripts/branding.js) and [`scripts/icons.js`](../scripts/icons.js) apply the visual identity overlays:

- `src/web/public/manifest.webmanifest`: sets `"name"` and `"short_name"` to `"PUI Roam"` and adds `?v=<ICON_VERSION>` versioned icon URLs (including `maskable-512.png`).
- `src/web/public/icons/`: replaces `favicon.svg`, `apple-touch-icon.png`, `icon-192.png`, and `icon-512.png` (backing up originals as `.pui-original`) and installs `maskable-512.png` (marked `.pui-created`).
- `dist/main.js`, `dist/src/server.js`, `dist/src/installable.js`: exact-match replacements for `<title>PUI Roam</title>`, `apple-mobile-web-app-title`, versioned favicon/apple-touch links, maskable icon route registration, and the CLI startup banner (`PUI Roam on ...`).
- `plugins/sign-in/link-page.ts` and `plugins/sign-in/relayed.ts`: `<title>PUI Roam</title>`.
- `plugins/home/first-run.tsx`: keeps an exact anchor on `import { Hero } from "./hero.tsx";` so upgrades replay the pristine backup and revert older Hero redirects.
- `plugins/home/` (`intro.tsx`, `building-logo.tsx`, `messages.ts`), `plugins/onboarding/messages.ts`, and localized catalogs under `plugins/translations/catalogs/{de,es,fr,ja,ko,zh-Hans,zh-Hant}/{home,onboarding}.ts`: replaces `Pi Roam` labels and `aria-label="Pi Roam"` with `PUI Roam` while keeping the upstream `ROAM` wordmark and localized tagline.
- `dist/src/api/v1/web/pi-mark.js`, `src/api/v1/web/pi-mark.ts`, `plugins/home/intro-blocks.ts`, and `plugins/home/hero.module.css`: renders the [PUI Roam mark](../assets/icons/logo.json) in `PiMark`, the settled home symbol, and the falling-block intro animation while preserving Roam's motion and reduced-motion behavior.

## Optional instance configuration

Optional user-managed settings live in `<managed-root>/config/`. Plugins resolve this directory relative to their installed `plugin.json` (with an optional `PUI_ROAM_CONFIG_DIR` override). `npm run doctor` validates every present optional JSON file against [`scripts/config-schemas.js`](../scripts/config-schemas.js):

| File | Owner plugin | Purpose |
| --- | --- | --- |
| `model-policy.json` | [`pui-policy`](../plugins/pui-policy/README.md#model-policyjson) | Provider-grouped exact-model `tools` and `skills` `allow`/`deny` rules (`schemaVersion: 1`). Missing file is unrestricted; malformed file blocks tool calls. |
| `reasoning-summaries.json` | [`pui-policy`](../plugins/pui-policy/README.md#reasoning-summariesjson) | Per-model OpenAI/Azure/Codex Responses summary modes (`auto`, `concise`, `detailed`, `none`). Qualified `provider/model` keys take precedence. |
| `session-titles.json` | [`pui-session`](../plugins/pui-session/README.md) | Ordered list of up to 4 model selectors for first-prompt naming, or `{"schemaVersion":1,"enabled":false}` to disable auto-titling while keeping `session_recall`. |
| `subagents.json` | [`pui-agents`](../plugins/pui-agents/README.md#subagentsjson) | Custom subagent model mappings, `_pui.defaultMappings` retirement tracking, `maxConcurrent` (1–128, default 128), and `maxQueued` (positive integer, default 512). |
| `pi-goal.json` | [`pui-goals`](../plugins/pui-goals/README.md#pi-goaljson) | Default `completionReview.enabled`, `completionSummary.enabled`, `continuationLimits.noProgressTurns` (default 3), and `continuationLimits.automaticTurns` (`null` or positive integer). |
| `web-search.json` | [`pui-research`](../plugins/pui-research/README.md#web-searchjson) | `searchRouting`, `fetchRouting`, and `workflow` overrides for `pi-web-access` `0.49.0` (`proxy` keys are rejected). |

Custom subagent profiles (`*.md`) are also discovered from `$PI_CODING_AGENT_DIR/agents/`, `<managed-root>/config/agents/`, and `<cwd>/.pi/agents/` (highest priority). See [Custom agent profiles](../plugins/pui-agents/README.md#custom-agent-profiles).

## Icon artwork and macOS icon catalog

[`assets/icons/logo.json`](../assets/icons/logo.json) defines the 4×4 2A Stride block mark in emerald (`#44A579`), coral (`#E48A7A`), and yellow (`#EAB65D`). The mark is adapted from Pi's block logo; PUI Roam is an independent, unofficial project.

After editing `logo.json`, regenerate and verify the committed web, PWA, Apple touch, maskable, and macOS vector assets from the repository root:

```sh
npm run generate:icons
npm run check:icons
```

Bump `ICON_VERSION` in [`scripts/icons.js`](../scripts/icons.js) when changing shipped web icons so browsers and PWAs fetch updated URLs.

The standalone install also includes the compiled light and dark macOS icon catalog at [`assets/icons/macos/Assets.car`](../assets/icons/macos/Assets.car) (leaving a separate `Roam.app` unchanged). After editing [`logo.json`](../assets/icons/logo.json) or [`assets/icons/macos/PUI-Roam.icon`](../assets/icons/macos/PUI-Roam.icon), rebuild `Assets.car` on macOS 26+ with Xcode installed:

```sh
npm run generate:icons &&
out=$(mktemp -d) &&
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun --sdk macosx actool \
  --platform macosx --target-device mac --minimum-deployment-target 26.0 \
  --app-icon PUI-Roam --output-partial-info-plist "$out/info.plist" \
  --compile "$out" assets/icons/macos/PUI-Roam.icon &&
cp "$out/Assets.car" assets/icons/macos/Assets.car &&
node --test tests/pui-mac-icon.test.js
```

## Lifecycle, locking, standalone, and autostart

- **Version and drift gates:** `setup`, `start`, `restart`, `login`, `doctor`, and `update` verify bundled Node `26.15.1` and pinned `@earendil-works/pi-roam`, `pi-web-access`, and `@playwright/mcp` versions. A running server is accepted for stable Roam `>= 1.12.0` and `< 2.0.0`, with a warning whenever the running version differs from the pin.
- **Offline vs idle-wait updates:** `npm run update` requires the server to be stopped, verifies live plugin receipts, swaps in the checkout's plugins atomically, and reapplies runtime overlays. `npm run update -- --auto [--timeout 120] [--ref <tag|branch>]` (alias `--wait-idle`) optionally checks out a validated ref inside a clean git worktree, polls `pi-roam status` until no active workers remain, stops the server, updates plugins and overlays, and restarts the server. If applying the new release or restarting fails after the plugin receipt changes, it attempts to roll back managed plugins and restart the prior server. Check `.pui-releases/last.log` if manual recovery is needed.
- **Full release updates.** [`self-update`](../scripts/self-update.js) checks Git and npm, resolves a stable tag or explicit ref and acquires the instance lock for installation. The lock records a handoff digest so the updater can delegate work under the same lock. A sibling `.pui-update-*` directory holds the staged checkout, dependencies installed with `npm ci` and verified build. On Windows, a detached helper takes over the lock when the running Node executable would block the swap.
- **Switch and recovery.** After workers go idle, the updater rechecks ownership or checkout state and plugin receipts, then stops a running Pi. Atomic renames replace the standalone app or the checkout's `node_modules`. Git checkouts switch to the fetched commit with detached HEAD. The release's bundled Node applies managed plugins and patches, runs `start` if previously running and verifies with `doctor` (offline for a stopped Pi). On failure the updater attempts to restore the runtime, checkout, plugins, receipt, runtime pointer and previous running state. Preserve the staging directory if the log reports manual recovery.
- **Scheduled updates.** [`autoupdate:enable`](../scripts/autoupdate.js) schedules `self-update` for the selected target every 24 hours by default. Linux uses `systemd --user` with a user crontab fallback, macOS a LaunchAgent and Windows a Scheduled Task. `doctor` reports OS schedule status. Canonical SHA-256 markers (`pui-roam-autoupdate-v1`) protect managed files and cron blocks during replacement and `autoupdate:disable`. The [Pi Owner plugin](../plugins/pui-updates/README.md) stores its own schedule in the plugin database. Both schedules are opt-in.
- **Windows Python UTF-8:** On `win32`, [`scripts/roam.js`](../scripts/roam.js) defaults `PYTHONIOENCODING=utf-8` in spawned Roam child processes when neither `PYTHONIOENCODING` nor `PYTHONUTF8` is already set.
- **Recovery:** Check `<managed-root>/.pui-releases/last.log` and `<managed-root>/.pui-releases/active.json` if maintenance was interrupted. Confirm no server or maintenance process is active before recovering, and never delete partial recovery directories (`release-*` missing `receipt.json` or with `pending.json`, or `.pui-install-*`) before inspecting the instance state.
- **Standalone install:** `npm run install:standalone [-- --dir <path> --repo <url>]` stages a copy of `package.json`, `package-lock.json`, `assets/`, `scripts/`, `plugins/` (excluding `test`/`tests`), and `node_modules/` (excluding `.git`), writes `.pui-roam-runtime` and a launcher shim, and swaps atomically. `--repo` records a validated `repoUrl` for future updates. Installation rejects canonical paths overlapping the source checkout, managed root or Roam data directory in either direction. Self-update rechecks the managed root and data boundaries. `npm run uninstall:standalone` removes the directory only when `.pui-roam-runtime` validates.
- **OS login autostart:** `npm run autostart:enable [-- --app-dir <path>]` writes a launcher recording `PUI_ROAM_PI` or `PUI_ROAM_DIR` with a canonical SHA-256 integrity marker, refusing to overwrite unmanaged files. On Linux it reloads and enables `pui-roam.service` via `systemctl --user`. `npm run autostart:disable` removes the entry only when the integrity marker matches verbatim; modified or foreign entries are preserved.

## Files PUI Roam does not manage

- Roam's separate data directory (sessions, SQLite stores, provider sign-ins, and `models.json`)
- User-owned `<managed-root>/config/` files and agent profiles
- Local custom plugins (an incoming directory or manifest-name collision aborts self-update) and unrelated plugins installed in `<managed-root>/plugins/` or shared Pi plugin directories
- Unmanaged named Pis that already have config or data outside PUI Roam
- User-modified or foreign OS autostart and automatic update entries and unmanaged standalone directories
- Project `AGENTS.md`, `CLAUDE.md`, and `.pi/` files outside this repository
