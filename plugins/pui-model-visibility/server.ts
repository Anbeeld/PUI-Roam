import {
  allow, arr, bool, constant, defineFacet, deny, eq, json, method, obj, PluginError, queries, query, selectBinding, str,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, callerKey, OwnerAccess, ThingInterfaces, ThingKinds, Things } from "@earendil-works/pi-roam/v1/server";
import { ModelVisibility, ModelVisibilityAdmin } from "./contract.ts";
import { messages } from "./messages.ts";
import { visibilityPlugin } from "./plugin.ts";

// Each provider kind is stable across renames and sign-ins. Store only explicit exclusions.
const Hidden = arr(str());
const Settings = visibilityPlugin.table("settings", {
  version: 1,
  columns: { kind: str(), hidden: json(Hidden, { version: 1 }) },
  key: ["kind"],
});
const Store = visibilityPlugin.local("store", {
  version: 1,
  params: {},
  members: {
    hidden: queries(Hidden, { byKind: obj({ kind: str() }) }),
    setVisible: method(obj({ kind: str(), model: str(), visible: bool() })),
  },
});

export default defineFacet((host) => {
  host.serve(Store, (_params, self) => {
    const settings = self.table(Settings);
    return {
      hidden: self.queries(settings, { map: ({ hidden }) => hidden }, {
        byKind: ({ kind }: { kind: string }) => query(Settings).where((row) => eq(row.kind, kind)),
      }),
      setVisible: ({ kind, model, visible }, ctx) => self.tx(async (tx) => {
        const hidden = new Set((await tx.get(settings, { kind }))?.hidden);
        if (visible) hidden.delete(model);
        else hidden.add(model);
        if (hidden.size) tx.put(settings, { kind, hidden: [...hidden].sort() });
        else tx.delete(settings, { kind });
        return null;
      }, ctx),
    };
  });

  host.serve(ModelVisibility, ({ provider }, principal, _admitted, self) => {
    const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
    const things = self.get(Things, {});
    // A thing never changes kind. Resolve it on the server before publishing the initial list.
    const kind = self.writable<string>("");
    self.open(async (ctx) => {
      kind.set((await things.kindOf({ thing: provider }, ctx)) ?? "");
    }, () => {});
    const key = self.derive([kind], ([value]) => ({ kind: value }));
    const current = self.liveQuery(self.get(Store, {}).hidden.byKind, key, { first: 1 });
    return {
      canEdit: access.owner,
      hidden: self.derive([current], ([{ rows }]) => rows[0] ?? []),
    };
  }, {
    admit: (_params, principal) => constant(principal.kind === "person" ? allow({}) : deny(messages("signIn"), messages.message("signIn"))),
  });

  host.serve(ModelVisibilityAdmin, (_params, _principal, _admitted, self) => {
    const things = self.get(Things, {});
    const kinds = self.registry(ThingKinds);
    const interfaces = self.registry(ThingInterfaces);
    const store = self.get(Store, {});
    return {
      setVisible: async ({ provider, model, visible }, ctx) => {
        const kind = await things.kindOf({ thing: provider }, ctx);
        const owner = kind === null ? undefined : kinds.value.get(kind);
        if (kind === null || owner === undefined ||
            selectBinding(ModelProvider.identity, kind, owner, interfaces.value.get(ModelProvider.name)).kind === "refused") {
          throw new PluginError(visibilityPlugin.id("unavailable"), messages("unavailable"), { message: messages.message("unavailable") });
        }
        return store.setVisible({ kind, model, visible }, ctx);
      },
    };
  }, { admit: admitOwner });
});
