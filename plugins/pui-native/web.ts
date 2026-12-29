import { announce } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { LayersIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { native } from "./plugin.ts";

const messages = native.messages({ en: { copyId: "Copy ID" } });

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
      throw new Error("Could not copy the session ID. Allow clipboard access and try again.");
    }
    announce("Session ID copied", document.body);
  },
};

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(CodingRailActions, [copyId]);
});
