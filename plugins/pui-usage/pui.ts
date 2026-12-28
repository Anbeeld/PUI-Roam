export function selectedPlan<T extends { provider: string }>(
	usage: { plans: readonly T[]; note: string }, provider?: string,
) {
	const plans = usage.plans.filter(plan => plan.provider === provider);
	return { plans, note: plans.length || !usage.plans.length ? usage.note : "No plan reading for the selected account." };
}

export function fastRequest(api: string, payload: unknown, enabled?: string) {
	if (enabled !== "1" || api !== "openai-codex-responses" || !payload || typeof payload !== "object") return;
	if (Array.isArray(payload) || "service_tier" in payload) return;
	return { payload: { ...payload, service_tier: "priority" } };
}
