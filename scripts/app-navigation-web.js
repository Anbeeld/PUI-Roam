// Pi Roam 1.12.0. Project a hold for the drawing app without changing the
// shared page reference, the owner's permissions or any other reader's data.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join(file), rules });

// A server in mixed mode omits both navigation fields. An inert row that
// remains visible is only a path, even when this person can open it elsewhere.
export function navigationChildren(children, app) {
  if (!app || !children) return children;
  const rows = [];
  for (const row of children.rows) {
    const { presence, navigationPaths } = row;
    if (presence.kind === 'present' ? !presence.navigationApp || presence.navigationApp === app : !navigationPaths) {
      rows.push(row);
    } else if (navigationPaths?.includes(app)) {
      const { workspace, kind, name, leaf } = row;
      rows.push({ workspace, kind, name, leaf, presence: { kind: 'inert' } });
    }
  }
  return rows.length === children.rows.length && rows.every((row, i) => row === children.rows[i])
    ? children : { ...children, rows };
}

const workspace = `import { useDrawingApp } from "./view-host.js";
import { useMemo } from "react";
${navigationChildren}

// A watch may be acquired independently of the members read by useWorkspace.
// Replacing the projected document keeps original deltas (and hidden rows)
// out of notifications. React must get the same object for the same snapshot.
function navigationAccess(held, app) {
    if (!held || !app) return;
    const source = held.plain.children;
    const snapshots = new WeakMap();
    const project = value => {
        if (!value) return value;
        if (!snapshots.has(value)) snapshots.set(value, navigationChildren(value, app));
        return snapshots.get(value);
    };
    const children = {
        get value() { return project(source.value); },
        async watch(ctx) {
            const watch = await source.watch(ctx);
            return {
                get value() { return project(watch.value); },
                closed: watch.closed,
                stop: () => watch.stop(),
                start: listener => watch.start((call, context) => {
                    if (call.kind !== "value") return listener(call, context);
                    const value = project(call.value);
                    return listener({ ...call, value, ops: [["r", value]] }, context);
                }),
            };
        },
    };
    const can = Object.create(null);
    for (const [tick, access] of Object.entries(held.can)) {
        can[tick] = { ...access, children };
        if (access.makeWorkspace) can[tick].makeWorkspace = (args, ctx) => {
            const { kind, input } = args;
            if ((kind === "pi.sessions.session" || kind === "pi.coding.project") &&
                input && typeof input === "object" && !Array.isArray(input) && input.navigationApp === undefined)
                return access.makeWorkspace({ ...args, input: { ...input, navigationApp: app } }, ctx);
            return access.makeWorkspace(args, ctx);
        };
    }
    return { plain: { ...held.plain, children }, can, project };
}

export function useWorkspace(workspace, read) {
    const hold = useHeld(Workspace, workspace === undefined ? undefined : { workspace }, read);
    const app = useDrawingApp();
    const held = hold.kind === "ready" ? hold.held : undefined;
    const access = useMemo(() => navigationAccess(held, app), [held?.plain, held?.can, app]);
    return useMemo(() => {
        if (!access || !held) return hold;
        const { can, plain, project } = access;
        const data = new Proxy(held.data, {
            get: (target, key) => key === "children" ? project(target.children) : target[key],
        });
        return { ...hold, held: { ...held, data, plain, can } };
    }, [hold, access]);
}`;

export const appNavigationWebTargets = [
  patch('dist/src/things/thing-page.js',
    once(`export function useWorkspace(workspace, read) {
    return useHeld(Workspace, workspace === undefined ? undefined : { workspace }, read);
}`, workspace)),
  // Keep the app in the paging key so two app screens can hold different
  // windows over the same workspace. Global Restore stays across apps.
  patch('dist/src/things/lists-page.js',
    once('export function useArchived(workspace, options = {}) {', `import { useDrawingApp } from "./view-host.js";
function useNavigationScreen(options) {
    const app = useDrawingApp();
    const screen = useView(options);
    return !app || options.allApps ? screen : "pui-app/" + app + "/" + screen;
}
export function useArchived(workspace, options = {}) {`),
    ...['Archived(workspace, options = {})', 'Selection(selection, options)'].map(name => {
      const anchor = 'export function use' + name + ' {\n    const screen = ';
      return once(anchor + 'useView(options);', anchor + 'useNavigationScreen(options);');
    })),
  patch('dist/src/things/lists-page.d.ts',
    once('useArchived(workspace: WorkspaceId, options?: ListScreen)',
      'useArchived(workspace: WorkspaceId, options?: ListScreen & { readonly allApps?: boolean })')),
  patch('plugins/sessions/place-pages.tsx', once('useArchived(pi);', 'useArchived(pi, { allApps: true });')),
  patch('plugins/things/move-dialog.tsx',
    once('type ChildRow,', 'type ChildRow, Workspace,'),
    once('useWorkspace(at ?? PI_WORKSPACE, LEVEL)', 'useHeld(Workspace, { workspace: at ?? PI_WORKSPACE }, LEVEL)')),
  // A session can start a new Opens with run below another app. The page
  // supplies null focus there. Show the session and keep its ancestors in
  // the scoped rail, leaving project roots and the page's app choice alone.
  patch('plugins/coding/coding-app.tsx',
    once('CodingAppView({ root, path, focus, route }', 'CodingAppView({ root, path, focus: target, route }'),
    once('const railRoot = root ?? path[0]?.workspace ?? piId;',
      `const last = path.at(-1);
	const sessionRoot = last?.kind === SessionWorkspace.name && last.workspace === root ? root : null;
	const railRoot = (sessionRoot === null ? root : null) ?? path[0]?.workspace ?? piId;
	const focus = useMemo<Target | null>(() =>
		target ?? (sessionRoot === null ? null : { kind: "workspace", workspace: sessionRoot }),
		[target, sessionRoot]);`)),
  // New Session and New Thing normally default to the session's parent.
  // Consult the same projected child list as the rail before using it.
  patch('plugins/coding/commands.tsx',
    once('const place = path.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace ?? railRoot;',
      `const candidate = path.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace ?? railRoot;
	const above = path.at(-1)?.kind === SessionWorkspace.name ? path.at(-3)?.workspace : undefined;
	const siblings = useWorkspace(above, ["children"]);
	const place = above === undefined || (siblings.kind === "ready" &&
		siblings.held.data.children.rows.some(row => row.workspace === candidate && row.presence.kind === "present"))
		? candidate : railRoot;`)),
  // A foreign parent can be fully accessible in its own app. Its children
  // stay expandable here without revealing the parent's content or actions.
  patch('plugins/coding/rail-sections.tsx',
    once('function OwnLevel({\n', 'function OwnLevel({\n\tinert,\n'),
    once('\treadonly workspace: WorkspaceId;\n\treadonly path: readonly WorkspaceId[];\n\treadonly model: RailModel;\n}) {\n\treturn <LevelOf answer={model.source.useLevel(workspace, path)} model={model} />;',
      `\treadonly workspace: WorkspaceId;
\treadonly path: readonly WorkspaceId[];
\treadonly model: RailModel;
\treadonly inert?: boolean;
}) {
\tconst level = model.source.useLevel(workspace, path);
\tconst answer = inert && level.kind === "ready" ? { ...level, value: { ...level.value, present: false } } : level;
\treturn <LevelOf answer={answer} model={model} />;`),
    once('<OwnLevel model={model} path={row.path}', '<OwnLevel inert model={model} path={row.path}')),
];
