// Server-owned assignments are separate from navigation and Opens with.
// Neither of those browser preferences can confer a role. Keep assignments
// while archived or while an app is unavailable, until actual deletion.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to) {
  const rel = join('dist', file === 'main.js' ? file : 'src/things/' + file + '.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function both(file, from, to, packed = from, bundle = to) {
  rule(file, from, to);
  rule('main.js', packed, bundle);
}
function before(file, anchor, code, packed = anchor, bundle = code) {
  both(file, anchor, code + anchor, packed, bundle + packed);
}

const table = 'thingsPlugin.table("pui-workspace-apps",{version:1,columns:{workspace:WorkspaceId,app:str()},key:["workspace"],indexes:{by_app:["app"]}})';
before('tables', 'export const Workspaces =', 'export const PuiWorkspaceApps=' + table + ';\n',
  'Workspaces=thingsPlugin.table("workspaces"', 'PuiWorkspaceApps=' + table.replace('str()', 'str2()') + ',');
rule('store', 'import { openCaches }', 'import { PuiWorkspaceApps } from "./tables.js";\nimport { openCaches }');
before('store', 'workspaces: self.table(Workspaces)', 'workspaceApps:self.table(PuiWorkspaceApps),', 'workspaces:self.table(Workspaces)');
before('caches', 'workspaces: cacheWorkspaces', 'workspaceApps:self.cache(t.workspaceApps,{columns:["workspace","app"],indexes:{byApp:byEq("app")}}),',
  'workspaces:cacheWorkspaces');
before('caches', 'workspaces: read(c.workspaces)', 'workspaceApps:read(c.workspaceApps),',
  'workspaces:read2(c.workspaces)', 'workspaceApps:read2(c.workspaceApps),');
before('tree', 'tx.delete(t.workspaces, { workspace });', 'tx.delete(t.workspaceApps,{workspace});',
  'tx.delete(t.workspaces,{workspace})', 'tx.delete(t.workspaceApps,{workspace}),');
before('store', 'commit.changes(caches.appKinds).length', 'commit.changes(caches.workspaceApps).length || ',
  'commit3.changes(caches.appKinds).length', 'commit3.changes(caches.workspaceApps).length || ');

// One role walk for live checks, archived lines and prospective moves.
// Keep the physical chain (including Private and direct grants) intact,
// but put only the nearest assigned app between Global and its child.
// In particular, a parent app's Admin must not cross a session override.
const ownership = `
  puiAssigned(workspace) {
    return this.reads.workspaceApps.get({workspace})?.app;
  }
  puiOwner(workspace) {
    const step = this.walkOf(workspace)?.at(-2);
    return step?.at.startsWith("pui-app/") ? step.at.slice(8) : undefined;
  }
  puiRoleOnWalk(who, walk) {
    if (!walk?.length) return NO_ROLE;
    return who.server ? SERVER_ROLE : this.#walk(who.parties,walk);
  }
  puiWalk(line, parent = line.parent, app = this.puiAssigned(line.workspace)) {
    return this.#puiWalk(line, line.workspace, app, parent);
  }
  puiPreviewWalk(workspace, root, app = this.puiAssigned(root), parent = this.#line(root)?.parent) {
    return this.#puiWalk(this.#line(workspace), root, app, parent);
  }
  #puiWalk(line, root, app, parent) {
    const walk = [];
    let owner;
    let reached = root === undefined;
    while (line) {
      const at = line.workspace;
      const selected = at === root;
      if (selected && reached) return; // A prospective parent inside the moved branch.
      if (selected) reached = true;
      const above = selected ? parent : line.parent;
      owner ??= selected ? app : this.puiAssigned(at);
      walk.push({at,private:line.private});
      if (above === NO_PARENT) return reached ? walk : undefined;
      const next = this.#line(above);
      if (!next) return;
      if (next.parent === NO_PARENT) {
        if (owner) walk.push({at:"pui-app/"+owner,private:false});
        else walk.push(...this.puiAppStep(line.kind,above));
      }
      line = next;
    }
  }
  walkOf(workspace) {
    return this.#puiWalk(this.#line(workspace));
  }`;
both('access-rules', `walkOf(workspace) {
        const walk = [];
        for (let at = workspace; at !== NO_PARENT;) {
            const line = this.#line(at);
            if (line === undefined)
                return undefined;
            walk.push({ at, private: line.private }, ...this.puiAppStep(line.kind, line.parent));
            at = line.parent;
        }
        return walk;
    }`, ownership,
  'walkOf(workspace){let walk6=[];for(let at4=workspace;at4!==NO_PARENT;){let line2=this.#line(at4);if(line2===void 0)return;walk6.push({at:at4,private:line2.private},...this.puiAppStep(line2.kind,line2.parent)),at4=line2.parent}return walk6}');

// The parent's memo is sound only across a step with no override. Guests
// can start at an assigned descendant without being present in its parent.
before('access-rules', '!this.puiAppStep(line.kind, line.parent).length', '!this.puiAssigned(workspace) && ',
  '!this.puiAppStep(line2.kind,line2.parent).length');
before('access-rules', 'const children = workspaces.index("childrenOf");', `
    for (const {workspace} of this.reads.workspaceApps.index("byApp").get(app).values()) {
      const line = this.#line(workspace);
      if (line) yield line;
    }
    `);
for (const kind of ['"pi.coding.project"', '"pi.sessions.session"', 'kind']) {
  const rows = 'children.get(pi.workspace, ' + kind + ').values()';
  both('access-rules', 'yield* ' + rows + ';',
    'for (const line of ' + rows + ') if (!this.puiAssigned(line.workspace)) yield line;');
}
both('move-report', '[{ at: workspace, private: line.private }, ...rules.puiAppStep(line.kind,to), ...rules.walkOf(to)]',
  'rules.puiWalk(line,to)', '[{at:workspace,private:line2.private},...rules.puiAppStep(line2.kind,to),...rules.walkOf(to)]',
  'rules.puiWalk(line2,to)');
both('archived-lists', '...reads.rules.puiAppStep(line.kind,line.parent), ...reads.rules.walkOf(line.parent)',
  '...reads.rules.puiWalk(line).slice(1)',
  '...reads.rules.puiAppStep(line2.kind,line2.parent),...reads.rules.walkOf(line2.parent)',
  '...reads.rules.puiWalk(line2).slice(1)');

// Reuse role-remap invalidation for the incoming, outgoing and inherited
// boundary, even if no physical workspace, opener or grant row changes.
function puiChangedOwners(rules, changes) {
  const apps = new Set();
  for (const {before,after} of changes) {
    if (before) apps.add(before.app);
    if (after) apps.add(after.app);
    if (before && after) continue;
    const line = rules.reads.workspaces.get({workspace:(after ?? before).workspace});
    if (!line) continue;
    const step = rules.puiWalk(line,line.parent,null)?.at(-2);
    if (step?.at.startsWith("pui-app/")) apps.add(step.at.slice(8));
  }
  return [...apps].map(app=>({after:{app}}));
}
const bindings = commit => `[...${commit}.changes(c.appKinds),...(${puiChangedOwners})(this.rules,${commit}.changes(c.workspaceApps))],()=>this.pi)`;
both('world', 'commit.changes(c.appKinds),()=>this.pi)', bindings('commit'),
  'commit3.changes(c.appKinds),()=>this.pi)', bindings('commit3'));
both('world', 'this.rules.puiAppStep(after.kind,after.parent)', '(this.rules.walkOf(after.workspace) ?? []).filter(step=>step.at.startsWith("pui-app/"))');
before('world', 'commit.changes(c.appKinds).length || lines.some(', 'commit.changes(c.workspaceApps).length || ',
  'commit3.changes(c.appKinds).length || lines4.some(', 'commit3.changes(c.workspaceApps).length || ');
before('world', 'commit.changes(c.mixedAppSessions).length', 'commit.changes(c.workspaceApps).length || commit.changes(c.navigation).length || ',
  'commit3.changes(c.mixedAppSessions).length', 'commit3.changes(c.workspaceApps).length || commit3.changes(c.navigation).length || ');
before('world', 'const own = this.c.navigation.get({workspace:line.workspace});',
  'const assigned = this.rules.puiAssigned(line.workspace); if(assigned) return assigned; ');
before('world', 'const parent = this.c.navigation.get({workspace:at});',
  'const assigned = this.rules.puiAssigned(at); if(assigned) return assigned; ');

// Direct editors may have no app role row to invalidate. Their role can
// stay the same while the set of places to create in, or the permission
// to restore a child, changes. Reuse the native path-based view updates.
// New workspaces already have a structural change and no archived children.
function puiRemapped(c, lines, assignments) {
  if (!assignments.length) return [];
  const created = new Set(lines.filter(row => !row.before).map(row => row.after.workspace));
  const remapped = [];
  for (const {before, after} of assignments) {
    const workspace = (after ?? before).workspace;
    const line = c.workspaces.get({workspace});
    if (line && !created.has(workspace)) remapped.push(line);
  }
  return remapped;
}
const remapped = (lines, commit) =>
  `const remapped = (${puiRemapped})(c,${lines},${commit}.changes(c.workspaceApps));`;
before('world', 'this.#infos.apply(lines);', remapped('lines','commit'),
  'this.#infos.apply(lines4);', remapped('lines4','commit3'));
both('world', 'this.#askRolePlaces(lines, pending)', 'this.#askRolePlaces(lines, pending, remapped)',
  'this.#askRolePlaces(lines4,pending)', 'this.#askRolePlaces(lines4,pending,remapped)');
both('world', '#askRolePlaces(lines, pending) {', '#askRolePlaces(lines, pending, remapped) {',
  '#askRolePlaces(lines4,pending){', '#askRolePlaces(lines4,pending,remapped){');
before('world', 'for (const { party, place, onThing } of pending.roles)', `
    for (const line of remapped)
      for (const view of this.#rolePlacesNear(line))
        if (view.source.makes) change(view).at.add(line.pathText);
    `, 'for(let{party,place:place3,onThing:onThing2}of pending.roles)');
both('world', 'if(list.source.navigationApp) this.#askArchived(list);', `{
    const path = c.workspaces.get({workspace:list.watch.workspace})?.pathText;
    if (list.source.navigationApp || (path && remapped.some(({pathText}) =>
      path.startsWith(pathText) || pathText.startsWith(path)))) this.#askArchived(list);
  }`);

export const appOwnershipTargets = [...targets.values()];
