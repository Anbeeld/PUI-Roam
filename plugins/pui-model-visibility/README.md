# Model visibility

The checklist, accessible checkbox labels and visibility errors follow your Roam language.

Owner-controlled model picker filtering (`pui.model-visibility`) for Pi Roam `1.12.0`.

- Pi Owners can open **Global → Settings**, select a provider, expand its model list, and clear checkboxes to hide models from everyone's pickers across all sign-ins of that provider kind.
- All models start visible, including newly added IDs. Only explicit exclusions are stored in the plugin's server table, and visibility persists across restarts.
- Changes apply live across projects and sessions. Existing sessions keep their selected model, and visibility does not alter provider credentials, `models.json`, or agent tool permissions.

To limit which apps can use an account, set [provider app access](../../docs/app-roles-patch.md#provider-app-access). Showing a model in the picker still requires an available account.

See [docs/model-visibility-patch.md](../../docs/model-visibility-patch.md) for the UI overlay contract, maintenance rules, and upgrade checks.
