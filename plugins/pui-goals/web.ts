import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { componentOf, Components, plugin, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type ComposerProps, type SessionComposerProps, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { createElement, useEffect } from "react";
import { GoalStatus } from "./contract.ts";
import { GoalStrip } from "./goal-strip.tsx";
import { goalSuggestions } from "./suggestions.ts";
import { goalsPlugin } from "./plugin.ts";
import { messages } from "./messages.ts";

const strip = plugin("pui.goals").component<Props>("strip-v1");
type Props = Pick<SessionComposerProps, "session" | "conversation"> & Pick<ComposerProps, "send">;
const CURRENT = ["current"] as const;

function ComposerGoal({ session, conversation, send }: Props) {
  const hold = useHeld(GoalStatus, { session, conversation }, CURRENT);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const action = useAction(held);
  const goal = held?.data.current;
  if (!goal) return null;
  return createElement(GoalStrip, {
    goal, pending: action.pending, error: action.error,
    onCommand: command => void action.run(ctx => send([command], { whenBusy: "steer", to: "agent" }, ctx)),
  });
}

function GoalSource({ query, report }: TextSourceProps) {
  const { t } = useMessages(messages);
  useEffect(() => {
    report({ query, items: goalSuggestions(query, t), done: true });
  }, [query, report, t]);
  return null;
}

export default defineFacet((_host, self) => {
  self.contribute(Components, [componentOf(strip, ComposerGoal)]);
  self.contribute(Translations, messages.translations);
  composerPart(self, {
    slot: "suggestions",
    part: goalsPlugin.id("goal-commands"),
    trigger: { character: "/", position: "start" },
    completes: { kind: "text", title: messages.message("title"), source: GoalSource },
  });
});
