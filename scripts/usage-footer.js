import { join } from 'node:path';

// PUI-owned bridge for Pi Roam 1.12.0. Keep provider and plan logic in
// pui-usage. See docs/usage-footer-patch.md for the contract and upgrade checks.
const detail = '<CostDetail conversation={conversation} hold={hold} shown={shown} spend={spend} />';
const name = 'shown === undefined ? t("costName") : t("costFigureName", shown.costs.total)';
const start = '\tconst missing = hold.kind === "unavailable" || hold.kind === "failed";';
const end = `					{costFigure(t, shown?.costs.total ?? 0)}
				</Shown>
			)}
		</Figure>
	);`;

export const usageFooterTarget = {
  rel: join('plugins', 'transcript', 'figures.tsx'),
  rules: [
    { from: '\tuseHeld,', to: '\tuseComponent,\n\tuseHeld,', count: 1 },
    {
      from: `${start}
	return (
		<Figure
			detail={${detail}}
			kind="cost"
			name={${name}}
		>
			{missing ? (`,
      to: `${start}
	const render = (extra?: { name: string; value: ReactNode; detail: ReactNode }) => (
		<Figure
			detail={<>{extra?.detail}${detail}</>}
			kind="cost"
			name={extra?.name ?? (${name})}
		>
			{extra ? extra.value : missing ? (`,
      count: 1,
    },
    {
      from: `${end}
}`,
      to: `${end}
	const Extension = useComponent<{ session: SessionId; conversation: ConversationKey; render: typeof render }>({
		name: "local.usage.cost-v1",
	});
	return Extension === undefined ? render() : <Extension session={session} conversation={conversation} render={render} />;
}`,
      count: 1,
    },
  ],
};
