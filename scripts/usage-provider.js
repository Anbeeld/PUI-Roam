import { join } from 'node:path';

// Pi Roam 1.12.0 rejects a model-less authorization even for a kept provider
// whose only configuration is its key. Expose the binding, never the entry.
// Leave all credential resolution and access checks in ModelProvider.authorize.
const anchor = 'export { AccountCatalog, usableModels } from "./catalog-models.ts";';

export const usageProviderTarget = {
  rel: join('plugins', 'providers', 'contract.server.ts'),
  rules: [{
    from: anchor,
    to: `import { ModelProviderAccount, ProviderCatalog, ProviderSetup } from "./own.server.ts";

/** PUI Roam: a model binding for a key-only OpenCode Go account, valid for this setup only. */
export async function puiGoKeyBinding(provider: ProviderId, ctx: Ctx<PiRoamPrincipal>) {
	const { setup } = await ctx.get(ProviderSetup, { provider });
	const now = setup.value;
	if (now.kind !== "file" || Object.keys(now.entry).length !== 1 || !Object.hasOwn(now.entry, "apiKey")) return;
	if (typeof now.entry.apiKey !== "string" || !now.entry.apiKey) return;
	const revision = now.revision;
	const providerType = "opencode-go" as ProviderTypeId;
	// The plan is account-wide. Use a listed model and require this account to offer it.
	const catalog = (await ctx.get(ProviderCatalog, { providerType })).models.value;
	const model = catalog.kind === "listed" ? catalog.models[0]?.info.model : undefined;
	if (model === undefined) return;
	const account = await ctx.get(ModelProviderAccount, { provider, providerType });
	const bound = await account.bound({ model }, ctx);
	const current = () => setup.value.kind === "file" && setup.value.revision === revision;
	if (bound === null || bound.setup !== revision || !current()) return;
	return { model, revision: bound.revision, current };
}

${anchor}`,
    count: 1,
  }],
};
