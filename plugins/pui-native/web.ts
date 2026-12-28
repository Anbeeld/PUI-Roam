import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { composerPart, type TextItem, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { native } from "./plugin.ts";

const messages = native.messages({ en: { title: "Peer sessions" } });
const commands = [
  ["PUI create", "Add a workspace ID, then a name on the next line"],
  ["PUI send", "Add a session ID, then a message on the next line"],
  ["PUI send --steer", "Add a session ID, then steering text on the next line"],
  ["PUI stop", "Add a session ID to request cancellation"],
] as const;

export function peerSuggestions(query: string): TextItem[] {
  return commands.flatMap(([label, hint]) => {
    const score = rankLabel(query, label);
    return score ? [{ key: label, label, hint, score, insert: `${label} ` }] : [];
  });
}

function PeerSource({ query, report }: TextSourceProps) {
  useEffect(() => {
    report({ query, items: peerSuggestions(query), done: true });
  }, [query, report]);
  return null;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, {
    slot: "suggestions",
    part: native.id("peer-commands"),
    trigger: { character: "/", position: "start" },
    completes: { kind: "text", title: messages.message("title"), source: PeerSource },
  });
});
