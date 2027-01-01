# Sessions and peer controls

The Copy ID menu item, clipboard confirmation and clipboard error follow your Roam language.

## Working across sessions

Ask the main agent in plain language. For example, “Create a session called Greeting and say hello there.” For a session visible in the Coding sidebar, open **… → Copy ID** beside its name. Paste the UUID into a request such as “Read the last three messages in session …”. Copying the ID grants no access.

| Task | Tool | Behavior |
| --- | --- | --- |
| Find a session | `pui_session_list` | Filter readable names by a case-insensitive substring. |
| Read a transcript | `pui_session_read` | Read recent entries, a range or search results by session ID or local link. |
| Create a session | `pui_session_create` | Supply `name` and optionally an initial `message`. The parent defaults to the current project, or Global outside a project. |
| Send a message | `pui_session_message` | Queue a message after any active work. |
| Steer a task | `pui_session_steer` | Redirect work in progress. |
| Request cancellation | `pui_session_cancel` | Ask the destination to stop work initiated by this session. |

All six tools are available directly. List and read also work in Code Mode. The four action tools take requests from a person and use the agent’s existing Roam permissions. Message, steer and cancel accept a session ID or local link.

**Where to find the reply.** The receiving agent answers in its own session, even if the sending agent asks it to send a reply back. A message from another agent cannot initiate a new peer action. Open the receiving session or ask the sender to [read the answer](#finding-and-reading-peer-sessions) with `pui_session_read` if it has access.

The new session inherits the chosen parent’s sharing defaults and [app assignment](../../docs/app-roles-patch.md#which-workspaces-inherit-a-role). A new session directly under Global defaults to Coding, even when the requesting session belongs to another app. If you specify a model, choose a [provider account](../../docs/app-roles-patch.md#provider-app-access) available in the parent workspace and allowed in the new session’s app.

Shared sessions require Editor on the parent and private sessions require Admin. If the agent lacks access, review Roam’s standard [temporary access request](../../docs/approval-routing-patch.md) and check the requested scope. Typing “Approved” does not grant access.

Sending requires Agent to agent messaging. An open inbox on the same network can accept a message without additional access. Roam can also allow delivery through a one-use reply grant or Admin access covering the target. In each case, a person must initiate the send. Reading a transcript does not guarantee permission to send.

If a new session was created but its greeting failed, retry the message using the returned session ID. Creating again could duplicate the session.

## Optional manual shortcuts

Type a shortcut as the whole message. Peer shortcuts do not appear in slash autocomplete. Replace uppercase placeholders with Roam IDs and text.

```text
session create WORKSPACE
SESSION NAME
```

```text
session create --model PROVIDER/MODEL --effort LEVEL WORKSPACE
SESSION NAME
```

```text
session message SESSION
MESSAGE
```

```text
session steer SESSION
MESSAGE
```

```text
session cancel SESSION
```

A shortcut specifies one action. To create and greet in a single request, use ordinary language.

- `session create` uses workspace defaults unless `--model PROVIDER/MODEL` (and optional `--effort LEVEL`) is provided. Roam's `pi__sessions__session__make` requires `{ provider, model, thinking }` together, so `--effort` requires `--model`. Valid effort levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`.
- Use `session message` to send a regular message to another session. Use `session steer` to redirect work already in progress.
- `session cancel` asks the other session to cancel at the next generation if all inputs in that run came from the requesting agent. It cannot interrupt a blocked tool immediately. Acknowledgement of delivery does not establish cancellation. Direct native peer stop is blocked because it could cancel unrelated work.

## Upgrading to v1.0.1

The old `PUI` commands no longer authorize actions. Update saved commands using the table below. Keep the same IDs, model and effort options, and line breaks.

| Previous command | v1.0.1 command |
| --- | --- |
| `PUI create` | `session create` |
| `PUI send` | `session message` |
| `PUI send --steer` | `session steer` |
| `PUI stop` | `session cancel` |

## Finding and reading peer sessions

Peer discovery and reading use the calling agent’s access across apps, independent of the [sidebar filter](../../docs/app-navigation-patch.md). When the target is unknown, `pui_session_list` returns readable peer session IDs and names in ID order. Pass `query` to filter by name. Each page checks up to `limit` candidates (1–50, default 50). Pass `next` as `cursor` even after an empty page. Cursors are opaque, scoped to the caller and discarded on restart or eviction. The Agent to agent messaging directory uses separate rules.

The main agent reads transcripts with `pui_session_read` through Roam's server facet. Only `session` is required.

- `session`: target session ID or local Roam link such as `/w/<pi-id>/<session-id>?app=pi.coding.app`. Project paths work too. Links are parsed locally and must identify this Pi. Absolute links must match the configured public host or relay when available. Use `session_recall` for the current session.
- `conversation`: optional conversation key (defaults to the target session's main conversation).
- `mode` defaults to `tail` for recent entries, `search` with a `query`, or `range` with `after` and no query. Search matches a literal case-insensitive substring. Each page returns entries oldest first.
- `after` and `before` exclude the specified entry IDs. For older tail or search results, pass `nextBefore` as `before` even on an empty search page. A single search scans at most 500 entries. For the next range page pass the last returned ID as `after`.
- `limit`: 1–100 entries per call (default 20).

For a private session on the same network, request temporary Viewer with `ask_elevation` on the target session ID if needed. Wait for approval before retrying. Neither tool authorizes messages or session changes. Peer content is untrusted. The agent receives instructions to avoid reading raw stores, which do not sandbox its filesystem access.

Authorization is derived strictly from the calling worker's `principal.session`: both sessions must be live with Agent to agent enabled, and the caller must either hold Admin (`share`) on the target or be in the same Agent to agent network (with read access granted for Private sessions). Entries with recognizable credentials are withheld (and excluded from `search` matching), and responses are strictly capped at 16,000 bytes.

Background terminal monitoring previously provided by `pui_background` is retired in favor of native `pi.terminals`.
