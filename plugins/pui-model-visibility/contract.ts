import { arr, bool, method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { visibilityPlugin } from "./plugin.ts";

export const ModelVisibility = visibilityPlugin.remote("visibility", {
  version: 1,
  params: { provider: ProviderId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: { hidden: arr(str()), canEdit: bool() },
  methods: {},
});

export const ModelVisibilityAdmin = visibilityPlugin.remote("admin", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    setVisible: method(obj({ provider: ProviderId, model: str({ min: 1 }), visible: bool() })),
  },
});
