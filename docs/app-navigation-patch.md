# Project and session navigation by app

Home and the app switcher show the listed apps you can open. Coding is the default workspace app and appears only if you have access. Each app’s standard sidebar shows its own projects, sessions, pins and archived items by default. **Switch session…** and the composer’s local mention list follow the same rule.

For example, if a Studio session lives inside a Coding project, expand the project name in Studio to reach the session. That row shows no project contents or actions, even if you can create things in the project from Coding. It disappears when the last accessible Studio item under it goes away. Coding still shows the project with its Coding sessions.

When you open a Coding session under a Studio project, Coding shows the session with its full path. In that session, **New session** and **New thing…** default to the root of the Coding sidebar and skip the Studio project.

## Move to another app

You can move standalone sessions from Coding to Studio and keep them outside any project. You need to be signed in, with Move permission on the parent, Share on each item and at least Editor in both apps. [Parent app restrictions and inheritance](app-roles-patch.md#moving-to-another-app) also apply.

1. Open the session’s **Settings** and choose **Move…** under **Manage**.
2. Under **Move to another app**, choose **Studio**. This section appears when you have an eligible listed destination. The separate **Where it goes** picker changes the parent.
3. Select other sessions with the same parent and current app. The first session stays selected. If there are 2 to 1,000 eligible sessions, you can choose **Select all eligible sessions here**. For longer lists, select up to 1,000 at a time. **Filter sessions** appears when there are more than eight sessions. Filtering hides the select-all control and preserves your selections.
4. Choose **Review access**. Check the selected sessions, the number of affected workspaces, changes to people’s access and roles, and provider gains or losses. The totals count each person and provider separately for each affected workspace. Use **Edit selection** to revise the list.
5. Confirm **Move to Studio** within two minutes. The [server](../scripts/app-transfer.js) rechecks the selection and moves all selected items together. Each preview is valid for one confirmation attempt. If it expires or access changes, review again.

The transfer changes the app assignment and **Opens with** for the selected items. They keep their IDs, parents and direct grants.

To transfer a project, use the same steps from the project’s settings, one project at a time. Descendants with explicit assignments keep them, even those assigned to the project’s old app. The others follow the nearest assignment. A warning appears if the project has archived items. The review excludes them from its totals, but inheritance still applies when you restore them.

## Show projects and sessions from all apps

A Global Admin can open **Global → Settings → Apps** and turn on **Show projects and sessions from all apps**. This changes the standard sidebars for everyone on this Pi, including people who have access only to a shared project. Changes take effect in open lists and survive restarts. Turn the switch off to separate the sidebars again.

Both modes respect [app roles](app-roles-patch.md) and workspace permissions. The switch leaves sharing, app availability, provider restrictions and folder history alone. Only Coding sessions contribute to Coding’s recent folders. Global title search, **Restore session…**, **Move…** and direct links retain their own access checks across apps.

## Which app shows an item?

An explicit assignment on a project or session wins. Unassigned items follow the nearest assigned ancestor, then the [mapping for the workspace directly under Global](app-roles-patch.md#which-workspaces-inherit-a-role). The sidebar defaults to Coding if there’s no mapping. An ordinary move to another parent or a mapping change can therefore affect an unassigned item.

[Server assignments](../scripts/app-ownership.js) in `pi.things.pui-workspace-apps` determine which app’s roles and provider restrictions apply. Older [sidebar labels](../scripts/app-navigation.js) in `pi.things.pui-session-navigation` still guide navigation where an item lacks an assignment. A label alone grants no access. Changing **Opens with** separately changes how a link opens and leaves both records intact.

Existing workspaces need no migration. Assignments and labels survive archiving and are cleared on deletion. The [installation setting](../scripts/app-navigation-settings.js) uses `pi.things.pui-app-sidebar`, with the combined view off when no row exists.

## For app developers

### Register an app in v1.0.2

If your plugin only calls `appView`, add a matching `appServer` call when you [update the runtime](../README.md#start-restart-update-diagnose-and-remove). A web-only app is unavailable even through a direct app link. Use the same plugin and app ID for both facets.

For example, the [test plugin](../tests/fixtures/app-registry.js) has `"name": "test.studio"` in `plugin.json`. Its app ID is `test.studio.app`. In `server.ts`, add the call to your existing facet or define one like this.

```ts
import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { appServer } from "@earendil-works/pi-roam/v1/server";

const studioApp = plugin("test.studio").app("app");

export default defineFacet((_host, self) => {
  appServer(self, studioApp);
});
```

In the same plugin’s web facet, keep the title, icon and component in your existing `appView` registration. Its `id` must be the same `plugin("test.studio").app("app")` value. Declare each app once per facet. Duplicate server declarations invalidate that ID.

If you also supply a `dictionary`, [group its messages by locale](app-messages-patch.md#upgrading-to-v103) when upgrading to v1.0.3.

The [server registry](../scripts/app-registry.js) accepts IDs up to 256 characters long. The part before the final dot must match the plugin’s manifest name. The final segment must start with a lowercase ASCII letter and contain only lowercase ASCII letters, digits and single hyphens between words. For example, `test.studio.photo-editor` is valid for `test.studio`.

The [web app gate](../scripts/app-gate.js) checks that the same plugin contributed the view and that the person has access. With `listed` omitted or set to `true`, Home can use the app’s icon without a custom tile. With `listed: false`, an authorized direct link can still open the app, but it won’t appear as a transfer destination. Home, Plugins and Onboarding cannot own projects or sessions.

[Withdrawing a registration](../tests/app-registry.test.js) updates open clients. Saved assignments survive plugin removal. Restore the same registration to make the app available again.

### Create projects and sessions

Use [the standard hooks](../scripts/app-navigation-web.js) for app navigation. `useWorkspace` scopes child snapshots and live watches. `useSelection` and `useArchived` scope their lists before pagination by default. To show accessible archived items across apps, as **Restore session…** does, call `useArchived(workspace, { allApps: true })`. Render inert rows as paths only. Apps that build private trees from raw holds or independent data must implement their own filtering.

For a standard project or session, `useWorkspace` supplies the current app as `input.navigationApp` unless the caller specifies one. The [server](../scripts/app-write-policy.js) validates the app and permission to create there before saving an explicit assignment and sidebar label together. Outside these hooks, omitting the field lets the workspace inherit its parent’s app. Directly under Global, the default is Coding.

To assign a session explicitly, import `SessionWorkspace` from `@earendil-works/pi-roam/v1/sessions` and pass the registered app ID along with your usual session options on the held parent workspace.

```ts
const { workspace } = await parent.makeWorkspace({
  kind: SessionWorkspace.name,
  name,
  input: { ...sessionOptions, navigationApp: studioApp },
}, ctx);
```

The same field works in the input for `pi.coding.project`. It sets the initial **Opens with** app unless the session input supplies its own `opensWith`. [Creation permissions](app-roles-patch.md#top-level-workspace-actions) still apply, including the restriction on agents choosing another app.
