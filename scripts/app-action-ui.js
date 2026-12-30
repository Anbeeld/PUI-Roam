// Pi Roam 1.12.0. Supplement the physical parent's Move tick with the
// caller's live app decision for this workspace, including in mixed mode.
// The write and the move preview still check the full affected branch.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to, count = 1) {
  const rel = join(file.startsWith('plugins/') ? file : 'dist/' +
    (file.endsWith('.js') || file.includes('/') ? file : 'src/things/' + file + (file.endsWith('.ts') ? '' : '.js')));
  if (!targets.has(rel)) targets.set(rel, {rel, rules:[]});
  targets.get(rel).rules.push({from,to,count});
}
function both(file, from, to, packed = from, bundle = to) {
  rule(file, from, to);
  rule('main.js', packed, bundle);
}
function schema(file, from, code, packed) {
  rule(file, from, code + from);
  for (const file of ['main.js','worker.js'])
    rule(file, packed, code.replace(/\b(arr|str|bool)(?=\()/g, name => name + '2') + packed);
}

// Only present readers get action information. No inference from the
// drawing app, Opens with, add-on kind defaults or a role at Global.
const policy = `puiStructure(who,line) {
    const above = this.puiOwner(line.parent);
    if (!this.puiBoundary(who,above)) return false;
    const step = this.puiWalk(line)?.at(-2);
    const app = step?.at.startsWith("pui-app/") ? step.at.slice(8) : undefined;
    return above && app && app !== above ? this.puiCanWriteApp(who,app) : this.puiBoundary(who,app);
  }
  puiActions(caller,workspace,pi) {
    const line = this.reads.workspaces.get({workspace});
    if (!line || caller.kind !== "person") return;
    const who = this.who(caller);
    const owner = this.puiOwner(workspace);
    const fixed = !!this.puiAssigned(workspace);
    const receive = this.puiBoundary(who,owner);
    const change = !owner || this.puiCanWriteApp(who,owner);
    const fallback = this.puiAppStep(line.kind,pi)[0]?.at.slice(8);
    const global = fixed || fallback === owner || (change && (!fallback || this.puiCanWriteApp(who,fallback)));
    const makeDefault = this.puiMayMake({workspace,kind:"pi.sessions.session",input:{},by:caller});
    const make = this.reads.puiBusinessApps().filter(({id}) => this.puiMayMake({
      workspace,kind:"pi.sessions.session",input:{navigationApp:id},by:caller
    })).map(({id}) => id);
    return {move:workspace !== pi && this.puiStructure(who,line),receive,change,fixed,global,owner:receive ? owner ?? "" : "",make,makeDefault};
  }
  `;
both('access-rules','puiBoundary(who,app) {',policy + 'puiBoundary(who,app) {');
both('store','mayRespondToRequest:', 'puiActions:(caller,id)=>world.rules.puiActions(caller,id,world.pi),mayRespondToRequest:');

const fields = 'move:boolean; receive:boolean; change:boolean; fixed:boolean; global:boolean; owner:string; make:string[]; makeDefault:boolean';
schema('workspace','showsThings: bool(),',
  'appActions:opt(obj({move:bool(),receive:bool(),change:bool(),fixed:bool(),global:bool(),owner:str(),make:arr(str()),makeDefault:bool()})),',
  'showsThings:bool2()}),obj({present:lit2(!1)');
rule('workspace.d.ts','showsThings: boolean;', 'appActions?: { ' + fields + ' }; showsThings: boolean;',3);
const info = line => `self.derive([${line}.line,self.registry(AccessHandles),store.requestAccessRevision],
        ([info,handle]) => ({...presentInfo(workspace,info),appActions:handle?.open ? handle.puiActions(caller,workspace) : undefined}))`;
both('workspace-object','self.derive([lines.line], ([info]) => presentInfo(workspace, info))',info('lines'),
  'self.derive([lines4.line],([info])=>presentInfo(workspace,info))',info('lines4'));

// Archived lines are absent from the workspace cache. Use the line already
// authorized by the list and its live parent, retaining the indexed read.
schema('lists','archivedAt: EpochMs,','appMove:bool(),','archivedAt:EpochMs}),AgentsThing=');
rule('lists.d.ts','archivedAt: EpochMs;','appMove: boolean; archivedAt: EpochMs;',3);
const archived = '.map(({ workspace, kind, name, parent, archivedAt }) => ({ workspace, kind, name, parent, archivedAt }))';
const archiveRows = '.map(line => ({workspace:line.workspace,kind:line.kind,name:line.name,parent:line.parent,archivedAt:line.archivedAt,appMove:reads.rules.puiStructure(who,line)}))';
both('archived-lists',archived,archiveRows,archived.replaceAll(' ','').replaceAll('name,','name:name2,'));

// The composer's NoStart and Where picker use the same live RolePlaces
// view. Keep its per-app key distinct without changing the params of
// existing clients. A bare kind asks for a creation with no override.
rule('src/things/lists-page.js', 'export function useRolePlaces(under, filter) {',
  `export function useRolePlaces(under, filter) {
    const app = useDrawingApp();
    const make = filter.makes?.name ?? "";
    const scoped = app && (make === "pi.sessions.session" || make === "pi.coding.project");`);
rule('src/things/lists-page.js', 'makes: filter.makes?.name ?? "",',
  'makes: scoped ? "pui-app/" + app + "/" + make : make,');
const selection = `const selection = /^pui-app[/]([^/]+)[/](pi[.]sessions[.]session|pi[.]coding[.]project)$/.exec(source.makes);
        this.source = selection ? {...source,makes:selection[2],navigationApp:selection[1]} : source;`;
both('role-places', 'this.source = source;', selection,
  'constructor(r,source,observer,count2){this.source=source,this.#r=r,',
  'constructor(r,source,observer,count2){' + selection + 'this.#r=r,');
const gate = line => `this.#r.rules.puiAppMake(this.#who,${line}.workspace,kind)`;
const actual = line => gate(line) + ` && this.#r.rules.puiMayMake({
            workspace:${line}.workspace,kind:makes,input:{navigationApp:this.source.navigationApp},by:this.source.asker
        })`;
both('role-places', gate('line'),actual('line'),gate('line2'),actual('line2'));

// Use existing info holds. A projected makes watch and data.makes must
// agree, including for the composer which reads only the watch.
const page = 'src/things/thing-page.js';
rule(page,'function navigationAccess(held, app)', 'function navigationAccess(held, app, permitted)');
rule(page,'if (!held || !app) return;', 'if (!held || (!app && permitted)) return;');
rule(page,'if (access.makeWorkspace) can[tick].makeWorkspace', 'if (app && access.makeWorkspace) can[tick].makeWorkspace');
rule(page,'const source = held.plain.children;', 'function projection(source, filter) {');
rule(page,'snapshots.set(value, navigationChildren(value, app))','snapshots.set(value, filter(value))');
rule(page,'const can = Object.create(null);',`return {watch:children,project};
    }
    const {watch:children,project} = app ? projection(held.plain.children,value => navigationChildren(value, app))
        : {watch:held.plain.children,project:value => value};
    const offers = permitted ? undefined : projection(held.can.present?.makes,
        value => value.filter(kind => kind !== "pi.sessions.session" && kind !== "pi.coding.project"));
    const can = Object.create(null);`);
rule(page,'can[tick] = { ...access, children };',`can[tick] = { ...access, children };
        if (offers && access.makes) can[tick].makes = offers.watch;`);
rule(page,'children }, can, project };','children }, can, project, offers };');
rule(page,`const hold = useHeld(Workspace, workspace === undefined ? undefined : { workspace }, read);
    const app = useDrawingApp();`,`const app = useDrawingApp();
    const members = !read.includes("info") ? [...read,"info"] : read;
    const hold = useHeld(Workspace, workspace === undefined ? undefined : { workspace }, members);`);
rule(page,'const access = useMemo(() => navigationAccess(held, app), [held?.plain, held?.can, app]);',
  `const actions = held?.data.info?.appActions;
    const permitted = app ? actions?.make.includes(app) : actions?.makeDefault;
    const access = useMemo(() => navigationAccess(held, app, permitted), [held?.plain, held?.can, app, permitted]);`);
rule(page,'? project(target.children) : target[key]', '? project(target.children) : key === "makes" && access.offers ? access.offers.project(target.makes) : target[key]');

// The same destination rule applies to a move within one app, a move that
// changes the inherited app and one preserving an explicit assignment.
const kit = 'src/api/v1/web-kit';
rule(kit+'.js',`import { useHeld } from "./web/held.js";
import { Me } from "../../things/me.js";
import { Pi } from "../../things/workspace.js";
const PUI_ROOT_KINDS = ["readOnlyRootKinds"];
export function usePuiAppMove() {
    const hold = useHeld(Me, {}, PUI_ROOT_KINDS);
    const blocked = hold.kind === "ready" ? hold.held.data.readOnlyRootKinds : undefined;
    return useCallback((parentKind, kind) =>
        parentKind !== Pi.name || blocked?.includes(kind) === false, [blocked]);
}`,`export function usePuiAppMove(info) {
    const source = info?.present ? info.appActions : undefined;
    return useCallback((parentKind, kind, destination) => {
        if (!source?.move) return false;
        if (!destination) return true;
        const target = destination.present && destination.appActions;
        if (!target?.receive) return false;
        if (destination.parent === null) return source.global;
        return source.fixed || source.owner === target.owner || (source.change && target.change);
    }, [source]);
}`);
rule(kit+'.d.ts','import type { ComponentType }',
  `import type { WorkspaceInfo } from "../../things/workspace.js";
export declare function usePuiAppMove(info: WorkspaceInfo | undefined): (parentKind:string, kind:string, destination?:WorkspaceInfo) => boolean;
import type { ComponentType }`);
for (const file of ['coding/rail-data.tsx','things/workspace-settings.tsx','sessions/place-acts.ts','sessions/place-pages.tsx']) {
  if (file === 'sessions/place-pages.tsx')
    rule('plugins/'+file,'const appMove = usePuiAppMove();\n\tif (!info','const appMove = usePuiAppMove(info);\n\tif (!info');
  else rule('plugins/'+file,'const appMove = usePuiAppMove();','const appMove = usePuiAppMove(info);');
}
rule('plugins/coding/rail-model.ts','parent?.may.appMove(parent.kind, row.workspaceKind)','parent && own.may.appMove(parent.kind, row.workspaceKind)');
for (const file of ['coding/rail-sections.tsx','sessions/place-pages.tsx'])
  rule('plugins/'+file,'const appMove = usePuiAppMove();\n\tconst move = info && appMove(info.kind, row.kind)',
    'const move = info && row.appMove');
rule('plugins/coding/rail-sections.tsx','import { usePuiAppMove } from "@earendil-works/pi-roam/v1/web/kit";',
  '// Archived actions use the reader-specific decision on the list row.');
const dialog = 'plugins/things/move-dialog.tsx';
rule(dialog,'const appMove = usePuiAppMove();','const source = useWorkspace(moving, INFO);\n\tconst appMove = usePuiAppMove(source.kind === "ready" ? source.held.data.info : undefined);');
rule(dialog,'appMove(info.kind, movingKind)','appMove(info.kind, movingKind, info)');

export const appActionUiTargets = [...targets.values()];
