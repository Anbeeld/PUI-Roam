import type { Context, FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, defineDocFamily, type ConversationId, type ConversationView, type Cursor, type EntryId, type HookApi } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { GoalStatus, type GoalView } from "./contract.ts";
import { goalsPlugin } from "./plugin.ts";
import { apply, type GoalConfig, type State } from "./state.ts";

// Only the defaults are missing from the transcript. Keep the start command
// (including explicit flags) and all review and confirmation events there.
export const starts = defineDocFamily({
  kind: goalsPlugin.id("starts"), version: 1, family: true,
  scope: "conversation", history: "latest", fork: "initial",
  initial: (defaults: GoalConfig) => defaults,
  checkpointWhen: () => true,
});

type Replay = {last: number; state: State; view?: GoalView | null};

// The guard can save new defaults. Display is strictly read-only and may see
// the input before the guard does, so retry that start on the next entry.
export async function replay(source: Pick<HookApi, "entries">, id: ConversationId, ctx: Context,
  prior: Replay | undefined, opened: number, defaults: (id: EntryId) => Promise<GoalConfig | undefined>) {
  let last = prior?.last ?? 0;
  const from = (last + 1) as EntryId;
  const state: State = prior ? structuredClone(prior.state) : {};
  let view = prior?.view ?? null;
  let pendingDefaults = false;
  let cursor: Cursor | undefined;
  do {
    const page = await source.entries({order: "ascending", minEntryId: from}, 64, cursor, ctx);
    for (const entry of page.items) {
      last = entry.id;
      if (entry.conversationId !== id) continue;
      const at = entry.model?.[0]?.timestamp ?? 0;
      const witnessed = at >= opened;
      // Edits have a new ID but retain the existing goal's settings.
      const previous = state.goal;
      apply(state, entry, witnessed);
      if (state.goal !== previous && (!previous || previous.phase === "complete" || previous.phase === "stopped")) {
        const config = await defaults(entry.id);
        pendingDefaults = !config;
        if (config) {
          state.goal = previous;
          apply(state, entry, witnessed, config);
        }
      }
      if (entry.model?.some(m => m.role === "assistant")) pendingDefaults = false;
      const g = state.goal;
      if (!g || g.phase === "complete" || g.phase === "stopped") {
        view = null;
        continue;
      }
      const paused = g.phase === "paused";
      const since = view?.runningSince ?? at;
      view = {
        objective: g.objective,
        status: paused && g.blocked ? "blocked" : g.phase,
        elapsedMs: (view?.elapsedMs ?? 0) + (paused ? Math.max(0, at - since) : 0),
        runningSince: paused ? null : since,
        budgetExhausted: g.budget !== undefined && g.spent >= g.budget,
      };
    }
    cursor = page.next;
  } while (cursor);
  return {last, state, view, pendingDefaults};
}

export function serveGoalStatus(host: FacetHost<PiRoamPrincipal>) {
  host.serve(GoalStatus, ({conversation}, _principal, _admitted, self) => {
    const id = conversationId(conversation);
    const harness = self.registry(SessionHarness);
    self.retryOn(harness);
    const raw = self.follow<OpenHarness, ConversationView | null>(harness, async (open, observer, ctx) => {
      if (!await open.durable.conversation(id, ctx)) return {value: null, detach: () => {}};
      return open.durable.observeConversation(id, observer, ctx, {min: 1});
    });
    const latest = self.derive([raw], ([view]) => view?.entries.at(-1)?.id ?? 0);
    const current = self.writable<GoalView | null>(null);
    let cached: Replay | undefined;
    // Chord serializes changes. Recover beyond the view's window on open,
    // then read only committed entries, ignoring streaming updates.
    self.on(latest, async ({value}, ctx) => {
      const durable = harness.value?.durable;
      if (!value || !durable) return;
      const source = await durable.conversation(id, ctx);
      if (!source) return;
      const next = await replay(source, id, ctx, cached, Infinity,
        entry => durable.snapshot(starts, id, String(entry), ctx));
      if (!next.pendingDefaults) cached = next;
      current.set(next.view);
    });
    return {current: () => self.derive([current], ([view]) => view)};
  }, {admit: admitBySessionAccess(GoalStatus)});
}
