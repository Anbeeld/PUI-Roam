import { bool, int, method, obj, oneOf, Server, str } from "@earendil-works/pi-roam/v1";
import { updatesPlugin } from "./plugin.ts";

export const Preferences = { autoUpdate: bool(), intervalHours: int({ min: 1, max: 168 }) };
export const Status = obj({
  ...Preferences,
  currentVersion: str(),
  installMode: oneOf("checkout", "standalone", "unknown"),
  busy: bool(),
  latestVersion: str(),
  updateAvailable: bool(),
  checkedAt: int(),
  lastUpdate: oneOf("ok", "error", "none"),
  toolsError: oneOf("none", "unavailable", "checkFailed", "launchFailed"),
  canUpdate: bool(),
});

export const methods = {
  check: method(obj({})),
  startUpdate: method(obj({})),
  setAutoUpdate: method(obj(Preferences)),
};

export const Updates = updatesPlugin.remote("updates", {
  version: 1,
  params: {},
  admission: obj({}),
  hostAddress: () => Server(),
  state: { status: Status },
  methods,
});
