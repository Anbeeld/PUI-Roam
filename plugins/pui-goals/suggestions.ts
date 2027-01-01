import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { TextItem } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";

const commands = [
  ["goal ", "addHint"],
  ["goal edit ", "editHint"],
  ["goal pause", "pauseHint"],
  ["goal resume", "resumeHint"],
  ["goal status", "statusHint"],
  ["goal stop", "stopHint"],
  // The person must read the offer and type the separate confirmation.
  ["goal finish-unreviewed", "exceptionHint"],
] as const;

export function goalSuggestions(query: string, t: ReturnType<typeof messages.in> = messages): TextItem[] {
  return commands.flatMap(([command, hint]) => {
    const label = command.trimEnd();
    const score = rankLabel(query, label);
    return score ? [{ key: label, label, hint: t(hint), score, insert: `/${command}` }] : [];
  });
}
