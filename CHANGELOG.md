# Changelog

## v1.0.4

- **[Update PUI Roam](README.md#update-pui-roam)** on Windows, macOS and Linux with `npm run self-update` in a Git checkout or `pui-roam self-update` in a standalone install. Check first with `--check`, get machine-readable output with `--json`, choose a release and source with `--ref` and `--repo`, set the idle wait with `--timeout` or reinstall an equal or older version with `--force`.
- The updater checks for `git` and `npm` up front, builds the release before stopping the server and waits for idle workers. It runs the new release under its bundled Node, handing the swap to a detached process on Windows when needed. A running Pi passes through `start` and `doctor` after the swap. If the switch fails, the updater uses atomic directory swaps to roll back both the runtime and managed plugins.
- Updates preserve local custom plugins, `config/` and Roam data. A custom plugin that shares a directory or manifest name with an incoming managed plugin blocks the update. Standalone installs also reject paths that overlap the managed root or Roam data directory.
- **[Updates](plugins/pui-updates/README.md).** Pi Owners can check for a release and choose **Update now** under **Global → Settings → This Pi**. The update runs in a detached process. The new `pui-updates` plugin (`pui.updates`, restricted by `admitOwner`) brings the managed plugin count from 12 to 13. All nine interface languages are supported.
- **[Automatic updates](README.md#automatic-updates)** are off by default. Pi Owners can schedule checks in the running server on Windows, macOS or a Linux VPS without systemd or cron. For an OS schedule, use `npm run autoupdate:enable` and `npm run autoupdate:disable`. Linux uses a systemd user timer with automatic crontab fallback, macOS a LaunchAgent and Windows a Scheduled Task. PUI Roam verifies canonical SHA-256 ownership markers and reports schedule status in `doctor`.

## v1.0.3

- **[Russian interface](README.md#choose-your-language).** Select **русский** in your language preferences or let Roam follow your browser. The Russian catalogs are adapted from [d0nperinion’s translation](plugins/pui-translations/UPSTREAM.md).
- PUI controls now follow your language across all nine supported locales, including approval cards, project settings, goal controls, questions, account recovery and usage limits. The Plugins page also shows translated titles and descriptions for all 12 managed plugins.
- **[App-specific messages](docs/app-messages-patch.md)** now follow your Roam language preference. Changing languages updates open apps immediately. Where an app has no matching translation, you see Roam's usual wording.
- **Breaking change for app authors.** In `appView.dictionary`, [group messages by locale](docs/app-messages-patch.md#upgrading-to-v103) inside each namespace. Apps without a dictionary need no changes.
- A failing app formatter no longer skips a working Roam translation in your language. The shared text editor now uses the app's label for an agent cursor when the session name is hidden.

## v1.0.2

- **Apps now have their own layer.** Apps sit between Global and individual projects and sessions. Each app can have its own sidebar, roles and model provider access. For example, someone can be an Admin in Coding while remaining an Editor globally.
- **Home and the app switcher.** Home shows the listed apps you can open, including Coding when allowed. The app switcher and direct app links also check registration and access.
- **App sidebars.** By default, each [sidebar](docs/app-navigation-patch.md) shows the current app's projects, sessions, pins and archives. A session can belong to a different app from its project. In that app, the project appears as a read-only path. A Global Admin can restore combined sidebars for everyone in **Global → Settings → Apps**.
- **[Move to another app](docs/app-navigation-patch.md#move-to-another-app)** transfers one project or up to 1,000 sessions with the same parent and source app. **Review access** shows changes for people and providers across active workspaces. Locations, direct grants and explicit app assignments on descendants stay intact.
- Pi Owners can assign [app roles](docs/app-roles-patch.md) in **All people** and map custom workspace types to apps. Top-level projects and standalone sessions without an app assignment default to Coding. Changing **Opens with** alone leaves access unchanged.
- The server checks app restrictions alongside workspace permissions when people create, move, archive, restore or remove workspaces. **Share** explains where to change inherited Admin access.
- Pi Owners can [restrict each model provider account to selected apps](docs/app-roles-patch.md#provider-app-access). Unrestricted accounts allow current and future apps within the account's workspace scope. Once restricted, only checked apps can use the account.
- Agent requests use the session's app. Project, session and defaults forms clear unavailable accounts without choosing a replacement. Ordinary move previews warn about provider access lost at the destination.
- **[Goal strip](plugins/pui-goals/README.md#goal-strip).** The composer now shows the start of the current goal, its status and active time. Pause or continue the goal without disturbing your draft.
- Pending [temporary access requests](docs/approval-routing-patch.md) reach other eligible approvers if all current recipients lose eligibility. Approvers can revoke their own grants under **Your preferences → Temporary grants** even after losing workspace access. This includes Admin grants that remain active after the original request is deleted.
- **[Interrupted subagent waits](plugins/pui-agents/README.md#interrupted-waits).** If a restart interrupts a foreground `spawn` or `send`, the parent can now receive the child's report when it finishes, even after the parent's turn ends. Recovery never repeats the delegation.
- **Custom app upgrade required.** Plugins that use `appView` must [register the same app ID](docs/app-navigation-patch.md#register-an-app-in-v102) with `appServer(self, id)` in their server facet.
- **Subagent API change.** Every new [spawn](plugins/pui-agents/README.md) requires a `profile` alongside `name` and `task`. Choose `explorer`, `worker` or an enabled custom profile and give the child any valid name. Update scripts that relied on name prefixes. Existing children recover their profile from the old naming rules. Pi's tool descriptions, examples and delegation instructions now reflect these rules.
- App authors can supply a [`dictionary`](docs/app-messages-patch.md) for built-in labels, hints and accessible names inside their app. Other views keep the user's language.
- `npm run doctor` now exits with an error if a managed runtime patch or icon has drifted. It leaves the affected files untouched.

## v1.0.1

- When [temporary agent access](docs/approval-routing-patch.md) expires in an idle session, PUI Roam records the notice without starting a model response. The model sees the notice the next time you send a message. If the agent is already working, the notice still steers the active run.
- Ask for [peer session actions](plugins/pui-native/README.md) in plain language, including creating a session and sending its first message together. The agent uses Roam's existing roles and access requests.
- A peer answers in its own session, even when the sending agent asks for a reply. With read access, the sender can retrieve the answer using `pui_session_read`.
- Find readable sessions by name, copy a session's ID from its **…** menu and search its transcript by ID or local link. List and read tools also work in Code Mode.
- The optional [manual shortcuts](plugins/pui-native/README.md#optional-manual-shortcuts) are `session create`, `session message`, `session steer` and `session cancel`. They no longer appear in slash autocomplete. [Update saved commands](plugins/pui-native/README.md#upgrading-to-v101) that still use the retired `PUI` syntax.
