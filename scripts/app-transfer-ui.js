// Pi Roam 1.12.0. Switching the app is an alternative to moving the
// physical workspace. Keep the existing folder picker and its offers intact.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join('plugins', 'things', file), rules });

const labels = `transferApps: "Move to another app",
			transferFrom: (app: string) => "Current app · " + app,
			transferBack: "Back to destinations",
			transferEdit: "Edit selection",
			transferLocation: "The selected items will open in this app. Their location and direct permissions stay the same.",
			transferDescendants: "Items with their own app assignment keep it.",
			transferSessions: (n: number) => n === 1 ? "1 session selected" : n + " sessions selected",
			transferAll: "Select all eligible sessions here",
			transferLimit: "Select up to 1,000 sessions at a time.",
			transferSearch: "Filter sessions",
			transferReview: "Review access",
			transferChanges: (n: number) => n === 1 ? "1 workspace will change apps" : n + " workspaces will change apps",
			transferAccess: (gained: number, lost: number, changed: number) =>
				"Access · " + gained + " gained, " + lost + " lost, " + changed + " roles changed",
			transferProviders: (gained: number, lost: number) =>
				"Providers · " + gained + " gained, " + lost + " lost",
			transferCounting: "People and providers are counted separately for each workspace.",
			transferConfirm: (name: string) => "Move to " + name,`;

const transfer = `type AppMove = Access<typeof Workspace, "move">;
type TransferOptions = Awaited<ReturnType<AppMove["appTransferOptions"]>>;
type TransferReport = Awaited<ReturnType<AppMove["previewAppTransfer"]>>;

function AppTransfer({ parent, workspace, kind, frozen, close, children }: {
	kind: string;
	parent: WorkspaceId;
	workspace: WorkspaceId;
	frozen: boolean;
	close: () => void;
	children: ReactNode;
}) {
	const { t } = useMessages(page);
	const text = useMessageText();
	const apps = useRegistry(Apps);
	const held = useHeld(Workspace, { workspace: parent }, NO_READ);
	const move = held.kind === "ready" ? held.held.can.move : undefined;
	const { overlap, error } = useAction(move);
	const [loaded, setLoaded] = useState<{ move: AppMove, options: TransferOptions }>();
	const [selected, choose] = useState<string>();
	useEffect(() => {
		setLoaded(undefined);
		choose(undefined);
		if (!move || !apps || (kind !== "pi.coding.project" && kind !== "pi.sessions.session")) return;
		if ([...apps.byId.keys()].filter(id => !["pi.home.app", "pi.chrome.plugins", "pi.onboarding.app"].includes(id)).length < 2) return;
		let current = true;
		void overlap(async ctx => {
			try {
				return await move.appTransferOptions({ workspace }, ctx);
			} catch (failure) {
				// Permission for an ordinary move does not imply permission to transfer.
				if (!isChordError(failure, "forbidden")) throw failure;
			}
		}).then(result => {
			if (current && result.kind === "done" && result.value) setLoaded({ move, options: result.value });
		});
		return () => { current = false; };
	}, [kind, move, workspace, apps, overlap]);
	const options = loaded?.move === move ? loaded?.options : undefined;
	const source = options && apps?.byId.get(options.source)?.value;
	if (!move || !source || !options || !apps) return <><ErrorLine text={error} />{children}</>;
	const available = [...apps.byId.values()].map(row => row.value)
		.filter(app => app.listed && options.destinations.includes(app.id));
	if (!available.length) return <>{children}</>;
	const destination = available.find(app => app.id === selected);
	if (destination) return <TransferSelection key={destination.id} move={move} options={options}
		workspace={workspace} project={kind === "pi.coding.project"} app={destination} back={() => choose(undefined)} close={close} />;
	return <>
		<div>
			<RowHeading>{t("transferApps")}</RowHeading>
			<RowNote>{t("transferFrom", text(source.title))}</RowNote>
			<RowList>{available.map(app => <ChoiceRow key={app.id} data={{ "data-pui-transfer-app": app.id }}
				Icon={app.icon} name={text(app.title)} end={<ChevronRightIcon />} disabled={frozen}
				onChoose={() => choose(app.id)} />)}</RowList>
		</div>
		{children}
	</>;
}

function TransferSelection({ workspace, project, app, move, options, back, close }: {
	project: boolean;
	workspace: WorkspaceId;
	app: RegisteredApp;
	move: AppMove;
	options: TransferOptions;
	back: () => void;
	close: () => void;
}) {
	const { t } = useMessages(page);
	const text = useMessageText();
	const title = text(app.title);
	const action = useAction(move);
	const [report, setReport] = useState<TransferReport>();
	const [selected, select] = useState(() => new Set([workspace]));
	const [query, setQuery] = useState("");
	const bulk = !project && options.siblings.length > 1;
	const all = selected.size === options.siblings.length;
	const selection = { app: app.id, workspaces: [...selected] };
	const review = async () => {
		const response = await action.run(ctx => move.previewAppTransfer(selection, ctx));
		if (response.kind === "done") setReport(response.value);
	};
	const confirm = async () => {
		if (!report) return;
		const response = await action.run(ctx => move.transferToApp({ ...selection, revision: report.revision }, ctx));
		if (response.kind === "done") close();
		else if (response.kind === "failed") setReport(undefined);
	};
	const filtered = query.trim().toLocaleLowerCase();
	const visible = options.siblings.filter(row => report ? selected.has(row.workspace)
		: row.name.toLocaleLowerCase().includes(filtered));
	return <>
		<RowList>
			<ChoiceRow data={{ "data-pui-transfer-back": "" }} Icon={ArrowUpwardIcon}
				name={report ? t("transferEdit") : t("transferBack")} disabled={action.pending}
				onChoose={() => report ? setReport(undefined) : back()} />
		</RowList>
		<div>
			<RowHeading>{t("transferConfirm", title)}</RowHeading>
			<RowNote>{t("transferLocation")}</RowNote>
			{project && <RowNote>{t("transferDescendants")}</RowNote>}
		</div>
		{bulk && <div>
			<RowHeading>{t("transferSessions", selected.size)}</RowHeading>
			{!report && options.siblings.length > 8 && <SearchField placeholder={t("transferSearch")}
				autoFocus={false} value={query} onChange={setQuery} />}
			{!report && (options.siblings.length > 1000 ? <RowNote>{t("transferLimit")}</RowNote> :
				!filtered && <RowList><CheckRow data={{ "data-pui-transfer-all": "" }} label={t("transferAll")}
					checked={all} disabled={action.pending}
					onChange={on => select(new Set(on ? options.siblings.map(row => row.workspace) : [workspace]))}
				/></RowList>)}
			<div className={own.sessions}>
				<RowList>{visible.map(row => <CheckRow key={row.workspace}
					data={{ "data-pui-transfer-session": row.workspace }} label={row.name}
					checked={selected.has(row.workspace)}
					disabled={!!report || action.pending || row.workspace === workspace || (!selected.has(row.workspace) && selected.size >= 1000)}
					onChange={on => {
						const next = new Set(selected);
						if (on) next.add(row.workspace);
						else next.delete(row.workspace);
						select(next);
					}} />)}</RowList>
			</div>
		</div>}
		{report && <div data-pui-transfer-report="" role="status">
			<RowHeading>{t("transferChanges", report.affected)}</RowHeading>
			<RowNote>{t("transferAccess", report.gained, report.lost, report.changed)}</RowNote>
			<RowNote>{t("transferProviders", report.providersGained, report.providersLost)}</RowNote>
			<RowNote>{t("transferCounting")}</RowNote>
			{report.archivedLeftOut && <RowNote>{t("moveArchivedLeftOut")}</RowNote>}
		</div>}
		{report ? <Button className={own.confirm} data-pui-transfer-confirm="" hierarchy="primary"
			disabled={action.pending} onClick={confirm}>{t("transferConfirm", title)}</Button>
			: <Button className={own.confirm} data-pui-transfer-review="" hierarchy="primary"
				disabled={action.pending} onClick={review}>{t("transferReview")}</Button>}
		<ErrorLine text={action.error} />
	</>;
}`;

export const appTransferUiTargets = [
  patch('page-messages.ts', once('moveTo: "Where it goes",', labels + '\n\t\t\tmoveTo: "Where it goes",')),
  patch('move-dialog.module.css', once('.confirm {\n\talign-self:', `.sessions {
	max-block-size: min(36vh, 20rem);
	overflow-y: auto;
	overscroll-behavior: contain;
}

.confirm {
	align-self:`)),
  patch('move-dialog.tsx',
    once('type ChildRow, Workspace,', 'type ChildRow, Workspace, isChordError,'),
    once('ArrowUpwardIcon,', 'type Access, Apps, type RegisteredApp, SearchField, useRegistry, ArrowUpwardIcon,'),
    once('import { memo,', 'import { type ReactNode, useEffect, memo,'),
    once('data-things-move={workspace}\n\t\t\t\tgap="medium"\n\t\t\t>', `data-things-move={workspace}
				gap="medium"
			>
				<AppTransfer key={workspace} parent={parent} workspace={workspace} kind={kind} frozen={action.pending || moved}
					close={() => { onMoved?.(parent); sheet.close(); }}>`),
    once('<ErrorLine text={action.error} />\n\t\t\t</Stack>', '<ErrorLine text={action.error} />\n\t\t\t\t</AppTransfer>\n\t\t\t</Stack>'),
    once('/**\n * The options chosen for', transfer + '\n\n/**\n * The options chosen for')),
];
