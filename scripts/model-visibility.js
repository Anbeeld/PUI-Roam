import { join } from 'node:path';

// Pi Roam 1.12.0 ships web contracts as both JS exports and relative TS imports.
// Keep the full rows for current-model information and attach the selectable subset once.
const once = (from, to) => ({ from, to, count: 1 });
const patch = (rel, ...rules) => ({ rel: join(...rel.split('/')), rules });
const providers = (file, ...rules) => patch('plugins/providers/' + file, ...rules);
const both = (file, rules) => [
  providers(file + '.ts', ...rules(true)),
  patch('dist/plugins/providers/' + file + '.js', ...rules(false)),
];

const newChoice = (fallback) => once(
  `const shownModel = model === undefined ? (defaults?.model ?? ${fallback}) : model;`,
  `const proposed = model === undefined ? (defaults?.model ?? ${fallback}) : model;
	const proposedAccount = models?.find((row) => row.provider === proposed?.provider);
	const shownModel = proposed && proposedAccount?.puiVisible && proposedAccount.models.some((info) => info.model === proposed.model)
		&& !proposedAccount.puiVisible.some((info) => info.model === proposed.model)
		? ${fallback} : proposed;`,
);

// The command can save the current choice directly, bypassing the picker.
const defaultCommand = (models, value, workspace) => once(
  `<MakeDefaultCommand models={${models}} value={${value}} workspace={${workspace}} />`,
  `<MakeDefaultCommand models={${models}} value={${models}?.some((row) =>
				row.provider === ${value}?.provider && (row.puiVisible ?? row.models).some((info) => info.model === ${value}?.model)
			) ? ${value} : null} workspace={${workspace}} />`,
);

export const visibilityTargets = [
  ...both('contract.web', ts => [
    once('useHeldEach,', 'useHeldEach, useRegistry,'),
    once('const MODELS = [', `const visibility = plugin("pui.model-visibility").registry${ts ? '<never, import("@earendil-works/pi-roam/v1").Contract>' : ''}("catalog", { version: 1 });
const MODELS = [`),
    once('const holds = useHeldEach(ModelProviderModels, params, MODELS);',
      `const holds = useHeldEach(ModelProviderModels, params, MODELS);
	const policy = useRegistry(visibility);
	const limits = useHeldEach${ts ? '<import("@earendil-works/pi-roam/v1").Contract, readonly string[]>' : ''}(policy ?? ModelProviderModels, policy ? params : [], policy ? ["hidden"] : []);`),
    once('const settled = holds.every(', 'const settled = limits.every((item) => item.kind !== "loading") && holds.every('),
    once('rows.push({ provider, name, providerName, models: models.rows });',
      `const limit = limits[at];
			if (limit?.kind === "loading") continue;
			const hidden = limit?.kind === "ready" ? limit.held.data.hidden${ts ? ' as string[]' : ''} : [];
			const row = { provider, name, providerName, models: models.rows };
			if (hidden.length === 0) rows.push(row);
			else {
				const excluded = new Set(hidden);
				rows.push({ ...row, puiVisible: row.models.filter((info) => !excluded.has(info.model)) });
			}`),
    once('[shown, listed, holds]', '[shown, listed, holds, limits]'),
  ]),
  providers('contract.ts', once('export type ProviderRows = Static<typeof ProviderRows>;',
    'export type ProviderRows = Static<typeof ProviderRows> & { readonly puiVisible?: readonly ModelInfo[] };')),
  providers('model-list.ts',
    once('if (row.models.length === 0) continue;', 'const visible = row.puiVisible ?? row.models;\n\t\tif (visible.length === 0) continue;'),
    once('const models = row.models', 'const models = visible')),
  providers('model-mention-web.ts', once('return query.trim() === "" ? everyModel(rows) : rankedModels(rows, query);',
    `const visible = rows.map((row) => row.puiVisible ? { ...row, models: row.puiVisible } : row);
	return query.trim() === "" ? everyModel(visible) : rankedModels(visible, query);`)),
  ...both('model-offer', () => [once('row.models.length !== 0', '(row.puiVisible ?? row.models).length !== 0')]),
  ...both('first-offered', () => [
    once('each.models.length > 0', '(each.puiVisible ?? each.models).length > 0'),
    once('const info = row?.models[0];', 'const info = (row?.puiVisible ?? row?.models)?.[0];'),
  ]),
  // A new override copies its entire draft, including a model inherited before the checklist changed.
  patch('plugins/sessions/defaults-form.tsx',
    once('useMakeState(onState, () => ({ kind: "ready", input: { defaults } }), [defaults]);',
      `const offered = useSessionModels(workspace, "new");
	const choice = defaults.model;
	const row = offered.kind === "ready" ? offered.rows.find((item) => item.provider === choice?.provider) : undefined;
	const hidden = !!choice && !!row?.puiVisible && row.models.some((info) => info.model === choice.model)
		&& !row.puiVisible.some((info) => info.model === choice.model);
	const shown = hidden ? { ...defaults, model: null } : defaults;
	useMakeState(onState, () => offered.kind === "loading" && choice
		? { kind: "waiting" }
		: { kind: "ready", input: { defaults: shown } }, [defaults, hidden, offered.kind]);`),
    once('value={defaults}', 'value={shown}')),
  // An open menu keeps its page even after the composer unregisters the command.
  patch('plugins/sessions/defaults-commands.tsx',
    once('<MakeDefaultPage label=', '<MakeDefaultPage workspace={workspace} label='),
    once('function MakeDefaultPage(props: { readonly model: ModelChoice; readonly label: string; readonly write: Write }) {',
      `function MakeDefaultPage(props: { readonly workspace: WorkspaceId; readonly model: ModelChoice; readonly label: string; readonly write: Write }) {
	const offered = useSessionModels(props.workspace, "new");
	if (offered.kind !== "ready" || !offered.rows.some((row) =>
		row.provider === props.model.provider && (row.puiVisible ?? row.models).some((info) => info.model === props.model.model)
	)) return null;`)),
  patch('plugins/transcript/session-composer.tsx',
    defaultCommand('shownModels', 'choice.chosen', 'session'),
    once('shownModels?.some((row) => row.models.length !== 0)', 'shownModels?.some((row) => (row.puiVisible ?? row.models).length !== 0)')),
  patch('plugins/coding/start-composer.tsx', newChoice('firstOffered(models)'),
    defaultCommand('models', 'shownModel', 'where')),
  patch('plugins/coding/project-make.tsx', newChoice('null'),
    once('[nearest, location, shownModel, priv, t]', '[nearest, held.kind, location, shownModel, priv, t]'),
    once('nearest.kind === "loading"', 'nearest.kind === "loading" || held.kind === "loading"')),
  // A checkbox and the button opening model details must be sibling controls. Reuse Item's existing aside.
  patch('plugins/things/rows.tsx',
    once('function ValueRow({ label, description, value, control, onChoose, href, more, Icon, data }: ValueRowProps)',
      'function ValueRow({ label, description, value, control, onChoose, href, more, Icon, data, aside }: ValueRowProps & { aside?: ReactNode })'),
    once('as={href !== undefined ? "link" : onChoose === undefined ? "div" : "button"}',
      'aside={aside}\n\t\t\tas={href !== undefined ? "link" : onChoose === undefined ? "div" : "button"}')),
  providers('model-provider-settings.tsx',
    once('import type { Context }', 'import { PI_WORKSPACE, type Context }'),
    once('useWatch,', 'useWatch, useWorkspace,'),
    once('return function Settings({ thing, held, readOnly, kept }) {', 'return function Settings({ workspace, thing, held, readOnly, kept }) {\n\t\tconst pi = useWorkspace(PI_WORKSPACE, ["info"]);'),
    once('writeOff={readOnly}', 'writeOff={readOnly}\n\t\t\t\tglobal={pi.kind === "ready" && workspace === pi.held.data.info.workspace}'),
    once('writeOff,\n\tkept,', 'writeOff,\n\tglobal,\n\tkept,'),
    once('readonly writeOff: boolean;', 'readonly writeOff: boolean;\n\treadonly global: boolean;'),
    once('<ModelsRowView models=', '<ModelsRowView {...{ provider: global && !writeOff ? thing : undefined }} models='),
    once('<ConfiguredModelsRow\n', '<ConfiguredModelsRow\n\t\t\t\t\t\tprovider={global && !writeOff ? thing : undefined}\n')),
  patch('plugins/radius/models-settings.tsx',
    once('function RadiusModelsSettings({', 'function RadiusModelsSettings({ workspace,'),
    once('const refresh = readOnly', 'const pi = useWorkspace(PI_WORKSPACE, ["info"]);\n\tconst provider = !readOnly && pi.kind === "ready" && workspace === pi.held.data.info.workspace ? thing : undefined;\n\tconst refresh = readOnly'),
    once('<ModelsRow models=', '<ModelsRow {...{ provider }} models=')),
  providers('model-sheet.tsx',
    once('<ModelList models=', '<ModelList provider={provider} models='),
    once('useAction,\n\tuseMessages,', 'useAction,\n\tuseComponent,\n\tuseMessages,'),
    once('import { useEffect,', 'import { type ReactNode, useEffect,'),
    once('type ModelInfo, type ModelView', 'type ModelInfo, type ProviderId, type ModelView'),
    once('function ConfiguredModelsRow({\n', 'function ConfiguredModelsRow({\n\tprovider,\n'),
    once('readonly inspect: ModelInspect | undefined;', 'readonly provider?: ProviderId;\n\treadonly inspect: ModelInspect | undefined;'),
    once('<ModelList\n', '<ModelList\n\t\t\t\t\tprovider={provider}\n'),
    once('function ModelList({\n', 'function ModelList({\n\tprovider,\n'),
    once('readonly onChoose?: (model:', 'readonly provider?: ProviderId;\n\treadonly onChoose?: (model:'),
    once('const shown = useMemo(() => search.filter(query), [search, query]);\n\treturn (',
      `const shown = useMemo(() => search.filter(query), [search, query]);
	const render = (checkbox?: (model: string, name: string) => ReactNode) => (`),
    once('data={{ "data-providers-model": model }}',
      '{...(checkbox && { aside: checkbox(model, name) })}\n\t\t\t\t\t\tdata={{ "data-providers-model": model }}'),
    once('\n}\n\n/** One model\'s values,',
      `
	const List = useComponent<{ provider: ProviderId; render: typeof render }>({ name: "pui.model-visibility.checklist" });
	return List && provider ? <List provider={provider} render={render} /> : render();
}

/** One model's values,`)),
];
