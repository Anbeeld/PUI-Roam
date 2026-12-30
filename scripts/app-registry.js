// Pi Roam 1.12.0. A server facet declares its app IDs. The matching web
// contributor still supplies the icon, localized title and renderer.
import { join } from 'node:path';

const targets = new Map();
function rule(rel, from, to) {
  rel = join(rel);
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function before(file, anchor, code, packed, bundle = code) {
  rule('dist/src/things/' + file + '.js', anchor, code + anchor);
  rule('dist/main.js', packed, bundle + packed);
}

const token = 'thingsPlugin.registry("pui-apps",{version:1})';
before('contract.server', 'export const WorkspaceKinds =', 'export const PuiApps=' + token + ';\n',
  'WorkspaceKinds=thingsPlugin.registry(', 'PuiApps=' + token + ',');
const register = 'function appServer(self,id){collect(self,PuiApps,[id])}\n';
rule('dist/src/api/v1/server.js', 'export { serveMarks }',
  'import { collect } from "../../things/collect.js";\nimport { PuiApps } from "../../things/contract.server.js";\n' +
  'export ' + register + 'export { serveMarks }');
rule('dist/src/api/v1/server.d.ts', 'export { serveMarks }',
  'export declare function appServer(self: import("@earendil-works/pi-roam/v1").FacetSelf, id: import("@earendil-works/pi-roam/v1").ViewId): void;\nexport { serveMarks }');
rule('dist/main.js', 'function serveMarks(', register + 'function serveMarks(');
rule('dist/main.js', 'serveMarks:()=>serveMarks,', 'appServer:()=>appServer,serveMarks:()=>serveMarks,');

for (const [name, id, imports] of [
  ['coding', 'CodingApp', 'import { CodingApp } from "./plugin.ts";'],
  ['home', 'HomeApp', ''],
  ['chrome', 'chromePlugin.app("plugins")', 'import { chromePlugin } from "./plugin.ts";'],
  ['onboarding', 'OnboardingApp', 'import { OnboardingApp } from "./contract.ts";'],
]) {
  const anchor = 'export default defineFacet((host' + (name === 'chrome' ? ', self' : '') + ') => {';
  rule('plugins/' + name + '/server.ts', anchor, imports + '\nimport { appServer } from "@earendil-works/pi-roam/v1/server";\n' +
    'export default defineFacet((host, self) => {\n\tappServer(self, ' + id + ');');
}

// The registry and the applied manifest index can change in either order.
// Join by Chord's stamped relative plugin name, never by a path or ID
// provided in a declaration. Do not let foreign claims eclipse real apps.
function declarations(table) {
  return table.flatMap(({ plugin, value }) => Array.isArray(value)
    ? value.filter(id => typeof id === 'string').map(id => ({ id, plugin })) : []);
}
function registered(entries, applied) {
  const names = new Map((applied.kinds.server ?? []).map(({ plugin, name }) => [plugin, name]));
  const ids = new Map();
  for (const entry of entries) {
    const { id, plugin } = entry;
    const dot = id.lastIndexOf('.');
    if (id.length > 256 || dot <= 0 || names.get(plugin) !== id.slice(0, dot) ||
        !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id.slice(dot + 1))) continue;
    ids.set(id, ids.has(id) ? null : entry);
  }
  return [...ids.values()].filter(Boolean);
}
for (const file of ['store', 'server'])
  rule('dist/src/things/' + file + '.js', 'import { AccessHandles,', 'import { PuiApps, AccessHandles,');
const compose = 'serve(PuiApps,{compose:' + declarations + '})';
before('server', 'host.serve(WorkspaceKinds,', 'host.' + compose + ';\n    ',
  'host3.serve(WorkspaceKinds,', 'host3.' + compose + ',');

// An explicit app denial wins over a direct workspace grant for launching
// the app. The grant itself stays valid in the ordinary role walk. Guests
// without Global access can launch apps they have a role or a place in.
function visibleApps(entries, world, person, system) {
  const { rules, pi } = world;
  const who = rules.who({ kind: 'person', person });
  const global = rules.roleAt(who, pi).role;
  if (global === 'admin') return entries;
  const visible = new Set(system);
  const denied = new Set();
  for (const { id } of entries) {
    const row = rules.reads.roles.get({ at: 'pui-app/' + id, partyKey: who.parties.own });
    if (row?.role === 'none') denied.add(id);
    else if (row || global !== 'none') visible.add(id);
  }
  if (global === 'none') {
    for (const root of rules.offering(who).roots) {
      for (const { workspace } of rules.reads.workspaces.index('under').get(root.pathText).values()) {
        if (!rules.presentAt(workspace, who)) continue;
        const app = rules.walkOf(workspace)?.find(step => step.at.startsWith('pui-app/'));
        visible.add(app ? app.at.slice(8) : 'pi.coding.app');
      }
    }
  }
  return entries.filter(({ id }) => visible.has(id) && !denied.has(id));
}
const helpers = `puiSystemApps = new Set(["pi.home.app","pi.chrome.plugins","pi.onboarding.app"]),
  puiApps = self.registry(PuiApps),
  puiApplied = self.follow((observer,ctx)=>runtime.value.plugins.applied(observer,ctx)),
  puiCatalog = () => (${registered})(puiApps.value, runtime.value.plugins.rows().applied()),
  puiRegisteredApp = app => !puiSystemApps.has(app) && puiCatalog().some(({id})=>id===app),
  puiVisibleApps = person => (${visibleApps})(puiCatalog(),world,person,puiSystemApps),`;
before('store', 'requestAccess = self.writable(', helpers, 'requestAccess=self.writable(');
rule('dist/src/things/store.js', 'return world;\n        }, (opened)',
  'world.puiRegisteredApp=puiRegisteredApp;\n            return world;\n        }, (opened)');
rule('dist/main.js', 'machineOwner:()=>machineOwner},ctx),world},',
  'machineOwner:()=>machineOwner},ctx),world.puiRegisteredApp=puiRegisteredApp,world},');
before('store', 'mayRespondToRequest:', 'puiVisibleApps,', 'mayRespondToRequest:');
before('store', 'self.on(marksRegistry,',
  'self.on(puiApps,()=>requestAccess.set(uuidv7()));\n        self.on(puiApplied,()=>requestAccess.set(uuidv7()));\n        ',
  'self.on(marksRegistry,',
  'self.on(puiApps,()=>requestAccess.set(uuidv72())),self.on(puiApplied,()=>requestAccess.set(uuidv72())),');
const state = 'registeredApps:arr(obj({id:str(),plugin:str()})),';
const bundledState = state.replace(/\b(str|arr)(?=\()/g, name => name + '2');
before('me', 'me: MeValue', state, 'me:MeValue', bundledState);
rule('dist/worker.js', 'me:MeValue', bundledState + 'me:MeValue');
rule('dist/src/things/me.d.ts', 'readonly me: import(',
  'readonly registeredApps: import("@earendil-works/pi-roam/v1").Schema<{ id: string; plugin: string }[]>;\n                readonly me: import(');
before('me-object', 'me: constant({ kind: "agent"', 'registeredApps:constant([]),', 'me:constant({kind:"agent"');
before('me-object', 'me: self.derive([found]',
  'registeredApps:self.derive([self.registry(AccessHandles),self.get(ThingsStore,{}).requestAccessRevision],([handle])=>handle?.open ? handle.puiVisibleApps(person) : []),',
  'me:self.derive([found2]');

export const appRegistryTargets = [...targets.values()];
