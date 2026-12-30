# App roles

A Pi Owner can open **All people**, select a person who is not an owner and find **App roles**. Choose **Viewer**, **Participant**, **Editor**, **Admin** or **None** beside an app. Select **Use inherited** to clear that assignment. Changes apply to existing and future workspaces and survive restarts.

For example, leave a person's Global role at **Editor** and choose **Admin** beside **Coding**. They can now manage sharing in projects and sessions that belong to Coding, including private ones. Their Global role stays **Editor**. Creating a workspace directly under Global still requires permission at Global.

## Which workspaces inherit a role?

For each workspace, the server looks for an explicit app assignment on the workspace itself, then on its ancestors. The nearest assignment wins. If it finds none, the workspace directly below Global determines the default for that branch.

| Top-level workspace without an assignment | Source of inherited roles |
| --- | --- |
| Project or standalone session | Coding |
| Custom type mapped to an app | The selected app |
| Unmapped custom type | Global |

For example, a Studio session in a Coding project uses Studio's app roles. Coding Admin alone gives no Admin rights in that session. A direct Admin grant on the project still applies. With [separate sidebars](app-navigation-patch.md), Studio shows the project only as a path to accessible Studio items. You cannot create anything from that row.

To configure custom types, open the same person's settings and find **Workspace types for everyone**. This section appears when there are custom types or saved mappings. A Pi with only owners needs a non-owner account before these controls appear. Choose one app per type or **Inherit from Global** to clear a mapping. Review the change and confirm **Change inheritance**. **This affects everyone**, including people who already use those workspaces.

## How access is resolved

Roam inserts one virtual app role between Global and the physical workspace path, for example **Global → Studio → project → session**. **Share** shows when an app supplies a role. If no app applies, Roam uses the physical path alone.

- **Admin** anywhere along the path overrides lower roles, including **None**, and passes through **Private**. Global Admins keep access to all apps. For inherited Admin, **Share** explains where to change the source role instead of offering **Not here**.
- For other roles, a nearer personal assignment takes precedence. Roam's group rules still apply. **Private** stops inherited roles below Admin.
- **None** blocks the app in the PUI interface, including direct app links, and stops ordinary access inherited from Global through that app. A direct project or session grant can still give access to the data through another view.

An app Admin can approve an [agent's Admin request](approval-routing-patch.md#who-can-answer) at a workspace that inherits that role. A request at Global requires Global authority.

## App availability

[Home and the app switcher](../scripts/app-gate.js) show listed apps that match the [server registration](../scripts/app-registry.js) and the person's access. Guests without Global access can reach an app through an app role or a shared workspace in that app, unless the app is explicitly blocked. For a shared workspace with no assigned or inherited app, guests can open Coding unless it is blocked. The workspace still inherits roles from Global. Home, Plugins and Onboarding keep their normal access rules and cannot own projects or sessions.

Switching apps, changing **Opens with** or combining sidebars leaves access unchanged. The server ignores legacy navigation labels when resolving permissions. Installed plugins remain trusted. Hiding an app does not isolate its code or restrict unrelated services that a plugin provides.

## Top-level workspace actions

Creating a project or standalone session under Global requires permission to create there and at least Editor in the destination app. For custom workspace types, Global and any mapped app must allow creation of that type.

A Global Editor with Coding Viewer cannot create, archive, restore or remove a top-level Coding project. An app Admin with only Global Viewer cannot use the app role to gain Global Move permission.

Within a project, a direct Editor grant can allow ordinary creation without a Global or app role. An explicit app restriction still applies. Creating in a different app also requires at least Editor in that app. Agents create projects and sessions in the parent's app. Directly under Global they default to Coding.

An ordinary move requires Move at both parents and Share on the item. Explicit assignments stay with their workspaces. If the move changes the inherited app, the person needs at least Editor in both apps. Archive, restore and removal require Move at the parent. The [server](../scripts/app-write-policy.js) checks app restrictions on the affected branch, including archived descendants for ordinary moves and removal. If you archived a child separately, restoring the project leaves that child archived.

[Workspace controls](../scripts/app-boundary-ui.js) use [live decisions](../scripts/app-action-ui.js) for the current person. The server rechecks [parent permissions](../scripts/app-boundary.js) and app restrictions even when the installation shows all apps together.

## Moving to another app

Use **Move to another app** in the [Move dialog](app-navigation-patch.md) to change the assignment while keeping the same parent, workspace ID and direct grants. A signed-in person needs Move on the parent, Share on each selected item and at least Editor in both registered apps. The parent app's restrictions also apply.

**Review access** shows how many active workspaces will change apps. It counts gains and losses per workspace, without listing people or providers by name. A changed plugin role counts even when the person's standard role stays the same. Provider counts use the existing session agent's access and, for projects, the access a new session would have. Archived items are excluded from these totals.

On confirmation, the [server](../scripts/app-transfer.js) rechecks the selection and access. Each preview can be used once and expires after two minutes. Review again if it expires, permissions change or a selected item is renamed. The entire selection moves together. The destination becomes the assigned app and **Opens with** setting for the selected items. Descendants keep their explicit assignments, even if they were in the same app as the project. Other descendants follow the nearest assignment, including when restored from the archive.

Guests with direct access keep their grants. Available apps, creation choices and archive actions update to reflect the new assignment. A guest may still be able to edit a project but lack permission to restore a child assigned to another app.

## Provider app access

A provider already has a workspace scope. For example, a sign-in in one project can serve its sessions. Checking **Coding** for that sign-in does not make it available in other projects. To share a provider across Coding projects, use a provider at Global and leave **Coding** checked.

As a Pi Owner, open **Settings** in the workspace where the provider lives. Select the sign-in, compatible endpoint or file-managed provider and find **App access**. Each account has its own setting, even if several use the same provider.

- By default, every app is checked. Current and future apps can use the account wherever workspace permissions allow.
- Uncheck an app to block it. Only the apps left checked can use the account. Check an app again to allow it. Clearing the last checkbox blocks every app.
- Even if you recheck every app, apps added later start unchecked. To include future apps automatically, choose **Remove app restriction** and confirm.
- If an app is missing, its saved ID remains visible so you can uncheck it.
- A restricted provider is unavailable to a session with no effective app. Home, Plugins and Onboarding cannot be selected.

For a new project or session, the [server](../scripts/app-provider-policy.js) checks which providers the parent offers and which the destination app allows. For example, a Studio session created under Global can use an eligible Studio-only account there. With no app specified, creation under Global defaults to Coding. If an account becomes unavailable while you draft a project, session or defaults, the form clears it so you can choose another.

For existing agents, the session's own app determines eligibility even when an agent has access to another workspace. Moving a session or changing a workspace type's mapping can change its available providers. The model picker updates, and a revoked account cannot authorize the next request. A request already sent can finish.

The ordinary [move preview](../scripts/provider-move.js) warns if the destination app would block a provider available to new agents in the workspace. This includes a provider that moves with the workspace or remains available from Global. Providers you cannot see count toward the unnamed losses.

People may still see catalog details in settings. [Model visibility](model-visibility-patch.md) separately filters individual models in pickers across all accounts of the same provider kind. App restrictions apply to Roam's provider authorization and do not sandbox trusted plugins.

## Storage and maintenance

On Pi Roam `1.12.0`, [management](../scripts/app-role-management.js) stores native role rows at `pui-app/<app-id>` and custom type mappings in `pui-app-kinds`. [Role resolution](../scripts/app-roles.js) reads those assignments without moving workspaces or copying grants to children. [Explicit assignments](../scripts/app-ownership.js) in `pui-workspace-apps` survive restarts, archiving and plugin removal. Deleting the workspace clears its assignment.

The [server checks new choices](../scripts/app-registry-settings.js) against the current registry. If a plugin is removed, [owner controls](../scripts/app-role-ui.js) still let you clear saved roles and mappings in **All people**. Saved provider selections can also be removed.

The [provider overlay](../scripts/provider-apps.js) stores selected app IDs in `pui-provider-apps` by provider ID. The [settings UI](../scripts/provider-app-ui.js) uses `null` for unrestricted app access (no stored row) and an empty list to block every app. These settings survive restarts and leave credentials and `models.json` untouched.

Use [PUI's managed runtime](patches.md#managed-runtime-patches) to enforce these rules. Starting an unpatched server or restoring upstream files with `npm run remove` leaves stored instance data in place but removes app role and provider restriction enforcement. Review Global and direct permissions and the workspace scope of restricted providers first.
