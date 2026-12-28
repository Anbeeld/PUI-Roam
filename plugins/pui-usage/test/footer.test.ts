import assert from "node:assert/strict";
import test from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { PlanLimits } from "../contract.ts";
import { footerPlan, shortLimit } from "../footer.ts";
import { openCodeGoLimits } from "../limit-sources.ts";
import { semanticOf } from "../use-usage.ts";

const now = 2_000_000;
const provider = "selected" as ProviderId;
const plan: PlanLimits = {
	provider,
	name: "Work",
	plan: "OpenCode Go",
	readAt: now as EpochMs,
	windows: openCodeGoLimits({ usage: { rolling: { percent: 12 }, weekly: { percent: 31 }, monthly: { percent: 20 } } }),
};

test("the composer names all three windows of its selected account, never the global maximum", () => {
	const other = { ...plan, provider: "other" as ProviderId, windows: [{ id: "rolling", usedPercent: 99 }] };
	const selected = footerPlan([other, plan], provider, now);
	assert.equal(selected?.plan, plan);
	assert.deepEqual(selected?.windows.map(w => [shortLimit(w), w.usedPercent]), [["5h", 12], ["7d", 31], ["30d", 20]]);
	assert.equal(footerPlan([other], provider, now), undefined);
	assert.equal(footerPlan([plan], undefined, now), undefined);
});

test("the session footer warns independently at 80% and 95% used", () => {
	const windows = openCodeGoLimits({ usage: { rolling: { percent: 79 }, weekly: { percent: 80 }, monthly: { percent: 95 } } });
	const selected = footerPlan([{ ...plan, windows }], provider, now);
	assert.deepEqual(selected?.windows.map(semanticOf), ["neutral", "warning", "negative"]);
});

test("unavailable, stale and reset limits leave the original cost visible", () => {
	const expired = { id: "primary", usedPercent: 100, resetsAt: now as EpochMs };
	for (const row of [
		{ ...plan, problem: "unsupported" as const },
		{ ...plan, problem: "noAuth" as const },
		{ ...plan, windows: [expired] },
		{ ...plan, readAt: 0 as EpochMs },
	]) assert.equal(footerPlan([row], provider, now), undefined);
	const live = { id: "secondary", usedPercent: 0 };
	const selected = footerPlan([{ ...plan, windows: [expired, live] }], provider, now);
	assert.deepEqual(selected?.windows, [live]);
	assert.equal(shortLimit(live), "Second limit");
});

test("model-only windows stay identified and do not masquerade as plan-wide limits", () => {
	const model = { id: "weekly:Opus", hours: 168, model: "Opus", usedPercent: 90 };
	assert.deepEqual(footerPlan([{ ...plan, windows: [...plan.windows, model] }], provider, now)?.windows, plan.windows);
	assert.equal(shortLimit(model), "7d Opus");
	assert.deepEqual(footerPlan([{ ...plan, windows: [model] }], provider, now)?.windows, [model]);
});
