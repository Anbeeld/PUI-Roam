import { announce } from "@earendil-works/elanor-react";
import { defineFacet, hostLanguage, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { LayersIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { native } from "./plugin.ts";
import { messages } from "./messages.ts";

export default defineFacet((host, self) => {
  const t = messages.reading(hostLanguage(host).read);
  const copyId: RailAction = {
    id: native.id("copy-id"),
    title: messages.message("copyId"),
    icon: LayersIcon,
    order: 70,
    appliesTo: row => row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name,
    async run(row) {
      // Session workspaces use their workspace UUID directly as the session ID.
      try {
        await navigator.clipboard.writeText(row.workspace);
      } catch {
        throw new Error(t("copyFailed"));
      }
      announce(t("copied"), document.body);
    },
  };
  self.contribute(Translations, messages.translations);
  self.contribute(CodingRailActions, [copyId]);
});
