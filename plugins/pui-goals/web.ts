import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { composerPart, type TextItem, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { goalsPlugin } from "./plugin.ts";

const messages = goalsPlugin.messages({ en: { title: "Goals" } });
const commands = [
  ["goal ", "Add an objective or send for status"],
  ["goal edit ", "Change the objective, budget or review settings"],
  ["goal pause", "Pause the current goal"],
  ["goal resume", "Resume a paused goal"],
  ["goal status", "Check progress"],
  ["goal stop", "Stop without completing the goal"],
  // The person must read the offer and type the separate confirmation.
  ["goal finish-unreviewed", "Request an exception for a paused proposal"],
] as const;

export function goalSuggestions(query: string): TextItem[] {
  return commands.flatMap(([command, hint]) => {
    const label = command.trimEnd();
    const score = rankLabel(query, label);
    return score ? [{ key: label, label, hint, score, insert: `/${command}` }] : [];
  });
}

function GoalSource({ query, report }: TextSourceProps) {
  useEffect(() => {
    report({ query, items: goalSuggestions(query), done: true });
  }, [query, report]);
  return null;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, {
    slot: "suggestions",
    part: goalsPlugin.id("goal-commands"),
    trigger: { character: "/", position: "start" },
    completes: { kind: "text", title: messages.message("title"), source: GoalSource },
  });
});
