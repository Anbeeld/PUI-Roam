import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type LimitWindow, type PlanLimits, POLL_MS } from "./contract.ts";
import { isCurrent, limitName } from "./limit-names.ts";

/** The selected account only. Failures can retain old readings for the Usage page, but those
 * shouldn't stand in for the cost figure. Allow one missed poll before retiring a cached reading. */
export function footerPlan(plans: readonly PlanLimits[], provider: ProviderId | undefined, now: number) {
	const plan = plans.find((row) => row.provider === provider);
	if (!plan || plan.problem || plan.readAt === undefined || now - plan.readAt >= 2 * POLL_MS) return;
	const current = plan.windows.filter((window) => isCurrent(window, now));
	if (!current.length) return;
	// Claude can also return many per-model limits. Keep them in the detail, away from the plan totals.
	const general = current.filter((window) => window.model === undefined);
	const windows = general.length ? general : [current.reduce((a, b) => a.usedPercent >= b.usedPercent ? a : b)];
	return { plan, windows };
}

export function shortLimit(window: LimitWindow): string {
	const { hours, model } = window;
	if (hours === undefined) return limitName(window);
	const span = hours % 24 === 0 ? `${hours / 24}d` : hours % 1 === 0 ? `${hours}h` : `${Math.round(hours * 60)}m`;
	return model === undefined ? span : `${span} ${model}`;
}
