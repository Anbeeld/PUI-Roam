import { pluginFile } from "@earendil-works/chord/plugins";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AssistantEntry, defineExtension, GenerationTask, hook, ToolTask, wrapTool, type ConversationId, type Cursor, type Message, type ModelRef, type ToolRegistration } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { catalog } from "./catalog.ts";
import { filterSkillCatalogText, parseConfig, policyForModel, skillProhibited, toolProhibited, unescapeXml, type ModelCapabilityPolicy } from "./policy.ts";
import * as summaries from "./reasoning.ts";
import { filterSkillMentions } from "./skill-prompt.ts";
import {
  collectLoadedContent,
  createLoadSkillTool,
  discoverRepoSkills,
  formatCatalogBlock,
  transformSkillSectionText,
  type DiscoveredSkill,
} from "./skills.ts";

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

export function read<T>(name: string, parse: (value: unknown) => T | undefined, configDir?: string, file = pluginFile) {
  const dir = configDir ?? defaultConfigDir(file);
  if (!dir) return;
  try {
    return parse(JSON.parse(readFileSync(join(dir, name), "utf8"))) ?? null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null;
  }
}

const closed = { id: "", tools: { allow: [] }, skills: { allow: [] } };

function current(model: ModelRef | undefined, config = read("model-policy.json", parseConfig)) {
  if (config === undefined) return;
  if (!config || !model) return closed;
  return policyForModel(config, { provider: model.provider, id: model.modelId });
}

function normalized(path: string) {
  const canonical = posix.normalize(path.replaceAll("\\", "/"));
  return /^[A-Za-z]:\//.test(canonical) ? canonical.toLowerCase() : canonical;
}

function resolveReadPath(target: string, cwd?: string) {
  const raw = target.replaceAll("\\", "/");
  if (!cwd || raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) return normalized(raw);
  return normalized(posix.join(cwd.replaceAll("\\", "/"), raw));
}

type Paths = Map<string, string>;
type SkillMap = Map<string, DiscoveredSkill>;

export interface FilterOptions {
  extraSkills?: readonly DiscoveredSkill[];
  skillMap?: SkillMap;
  stripLocations?: boolean;
}

function recordSkillPaths(skills: readonly DiscoveredSkill[], paths: Paths, skillMap?: SkillMap) {
  for (const skill of skills) {
    if (skill.filePath) paths.set(normalized(skill.filePath), skill.name);
    if (skillMap && !skillMap.has(skill.name)) skillMap.set(skill.name, skill);
  }
}

export function filterMessages(
  messages: readonly Message[],
  policy: ModelCapabilityPolicy | undefined,
  paths: Paths,
  options?: FilterOptions,
) {
  const extraSkills = options?.extraSkills;
  const skillMap = options?.skillMap;
  const stripLocations = options?.stripLocations === true;
  let injectedExtra = false;
  let sawSkillSection = false;
  const filtered = messages.map(message => {
    if (message.role === "user" && policy?.skills) {
      return filterSkillMentions(message, policy);
    }
    if (message.role !== "system") return message;
    const sections = { ...message.sections };
    let skills = sections.skills;
    let skillsChanged = false;
    if (skills !== undefined) {
      paths.clear();
      skillMap?.clear();
    }
    if (skills) {
      sawSkillSection = true;
      for (const match of skills.matchAll(/<skill>\s*<name>([^<]+)<\/name>\s*<description>[^<]*<\/description>\s*<location>([^<]+)<\/location>/g)) {
        paths.set(normalized(unescapeXml(match[2])), unescapeXml(match[1]));
      }
      if (stripLocations || (extraSkills && extraSkills.length > 0)) {
        const transformed = transformSkillSectionText(skills, extraSkills ?? []);
        recordSkillPaths(transformed.skills, paths, skillMap);
        skills = transformed.text;
        skillsChanged = transformed.changed;
        injectedExtra = true;
      }
      sections.skills = filterSkillCatalogText(skills, name => skillProhibited(policy, name));
    }
    if (!policy && !skillsChanged) return message;
    if (policy) {
      if (toolProhibited(policy, "codemode")) sections.codemode = null;
      if (policy.tools && sections.codemode) {
        // Omit the inline inventory when the permitted members differ by model.
        sections.codemode = "<codemode>Use api() to discover tools. Model policy applies to nested calls.</codemode>";
      }
      const permitted = ({ name }: { name: string }) => !toolProhibited(policy, name);
      return {
        ...message, sections,
        ...(message.toolsAdded && { toolsAdded: message.toolsAdded.filter(permitted) }),
        ...(message.toolsRemoved && { toolsRemoved: message.toolsRemoved.filter(permitted) }),
      };
    }
    return { ...message, sections };
  });

  if (!sawSkillSection && !injectedExtra && extraSkills && extraSkills.length > 0) {
    const firstSystemIndex = filtered.findIndex(message => message.role === "system");
    if (firstSystemIndex >= 0) {
      paths.clear();
      skillMap?.clear();
      recordSkillPaths(extraSkills, paths, skillMap);
      const rawBlock = formatCatalogBlock(extraSkills);
      const target = filtered[firstSystemIndex] as Extract<Message, { role: "system" }>;
      filtered[firstSystemIndex] = {
        ...target,
        sections: {
          ...target.sections,
          skills: filterSkillCatalogText(rawBlock, name => skillProhibited(policy, name)),
        },
      };
    }
  }

  return filtered;
}

export function guard(policy: ModelCapabilityPolicy | undefined, name: string, args: Record<string, unknown>, paths: Paths, cwd?: string) {
  if (policy === closed) return { block: "Invalid model policy or unavailable model" };
  if (toolProhibited(policy, name)) return { block: "Model policy prohibits " + name };
  if (!policy?.skills) return;
  let skill: string | undefined;
  if (name === "load_skill" && typeof args.name === "string") skill = args.name;
  if (name === "read" && typeof args.path === "string") {
    const path = resolveReadPath(args.path, cwd);
    skill = paths.get(path);
    // A SKILL.md owns its directory's references. The nearest registered skill
    // wins, and a loose markdown skill never grants access to its siblings.
    if (!skill && !/(^|\/)skill\.md$/i.test(path)) {
      let longest = 0;
      for (const [entry, owner] of paths) {
        if (!/\/skill\.md$/i.test(entry)) continue;
        const folder = entry.slice(0, entry.lastIndexOf("/") + 1);
        if (folder.length > longest && path.startsWith(folder)) {
          skill = owner;
          longest = folder.length;
        }
      }
    }
    if (!skill && (/(^|\/)skill\.md$/i.test(path) || /(^|\/)skills\/.*\.md$/i.test(path))) {
      return { block: "Use the absolute path of a listed skill permitted by model policy" };
    }
  }
  if (skill && skillProhibited(policy, skill)) return { block: "Model policy prohibits this skill" };
}

const SEQUENTIAL_TOOLS = ["bash", "edit", "write"] as const;
const sequentialWraps = SEQUENTIAL_TOOLS.map(name =>
  wrapTool({ name } as ToolRegistration, original => ({ ...original, executionMode: "sequential" }))
);

export default defineFacet(host => {
  contribute(host, plugin("pui.policy").id("controls"), self => {
    const harness = self.registry(SessionHarness);
    const catalogs = new Map<ConversationId, Paths>();
    const skillCatalogs = new Map<ConversationId, SkillMap>();
    const loadedSkills = new Map<ConversationId, Set<string>>();
    const activeModels = new Map<ConversationId, ModelRef | undefined>();

    const loadSkill = createLoadSkillTool({
      async skillsFor(conversationId, ctx) {
        const cached = skillCatalogs.get(conversationId);
        if (cached) return cached;
        const folder = (await harness.value?.location(conversationKey(conversationId), ctx as never))?.folder;
        const map: SkillMap = new Map();
        if (folder) {
          for (const skill of discoverRepoSkills(folder)) {
            if (!map.has(skill.name)) map.set(skill.name, skill);
          }
        }
        return map;
      },
      loadedFor(conversationId) {
        let loaded = loadedSkills.get(conversationId);
        if (!loaded) {
          loaded = new Set();
          loadedSkills.set(conversationId, loaded);
        }
        return loaded;
      },
      isProhibitedFor(conversationId, name) {
        const config = read("model-policy.json", parseConfig);
        if (config === undefined) return false;
        const policy = current(activeModels.get(conversationId), config);
        if (policy === closed) return true;
        return skillProhibited(policy, name);
      },
    });

    self.contribute(HarnessPlugins, [defineExtension({
      name: "pui.policy.controls",
      tools: [catalog, loadSkill],
      wraps: sequentialWraps,
      hooks: [
        hook(GenerationTask, {
          async beforeRequest({ messages }, api, context) {
            const model = (await api.agent(context)).model;
            activeModels.set(api.conversationId, model);
            const policy = current(model);
            const hasSystem = messages.some(message => message.role === "system");
            loadedSkills.set(api.conversationId, collectLoadedContent(messages));
            const paths: Paths = new Map(catalogs.get(api.conversationId));
            const skillMap: SkillMap = new Map(skillCatalogs.get(api.conversationId));
            const cwd = hasSystem
              ? (await harness.value?.location(conversationKey(api.conversationId), context))?.folder
              : undefined;
            const extraSkills = cwd ? discoverRepoSkills(cwd) : [];
            const filtered = filterMessages(messages, policy, paths, {
              extraSkills,
              skillMap,
              stripLocations: hasSystem,
            });
            if (hasSystem) {
              catalogs.set(api.conversationId, paths);
              skillCatalogs.set(api.conversationId, skillMap);
            }
            const changed = filtered.some((msg, i) => msg !== messages[i]);
            return policy || changed ? { messages: filtered } : undefined;
          },
          beforeProviderRequest({ payload, model }) {
            const config = read("reasoning-summaries.json", summaries.parseConfig);
            if (!config) return;
            const mode = summaries.resolveMode(config, model);
            const result = mode && summaries.transformPayload(payload, model, mode);
            return result === undefined ? undefined : { payload: result };
          }
        }),
        hook(ToolTask, {
          async beforeTool(call, api, context) {
            const model = (await api.agent(context)).model;
            activeModels.set(api.conversationId, model);
            const config = read("model-policy.json", parseConfig);
            if (config === undefined) return;
            const paths = catalogs.get(api.conversationId) ?? new Map();
            const cwd = call.name === "read" && typeof call.arguments.path === "string"
              ? (await harness.value?.location(conversationKey(api.conversationId), context))?.folder
              : undefined;
            const check = (target?: ModelRef) => guard(current(target, config), call.name, call.arguments, paths, cwd);
            const denied = check(model);
            if (denied) return denied;
            // A model change can land while a generation is in flight. Durable
            // persists the actual issuer in the assistant entry, even over restart.
            // Nested IDs extend the root call ID with slash-separated keys.
            let cursor: Cursor | undefined;
            do {
              const page = await api.entries({ order: "descending" }, 8, cursor, context);
              for (const entry of page.items) {
                if (!AssistantEntry.is(entry)) continue;
                const message = entry.model?.[0];
                if (message?.role !== "assistant" || !message.content.some(part =>
                  part.type === "toolCall" && (part.id === call.id || call.id.startsWith(part.id + "/"))
                )) return check();
                return check({ provider: message.provider, modelId: message.model });
              }
              cursor = page.next;
            } while (cursor);
            return check();
          }
        })
      ]
    })]);
  });
});
