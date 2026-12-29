# Changelog

## v1.0.1

- When [temporary agent access](docs/approval-routing-patch.md) expires in an idle session, PUI Roam records the notice without starting a model response. The model sees the notice the next time you send a message. If the agent is already working, the notice still steers the active run.
- Ask for [peer session actions](plugins/pui-native/README.md) in plain language, including creating a session and sending its first message together. The agent uses Roam's existing roles and access requests.
- A peer answers in its own session, even when the sending agent asks for a reply. With read access, the sender can retrieve the answer using `pui_session_read`.
- Find readable sessions by name, copy a session's ID from its **…** menu and search its transcript by ID or local link. List and read tools also work in Code Mode.
- The optional [manual shortcuts](plugins/pui-native/README.md#optional-manual-shortcuts) are `session create`, `session message`, `session steer` and `session cancel`. They no longer appear in slash autocomplete. [Update saved commands](plugins/pui-native/README.md#upgrading-to-v101) that still use the retired `PUI` syntax.
