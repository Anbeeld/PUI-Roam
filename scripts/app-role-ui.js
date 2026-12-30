import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join('plugins', 'things', file), rules });

// PersonRoles is shared by the All people sheet and the owner's view of a person.
// Keep the app picks outside the workspace list's empty and loading states.
const person = `return <>
		<PlaceRoles row={row} />
		{row.owner ? null : <AppRoles key={row.person} person={row.person} />}
	</>;
}

function AppRoles({ person }: { person: PersonId }) {
	const { t } = useMessages(page);
	const text = useMessageText();
	const apps = useRegistry(Apps);
	const hold = useHeld(PuiPersonRoles, { person }, ["appRoles", "appKinds"]);
	const kinds = useHeld(ThingKindsView, {}, ["workspaceKinds"]);
	const [change, ask] = useState<{ kind: string, app: string | null }>();
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	if (hold.kind !== "ready") return <HoldError hold={hold} />;
	if (!apps) return null;
	const { data, plain } = hold.held;
	const grants = new Map(data.appRoles.map(({ app, role }) => [app, role]));
	const bindings = new Map(data.appKinds.map(({ kind, app }) => [kind, app]));
	const registered = [...apps.byId.keys()].filter(id =>
		!["pi.home.app", "pi.chrome.plugins", "pi.onboarding.app"].includes(id));
	const title = id => {
		const found = apps.byId.get(id);
		return found ? text(found.value.title) : id;
	};
	const roles = [
		{ value: "inherit", label: t("appInherit") },
		...RUNGS.map(value => ({ value, label: t(RUNG_WORD[value]) })),
		{ value: "none", label: t("appNone") },
	];
	const workspaceKinds = kinds.kind === "ready" ? kinds.held.data.workspaceKinds : {};
	const custom = [...new Set([...Object.keys(workspaceKinds), ...bindings.keys()])]
		.filter(kind => !["pi.things.pi", "pi.coding.project", "pi.sessions.session"].includes(kind));
	const unbound = { value: "", label: t("appUnbound") };
	const choice = value => ({ value, label: title(value) + " (" + value + ")" });
	return <>
		<RowHeading>{t("appRoles")}</RowHeading>
		<RowNote>{t("appRoleScope")}</RowNote>
		<RowList>
			{[...new Set([...registered, ...grants.keys()])].map(app => {
				const current = grants.get(app) ?? "inherit";
				return <PickRow key={app} data={{ "data-pui-app-role": app }}
					label={title(app)} description={apps.byId.has(app) ? app : t("appMissing")}
					options={apps.byId.has(app) ? roles : roles.filter(o => o.value === "inherit" || o.value === current)}
					value={current} pending={action.pending} presentation="dropdown"
					onPick={role => action.run(ctx => plain.setAppRole({ app, role: role === "inherit" ? null : role }, ctx))} />;
			})}
		</RowList>
		<ErrorLine text={action.error} />
		<RowNote>{t("codingAppScope")}</RowNote>
		<HoldError hold={kinds} />
		{custom.length === 0 ? null : <>
			<RowHeading>{t("appKinds")}</RowHeading>
			<RowNote>{t("appKindScope")}</RowNote>
			<RowList>
				{custom.map(kind => {
					const current = bindings.get(kind) ?? "";
					const options = Object.hasOwn(workspaceKinds, kind) ? registered.map(choice) : [];
					if (current && !options.some(o => o.value === current)) options.push(choice(current));
					return <PickRow key={kind} data={{ "data-pui-app-kind": kind }} label={kind}
						options={[unbound, ...options]} value={current} presentation="dropdown"
						onPick={app => ask({ kind, app: app || null })} />;
				})}
			</RowList>
		</>}
		{change ? <ConfirmSheet
			title={t("appKindTitle", change.kind, change.app ? choice(change.app).label : unbound.label)}
			text={t("appKindWarning")} act={t("appKindSave")} danger={false}
			onClose={() => ask(undefined)} onConfirm={ctx => plain.setAppKind(change, ctx)} /> : null}
	</>;
}

function PlaceRoles({ row }: { readonly row: PiPersonRow }) {`;

const messages = `noRoles: "No workspace or item roles",
			appRoles: "App roles",
			appInherit: "Use inherited",
			appNone: "None",
			appMissing: "App unavailable",
			appRoleScope: "None blocks the app. Admin access includes private workspaces and overrides lower roles, including None.",
			codingAppScope: "Top-level projects and standalone sessions default to Coding. A project or session with its own app uses that app’s roles.",
			appKinds: "Workspace types for everyone",
			appKindScope: "Choose the default app for each top-level workspace type. Descendants inherit that app unless assigned to another one.",
			appUnbound: "Inherit from Global",
			appKindTitle: (kind: string, name: string) => "Change " + kind + " to " + name + "?",
			appKindWarning: "This changes inheritance for everyone on this Pi. People may gain or lose access to existing workspaces, including private ones for Admins.",
			appKindSave: "Change inheritance",
			appOrigin: (title: string) => title + " app",`;

// A virtual role source is never part of Locate's physical workspace path.
// Include it in the same lookup used by Share, Why and Use inherited.
const origins = `const apps = useRegistry(Apps);
	const text = useMessageText();
	const origins = useMemo(() => {
		const places = new Map(path?.map((step) => [step.workspace, placeNames.place(step.kind, step.name)]) ?? []);
		return { get(id) {
			if (!id.startsWith("pui-app/")) return places.get(id);
			const app = id.slice("pui-app/".length);
			const found = apps?.byId.get(app);
			return t("appOrigin", found ? text(found.value.title) : app);
		} };
	}, [path, placeNames, apps, text, t]);`;
const lookup = once('readonly origins: ReadonlyMap<WorkspaceId, string>;',
  'readonly origins: Pick<ReadonlyMap<WorkspaceId, string>, "get">;');

export const appRoleUiTargets = [
  patch('page-messages.ts', once('noRoles: "No roles",', messages)),
  patch('person-manage.tsx',
    once('AllPeople,\n', 'AllPeople, RUNGS, ThingKindsView,\n'),
    once('ActionRow,\n', 'ActionRow, Apps, PickRow, useAction, useMessageText, useRegistry,\n'),
    once('import { comparePersonRoles,', 'import { PuiPersonRoles, comparePersonRoles,'),
    once('const { t } = useMessages(page);\n\tconst placeAt = usePlaceAt();',
      person + '\n\tconst { t } = useMessages(page);\n\tconst placeAt = usePlaceAt();')),
  patch('share-rows.tsx', lookup,
    once('AddIcon,\n', 'AddIcon, Apps, useRegistry,\n'),
    once(`const origins = useMemo(
		() => new Map(path?.map((step) => [step.workspace, placeNames.place(step.kind, step.name)]) ?? []),
		[path, placeNames],
	);`, origins)),
  patch('share-why.tsx', lookup),
];
