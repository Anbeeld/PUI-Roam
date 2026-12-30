# Project defaults

In Global or project settings, expand **Project defaults**, directly above **Session defaults**. **Shared with people here** controls new projects created under that workspace.

- **On:** new projects inherit access from the parent.
- **Off:** new projects are private. The creator and inherited Admins, including Owners, retain access.

On first startup with this patch, PUI Roam copies the Global session sharing preference once. Fresh installations start with sharing on. Later changes to either switch leave the other unchanged. Changing the default does not change access to existing projects or sessions.

An Admin can set a different default inside a project. Nested projects follow the nearest setting along the workspace path. [Moving a project to another app](app-roles-patch.md#moving-to-another-app) keeps that path and its sharing defaults. Choose **Use parent setting** to remove a local override.

## Creating a project

Editors follow the effective default. Admins can check or clear **Private** for an individual project. A person creating a project manually gets Roam's usual Admin role on the new project.

Agents should omit `private` to follow the default. They need at least Editor at the parent for either default. Overriding the default requires both the initiating person and the agent to have Admin access there. Agents create projects in the parent's app, subject to [app restrictions](app-roles-patch.md#top-level-workspace-actions).

For a private project, Roam verifies who initiated the active creation call. After [temporary access approval](approval-routing-patch.md), it can trace a matching approval notice back to the original instruction. Approving access does not make someone the creator. If attribution is missing or ambiguous, send a fresh instruction from a signed-in Editor or Admin.

An initiating Editor gets direct Editor access to the private project. This grant can outlast parent membership or the agent's temporary access. Admins already have inherited access. The agent receives no permanent project grant and may lose access to the new project immediately.

## Maintenance

This PUI patch targets Pi Roam 1.12.0. [Policy](../scripts/project-policy.js) stores workspace choices in `pui-project-defaults` and checks access at creation. [Identity](../scripts/project-identity.js) ties agent calls to authenticated session input. [Web](../scripts/project-web.js) supplies the settings and creation controls.

`npm run setup` and `npm run update` apply the overlays through [the installer](../scripts/branding.js). Restart Roam and run `npm run doctor` to check for drift. Restoring upstream files removes enforcement for future projects. Existing privacy flags and direct grants remain.
