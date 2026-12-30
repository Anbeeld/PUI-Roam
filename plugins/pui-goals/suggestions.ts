import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { TextItem } from "@earendil-works/pi-roam/v1/web/transcript";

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
