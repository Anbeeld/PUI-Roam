// Only the managed PUI runtime requests this component. Roam owns the figure and its cost details.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { componentOf, ErrorLine, plugin, RefreshIcon, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect } from "react";
import { POLL_MS } from "./contract.ts";
import { footerPlan, shortLimit } from "./footer.ts";
import { messages } from "./messages.ts";
import { PlanCard } from "./plan-card.tsx";
import styles from "./usage.module.css";
import { semanticOf, useNow, usePlans } from "./use-usage.ts";

type Props = {
	session: SessionId;
	conversation: ConversationKey;
	render: (extra?: { name: string; value: ReactNode; detail: ReactNode }) => ReactNode;
};

export const costFigure = componentOf(plugin("local.usage").component<Props>("cost-v1"), PlanCost);
const MODEL = ["model"] as const;

function PlanCost({ session, conversation, render }: Props) {
	const { t } = useMessages(messages);
	const now = useNow();
	const usage = usePlans(); // Unheld for non-owners and hidden tabs.
	const held = usage.kind === "ready" ? usage.held : undefined;
	const choice = useHeld(ConversationChoice, held?.data.on ? { session, conversation } : undefined, MODEL);
	const provider = choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	const action = useAction(held);
	const { overlap } = action;
	const plain = held?.plain;
	useEffect(() => {
		if (!plain || !provider) return;
		// The next poll starts after the reader's cooldown. A change of account may overlap an
		// earlier call, but its completion must never schedule another read of that old account.
		let stopped = false;
		let timer: ReturnType<typeof setTimeout>;
		const poll = async () => {
			if (document.visibilityState !== "visible") return;
			await overlap((ctx) => plain.readPlan({ provider, manual: false }, ctx));
			if (!stopped) timer = setTimeout(poll, POLL_MS);
		};
		void poll();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	}, [plain, provider, overlap]);

	const selected = footerPlan(held?.data.plans ?? [], provider, now);
	if (!selected || !plain || !provider) return render();
	const { plan, windows } = selected;
	const summary = windows.map((window) => `${t("limit", window)} ${t("used", window.usedPercent)}`).join(", ");
	const resets = windows.map((window) =>
		`${t("limit", window)} · ${window.resetsAt === undefined ? t("noReset") : t("resets", window.resetsAt, now)}`,
	);
	return render({
		name: t("limitsAndCost", plan.plan, summary),
		value: (
			<span className={styles.footer} data-usage-footer="" title={resets.join("\n")}>
				{windows.map((window, index) => (
					<span key={window.id}>
						{index ? " · " : ""}
						<span className={styles[semanticOf(window)]}>{shortLimit(window)} {t("percent", window.usedPercent)}</span>
					</span>
				))}
			</span>
		),
		detail: (
			<div className={styles.planDetail}>
				<PlanCard now={now} plan={plan} />
				<Button
					data-usage-refresh-selected=""
					density="compact"
					hierarchy="tertiary"
					iconStart={<RefreshIcon />}
					onClick={() => void action.run((ctx) => plain.readPlan({ provider, manual: true }, ctx))}
					pending={action.pending}
				>
					{action.pending ? t("reading") : t("refreshSelected")}
				</Button>
				<ErrorLine text={action.error} />
			</div>
		),
	});
}
