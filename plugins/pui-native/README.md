# Sessions and peer controls

Type `/` in a new or existing session and filter by `/pui`, `/create`, `/send`,
`/steer` or `/stop`. Selecting a peer suggestion inserts the literal `PUI`
prefix and command. Supply the arguments before sending.

Use these as the whole message in a session. Replace uppercase placeholders with Roam IDs and text. The assistant can discover IDs with the native list tools.

```text
PUI create WORKSPACE
SESSION NAME
```

```text
PUI create --model PROVIDER/MODEL --effort LEVEL WORKSPACE
SESSION NAME
```

```text
PUI send SESSION
MESSAGE
```

```text
PUI send --steer SESSION
MESSAGE
```

```text
PUI stop SESSION
```

One matching tool call may run per command.

- `PUI create` uses workspace defaults unless `--model PROVIDER/MODEL` (and optional `--effort LEVEL`) is provided. Roam's `pi__sessions__session__make` requires `{ provider, model, thinking }` together, so `--effort` requires `--model`. Valid effort levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`.
- `PUI send` permits a peer send without steering (`steer: false` or omitted). `PUI send --steer` permits a steered peer send (`steer: true`).
- `PUI stop` asks the other session to cancel at the next generation if all inputs in that run came from the requesting agent. It cannot interrupt a blocked tool immediately. Acknowledgement of delivery does not establish cancellation. Direct native peer stop is blocked because it could cancel unrelated work.

## Finding and reading peer sessions

When the target is unknown, `pui_session_list` returns readable peer session IDs and names in ID order. Each page checks up to `limit` candidates (1–50, default 50). Pass `next` as `cursor` even after an empty page. Cursors are opaque, scoped to the caller and discarded on restart or eviction. The Agent to agent messaging directory uses separate rules.

The main agent can call `pui_session_read` to read another session's transcript through Roam's server facet without exposing raw SQLite files (safe on both local and remote machines):

- `session`: target session ID or local Roam link such as `/w/<pi-id>/<session-id>?app=pi.coding.app`. Project paths work too. Links are parsed locally and must identify this Pi. Absolute links must match the configured public host or relay when available. Use `session_recall` for the current session.
- `conversation`: optional conversation key (defaults to the target session's main conversation).
- `mode`: `"tail"` (newest entries, oldest-first), `"range"` (ascending between `after` and `before` entry IDs), or `"search"` (literal case-insensitive substring matching requiring `query`).
- `limit`: 1–100 entries per call (default 20).

For a private session on the same network, request temporary Viewer with `ask_elevation` on the target session ID if needed. Wait for approval before retrying. Neither tool authorizes messages or session changes. Peer content is untrusted. The agent receives instructions to avoid reading raw stores, which do not sandbox its filesystem access.

Authorization is derived strictly from the calling worker's `principal.session`: both sessions must be live with Agent to agent enabled, and the caller must either hold Admin (`share`) on the target or be in the same Agent to agent network (with read access granted for Private sessions). Entries with recognizable credentials are withheld (and excluded from `search` matching), and responses are strictly capped at 16,000 bytes.

Background terminal monitoring previously provided by `pui_background` is retired in favor of native `pi.terminals`.
