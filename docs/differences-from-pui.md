# Intentional differences from Pi Web PUI

PUI Roam adapts PUI's workflow and guardrails to Pi Roam's Coding app, Durable worker runtime, and native clients. This comparison covers [PUI v1.5.4](https://github.com/Anbeeld/PUI/tree/v1.5.4) and Pi Roam `1.12.0`.

## Architecture, clients, and lifecycle

- **Backend/plugin-first instead of self-compiled desktop apps.** Pi Roam already ships native clients speaking its Host Bridge protocol, plus a browser/PWA UI. PUI Roam does not build `PUI.exe` / `PUI.app` WebView2/Swift wrappers (`Pui.cs`/`Pui.swift`) or Pi Web bundle patches (`#8782`, reasoning display, `/api/app-update`).
- **Named Pi default plus isolated directory mode.** Setup defaults to `--pi pui-roam` so `pi-roam list` and Roam's desktop apps discover the instance automatically; `PUI_ROAM_DIR` provides an isolated directory instance.
- **Environment-independent plugins.** Plugins locate `<managed-root>/config/` and MCP dependencies through `pluginFile("plugin.json")`, `.pui-runtime.json`, and the standalone runtime fallback so restarts triggered by Roam.app keep working without launcher env vars. Managed runtime patches (`scripts/branding.js`, `scripts/icons.js`, and its overlay modules; see [patches.md](patches.md)) apply only when started through PUI Roam's launcher.
- **npm scripts, standalone install, and opt-in autostart instead of `.ps1`/`.sh` installers.** Uses pinned bundled Node (`26.15.1`), offline-safe or idle-wait (`--auto`) updates with SHA-256 plugin receipts and atomic rollback, an optional self-contained standalone copy, and opt-in OS login autostart.
- **[Self-update](../README.md#update-pui-roam) for the server distribution.** Git checkouts and standalone installs share one CLI that stages the runtime and managed plugins together. Pi Owners can launch it from [Updates](../plugins/pui-updates/README.md) in Roam. Updates are manual by default. The running server or an OS scheduler can check for stable releases independently of login autostart.
- **No startup catalog refresh or Pi CLI migration.** Roam checks built-in provider catalogs every four hours while held and on manual refresh. PUI Roam does not migrate standalone Pi CLI credentials or sessions.

## Subagents (`pui-agents`)

Both distributions ship two built-in roles and no default model mappings. Explorer handles local inspection and web research. Worker edits files and runs local checks. Both have Bash access, so Explorer's read-only rule relies on instructions.

- **Parent model/thinking updates on existing subagents.** PUI Roam allows the main agent to call `pi__subagents__tools__update({ name, model })` to switch an existing subagent's model or thinking effort while keeping its conversation history (for example, to recover from quota exhaustion or provider errors). Tool permissions (`tools`) and workspace (`location`) remain fixed at spawn, and profile locks constrain model and thinking changes. Original PUI has no `update` tool and ignores model/thinking parameters on `resume`.
- **[Explicit subagent profiles](subagent-profiles-patch.md).** Every new spawn selects a profile independently of its name. Roam stores the key with the child conversation. Only older children without a key use the previous name matching rules.
- **[Interrupted waits](subagent-profiles-patch.md#interrupted-waits).** If a restart interrupts a foreground wait, Pi Roam can deliver the missed report to the parent without repeating the delegation.
- **Custom agent profiles in three scopes.** Discovers `.md` profiles from `$PI_CODING_AGENT_DIR/agents/` (default `~/.pi/agent/agents/`), `<managed-root>/config/agents/`, and `<cwd>/.pi/agents/` on the parent's execution machine (highest priority). Profile keys match exactly, ignoring case.
- **Persisted Durable queue and no per-spawn `max_turns`.** Background admission (128 active / 512 queued) and `pui_collect` reconciliation persist in Durable session state across worker restarts. Per-spawn `max_turns` is omitted because Roam's native `pi.subagents` does not expose a turn cap.
- **Flat delegation and parent-only child messaging.** Both vanilla Pi Roam (`scope: "main"` on `spawn`/`update`/`stop`) and original PUI (`@gotgenes/pi-subagents@27.0.0`) keep delegation flat. PUI Roam also keeps child `send` restricted to `to: "main"` rather than sibling-to-sibling chat, and blocks child `pi__sessions__session__configure`.

## Background tasks (`pi.terminals`)

- **Native `pi.terminals` instead of `@99percentpeople/pi-background-tasks`.** PUI Roam retired `pui-jobs` / `pui_background` in favor of Roam's native `pi.terminals` (`pi-env` daemon with interactive PTYs, restart persistence, Terminals UI pane, and 120-second wait). PUI's `node-pty` rebuild checks, `stop_all` button, and push `wakeAgent` are not needed.

## Peer sessions (`pui-native`)

- **Human requests.** In ordinary chat, the main agent uses `pui_session_create`, `pui_session_message`, `pui_session_steer` and `pui_session_cancel`. These use Roam's permissions. Exact manual shortcuts remain optional. Creation can include an initial message. If delivery fails, the new session ID is still available.
- **Cooperative cancellation.** PUI Roam blocks unscoped `pi__agent_to_agent__messages__stop` calls to protect unrelated work. `session cancel` sends a steered request. The target cancels at its next generation only if all inputs in that run belong to the caller.
- **[Server-mediated discovery and reads](../plugins/pui-native/README.md).** `pui_session_list` finds peers readable by the calling agent, optionally by name. The native **Copy ID** action in the Coding sidebar copies the selected session's UUID. `pui_session_read` accepts an ID or local Roam link and returns bounded transcript pages with recognizable credentials withheld. These tools replace PUI's local `sessionLogPath`. The caller's access can differ from the person's access.
- **[Temporary agent access](approval-routing-patch.md).** Roam's `ask_elevation` supports all four roles in PUI Roam. A private peer session can grant Viewer directly without granting access to its parent. If no recipient can still answer, the request goes to eligible people at the target. Approvers can revoke their grants from account preferences. Expiry reaches the active run or waits in context for the next turn.
- **Replies stay in the receiving session.** Unlike PUI's `session_start`, creating a peer session does not queue an automatic completion callback. The receiving agent answers locally. A sender with read access can retrieve the answer with `pui_session_read`.

## Goals (`pui-goals`)

- **[Goal strip](../plugins/pui-goals/README.md#goal-strip).** Roam shows the current conversation's objective, status and active time above the message field. **Pause** and **Continue** send goal commands separately from the draft.
- **Conversation-level `/goal` commands.** Because Roam's `SlashRewrites` is single-owner (`pi.prompt`), `/goal` controls travel as normal conversation messages processed by the worker rather than zero-token client-side slash intercepts.
- **In-turn closing report and two-step unreviewed confirmation.** The completion report runs in the closing turn rather than a separate idle tool-free request. Interactive `ctx.ui.confirm` is replaced by `/goal finish-unreviewed` followed by `/goal finish-unreviewed confirm` (unconfirmed offers expire on worker restart).

## Policy, skills, and file search (`pui-policy`, `pui-files`)

- **Dynamic code-mode `api()` visibility.** `pui-policy` filters direct tools, skill catalogs, and inline codemode inventories and blocks execution in `beforeTool`, but Roam's dynamic `api()` helper inside scripts can still list denied tool names.
- **Extra repository skills and composer autocomplete.** `.claude/skills`, `.github/skills`, `.gemini/skills`, and `.codex/skills` are discovered for `<available_skills>` and `load_skill`, while Roam's `@skill` composer autocomplete still reflects only `pi.prompt`'s built-in `.pi/skills` and `.agents/skills`.
- **Dedicated `pui_files` namespace.** Because vanilla Pi Roam has no built-in agent `grep`/`find`/`ls` tools, PUI Roam adds `pui_files` (`ls`, `find`, `grep` with regex, glob, `.gitignore`, workspace containment, symlink rejection, and sensitive-file exclusions) executed through Roam's `ExecutionEnv` (including remote machines).

## Session titles, usage, and questions (`pui-session`, `pui-usage`, `jalco-ask`)

- **Optional auto-title disable flag.** `session-titles.json` supports `{"schemaVersion":1,"enabled":false}` to disable automatic title generation while keeping `session_recall` active. Roam's `setName` API has no atomic compare-and-set.
- **Native accounts and plan limits.** Roam's built-in provider accounts replace `@narumitw/pi-accounts`. **Read plan limits** starts on for new installations and respects saved settings on upgrade. While an owner views a session, the footer checks the selected Claude, Codex or OpenCode Go account and shows available limits in the cost button. Open it for the plan details and calculated session cost. See [Usage](../plugins/pui-usage/README.md) for provider requests and controls.
- **Usage and Codex Fast.** Local spend history lives on the Usage page. Set `PUI_ROAM_CODEX_FAST=1` at launch for Codex Fast mode. The `/usage` and `/fast` commands are unavailable.
- **`jalco-ask` instead of `rpiv-ask-user-question`.** Uses `jalco.ask` 0.3.0 for structured questions/confirmations plus Roam's Add-to-chat selection quoting.

## Multi-user server and workspace controls

Because Pi Roam supports multiple signed-in people and shared workspaces, PUI Roam adds server-level controls with no single-user equivalent in Pi Web PUI:

- **[Registered apps](app-navigation-patch.md).** Home lists the apps a person can open, including Coding when allowed. Each plugin registers its app on the server and supplies a matching web view. The app switcher and direct links use the same access checks.
- **[App roles](app-roles-patch.md).** Pi Owners can assign a person a different role in Coding or a custom app. A session with its own app assignment uses that app's roles even inside another app's project. Changing **Opens with** leaves the assignment intact.
- **[Provider app access](app-roles-patch.md#provider-app-access).** Pi Owners can uncheck apps to block their use of a particular sign-in or compatible endpoint. The server checks the session's app when an agent requests a model.
- **[App sidebars and transfers](app-navigation-patch.md).** Each standard sidebar shows its own projects and sessions, with read-only paths through other projects where needed. A Global Admin can combine the sidebars for everyone. **Move** lets people review access changes and transfer a project or a batch of sessions between apps while keeping their location.
- **[Interface language](../README.md#choose-your-language).** Each person can follow their browser or choose a language in Roam. The [translations plugin](../plugins/pui-translations/README.md) adds Russian to Roam’s eight languages and translates managed plugin descriptions. PUI controls use the same language preference.
- **[App-specific messages](app-messages-patch.md).** Apps can customize built-in controls in each person's preferred Roam language without changing the wording in other apps.
- **[Model visibility](model-visibility-patch.md) (`pui-model-visibility`).** Pi Owners can hide specific provider models from everyone's pickers across all sign-ins of that provider kind while keeping existing sessions and model details intact.
- **[Project defaults](project-defaults-patch.md).** Admins can configure default project sharing (**Project defaults**) separately from **Session defaults** at Global or project level, while attributing private project creation to the initiating person.
- **[Account recovery](../plugins/pi-roam-user-recovery/README.md) (`pi-roam-user-recovery`).** Pi Owners can generate ten-minute single-use sign-in links to recover access for existing non-owners without changing their ID, roles, or history.
