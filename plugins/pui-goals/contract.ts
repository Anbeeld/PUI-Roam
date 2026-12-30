import { bool, nul, num, obj, oneOf, Session, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { goalsPlugin } from "./plugin.ts";

const view = obj({
  objective: str(),
  status: oneOf("working", "review", "paused", "blocked"),
  elapsedMs: num(),
  runningSince: union([num(), nul()]),
  budgetExhausted: bool(),
});
export type GoalView = Static<typeof view>;

export const GoalStatus = goalsPlugin.remote("status", {
  version: 1,
  params: {session: SessionId, conversation: ConversationKey},
  hostAddress: ({session}) => Session({session}),
  admission: obj({}),
  state: {current: union([view, nul()])},
  ticks: {read: {gives: ["current"]}},
});
