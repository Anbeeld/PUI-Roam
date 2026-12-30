import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join('plugins', file), rules });

// The shared Settings face covers all ModelProvider implementations, including
// custom and file-managed accounts. Keep the things plugin independent of providers.
const controls = `function ProviderAppAccess({ thing }: { thing: ThingId }) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(PuiProviderApps, owner ? { thing } : undefined, ["apps"]);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const registry = useRegistry(Apps);
	const text = useMessageText();
	const { t } = useMessages(page);
	const [confirm, ask] = useState(false);
	if (!owner) return null;
	if (hold.kind !== "ready") return <HoldError hold={hold} />;
	if (!registry) return null;
	const { data, plain } = hold.held;
	const registered = [...registry.byId.keys()].filter(id =>
		!["pi.home.app", "pi.chrome.plugins", "pi.onboarding.app"].includes(id));
	const selected = data.apps ?? registered;
	return <>
		<RowHeading>{t("providerAppAccess")}</RowHeading>
		<RowNote>{data.apps === null ? t("providerAppsAll")
			: selected.length ? t("providerAppsSelected") : t("providerAppsNone")}</RowNote>
		<RowList>
			{[...new Set([...registered, ...selected])].map(id => {
				const app = registry.byId.get(id);
				return <CheckRow key={id} data={{ "data-pui-provider-app": id }}
					label={app ? text(app.value.title) : id} description={app ? id : t("appMissing")}
					checked={selected.includes(id)} disabled={action.pending}
					onChange={on => action.run(ctx => plain.setApps({
						apps: on ? [...selected, id] : selected.filter(item => item !== id)
					}, ctx))} />;
			})}
			{data.apps === null ? null : <ActionRow label={t("providerAppsClear")}
				disabled={action.pending} onChoose={() => ask(true)} />}
		</RowList>
		<ErrorLine text={action.error} />
		{confirm ? <ConfirmSheet
			title={t("providerAppsTitle")} text={t("providerAppsWarning")} act={t("providerAppsClear")}
			onClose={() => ask(false)} onConfirm={ctx => plain.setApps({ apps: null }, ctx)} /> : null}
	</>;
}

`;

const messages = `providerAppAccess: "App access",
			providerAppsAll: "All apps can use this provider where workspace permissions allow. Uncheck an app to remove its access.",
			providerAppsSelected: "Only workspaces belonging to the checked apps can use this provider. Workspace permissions still apply.",
			providerAppsNone: "No apps can use this provider. Check an app to allow access.",
			providerAppsClear: "Remove app restriction",
			providerAppsTitle: "Allow this provider in all apps?",
			providerAppsWarning: "This restores access in every workspace where the provider is otherwise available.",
			`;

// The visibility overlay handles hidden models within an offered account. A
// locked account vanishes entirely. Clear its draft instead of silently sending
// a prompt to a different provider. Keep stored choices untouched.
const missing = once('const shownModel = proposed && proposedAccount?.puiVisible',
  'const shownModel = proposed && models && !proposedAccount ? null : proposed && proposedAccount?.puiVisible');

export const providerAppUiTargets = [
  patch('things/page-messages.ts', once('readOnlyFrom: (place: string)', messages + 'readOnlyFrom: (place: string)')),
  patch('things/thing-settings.tsx',
    once('ActionRow,\n', 'ActionRow, Apps, CheckRow, useHeld, useMe,\n'),
    once('import { type ThingFaceShown,', 'import { PuiProviderApps, type ThingFaceShown,'),
    once('import { ErrorLine }', 'import { HoldError } from "./hold-error.tsx";\nimport { ErrorLine }'),
    once('{/* Share marks', `{here && row.letIn && row.implements === "pi.providers.model-provider"
				? <ProviderAppAccess thing={thing} /> : null}
			{/* Share marks`),
    once('/** How long a face waits', controls + '/** How long a face waits')),
  patch('coding/start-composer.tsx', missing),
  patch('coding/project-make.tsx', missing),
  patch('sessions/defaults-form.tsx', once('const hidden = !!choice && !!row?.puiVisible',
    'const hidden = (choice && offered.kind === "ready" && !row) || !!choice && !!row?.puiVisible')),
];
