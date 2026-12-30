// Pi Roam 1.12.0. A preview has two independent inputs. The physical
// parent supplies the available things. The destination app supplies the
// provider policy. Existing sessions continue to use their actual owner.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to, count = 1) {
  const rel = join(file.includes('/') ? file : file === 'main.js' ? 'dist/main.js' : 'dist/src/things/' + file + '.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count });
}
function both(file, from, to, packed = from, bundle = to) {
  rule(file, from, to);
  rule('main.js', packed, bundle);
}

// Keep own and new intact. Include the app in the identity at every
// layer of a held preview, down to the live workspace answer.
const agents = '"own" | "new" | `new:${string}`';
const bounds = '({max:260,pattern:"^(own|new|new:[a-zA-Z0-9.-]+)$"})';
for (const file of ['contract', 'own.server']) {
  const key = 'agents: oneOf("own", "new")';
  rule('plugins/providers/' + file + '.ts', key, 'agents: str<' + agents + '>' + bounds);
  rule('dist/plugins/providers/' + file + '.js', key, 'agents: str' + bounds);
  rule('dist/plugins/providers/' + file + '.d.ts',
    'readonly agents: import("@earendil-works/pi-roam/v1").LiteralsSchema<"new" | "own">',
    'readonly agents: import("@earendil-works/pi-roam/v1").StringSchema<' + agents + '>');
}
const models = 'plugins/providers/session-models.ts';
rule(models, 'readonly agents: "own" | "new"', 'readonly agents: ' + agents);
rule(models, 'givesTo(self, workspace, NEW_AGENTS)', 'givesTo(self, workspace, agents === "new" ? NEW_AGENTS : agents)');
rule('dist/src/things/contract.server.d.ts', 'caller: Caller | typeof NEW_AGENTS',
  'caller: Caller | typeof NEW_AGENTS | `new:${string}`');
for (const [file, key] of [['callers', 'key'], ['main.js', 'key2']]) {
  const head = file === 'callers' ? 'function askerOfKey(key) {' : 'function askerOfKey(key2){';
  rule(file, head, head + 'if(' + key + '.startsWith("new:"))return {kind:"new-agents",app:' + key + '.slice(4)};');
}
rule('world', 'this.#newAgentsAnswer(view.workspace, thing, given, depths, kinds)',
  'this.#newAgentsAnswer(view.workspace, thing, given, depths, kinds, view.caller.app)', 2);
rule('main.js', 'this.#newAgentsAnswer(view3.workspace,thing,given,depths,kinds2)',
  'this.#newAgentsAnswer(view3.workspace,thing,given,depths,kinds2,view3.caller.app)', 2);
both('world', '#newAgentsAnswer(workspace, thing, given, depths, kinds) {',
  '#newAgentsAnswer(workspace, thing, given, depths, kinds, app) {',
  '#newAgentsAnswer(workspace,thing,given,depths,kinds2){', '#newAgentsAnswer(workspace,thing,given,depths,kinds2,app){');
both('world', 'this.rules.newAgentsTicks(workspace, thing)', 'this.rules.newAgentsTicks(workspace, thing, app)',
  'this.rules.newAgentsTicks(workspace,thing)', 'this.rules.newAgentsTicks(workspace,thing,app)');
both('access-rules', 'newAgentsTicks(workspace, thing) {', 'newAgentsTicks(workspace, thing, app) {',
  'newAgentsTicks(workspace,thing){', 'newAgentsTicks(workspace,thing,app){');
both('access-rules', 'if(preview && walk?.length===1) return lock.apps.includes("pi.coding.app");',
  'if(preview && !prospective && walk?.length===1) return lock.apps.includes(this.puiMakeApp(workspace,"pi.sessions.session"));');
both('access-rules', 'this.puiProviderAllowed(thing,workspace,true)',
  'this.puiProviderAllowed(thing,workspace,true,app ? [{at:"pui-app/"+app}] : undefined)');

// The client can request a description of a destination, never an
// agent's ticks on it. Require live access to both parent and app. A
// worker can preview its own boundary only. No app aliases on "own".
const admission = `puiPreviewAccess:(principal,workspace,app)=>{
  const rules=world.rules;
  const target=rules.puiMakeApp(workspace,"pi.sessions.session",app);
  if(target!==undefined && !puiRegisteredApp(target)) return false;
  const parent=rules.puiOwner(workspace);
  if(principal.kind==="worker")
    return target===rules.puiOwner(principal.session) && target===rules.puiMakeApp(workspace,"pi.sessions.session");
  if(workspace!==world.pi && target!==parent &&
      !rules.puiMayMake({workspace,kind:"pi.sessions.session",input:{navigationApp:app},by:principal})) return false;
  const visible=puiVisibleApps(principal.person);
  return (!parent || visible.some(row=>row.id===parent)) && (!target || visible.some(row=>row.id===target));
},`;
both('store', 'mayRespondToRequest:', admission + 'mayRespondToRequest:');
const preview = `function puiPreviewAccess(self,principal,workspace,app){
  return self.derive([self.registry(AccessHandles),self.get(ThingsStore,{}).requestAccessRevision],
    ([handle])=>!!handle?.open && handle.puiPreviewAccess(principal,workspace,app));
}
`;
both('contract.server', 'export function givesTo(self, workspace, caller) {',
  'export ' + preview + 'export function givesTo(self, workspace, caller) {',
  'function givesTo(self,workspace,caller){', preview + 'function givesTo(self,workspace,caller){');
rule('dist/src/things/contract.server.d.ts', 'export declare function givesTo(',
  'export declare function puiPreviewAccess(self:AdmitSelf,principal:PiRoamPrincipal,workspace:WorkspaceId,app?:string):Watchable<boolean>;\nexport declare function givesTo(');
for (const file of ['dist/src/api/v1/server.js', 'dist/src/api/v1/server.d.ts'])
  rule(file, 'Gives, givesTo,', 'Gives, givesTo, puiPreviewAccess,');
rule('main.js', 'givesTo:()=>givesTo,', 'givesTo:()=>givesTo,puiPreviewAccess:()=>puiPreviewAccess,');
rule(models, '\tgivesTo,', '\tgivesTo, puiPreviewAccess,');
rule(models, 'if (agents === "new") {', 'if (agents !== "own") {');
rule(models, 'self.derive([given], ([now]) => (Object.hasOwn(now, workspace)',
  'self.derive([given, puiPreviewAccess(self,principal,workspace,agents === "new" ? undefined : agents.slice(4))], ([now,allowed]) => (allowed && Object.hasOwn(now, workspace)');

// Check the exact offer as the server, using the same validated app as
// make. Recheck its use tick synchronously at the transaction boundary.
for (const file of ['plugins/sessions/session.ts', 'plugins/coding/project.ts'])
  rule(file, 'modelOfferedCheck(parent, model)', 'modelOfferedCheck(parent, model, input.navigationApp)');
for (const file of ['plugins/sessions/choice-checks.ts', 'dist/plugins/sessions/choice-checks.d.ts'])
  rule(file, 'modelOfferedCheck(workspace: WorkspaceId, model: ModelChoice)',
    'modelOfferedCheck(workspace: WorkspaceId, model: ModelChoice, app?: string)');
rule('dist/plugins/sessions/choice-checks.js', 'modelOfferedCheck(workspace, model)', 'modelOfferedCheck(workspace, model, app)');
for (const file of ['plugins/sessions/choice-checks.ts', 'dist/plugins/sessions/choice-checks.js']) {
  rule(file, 'kind: "check",', 'kind: "check", ...{puiProvider:{workspace,thing:model.provider,tick:"use",app}},');
  rule(file, 'agents: "new"', 'agents: app ? `new:${app}` : "new"');
}
const recheck = `if(requirement.puiProvider){
  const p=requirement.puiProvider;
  if(!asks.newAgentsTicks(p.workspace,p.thing,p.app).includes(p.tick))throw requirementLost(p);
}`;
both('requires', 'case "check":', 'case "check":' + recheck,
  'throw requirementLost(requirement);break;case"check":break', 'throw requirementLost(requirement);break;case"check":' + recheck + 'break');

// Never carry the drawing app into the current-session model picker.
for (const file of ['plugins/providers/contract.web.ts', 'dist/plugins/providers/contract.web.js', 'plugins/sessions/first-login.tsx']) {
  const react = 'from "react";';
  rule(file, react, react + '\nimport { useDrawingApp } from "@earendil-works/pi-roam/v1/web/kit";');
  const app = 'const app=useDrawingApp(); const target=app && !["pi.home.app","pi.onboarding.app","pi.chrome.plugins"].includes(app) ? app : undefined;\n';
  if (file.endsWith('.tsx'))
    rule(file, 'const list = useHeld(SessionModels, { workspace, agents: "new" }, MODELS);',
      app + 'const list = useHeld(SessionModels, { workspace, agents: target ? `new:${target}` : "new" }, MODELS);');
  else
    rule(file, 'const params = useMemo(() => (workspace === undefined ? undefined : { workspace, agents }), [workspace, agents]);',
      app + 'const query = agents === "new" && target ? `new:${target}`' + (file.endsWith('.ts') ? ' as const' : '') +
      ' : agents; const params = useMemo(() => (workspace === undefined ? undefined : { workspace, agents: query }), [workspace, query]);');
}

export const appProviderPolicyTargets = [...targets.values()];
