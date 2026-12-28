const REASONING_MODES = new Set(['auto', 'concise', 'detailed', 'none']);

const RESOLVED_SEARCH_PROVIDERS = new Set([
  'openai', 'brave', 'parallel', 'parallel-mcp', 'tinyfish', 'searchinfinity',
  'querit', 'tavily', 'you', 'firecrawl', 'jina', 'searxng', 'degoog', 'duckduckgo', 'perplexity',
  'gemini', 'exa', 'kagi', 'ollama', 'anysearch', 'xai', 'mistral', 'valyu', 'bocha', 'baizhi',
  'zai', 'keenable', 'ceramic', 'deepseek', 'linkup', 'ninerouter', 'cloudflare', 'tabstack',
]);

const VALID_ROUTING_KINDS = new Set([
  'transient', 'quota', 'network', 'invalid-response', 'unsupported', 'empty', 'domain-miss', 'off-topic',
]);

const OFFTOPIC_JUDGE_MODELS = new Set([
  'cloudflare-workers-ai/@cf/cloudflare/clef',
  'typesafe/jev-latest',
  'cloudflare-workers-ai/typesafe/jev-1.14.0',
]);

const FETCH_PROVIDERS = new Set([
  'http', 'firecrawl', 'crawl4ai', 'jina', 'tinyfish', 'querit', 'kagi', 'ollama',
  'parallel', 'parallel-mcp', 'brightdata', 'gemini', 'deepseek', 'exa', 'tabstack',
]);

const VALID_WORKFLOWS = new Set(['none', 'summary-review', 'auto-summary']);
const MAX_ROUTING_TIMEOUT_MS = 600_000;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOnlyKeys(obj, allowed) {
  const set = new Set(allowed);
  return Object.keys(obj).every(key => set.has(key));
}

function validTrimmedString(value) {
  return typeof value === 'string' && value !== '' && value === value.trim();
}

function validateUniqueNames(value, label) {
  if (!Array.isArray(value)) throw Error(`${label} must be an array of strings`);
  const seen = new Set();
  for (const name of value) {
    if (!validTrimmedString(name)) throw Error(`${label} entries must be non-empty trimmed strings`);
    if (seen.has(name)) throw Error(`${label} contains duplicate entry: ${name}`);
    seen.add(name);
  }
}

function validateCapabilityPolicy(value, label) {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['allow', 'deny'])) {
    throw Error(`${label} must be an object with only allow or deny`);
  }
  const hasAllow = Object.hasOwn(value, 'allow');
  const hasDeny = Object.hasOwn(value, 'deny');
  if (hasAllow === hasDeny) {
    throw Error(`${label} must specify exactly one of allow or deny`);
  }
  validateUniqueNames(hasAllow ? value.allow : value.deny, `${label}.${hasAllow ? 'allow' : 'deny'}`);
}

function validateModelPolicy(value) {
  if (!isPlainObject(value) || value.schemaVersion !== 1 || !isPlainObject(value.providers) ||
      !hasOnlyKeys(value, ['schemaVersion', 'providers'])) {
    throw Error('expected { schemaVersion: 1, providers: { ... } }');
  }
  for (const [provider, providerValue] of Object.entries(value.providers)) {
    if (!validTrimmedString(provider) || !isPlainObject(providerValue) ||
        !Array.isArray(providerValue.models) || !hasOnlyKeys(providerValue, ['models'])) {
      throw Error(`invalid provider entry: ${provider}`);
    }
    const modelIds = new Set();
    for (const modelValue of providerValue.models) {
      if (!isPlainObject(modelValue) || !validTrimmedString(modelValue.id) ||
          !hasOnlyKeys(modelValue, ['id', 'tools', 'skills'])) {
        throw Error(`invalid model entry under provider ${provider}`);
      }
      if (modelIds.has(modelValue.id)) {
        throw Error(`duplicate model id ${modelValue.id} under provider ${provider}`);
      }
      const hasTools = Object.hasOwn(modelValue, 'tools');
      const hasSkills = Object.hasOwn(modelValue, 'skills');
      if (!hasTools && !hasSkills) {
        throw Error(`model ${provider}/${modelValue.id} must define tools, skills, or both`);
      }
      if (hasTools) validateCapabilityPolicy(modelValue.tools, `${provider}/${modelValue.id}.tools`);
      if (hasSkills) validateCapabilityPolicy(modelValue.skills, `${provider}/${modelValue.id}.skills`);
      modelIds.add(modelValue.id);
    }
  }
}

function validateReasoningSummaries(value) {
  if (!isPlainObject(value) || value.schemaVersion !== 1 || !isPlainObject(value.modelModes)) {
    throw Error('expected { schemaVersion: 1, modelModes: { ... } }');
  }
  for (const [model, mode] of Object.entries(value.modelModes)) {
    if (!validTrimmedString(model)) throw Error('modelModes keys must be non-empty trimmed strings');
    if (typeof mode !== 'string' || !REASONING_MODES.has(mode)) {
      throw Error(`invalid reasoning summary mode for ${model}: ${String(mode)}`);
    }
  }
}

function validateSessionTitles(value) {
  if (!isPlainObject(value) || value.schemaVersion !== 1) {
    throw Error('expected { schemaVersion: 1, models: [...] }');
  }
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    throw Error('enabled must be a boolean');
  }
  const enabled = value.enabled ?? true;
  if (value.models === undefined) {
    if (!enabled) return;
    throw Error('expected { schemaVersion: 1, models: [...] }');
  }
  if (!Array.isArray(value.models)) {
    throw Error('models must be an array');
  }
  if (value.models.length > 4) {
    throw Error('models must contain at most 4 selectors');
  }
  const seen = new Set();
  for (const selector of value.models) {
    if (!validTrimmedString(selector)) {
      throw Error('models entries must be non-empty trimmed strings');
    }
    const lower = selector.toLowerCase();
    if (seen.has(lower)) throw Error(`duplicate model selector: ${selector}`);
    seen.add(lower);
  }
}

function validateMappingRecord(record, allowNull, label) {
  if (!isPlainObject(record)) throw Error(`${label} must be an object`);
  const seen = new Set();
  for (const [key, val] of Object.entries(record)) {
    if (!validTrimmedString(key)) throw Error(`${label} keys must be non-empty trimmed strings`);
    const lower = key.toLowerCase();
    if (seen.has(lower)) throw Error(`${label} contains duplicate key: ${key}`);
    seen.add(lower);
    if (val === null && allowNull) continue;
    if (typeof val !== 'string' || !val.trim()) {
      throw Error(`${label}[${key}] must be a non-empty string${allowNull ? ' or null' : ''}`);
    }
  }
}

function validateSubagents(value) {
  if (!isPlainObject(value) || value.schemaVersion !== 1) {
    throw Error('expected schemaVersion: 1');
  }
  validateMappingRecord(value.modelMappings, true, 'modelMappings');
  if (value._pui !== undefined) {
    if (!isPlainObject(value._pui)) throw Error('_pui must be an object');
    if (value._pui.defaultMappings !== undefined) {
      validateMappingRecord(value._pui.defaultMappings, false, '_pui.defaultMappings');
    }
  }
  if (value.maxQueued !== undefined && (!Number.isSafeInteger(value.maxQueued) || value.maxQueued < 1)) {
    throw Error('maxQueued must be a positive integer');
  }
  if (value.maxConcurrent !== undefined && (!Number.isInteger(value.maxConcurrent) || value.maxConcurrent < 1 || value.maxConcurrent > 128)) {
    throw Error('maxConcurrent must be an integer from 1 through 128');
  }
}

function validatePiGoal(value) {
  if (!isPlainObject(value)) throw Error('expected a JSON object');
  if (value.completionReview !== undefined) {
    if (!isPlainObject(value.completionReview)) throw Error('completionReview must be an object');
    if (value.completionReview.enabled !== undefined && typeof value.completionReview.enabled !== 'boolean') {
      throw Error('completionReview.enabled must be a boolean');
    }
  }
  if (value.completionSummary !== undefined) {
    if (!isPlainObject(value.completionSummary)) throw Error('completionSummary must be an object');
    if (value.completionSummary.enabled !== undefined && typeof value.completionSummary.enabled !== 'boolean') {
      throw Error('completionSummary.enabled must be a boolean');
    }
  }
  if (value.continuationLimits !== undefined) {
    if (!isPlainObject(value.continuationLimits)) throw Error('continuationLimits must be an object');
    if (value.continuationLimits.noProgressTurns !== undefined) {
      const n = value.continuationLimits.noProgressTurns;
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) {
        throw Error('continuationLimits.noProgressTurns must be a positive integer');
      }
    }
    if (value.continuationLimits.automaticTurns !== undefined) {
      const a = value.continuationLimits.automaticTurns;
      if (a !== null && (typeof a !== 'number' || !Number.isSafeInteger(a) || a < 1)) {
        throw Error('continuationLimits.automaticTurns must be null or a positive integer');
      }
    }
  }
}

function assertNoProxyKey(value, pathLabel) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoProxyKey(value[i], `${pathLabel}[${i}]`);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key.toLowerCase() === 'proxy') {
      throw Error(`proxy is not allowed (${pathLabel ? pathLabel + '.' : ''}${key})`);
    }
    assertNoProxyKey(entry, pathLabel ? `${pathLabel}.${key}` : key);
  }
}

function validateProviderList(value, allowed, label) {
  if (!Array.isArray(value) || value.length === 0) {
    throw Error(`${label} must be a non-empty array`);
  }
  const seen = new Set();
  for (const item of value) {
    const normalized = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (!allowed.has(normalized)) throw Error(`${label} contains invalid provider ${String(item)}`);
    if (seen.has(normalized)) throw Error(`${label} contains duplicate provider ${normalized}`);
    seen.add(normalized);
  }
}

function validateWebSearch(value) {
  if (!isPlainObject(value)) throw Error('expected a JSON object');
  assertNoProxyKey(value, '');
  if (!hasOnlyKeys(value, ['searchRouting', 'fetchRouting', 'workflow'])) {
    throw Error('unexpected root key');
  }
  if (value.searchRouting !== undefined) {
    const sr = value.searchRouting;
    if (!isPlainObject(sr)) throw Error('searchRouting must be an object');
    if (!hasOnlyKeys(sr, ['providers', 'useCurrentModel', 'fallbackOn', 'timeoutMs', 'offTopicModel'])) {
      throw Error('unexpected key in searchRouting');
    }
    if (sr.providers !== undefined) {
      validateProviderList(sr.providers, RESOLVED_SEARCH_PROVIDERS, 'searchRouting.providers');
    }
    if (sr.useCurrentModel !== undefined && typeof sr.useCurrentModel !== 'boolean') {
      throw Error('searchRouting.useCurrentModel must be a boolean');
    }
    let fallbackOn = ['quota', 'transient', 'network', 'invalid-response', 'unsupported'];
    if (sr.fallbackOn !== undefined) {
      if (!Array.isArray(sr.fallbackOn) || sr.fallbackOn.length === 0) {
        throw Error('searchRouting.fallbackOn must be a non-empty array');
      }
      fallbackOn = [];
      for (const kind of sr.fallbackOn) {
        if (typeof kind !== 'string' || !VALID_ROUTING_KINDS.has(kind)) {
          throw Error(`searchRouting.fallbackOn contains invalid kind ${String(kind)}`);
        }
        if (!fallbackOn.includes(kind)) fallbackOn.push(kind);
      }
    }
    if (sr.timeoutMs !== undefined) {
      if (typeof sr.timeoutMs !== 'number' || !Number.isInteger(sr.timeoutMs) ||
          sr.timeoutMs < 1 || sr.timeoutMs > MAX_ROUTING_TIMEOUT_MS) {
        throw Error(`searchRouting.timeoutMs must be an integer from 1 through ${MAX_ROUTING_TIMEOUT_MS}`);
      }
    }
    if (sr.offTopicModel !== undefined) {
      if (typeof sr.offTopicModel !== 'string' || !OFFTOPIC_JUDGE_MODELS.has(sr.offTopicModel)) {
        throw Error('searchRouting.offTopicModel is not supported');
      }
    }
    if (fallbackOn.includes('off-topic') && sr.offTopicModel === undefined) {
      throw Error('searchRouting.fallbackOn includes off-topic without searchRouting.offTopicModel');
    }
  }
  if (value.fetchRouting !== undefined) {
    const fr = value.fetchRouting;
    if (!isPlainObject(fr)) throw Error('fetchRouting must be an object');
    if (!hasOnlyKeys(fr, ['providers', 'allowRemoteHostedProviders'])) {
      throw Error('unexpected key in fetchRouting');
    }
    if (fr.providers !== undefined) {
      validateProviderList(fr.providers, FETCH_PROVIDERS, 'fetchRouting.providers');
    }
    if (fr.allowRemoteHostedProviders !== undefined && typeof fr.allowRemoteHostedProviders !== 'boolean') {
      throw Error('fetchRouting.allowRemoteHostedProviders must be a boolean');
    }
  }
  if (value.workflow !== undefined) {
    if (typeof value.workflow !== 'string' || !VALID_WORKFLOWS.has(value.workflow)) {
      throw Error('workflow must be none, summary-review, or auto-summary');
    }
  }
}

export const CONFIG_VALIDATORS = {
  'model-policy.json': validateModelPolicy,
  'reasoning-summaries.json': validateReasoningSummaries,
  'session-titles.json': validateSessionTitles,
  'subagents.json': validateSubagents,
  'pi-goal.json': validatePiGoal,
  'web-search.json': validateWebSearch,
};

export function validateConfigSchema(name, parsed) {
  const validator = CONFIG_VALIDATORS[name];
  if (!validator) throw Error(`Unknown config file: ${name}`);
  validator(parsed);
}
