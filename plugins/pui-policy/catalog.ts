import { obj, opt, str } from "@earendil-works/pi-roam/v1";
import { type Model } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { createPuiModelResolver, type PuiModelResolver } from "./resolver.ts";

type AvailableModel = Model<any>;

function serializeModel(model: AvailableModel, resolver: PuiModelResolver) {
  const cost = {
    input: model.cost.input,
    output: model.cost.output,
    cacheRead: model.cost.cacheRead,
    cacheWrite: model.cost.cacheWrite,
    ...(model.cost.tiers ? { tiers: model.cost.tiers.map((tier) => ({ ...tier })) } : {}),
  };
  return {
    provider: model.provider,
    id: model.id,
    providerModelId: `${model.provider}/${model.id}`,
    name: model.name,
    api: model.api,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxTokens,
    capabilities: { input: [...model.input], reasoning: model.reasoning },
    costUsdPerMillionTokens: cost,
    reasoningEfforts: resolver.getSupportedThinkingLevels(model),
  };
}

const resolver = createPuiModelResolver();

export const catalog = defineTool({
  name: "model_list",
  direct: true,
  description: "List available models with exact IDs, capabilities, costs and reasoning levels. Optionally rank by fuzzy query across providers.",
  parameters: obj({ query: opt(str()) }),
  async execute({ query }, api) {
    if (query !== undefined && !query.trim()) throw new Error("query must be non-empty");
    const available = await api.models.getAvailable();
    const ranked = query === undefined ? undefined : resolver.rank(query, available);
    const selected = ranked === undefined
      ? [...available].sort((left, right) => left.provider.localeCompare(right.provider) || left.id.localeCompare(right.id))
      : ranked.map(match => match.model);
    const providers = new Map<string, ReturnType<typeof serializeModel>[]>();
    for (const model of selected) {
      const models = providers.get(model.provider) ?? [];
      models.push(serializeModel(model, resolver));
      providers.set(model.provider, models);
    }
    const result = {
      query,
      matches: ranked?.map(({ providerModelId, score, match }, index) => ({
        rank: index + 1, providerModelId, score, match
      })),
      totalModels: selected.length,
      providers: Array.from(providers, ([id, models]) => ({
        id,
        displayName: api.models.getProvider(id)?.name ?? id,
        models,
      }))
    };
    return { output: [{ type: "text", text: JSON.stringify(result) }] };
  }
});
