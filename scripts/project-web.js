import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join('plugins', file), rules });

// Project creation is a parent workspace policy, independent of the Session defaults thing.
const defaults = `function ProjectDefaults({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(page);
	const [open, setOpen] = useState(false);
	const held = useWorkspace(workspace, ["info", "projectDefaults"] as const);
	const ready = held.kind === "ready" ? held.held : undefined;
	const policy = ready?.data.projectDefaults;
	const write = policy?.canEdit ? ready?.can.share : undefined;
	const action = useAction(ready);
	const child = ready?.data.info.parent !== null;
	const save = (shared: boolean | null) => {
		if (write) action.run((ctx) => write.setProjectDefaults({ shared }, ctx));
	};
	return (
		<>
			<FoldRow
				data={{ "data-pui-project-defaults": "" }}
				Icon={FolderIcon}
				label={t("projectDefaults")}
				count={undefined}
				open={open}
				onToggle={() => setOpen(!open)}
			/>
			{open && policy ? (
				<>
					<SwitchRow
						data={{ "data-pui-project-shared": "" }}
						label={t("projectSharing")}
						description={t(child && !policy.local ? "projectFollowsParent" : "projectNewOnly")}
						checked={policy.shared}
						disabled={action.pending}
						onChange={write ? save : undefined}
					/>
					{child && policy.local && write ? (
						<ActionRow
							data={{ "data-pui-project-reset": "" }}
							label={t("projectUseParent")}
							disabled={action.pending}
							onChoose={() => save(null)}
						/>
					) : null}
				</>
			) : null}
			<ErrorLine text={held.kind === "failed" ? held.error : action.error} />
		</>
	);
}`;

export const projectWebTargets = [
  patch('things/page-messages.ts',
    once('requestRoleBeneficiaryHidden:', `projectDefaults: "Project defaults",
      projectSharing: "Shared with people here",
      projectFollowsParent: "New projects follow the parent setting.",
      projectNewOnly: "Applies to new projects only.",
      projectUseParent: "Use parent setting",
      requestRoleBeneficiaryHidden:`)),
  patch('coding/messages.ts',
    once('projectView: "Project",', `projectView: "Project",
    projectUnavailable: "Project defaults unavailable.",
    projectPrivate: "Private",
    projectPrivateHint: "Only you, admins and people you add can see a private project.",
    projectPrivatePolicy: "Set by Project defaults.",`)),
  patch('things/workspace-settings.tsx',
    once('groupRows,\n', 'FolderIcon,\n\tgroupRows,\n'),
    once('order="name"', 'order="name"\n\t\t\t\tprojectDefaults={pi || info.kind === "pi.coding.project"}'),
    once('desktopMenus = false,', 'desktopMenus = false,\n\tprojectDefaults = false,'),
    once('readonly desktopMenus?: boolean;', 'readonly desktopMenus?: boolean;\n\treadonly projectDefaults?: boolean;'),
    // Keep the upstream sort intact and avoid matching a translated or renamed label.
    once('return (\n\t\t<>\n\t\t\t{ordered.map(({ group, rows: things, name }) => (',
      'const groups = ordered.map(({ group, rows: things, name }) => ('),
    once('))}\n\t\t\t{selected === undefined ? null : (', `));
	if (projectDefaults) {
		const at = ordered.findIndex(({ rows }) => rows.some(row => row.kind === "pi.sessions.defaults"));
		groups.splice(at < 0 ? groups.length : at, 0, <ProjectDefaults key="pui-project-defaults" workspace={workspace} />);
	}
	return (
		<>
			{groups}
			{selected === undefined ? null : (`),
    once('/** The names, lower-cased,', defaults + '\n\n/** The names, lower-cased,')),
  // Run after the model-visibility overlay. Omission lets the server resolve the live policy at commit.
  patch('coding/project-make.tsx',
    once('PrivateChoice,', 'CheckRow,\n\tuseWorkspace,'),
    once('const [priv, setPrivate] = useState(false);', `const policy = useWorkspace(workspace, ["projectDefaults"] as const);
	const sharing = policy.kind === "ready" ? policy.held.data.projectDefaults : undefined;
	const [override, setPrivate] = useState<boolean | undefined>(undefined);
	const priv = sharing?.canEdit ? override : undefined;`),
    once('nearest.kind === "loading" || held.kind === "loading"', 'nearest.kind === "loading" || held.kind === "loading" || policy.kind === "loading"'),
    once(': location === null', `: policy.kind !== "ready"
						? { kind: "missing", line: policy.kind === "failed" ? policy.error : policy.why ?? t("projectUnavailable") }
					: location === null`),
    once('...(priv ? { private: true } : {})', '...(priv === undefined ? {} : { private: priv })'),
    once('[nearest, held.kind, location, shownModel, priv, t]', '[nearest, held.kind, location, shownModel, priv, policy, t]'),
    once('<PrivateChoice checked={priv} onChange={setPrivate} />', `{sharing ? (
					<CheckRow
						data={{ "data-things-private-choice": "" }}
						label={t("projectPrivate")}
						description={t(sharing.canEdit ? "projectPrivateHint" : "projectPrivatePolicy")}
						checked={priv ?? !sharing.shared}
						onChange={sharing.canEdit ? setPrivate : undefined}
					/>
				) : null}`)),
];
