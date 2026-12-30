import { pluginFile } from "@earendil-works/chord/plugins";
import { admit, cancelAdmission, finishAdmission } from "./admission.ts";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Context, contribute, defineFacet, plugin, obj, str, until } from "@earendil-works/pi-roam/v1";
import { conversationKey, type ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, GenerationTask, hook, section, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, type KnownSettings, SessionSettings, SessionHarness, defineTool, answered } from "@earendil-works/pi-roam/v1/worker/harness";
import { childPrompt, defaults, mapped, PARENT_INSTRUCTIONS, thinking, tools } from "./routing.ts";
import { boundKey, targetKey } from "./profile-state.ts";
import { type AgentProfile, findProfile, formatProfilesSection, isFieldLocked, loadCustomProfiles, resolveProfile } from "./profiles.ts";

import { report, collected, projection } from "./ledger.ts";
import { createPuiModelResolver } from "./resolver.ts";
const resolver = createPuiModelResolver();
const prefix = "pi__subagents__tools__";
const sessionConfigureTool = "pi__sessions__session__configure";

export function guardSubagentCall(
  name: string,
  args: Record<string, unknown>,
  childName: string | undefined,
): { block: string } | undefined {
  if (name === sessionConfigureTool) {
    return childName ? { block: "Subagents cannot change their own model, thinking, or location" } : undefined;
  }
  if (!name.startsWith(prefix)) return;
  const action = name.slice(prefix.length);
  if (childName) {
    if (action === "send" && args.to !== "main") return { block: "Report only to main" };
    if (["spawn", "update", "stop"].includes(action)) return { block: "Children cannot delegate" };
    return;
  }
  if (action === "update") {
    if (args.profile !== undefined) return { block: "Subagent profile is fixed at spawn" };
    if (args.tools !== undefined) return { block: "Subagent permissions are fixed at spawn" };
    if (args.location !== undefined) return { block: "Subagent location is fixed at spawn" };
  }
}

function guardModelUpdate(target: AgentProfile, args: Record<string,unknown>) {
  if (isFieldLocked(target, "model")) return {block:`Subagent profile "${target.name}" locks its model`};
  if (isFieldLocked(target, "thinking")) {
    const requested = args.model as { thinking?: string } | null;
    if (!requested || !target.thinking || requested.thinking !== target.thinking)
      return {block:`Subagent profile "${target.name}" locks its thinking`};
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function caseInsensitiveKey(record: Record<string, unknown>, target: string): string | undefined {
  const lower = target.toLowerCase();
  return Object.keys(record).find(key => key.toLowerCase() === lower);
}

function validateMappingRecord(record: unknown, allowNull: boolean): asserts record is Record<string, string | null> {
  if (!isPlainObject(record)) throw Error("Invalid subagents.json");
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(record)) {
    if (!key.trim() || key !== key.trim()) throw Error("Invalid subagents.json");
    const lower = key.toLowerCase();
    if (seen.has(lower)) throw Error("Invalid subagents.json");
    seen.add(lower);
    if (value === null && allowNull) continue;
    if (typeof value !== "string" || !value.trim()) throw Error("Invalid subagents.json");
  }
}

export function reconcileModelMappings(
  userMappings: Record<string, string | null>,
  previousDefaults: Record<string, string>,
  shippedDefaults: Record<string, string> = defaults,
): Record<string, string> {
  const current: Record<string, string | null> = { ...userMappings };

  // Remove untouched retired defaults whose keys are no longer shipped.
  for (const [parent, previousChild] of Object.entries(previousDefaults)) {
    if (caseInsensitiveKey(shippedDefaults, parent) !== undefined) continue;
    const currentKey = caseInsensitiveKey(current, parent);
    if (currentKey !== undefined && current[currentKey] === previousChild) delete current[currentKey];
  }

  // Merge newly shipped defaults and update untouched ones; preserve user edits, deletions, and null disables.
  for (const [parent, child] of Object.entries(shippedDefaults)) {
    const previousKey = caseInsensitiveKey(previousDefaults, parent);
    const currentKey = caseInsensitiveKey(current, parent);
    if (previousKey === undefined) {
      if (currentKey === undefined) current[parent] = child;
    } else if (currentKey !== undefined && current[currentKey] === previousDefaults[previousKey]) {
      current[currentKey] = child;
    }
  }

  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(current)) {
    if (typeof value === "string") resolved[key] = value;
  }
  return resolved;
}

export function parseConfig(settings: unknown) {
  if (!isPlainObject(settings) || settings.schemaVersion !== 1)
    throw Error("Invalid subagents.json");
  validateMappingRecord(settings.modelMappings, true);
  let previousDefaults: Record<string, string> = {};
  if (settings._pui !== undefined) {
    if (!isPlainObject(settings._pui)) throw Error("Invalid subagents.json");
    if (settings._pui.defaultMappings !== undefined) {
      validateMappingRecord(settings._pui.defaultMappings, false);
      previousDefaults = settings._pui.defaultMappings as Record<string, string>;
    }
  }
  const maxQueued = settings.maxQueued === undefined ? 512 : settings.maxQueued;
  if (!Number.isSafeInteger(maxQueued) || (maxQueued as number) < 1)
    throw Error("Invalid maxQueued");
  const maxConcurrent = settings.maxConcurrent;
  if (maxConcurrent !== undefined && (!Number.isInteger(maxConcurrent) || (maxConcurrent as number) < 1 || (maxConcurrent as number) > 128))
    throw Error("Invalid maxConcurrent");
  return {
    modelMappings: reconcileModelMappings(settings.modelMappings, previousDefaults, defaults),
    maxConcurrent: (maxConcurrent as number | undefined) ?? 128,
    maxQueued: maxQueued as number,
  };
}

function managedRoot(file = pluginFile) {
  try {
    const plugins = dirname(dirname(file("plugin.json")));
    if (basename(plugins) === "plugins") return dirname(plugins);
  } catch {
    // Direct Node imports have no Chord facet directory.
    return undefined;
  }
}

function defaultConfigDir(file = pluginFile) {
  if (process.env.PUI_ROAM_CONFIG_DIR) return process.env.PUI_ROAM_CONFIG_DIR;
  const root = managedRoot(file);
  if (!root) return;
  const dir = join(root, "config");
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return dir;
}

export function config(configDir?: string, file = pluginFile) {
  configDir ??= defaultConfigDir(file);
  if (configDir) {
    let raw: string;
    try {
      raw = readFileSync(join(configDir, "subagents.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { modelMappings: defaults, maxConcurrent: 128, maxQueued: 512 };
      throw Error("Invalid subagents.json");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw Error("Invalid subagents.json");
    }
    return parseConfig(parsed);
  }
  return { modelMappings: defaults, maxConcurrent: 128, maxQueued: 512 };
}

export default defineFacet(host => {
  contribute(host, plugin("pui.agents").id("routing"), self => {
    const settings = self.registry(SessionSettings);
    const harness = self.registry(SessionHarness);
    let tail = Promise.resolve();
    function serial<T>(action:()=>Promise<T>) {
      const pending = tail.then(action);
      tail = pending.then(()=>{}, ()=>{});
      return pending;
    }
    async function loadProfiles(main: ConversationKey, ctx: Context) {
      const session = harness.value;
      const location = await session?.location(main, ctx);
      const env = location ? await session?.env(location, ctx) : undefined;
      return loadCustomProfiles({ env, configDir: defaultConfigDir() }, ctx);
    }
    async function currentProfile(state: KnownSettings, key: ConversationKey, name: string, ctx: Context) {
      const durable = harness.value?.durable;
      if (!durable) throw Error("Session harness unavailable");
      const profiles = await loadProfiles(state.main, ctx);
      const profile = await boundKey(durable, key, name, profiles, ctx);
      if (profile === null) throw Error(`Cannot recover legacy subagent profile for "${name}". Restore the profile or spawn a new child.`);
      return resolveProfile(profile, profiles);
    }
    self.contribute(HarnessPlugins, [defineExtension({
      name:"pui.agents.routing",
      tools:[defineTool({
        name:"pui_collect", direct:true, scope:"main", callers:["model"], replay:"safe",
        description:"Collect a retained child report by conversation id. Verify its claims. Partial output remains incomplete.",
        parameters:obj({id:str()}),
        async execute({id},api,ctx) {
          const state = settings.value;
          const key = state?.known && [...state.conversations].find(([k,row]) => k === id && row.name)?.[0];
          if (!key || !harness.value) throw Error("Unknown subagent id");
          const result = await report(harness.value.durable,key,ctx);
          return {output:[{type:"text",text:JSON.stringify(result)}],details:{id,version:result.version}};
        }
      })],
      wraps:[{kind:"tool",tool:prefix+"stop",wrap:original => ({
        ...original,
        async execute(args,api,ctx) {
          const cancelled = await serial(async () => {
            const durable = harness.value?.durable;
            if (!durable) return false;
            return durable.commit(tx => cancelAdmission(tx, String((args as {name:string}).name)), ctx);
          });
          const state = settings.value;
          if (cancelled && state?.known && ![...state.conversations.values()].some(row => row.name === (args as {name:string}).name && !row.archived))
            return answered({stopped:true});
          return original.execute(args,api,ctx);
        }
      })}],
      sections:[section("pui-delegation", async ({conversationId:id, agent},ctx) => {
        const state = settings.value;
        if (!state?.known) return;
        const key = conversationKey(id);
        const own = state.conversations.get(key);
        if (!own?.name && !agent.callable.some(t => t.name === prefix+"spawn")) return;
        const durable = harness.value?.durable;
        const profiles = await loadProfiles(state.main, ctx);
        if (own?.name) {
          if (!durable) throw Error("Session harness unavailable");
          const profile = await boundKey(durable, key, own.name, profiles, ctx);
          const instructions = profile && findProfile(profile, profiles)?.enabled
            ? childPrompt(profile, profiles) : "Subagent profile unavailable. Stop.";
          return JSON.stringify({name:own.name, profile}) + "\n" + instructions;
        }
        const instructions = PARENT_INSTRUCTIONS + "\n" + formatProfilesSection(profiles);
        if (!durable || ![...state.conversations.values()].some(row => row.name)) return instructions;
        const seen = await collected(durable,conversationKey(id),ctx);
        const ledger = [];
        for (const [key,row] of state.conversations) {
          if (!row.name) continue;
          const {status,version,reason} = await report(durable,key,ctx);
          const profile = await boundKey(durable, key, row.name, profiles, ctx);
          ledger.push({id:key,name:row.name,profile,model:row.model,archived:!!row.archived,status,reason,...projection(status,version,seen.get(key))});
        }
        return instructions + "\nRetained subagents: " + JSON.stringify(ledger);
      })],
      hooks:[hook(GenerationTask, {
        async beforeRequest(_request, api, ctx) {
          const state = settings.value;
          const key = conversationKey(api.conversationId);
          try {
            if (!state?.known) throw Error("Session settings unavailable");
            const own = state.conversations.get(key);
            if (own?.name) await currentProfile(state, key, own.name, ctx);
          } catch (error) {
            // Durable reports ordinary hook failures and continues generation. Abort the
            // invocation itself, using its own cancellable context to interrupt the join.
            const open = harness.value ?? await until(harness, value => value !== undefined, ctx);
            await open!.durable.abortTask(api.taskId, ctx);
            throw error;
          }
        }
      }), hook(ToolTask, {
        async beforeTool(call,api,ctx) {
          const isSubagentTool = call.name.startsWith(prefix);
          const state = settings.value;
          if (!state?.known) return {block:"Session settings unavailable"};
          const key = conversationKey(api.conversationId);
          const own = state.conversations.get(key);
          if (own?.name) await currentProfile(state, key, own.name, ctx);
          if (!isSubagentTool && call.name !== sessionConfigureTool) return;
          const blocked = guardSubagentCall(call.name, call.arguments, own?.name);
          if (blocked) return blocked;
          if (!isSubagentTool || own?.name) return;
          const action = call.name.slice(prefix.length);
          const args = call.arguments;
          if (action === "update" || action === "send") {
            const name = String(action === "update" ? args.name : args.to);
            const target = await currentProfile(state, targetKey(state.conversations, name), name, ctx);
            if (action === "update") return guardModelUpdate(target, args);
          }
          if (action !== "spawn" && action !== "send") return;
          const name = String(action === "spawn" ? args.name : args.to);
          const next = {...args};
          const options = config();
          if (action === "spawn") {
            const profiles = await loadProfiles(state.main, ctx);
            const profile = resolveProfile(args.profile, profiles);
            next.profile = profile.name.toLowerCase();
            const rawTask = String(args.task);
            const override = /^\[model: ([^\r\n\]]+)\]\r?\n/.exec(rawTask);
            if (rawTask.startsWith("[model:") && !override) throw Error("Invalid override");
            const body = override ? rawTask.slice(override[0].length) : rawTask;
            next.tools = tools(profile.name, args.tools, profiles);
            next.task = body;
            const lockedModel = isFieldLocked(profile, "model");
            const lockedThinking = isFieldLocked(profile, "thinking");
            const explicit = args.model as { provider: string; model: string; thinking: string } | null | undefined;
            if (!explicit || lockedModel || lockedThinking) {
              const parent = await api.agent(ctx);
              if (!parent.model) throw Error("Missing parent model");
              const level = lockedThinking ? profile.thinking : explicit?.thinking ?? profile.thinking;
              const selector = lockedModel ? profile.model : override?.[1] ?? profile.model;
              let model;
              if (explicit && !lockedModel) {
                model = api.models.getModel(explicit.provider, explicit.model);
                if (!model) throw Error("Unknown subagent model");
              } else if (selector) {
                const choice = resolver.resolve(selector, await api.models.getAvailable());
                if (choice.status !== "resolved") throw Error("Unknown or ambiguous subagent model");
                model = choice.model;
              } else if (!lockedModel) {
                model = mapped({provider:parent.model.provider, id:parent.model.modelId}, await api.models.getAvailable(), options.modelMappings);
              }
              if (!model && (level || explicit)) {
                model = api.models.getModel(parent.model.provider, parent.model.modelId);
                if (!model) throw Error("Missing parent model");
              }
              if (model) {
                next.model = {provider:model.provider, model:model.id, thinking:thinking(model, level ?? parent.thinkingLevel)};
              }
            }
          }
          if (args.once !== true && args.wait !== true) {
            const admitted = await serial(async () => {
              const now = settings.value;
              if (!now?.known) throw Error("Session settings unavailable");
              const durable = harness.value?.durable;
              if (!durable) throw Error("Session harness unavailable");
              const children = new Map();
              for (const [key,row] of now.conversations) {
                if (row.name) children.set(key,row.archived ? "" : row.name);
              }
              const result = await durable.commit(tx => admit(tx,children,api.taskId,name,action === "send",options.maxConcurrent,options.maxQueued),ctx);
              if (result === "cancelled") throw Error("Cancelled while waiting for subagent capacity");
              if (result === "full") throw Error("Subagent queue full");
              return result === "admitted";
            });
            if (!admitted) return {sleep:{until:api.now()+500}};
          }
          return {arguments:next};
        },
        async afterTool(call,_result,api,ctx) {
          if ((call.name === prefix+"spawn" || call.name === prefix+"send") && call.arguments?.once !== true && call.arguments?.wait !== true)
            await serial(async () => {
              const durable = harness.value?.durable;
              if (!durable) return;
              await durable.commit(tx => finishAdmission(tx, api.taskId), ctx);
            });
        }
      })]
    })]);
  });
});
