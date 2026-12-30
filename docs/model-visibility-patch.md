# Model visibility

As a Pi Owner, open **Global → Settings**, choose a provider such as
**OpenCode Go** and expand its model list. Clear a checkbox to hide that
model from everyone's pickers. Check it again to restore it. The settings
list stays searchable and includes hidden models. Select the model name to
open its details. **Hide models** just collapses the list.

Changes apply live across projects and sessions, including sessions without
a project. The picker, **Change model** and model mentions use the same
selection. A session already using a hidden model keeps it.

## Scope

The [server plugin](../plugins/pui-model-visibility/server.ts) stores only
hidden model IDs. All models start visible, including newly added IDs.
The list persists across restarts. Only Owners can change it.

The server matches the exact model ID and Roam provider kind across all
sign-ins. For example, hiding a model on one OpenCode Go account hides it
on every OpenCode Go account on this server. The same ID on a different
provider kind stays visible. Compatible endpoints registered under the
same kind share a list even if their names differ.

Visibility controls the UI. It leaves provider credentials, `models.json`,
agent tools and permissions unchanged. A hidden model can still be used
by an agent or an existing session while the provider is authorized.
To restrict an account to particular apps, set
[provider app access](app-roles-patch.md#provider-app-access).

## Maintenance

The [PUI patch](../scripts/model-visibility.js) connects Pi Roam 1.12.0's
provider settings and model selectors to the [web plugin](../plugins/pui-model-visibility/web.tsx).
For each available account, it keeps the full catalog for details about
the current model and filters the choices separately. Without the plugin,
the UI omits the checkboxes and offers every model on those accounts.
Workspace permissions and provider app restrictions still apply.

The [installer](../scripts/branding.js) applies the patch during setup and
offline update. Restart the PUI-launched server to rebuild the web bundle.
Run `npm run doctor` to check for drift. Offline `npm run remove` restores
the `.pui-original` files. Plugin rollback alone leaves runtime patches in place.

When upgrading Roam, check for native support first. If the patch is still
needed, verify both the TypeScript source and the JavaScript exports under
`dist/plugins/providers`. Run `npm test` for the
[server checks](../plugins/pui-model-visibility/test/visibility.test.ts) and
[patch lifecycle checks](../tests/branding.test.js). On a disposable instance,
hide and restore a model as an Owner with another person's picker open.
Check that the current session still shows its model and a new session
offers only visible choices.
