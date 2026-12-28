export interface CapabilityPolicy {
  allow?: string[];
  deny?: string[];
}

export type ToolCapabilityPolicy = CapabilityPolicy;
export type SkillCapabilityPolicy = CapabilityPolicy;

export interface ModelCapabilityPolicy {
  id: string;
  tools?: ToolCapabilityPolicy;
  skills?: SkillCapabilityPolicy;
}

export interface ModelPolicyConfig {
  schemaVersion: 1;
  providers: Record<string, { models: ModelCapabilityPolicy[] }>;
}

type ModelIdentity = { provider: string; id: string };
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function validName(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value === value.trim();
}

function parseNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const name of value) {
    if (!validName(name) || seen.has(name)) return undefined;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function parseCapabilityPolicy(value: unknown): CapabilityPolicy | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ["allow", "deny"])) return undefined;
  const hasAllow = Object.hasOwn(value, "allow");
  const hasDeny = Object.hasOwn(value, "deny");
  if (hasAllow === hasDeny) return undefined;
  const names = parseNames(hasAllow ? value.allow : value.deny);
  if (!names) return undefined;
  return hasAllow ? { allow: names } : { deny: names };
}

export function parseConfig(value: unknown): ModelPolicyConfig | undefined {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.providers) ||
      !hasOnlyKeys(value, ["schemaVersion", "providers"])) return undefined;
  const providers: ModelPolicyConfig["providers"] = Object.create(null);
  for (const [provider, providerValue] of Object.entries(value.providers)) {
    if (!validName(provider) || !isRecord(providerValue) || !Array.isArray(providerValue.models) ||
        !hasOnlyKeys(providerValue, ["models"])) return undefined;
    const models: ModelCapabilityPolicy[] = [];
    const modelIds = new Set<string>();
    for (const modelValue of providerValue.models) {
      if (!isRecord(modelValue) || !validName(modelValue.id) || modelIds.has(modelValue.id) ||
          !hasOnlyKeys(modelValue, ["id", "tools", "skills"])) return undefined;
      const hasTools = Object.hasOwn(modelValue, "tools");
      const hasSkills = Object.hasOwn(modelValue, "skills");
      if (!hasTools && !hasSkills) return undefined;
      const entry: ModelCapabilityPolicy = { id: modelValue.id };
      if (hasTools) {
        const tools = parseCapabilityPolicy(modelValue.tools);
        if (!tools) return undefined;
        entry.tools = tools;
      }
      if (hasSkills) {
        const skills = parseCapabilityPolicy(modelValue.skills);
        if (!skills) return undefined;
        entry.skills = skills;
      }
      modelIds.add(modelValue.id);
      models.push(entry);
    }
    providers[provider] = { models };
  }
  return { schemaVersion: 1, providers };
}

export function policyForModel(config: ModelPolicyConfig, model: ModelIdentity): ModelCapabilityPolicy | undefined {
  return config.providers[model.provider]?.models.find((candidate) => candidate.id === model.id);
}

function capabilityProhibited(policy: CapabilityPolicy | undefined, name: string): boolean {
  if (!policy) return false;
  if (policy.allow) return !policy.allow.includes(name);
  return policy.deny?.includes(name) === true;
}

export function toolProhibited(policy: ModelCapabilityPolicy | undefined, toolName: string): boolean {
  return capabilityProhibited(policy?.tools, toolName);
}

export function skillProhibited(policy: ModelCapabilityPolicy | undefined, skillName: string): boolean {
  return capabilityProhibited(policy?.skills, skillName);
}

export function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

const SKILL_BLOCK_PATTERN = /[ \t]*<skill>\s*<name>([^<]+)<\/name>[\s\S]*?<\/skill>[ \t]*\r?\n?/g;

export function filterSkillCatalogText(text: string, isProhibited: (name: string) => boolean): string | null {
  const opening = text.indexOf("<available_skills>");
  const closing = opening < 0 ? -1 : text.indexOf("</available_skills>", opening);
  if (opening < 0 || closing < 0) return text;
  const innerStart = opening + "<available_skills>".length;
  const inner = text.slice(innerStart, closing);
  let kept = 0;
  let removed = 0;
  const filteredInner = inner.replace(SKILL_BLOCK_PATTERN, (match, rawName: string) => {
    const name = unescapeXml(rawName.trim());
    if (isProhibited(name)) {
      removed += 1;
      return "";
    }
    kept += 1;
    return match;
  });
  if (removed === 0) return text;
  if (kept === 0) return null;
  return `${text.slice(0, innerStart)}${filteredInner}${text.slice(closing)}`;
}
