import type { Context } from "@earendil-works/pi-roam/v1";
import { conversationId, type ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineDoc, type Harness } from "@earendil-works/pi-roam/v1/worker";
import type { KnownSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Profiles } from "./profiles.ts";

// Shared with the managed native spawn transaction. Never inherit a parent's binding on fork.
const ProfileDoc = defineDoc<{profile:string | null}>({
  kind:"pui.agents.profile", version:1, scope:"conversation", history:"latest", fork:"initial",
  initial: () => ({profile:null}), checkpointWhen: () => true,
});

// Only pre-profile children lack a binding. Keep their old matching and override precedence.
function legacyKey(name: string, profiles: Profiles) {
  const lower = name.toLowerCase();
  let best = "";
  for (const profile of profiles.values()) {
    const key = profile.name.toLowerCase();
    if (key === lower) return key;
    if (key.length > best.length && lower.startsWith(key) && /^[-_:]/.test(lower.slice(key.length))) best = key;
  }
  return best || /^(explorer|worker)(?:[-_:].+)?$/.exec(lower)?.[1] || null;
}

export async function boundKey(durable: Harness, key: ConversationKey, name: string, profiles: Profiles, ctx: Context) {
  const id = conversationId(key);
  const stored = await durable.snapshot(ProfileDoc, id, ctx);
  if (stored && stored.profile !== null) return stored.profile;
  const inferred = legacyKey(name, profiles);
  if (!inferred) return null;
  return durable.commit(async tx => {
    const doc = await tx.doc(ProfileDoc, id);
    return doc.profile ??= inferred;
  }, ctx);
}

// Match registryOf in Pi's subagents/tool.ts, including reuse of an archived name.
export function targetKey(conversations: KnownSettings["conversations"], name: string) {
  let target: ConversationKey | undefined;
  for (const [key, row] of conversations) {
    if (row.name === name && (!row.archived || target === undefined)) target = key;
  }
  if (!target) throw Error(`Unknown subagent "${name}" (see list)`);
  return target;
}
