import { pluginFile } from "@earendil-works/chord/plugins";
import {
  BACKGROUND_CONTEXT, bool, contribute, defineFacet, int, method, obj, PluginError, reportError, type Static, str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { methods, Status, Updates } from "./contract.ts";
import { automatic, checkRelease, defaults, launch, maintenance, managedRoot, runtime } from "./helpers.ts";
import { messages, updatesPlugin } from "./plugin.ts";

const Settings = updatesPlugin.table("settings", {
  version: 1, columns: { id: str(), autoUpdate: bool(), intervalHours: int() }, key: ["id"],
});
const key = { id: "updates" };
const Store = updatesPlugin.local("store", {
  version: 1, params: {}, members: { status: Status, ...methods, refresh: method(obj({})) },
});

function failure(code: "busy" | "unavailable" | "checkFailed" | "launchFailed") {
  return new PluginError(updatesPlugin.id(code), messages(code), { message: messages.message(code) });
}

export default defineFacet(host => {
  // Keep the scheduler alive even when the last owner disconnects.
  contribute(host, updatesPlugin.id("scheduler"), self => { self.get(Store, {}); });

  host.serve(Store, (_params, self) => {
    const table = self.table(Settings);
    let state: Static<typeof Status> = {
      ...defaults, currentVersion: "", installMode: "unknown", busy: false, latestVersion: "",
      updateAvailable: false, checkedAt: 0, lastUpdate: "none", toolsError: "none", canUpdate: false,
    };
    const status = self.writable(state);
    let timer: ReturnType<typeof setInterval> | undefined;
    let checking = false;
    let launching = false;
    let closed = false;

    function publish(change: Partial<typeof state>) {
      if (closed) return;
      if ((Object.keys(change) as (keyof typeof state)[]).every(key => state[key] === change[key])) return;
      state = { ...state, ...change };
      status.set(state);
    }

    function refresh() {
      try {
        const root = managedRoot(pluginFile("plugin.json"));
        const tools = runtime(root);
        const lock = maintenance(root);
        publish({
          ...lock, busy: checking || launching || lock.busy, canUpdate: !!tools,
          currentVersion: tools?.currentVersion ?? "", installMode: tools?.installMode ?? "unknown",
          toolsError: !tools ? "unavailable" : state.toolsError === "unavailable" ? "none" : state.toolsError,
        });
        if (tools) return { root, tools };
      } catch {
        publish({ canUpdate: false, toolsError: "unavailable" });
      }
    }

    async function check() {
      const found = refresh();
      if (!found) throw failure("unavailable");
      if (state.busy) throw failure("busy");
      checking = true;
      publish({ busy: true, toolsError: "none", updateAvailable: false, latestVersion: "" });
      try {
        const result = await checkRelease(found.root, found.tools);
        publish({ ...result, checkedAt: Date.now() });
      } catch {
        publish({ toolsError: "checkFailed" });
        throw failure("checkFailed");
      } finally {
        checking = false;
        if (!closed) refresh();
      }
      return null;
    }

    async function startUpdate() {
      const found = refresh();
      if (state.busy) throw failure("busy");
      if (!found || !state.updateAvailable) throw failure("unavailable");
      launching = true;
      publish({ busy: true, toolsError: "none" });
      try {
        await launch(found.root, found.tools, undefined, failed => {
          launching = false;
          if (closed) return;
          if (failed) publish({ toolsError: "launchFailed" });
          refresh();
        });
        publish({ updateAvailable: false, latestVersion: "" });
      } catch {
        launching = false;
        publish({ toolsError: "launchFailed" });
        refresh();
        throw failure("launchFailed");
      }
      return null;
    }

    function schedule(settings: typeof defaults) {
      clearInterval(timer);
      publish(settings);
      if (closed || !settings.autoUpdate) return;
      timer = setInterval(async () => {
        if (!refresh() || state.busy) return;
        try {
          await check();
          // An owner may have disabled or rescheduled updates during discovery.
          if (!closed && timer === scheduled && automatic(state, state.updateAvailable, state.busy)) await startUpdate();
        } catch {
          // The shared status already reports check and launch failures to owners.
        }
      }, settings.intervalHours * 3_600_000);
      const scheduled = timer;
      timer.unref();
    }

    self.open(async ctx => {
      const saved = await self.tx(async tx => (await tx.get(table, key)) ?? defaults, ctx);
      schedule({ autoUpdate: saved.autoUpdate, intervalHours: saved.intervalHours });
      refresh();
    }, () => {
      closed = true;
      clearInterval(timer);
    });

    return {
      status: self.derive([status], ([value]) => value),
      check, startUpdate,
      refresh: async () => { refresh(); return null; },
      setAutoUpdate: async (settings, ctx) => {
        await self.tx(async tx => {
          tx.put(table, { ...key, ...settings });
          return null;
        }, ctx);
        schedule(settings);
        return null;
      },
    };
  });

  host.serve(Updates, (_params, _principal, _admitted, self) => {
    const store = self.get(Store, {});
    self.open(async ctx => {
      await store.refresh({}, ctx);
      // External CLI maintenance can begin or end while this sheet is open.
      const poll = setInterval(() => {
        void store.refresh({}, BACKGROUND_CONTEXT).catch(error => reportError("PUI update status", error));
      }, 5000);
      poll.unref();
      return poll;
    }, poll => clearInterval(poll));
    return {
      status: store.status,
      check: (args, ctx) => store.check(args, ctx),
      startUpdate: (args, ctx) => store.startUpdate(args, ctx),
      setAutoUpdate: (args, ctx) => store.setAutoUpdate(args, ctx),
    };
  }, { admit: admitOwner });
});
