// Roam 1.12.0. A parent's Move tick also covers things and unrelated kinds.
// Pair it with the server's per-kind app decision only for workspace actions.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join(file), rules });
const web = 'from "@earendil-works/pi-roam/v1/web";';
const hook = once(web, web + '\nimport { usePuiAppMove } from "@earendil-works/pi-roam/v1/web/kit";');

// PI_WORKSPACE is a lookup alias. The info and archive rows contain real IDs,
// so compare the kind of the actual parent, including in custom app views.
const kit = `import { useCallback } from "react";
import { useHeld } from "./web/held.js";
import { Me } from "../../things/me.js";
import { Pi } from "../../things/workspace.js";
const PUI_ROOT_KINDS = ["readOnlyRootKinds"];
export function usePuiAppMove() {
    const hold = useHeld(Me, {}, PUI_ROOT_KINDS);
    const blocked = hold.kind === "ready" ? hold.held.data.readOnlyRootKinds : undefined;
    return useCallback((parentKind, kind) =>
        parentKind !== Pi.name || blocked?.includes(kind) === false, [blocked]);
}
`;
const parentInfo = comment => [
  once('useWorkspace(info?.parent ?? undefined, NO_READ)', 'useWorkspace(info?.parent ?? undefined, PARENT_INFO)'),
  once('/** ' + comment + ' */\nconst NO_READ = [] as const;',
    '/** The parent kind identifies the Global app boundary. */\nconst PARENT_INFO = INFO;'),
];
const archived = once('const move = held?.can.move;',
  'const appMove = usePuiAppMove();\n\tconst move = info && appMove(info.kind, row.kind) ? held?.can.move : undefined;');

export const appBoundaryUiTargets = [
  patch('dist/src/api/v1/web-kit.js', once('import { defineRegistry }', kit + 'import { defineRegistry }')),
  patch('plugins/coding/rail-data.tsx', hook,
    once('const may = useMemo<LevelMay>(', 'const appMove = usePuiAppMove();\n\tconst may = useMemo<LevelMay>('),
    once('() => ({ rename, move, hide, share:', '() => ({ rename, move, appMove, hide, share:'),
    once('[rename, move, hide, share]', '[rename, move, appMove, hide, share]')),
  patch('plugins/coding/rail-model.ts',
    once('export type LevelMay = {', 'export type LevelMay = {\n\treadonly appMove: (parent: KindName, child: KindName) => boolean;'),
    once('const move = isRoot ? undefined : parent?.may.move;',
      'const move = !isRoot && parent?.may.appMove(parent.kind, row.workspaceKind) ? parent.may.move : undefined;')),
  patch('plugins/coding/rail-sections.tsx', hook, archived),
  patch('plugins/things/workspace-settings.tsx', hook, ...parentInfo('A hold reading no member.'),
    once('const move = parentHeld.kind === "ready" ? parentHeld.held.can.move : undefined;',
      `const appMove = usePuiAppMove();
	const move = parentHeld.kind === "ready" && info && appMove(parentHeld.held.data.info.kind, info.kind)
		? parentHeld.held.can.move : undefined;`),
    once('open === "move" && info.parent !== null', 'open === "move" && moves && info.parent !== null')),
  patch('plugins/sessions/place-acts.ts', hook, ...parentInfo('What they read of a parent: nothing, only its ticks.'),
    once('const move = above.kind === "ready" && above.held.can.move !== undefined;',
      `const appMove = usePuiAppMove();
	const move = above.kind === "ready" && above.held.can.move !== undefined &&
		info !== undefined && appMove(above.held.data.info.kind, info.kind);`)),
  patch('plugins/sessions/place-pages.tsx', hook, archived,
    ...parentInfo('What a page reads of a parent: nothing, only its ticks.'),
    once('if (info === undefined || info.parent === null || held?.can.move === undefined)',
      'const appMove = usePuiAppMove();\n\tif (!info || info.parent === null || !held?.can.move || !appMove(held.data.info.kind, info.kind))'),
    once('const above = useWorkspace(deleting.parent, NO_READ);\n\tconst move = above.kind === "ready" ? above.held.can.move : undefined;',
      'const current = useParentMove(deleting.workspace);\n\tconst move = current?.parent === deleting.parent ? current.move : undefined;')),
  patch('plugins/things/move-dialog.tsx', hook,
    once('moving={workspace}', 'moving={workspace} movingKind={kind}'),
    once('function Level({\n\tat,', 'function Level({\n\tmovingKind,\n\tat,'),
    once('readonly moving?: WorkspaceId;', 'readonly moving?: WorkspaceId;\n\treadonly movingKind?: string;'),
    once('const held = useWorkspace(at ?? PI_WORKSPACE, LEVEL);',
      'const appMove = usePuiAppMove();\n\tconst held = useWorkspace(at ?? PI_WORKSPACE, LEVEL);'),
    once('leaf: false, move: ready?.can.move !== undefined',
      'leaf: false, move: ready?.can.move !== undefined && (movingKind === undefined || appMove(info.kind, movingKind))')),
  // A local None cannot cancel an inherited Admin. Preserve the role picker
  // (including Use inherited), owner controls and temporary grant revocation.
  patch('plugins/things/share-rows.tsx',
    once('const removal = !editable || elevated ? undefined',
      `const inheritedAdmin = editable && !elevated && (inherit?.role === "admin" ||
		(row.set === "admin" && (row.from !== null || !row.rowHere)));
	const removal = !editable || elevated || inheritedAdmin ? undefined`),
    once('removal === "remove"\n', 'inheritedAdmin ? t("inheritedAdminNote") : removal === "remove"\n')),
  patch('plugins/things/page-messages.ts',
    once('notHere: "Not here",', `notHere: "Not here",
			inheritedAdminNote: "Inherited Admin access remains in effect here. To remove it, change the role at its source.",`)),
];
