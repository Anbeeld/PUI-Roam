// Pi Roam 1.12.0. App navigation uses the project mapping as a fallback.
// A navigation assignment never grants access, or follows mutable Opens with.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to, count = 1) {
  const rel = join(file.startsWith('plugins/') || file.startsWith('dist/') ? file : 'dist/' +
    (file.endsWith('.js') ? file : 'src/things/' + file + '.js'));
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count });
}
function before(file, anchor, added, packed, bundle = added) {
  rule(file, anchor, added + anchor);
  rule('main.js', packed, bundle + packed);
}

for (const file of ['plugins/coding/contract.ts', 'dist/plugins/coding/contract.js']) {
  rule(file, 'TypedPath } from', 'TypedPath, ViewId } from');
  rule(file, 'folder: TypedPath,', 'navigationApp: opt(ViewId), folder: TypedPath,');
}
rule('dist/plugins/coding/contract.d.ts', 'folder: string;',
  'navigationApp?: import("@earendil-works/pi-roam/v1").ViewId | undefined; folder: string;', 2);
rule('plugins/coding/project.ts', 'private: input.private ?? false,',
  '...(input.navigationApp ? { opensWith: { kind: "app" as const, app: input.navigationApp } } : {}), private: input.private ?? false,');
rule('plugins/sessions/contract.ts', 'nameFromFirstMessage: opt(bool()),',
  'navigationApp: opt(ViewId),\n\t\tnameFromFirstMessage: opt(bool()),');
rule('dist/plugins/sessions/contract.js', 'nameFromFirstMessage: opt(bool()),',
  'navigationApp: opt(ViewId),\n        nameFromFirstMessage: opt(bool()),');
rule('dist/plugins/sessions/contract.d.ts', 'nameFromFirstMessage?: boolean | undefined;',
  'navigationApp?: ViewId | undefined;\n    nameFromFirstMessage?: boolean | undefined;');
rule('plugins/sessions/session.ts', '...(opensWith === null ?',
  '...(input.navigationApp && input.opensWith === undefined ? { opensWith: { kind: "app" as const, app: input.navigationApp } } : opensWith === null ?');

// No migration of workspaces, session summaries, or pending makes. The scope
// is committed with the workspace, survives archive and is cleared on deletion.
const table = 'thingsPlugin.table("pui-session-navigation",{version:1,columns:{workspace:WorkspaceId,app:str()},key:["workspace"]})';
before('tables', 'export const Workspaces =', 'export const PuiNavigation=' + table + ';\n',
  'Workspaces=thingsPlugin.table("workspaces"', 'PuiNavigation=' + table.replace('str()', 'str2()') + ',');
rule('store', 'import { openCaches }', 'import { PuiNavigation } from "./tables.js";\nimport { openCaches }');
before('store', 'workspaces: self.table(Workspaces)', 'navigation:self.table(PuiNavigation),', 'workspaces:self.table(Workspaces)');
before('caches', 'workspaces: cacheWorkspaces',
  'navigation:self.cache(t.navigation,{columns:["workspace","app"],indexes:{}}),', 'workspaces:cacheWorkspaces');
before('caches', 'workspaces: read(c.workspaces)', 'navigation:read(c.navigation),',
  'workspaces:read2(c.workspaces)', 'navigation:read2(c.navigation),');
const save = made => `if ((${made}.kind==="pi.sessions.session" || ${made}.kind==="pi.coding.project") && ${made}.input.navigationApp)
    tx.put(this.#t.navigation,{workspace,app:${made}.input.navigationApp});`;
before('tree', 'this.#putWorkspace(tx, { ...made, workspace }', save('made'),
  'return this.#putWorkspace(tx,{...made2,workspace}', save('made2'));
before('tree', 'tx.delete(t.workspaces, { workspace });', 'tx.delete(t.navigation,{workspace});',
  'tx.delete(t.workspaces,{workspace})', 'tx.delete(t.navigation,{workspace}),');

// Only server code needs to check the scope on an agent's location change.
// Read it at the original post-commit callback too, including a retried make.
const lookup = 'navigationApp:method(obj({workspace:WorkspaceId}),union([ViewId,nul()])),';
const facts = 'factsOf: method(obj({ rows: arr(ThingOrWorkspaceId) }), arr(WorldFacts)),';
rule('contract.server', facts, lookup + facts, 2);
const declaredFacts = 'readonly factsOf: import("@earendil-works/pi-roam/v1").Method<Schema<{';
rule('dist/src/things/contract.server.d.ts', declaredFacts,
  'readonly navigationApp: import("@earendil-works/pi-roam/v1").Method<Schema<{ workspace: WorkspaceId }>, Schema<ViewId | null>>;\n                ' + declaredFacts, 2);
rule('main.js', 'factsOf:method(obj({rows:', lookup.replace(/(union|nul)\(/g, (_, name) => name + '2(') + 'factsOf:method(obj({rows:', 2);
before('store', 'factsOf: async ({ rows }, ctx)', 'navigationApp:async key=>world.navigationOwner(caches.workspaces.get(key))??null,',
  'factsOf:async({rows},ctx)');
before('things-object', 'factsOf: (args, ctx)', 'navigationApp:(args,ctx)=>store.navigationApp(args,ctx),',
  'factsOf:(args,ctx)');
const agent = 'plugins/sessions/agent-thing.ts';
rule(agent, 'type Caller,', 'type Caller, type Ctx, type WorkspaceId,');
rule(agent, 'import { ServerRuntime, thingServer }', 'import { ServerRuntime, Things, thingServer }');
rule(agent, '...personOf(caller)', '...await recentUser(caller, workspace, ctx)');
rule(agent, 'function personOf(caller: Caller): { readonly person?: PersonId } {',
  `async function recentUser(caller: Caller, workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<{ readonly person?: PersonId }> {
  if (caller.kind === "person") {
    const app = await (await ctx.get(Things, {})).navigationApp({ workspace }, ctx);
    if (app && app !== "pi.coding.app") return {};
  }`);
rule(agent, 'made: async ({ thing: agentThing, input:', 'made: async ({ thing: agentThing, workspace, input:');
rule(agent, 'by.kind === "person" && location.kind === "at"',
  'by.kind === "person" && location.kind === "at" && (await recentUser(by, workspace, ctx)).person');

// The live walk of the parent is valid for both active and archived rows.
// The nearest stamped project wins over the root's virtual app-role step.
// Keep ownership independent of mixed mode for recent-folder decisions.
const ownership = `
  navigationOwner(line) {
    if (!line) return;
    const own = this.c.navigation.get({workspace:line.workspace});
    if (own) return own.app;
    const rootApp = this.rules.puiAppStep(line.kind, line.parent)[0];
    if (rootApp) return rootApp.at.slice(8);
    for (const {at} of this.rules.walkOf(line.parent) ?? []) {
      if (at.startsWith("pui-app/")) return at.slice(8);
      const parent = this.c.navigation.get({workspace:at});
      if (parent) return parent.app;
    }
    return "pi.coding.app";
  }
  navigationScope(line) {
    if (this.c.mixedAppSessions.get({id:1})?.enabled) return;
    if (line.kind !== "pi.sessions.session" && line.kind !== "pi.coding.project" &&
        this.#catalogNow().workspaceKind(line.kind)?.leaf !== false && !this.c.appKinds.get({kind:line.kind})) return;
    return this.navigationOwner(line);
  }
`;
before('world', 'async attachView(source, observer)', ownership, 'async attachView(source,observer){');
before('world', 'seesLine: (state, line) =>', 'navigationScope:line=>this.navigationScope(line),', 'seesLine:(state,line2)=>');
before('world-views', 'ownAccess(state, line) {', 'navigationScope(line){return this.#w.navigationScope(line)}', 'ownAccess(state,line2){');

// The SDK filters a shared Workspace.children snapshot for its drawing app.
// Expose only app IDs of descendants this viewer can actually read. An inert
// parent retains its original presence, with no hint about its own app.
rule('lists', 'access: RowAccess,', 'navigationApp: opt(str()), access: RowAccess,');
rule('lists', 'presence: ChildPresence,', 'navigationPaths: opt(arr(str())), presence: ChildPresence,');
for (const [file, count] of [['lists', 3], ['workspace', 2]]) {
  const decl = 'dist/src/things/' + file + '.d.ts';
  rule(decl, 'kind: "present";', 'kind: "present"; navigationApp?: string | undefined;', count);
  rule(decl, 'presence: {', 'navigationPaths?: string[] | undefined; presence: {', 2);
}
for (const file of ['main.js', 'worker.js']) {
  rule(file, 'access:RowAccess,', 'navigationApp:opt(str2()),access:RowAccess,');
  rule(file, 'presence:ChildPresence', 'navigationPaths:opt(arr2(str2())),presence:ChildPresence');
}
const paths = `
  navigationFacts(line) {
    const navigationApp = this.#w.navigationScope(line);
    return navigationApp ? {navigationApp} : {};
  }
  navigationPaths(line, leaf) {
    if (leaf || this.#w.c.mixedAppSessions.get({id:1})?.enabled) return {};
    const apps = new Set();
    for (const child of this.#w.c.workspaces.index("under").get(line.pathText).values()) {
      if (child.workspace === line.workspace || !this.#w.seesLine(this.state,child)) continue;
      const app = this.#w.navigationScope(child);
      if (app) apps.add(app);
    }
    return {navigationPaths:[...apps]};
  }
`;
before('world-view', 'projectChild(line) {\n        const { workspace', paths, 'projectChild(line2){let{workspace');
rule('world-view', 'leaf, presence: INERT', 'leaf, ...this.navigationPaths(line,leaf), presence: INERT');
rule('world-view', 'leaf,\n            presence:', 'leaf, ...this.navigationPaths(line,leaf),\n            presence:');
rule('main.js', 'leaf:leaf2,presence:', 'leaf:leaf2,...this.navigationPaths(line2,leaf2),presence:', 2);
before('world-view', 'access: this.#w.ownAccess(this.state, line),',
  '...this.navigationFacts(line),', 'access:this.#w.ownAccess(this.state,line2),',
  '...this.navigationFacts(line2),');

// Scoped lists need independent source keys and World view keys. Keep raw
// lists (e.g. Restore or server consumers) unscoped. The screen names only
// narrow what would already pass the list's ordinary ACL checks.
const screen = 'screen.startsWith("pui-app/")?screen.split("/",3)[1]:""';
for (const [file, row] of [['list-objects', 'ArchivedRowOrder'], ['selection-list', 'SelectionRowOrder']]) {
  before(file, 'callerKey: CallerKey },\n    members: { rows: ' + row, 'navigationApp:str(), ',
    'callerKey:CallerKey},members:{rows:' + row, 'navigationApp:str2(),');
  const archive = file === 'list-objects';
  const source = archive ? 'ArchivedRows' : 'SelectionSource';
  const list = archive ? 'ArchivedList' : 'SelectionList';
  for (const [target, gap] of [[file, ' '], ['main.js', '']]) {
    const add = (from, to) => rule(target, from.replaceAll(' ', gap), to.replaceAll(' ', gap));
    add('serve(' + source + ', ({ ', 'serve(' + source + ', ({ navigationApp, ');
    add('serve(' + list + ', ({ ', 'serve(' + list + ', ({ screen, ');
    add('get(' + source + ', { ', 'get(' + source + ', { navigationApp:' + screen + ', ');
    if (archive) {
      add('{ kind: "below", workspace, caller: callerOfKey(caller) }',
        '{ kind: "below", navigationApp, workspace, caller: callerOfKey(caller) }');
    } else {
      add('handle.view({ selection,', 'handle.view({ navigationApp, selection,');
    }
  }
}
before('world', 'onPath: paths.has },\n            watch,', 'navigationApp:source.navigationApp, ',
  'onPath:paths2.has},watch:watch2,');
const archiveRows = 'source.navigationApp?found.rows.filter(row=>{const app=world.navigationScope(row);return !app||app===source.navigationApp}):found.rows';
rule('store', 'return found.rows;', 'return ' + archiveRows + ';');
rule('main.js', 'found2.depends),found2.rows}', 'found2.depends),' + archiveRows.replaceAll('found.', 'found2.') + '}');
rule('world', 'return this.views.attach(source.selection, registered, frame,',
  'return this.views.attach(source.selection, registered, {...frame,navigationApp:source.navigationApp},');
rule('main.js', 'this.views.attach(source.selection,registered,frame2,',
  'this.views.attach(source.selection,registered,{...frame2,navigationApp:source.navigationApp},');
rule('world-views', 'viewer: view.spec.viewer, under:', 'navigationApp:view.spec.navigationApp, viewer: view.spec.viewer, under:');
rule('main.js', 'viewer:view3.spec.viewer,under:', 'navigationApp:view3.spec.navigationApp,viewer:view3.spec.viewer,under:');
rule('world-views', 'function viewKey(name, { viewer, under }) {',
  'function viewKey(name, { viewer, under, navigationApp }) {');
rule('main.js', 'function viewKey(name2,{viewer:viewer2,under:under2}){',
  'function viewKey(name2,{viewer:viewer2,under:under2,navigationApp}){');
for (const [file, viewer] of [['world-views', 'viewer'], ['main.js', 'viewer2']]) {
  const ending = '${viewerKey(' + viewer + ')}`';
  rule(file, ending, ending.slice(0, -1) + '\\n${navigationApp ?? ""}`');
}
rule('world-views', 'specOf(registered, { viewer, under }) {\n    return {',
  'specOf(registered, { viewer, under, navigationApp }) {\n    return { navigationApp,');
rule('main.js', 'specOf(registered,{viewer:viewer2,under:under2}){return{',
  'specOf(registered,{viewer:viewer2,under:under2,navigationApp}){return{navigationApp,');
const filter = `
  navigationMatches(line) {
    if (!this.spec.navigationApp) return true;
    const app=this.#w.navigationScope(line);
    return !app || app===this.spec.navigationApp;
  }
`;
before('world-view', '#keptRef(candidate) {', filter, '#keptRef(candidate){');
before('world-view', 'this.#kept(candidate.workspace, line) ?', 'this.navigationMatches(line) && ',
  'this.#kept(candidate.workspace,line2)?', 'this.navigationMatches(line2)&&');

// An open parent can gain or lose a path without a change to its own row.
// Reproject child lists only on topology or permission changes, not activity.
// Remapping a project or changing policy also affects paged navigation lists.
const refresh = `
  refreshNavigation(scopes) {
    for (const view of this.#views)
      if (view.paths || (scopes && view.spec.navigationApp)) this.#rebuild(view);
  }
`;
before('world-views', 'redeclared() {', refresh, 'redeclared(){this.#redeclare');
const invalidate = (commit, lines) => `
  const topology = ${lines}.some(({before,after})=>!before||!after||before.parent!==after.parent||before.private!==after.private);
  const scopes = ${commit}.changes(c.mixedAppSessions).length || ${commit}.changes(c.appKinds).length ||
    ${lines}.some(({before,after})=>before&&after&&before.parent!==after.parent);
  if(scopes || topology || roles.length || groups.length || persons.length || groupMembers.length)
    this.views.refreshNavigation(scopes);
  if(scopes) for(const list of this.#archived) if(list.source.navigationApp) this.#askArchived(list);
`;
before('world', 'const kinds = this.#kinds();\n        if (commit.changes(c.forms)', invalidate('commit','lines'),
  'let kinds2=this.#kinds();commit3.changes(c.forms)', invalidate('commit3','lines4'));

export const appNavigationTargets = [...targets.values()];
