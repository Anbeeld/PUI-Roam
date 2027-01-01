// PUI project defaults, Pi Roam 1.12.0. Keep the setting outside Session
// defaults, where Editors can change it and every project copies it at make.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to) {
  const rel = file.startsWith('plugins/') ? file : join('dist', file.endsWith('.js') ? file : 'src/things/'+file+'.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function both(file, from, to, bundleFrom = from, bundleTo = to) {
  rule(file, from, to);
  rule('main.js', bundleFrom, bundleTo);
  if (file === 'workspace') rule('worker.js', bundleFrom, bundleTo);
}

const table = 'thingsPlugin.table("pui-project-defaults",{version:1,columns:{workspace:WorkspaceId,shared:bool()},key:["workspace"]})';
both('tables', 'export const Workspaces =', 'export const ProjectDefaults = '+table+';\nexport const Workspaces =',
  'Workspaces=thingsPlugin.table("workspaces"', 'ProjectDefaults='+table.replace('bool()', 'bool2()')+',Workspaces=thingsPlugin.table("workspaces"');
rule('store','Things, Workspaces, }','Things, Workspaces, ProjectDefaults, }');
both('store', 'workspaces: self.table(Workspaces)', 'projectDefaults:self.table(ProjectDefaults),workspaces: self.table(Workspaces)',
  'workspaces:self.table(Workspaces)', 'projectDefaults:self.table(ProjectDefaults),workspaces:self.table(Workspaces)');
both('caches', 'workspaces: read(c.workspaces)', 'projectDefaults:read(c.projectDefaults),workspaces: read(c.workspaces)',
  'workspaces:read2(c.workspaces)', 'projectDefaults:read2(c.projectDefaults),workspaces:read2(c.workspaces)');
const cache = 'projectDefaults:self.cache(t.projectDefaults,{columns:["workspace","shared"],indexes:{}}),';
both('caches','workspaces: cacheWorkspaces',cache+'workspaces: cacheWorkspaces',
  'workspaces:cacheWorkspaces',cache+'workspaces:cacheWorkspaces');
both('store','removal.goneIn(tx, workspace);','{ tx.delete(t.projectDefaults,{workspace}); removal.goneIn(tx, workspace); }',
  'removal.goneIn(tx,workspace);','{ tx.delete(t.projectDefaults,{workspace}); removal.goneIn(tx,workspace); }');

// Follow the parent chain regardless of privacy: this is a creation policy,
// not an inherited permission. Never return the id of a private ancestor.
function puiDefaults(c, workspace, required = false) {
  for (let at = workspace; at; at = c.workspaces.get({workspace:at})?.parent) {
    const row = c.projectDefaults.get({workspace:at});
    if (row) return {shared:row.shared, local:at === workspace};
  }
  if (required) throw new ChordError({code: "unavailable", message: "Project defaults are starting. Try again.", details: {message: {namespace: "pi.things.page", key: "projectStarting", params: []}}});
  return {shared:true, local:false};
}
rule('caches', 'import { byEq, byPrefix,', 'import { ChordError, byEq, byPrefix,');
both('caches','export function openCaches(', 'export '+puiDefaults+'\nexport function openCaches(',
  'function openCaches(', puiDefaults+'\nfunction openCaches(');
rule('line-infos','import { OpensWith }', 'import { puiDefaults } from "./caches.js";\nimport { OpensWith }');
both('line-infos','export const LineInfo = obj({','export const LineInfo = obj({projectDefaults:obj({shared:bool(),local:bool()}),',
  'LineInfo=obj({name:str2()', 'LineInfo=obj({projectDefaults:obj({shared:bool2(),local:bool2()}),name:str2()');
both('line-infos','new LineFollows(c, infoOf, sameInfo, context)',
  'new LineFollows(c, line=>({...infoOf(line),projectDefaults:puiDefaults(c,line.workspace)}), sameInfo, context)',
  'new LineFollows(c,infoOf3,sameInfo,context)',
  'new LineFollows(c,line=>({...infoOf3(line),projectDefaults:puiDefaults(c,line.workspace)}),sameInfo,context)');
// A parent move can change the inherited value for every followed descendant.
const refresh = 'refreshProjects(){ this.#info.tellWhere(()=>true); }';
both('line-infos','apply(lines) {\n        this.#info.apply',refresh+' apply(lines) {\n        this.#info.apply',
  'apply(lines4){this.#info.apply',refresh+' apply(lines4){this.#info.apply');
both('world','this.#infos.apply(lines);',
  'this.#infos.apply(lines); if(commit.changes(c.projectDefaults).length || lines.some(({before,after})=>before&&after&&before.parent!==after.parent)) this.#infos.refreshProjects();',
  'this.#infos.apply(lines4);',
  'this.#infos.apply(lines4); if(commit3.changes(c.projectDefaults).length || lines4.some(({before,after})=>before&&after&&before.parent!==after.parent)) this.#infos.refreshProjects();');

both('workspace','makes: Makes,','projectDefaults:obj({shared:bool(),local:bool(),canEdit:bool()}),makes: Makes,',
  'makes:Makes,','projectDefaults:obj({shared:bool2(),local:bool2(),canEdit:bool2()}),makes:Makes,');
both('workspace','gives: ["makes",','gives: ["projectDefaults","makes",',
  'gives:["makes",','gives:["projectDefaults","makes",');
both('workspace','"unsetRole",','"setProjectDefaults","unsetRole",');
both('workspace','setShowsThings: method(', 'setProjectDefaults:method(obj({shared:union([bool(),nul()])})),setShowsThings: method(',
  'setShowsThings:method(', 'setProjectDefaults:method(obj({shared:union2([bool2(),nul2()])})),setShowsThings:method(');
both('contract.server','setDefaults: method(', 'setProjectDefaults:method(obj({workspace:WorkspaceId,caller:Caller,shared:union([bool(),nul()])})),setDefaults: method(',
  'setDefaults:method(', 'setProjectDefaults:method(obj({workspace:WorkspaceId,caller:Caller,shared:union2([bool2(),nul2()])})),setDefaults:method(');
const serve = `projectDefaults:()=>self.derive([lines.line,own],([line,a])=>({
    ...(line?.projectDefaults ?? {shared:true,local:false}),canEdit:caller.kind==="person" && !!a?.ticks.includes("share")
  })),
  setProjectDefaults:({shared},ctx)=>store.setProjectDefaults({workspace,caller,shared},ctx),`;
both('workspace-object','roles: () => self.get(PlaceRoles',serve+'roles: () => self.get(PlaceRoles',
  'roles:()=>self.get(PlaceRoles',serve.replace('lines.line','lines4.line')+'roles:()=>self.get(PlaceRoles');
function setter(write) {
  return `setProjectDefaults:({workspace,caller,shared},ctx)=>${write}(async tx=>{
    const key = {workspace};
    if(caller.kind==="server" && await tx.get(t.projectDefaults,key)) return null;
    if(shared===null) tx.delete(t.projectDefaults,key);
    else tx.put(t.projectDefaults,{workspace,shared});
    return null;
  },ctx,guarded(caller,c=>shareCheck({workspace},c),asks=>{
    liveRefusal(asks.reads,workspace);
    const root=workspace===world.pi;
    if(caller.kind==="agent" || (caller.kind==="server" && !root) || (root && shared===null) ||
       (!root && asks.reads.workspaces.get({workspace})?.kind!=="pi.coding.project"))
      throw forbidden("Only people with Admin can set project defaults on Global or a project.", {message: {namespace: "pi.things.page", key: "projectAdmins", params: []}});
  })),`;
}
both('store','setDefaults: ({ caller,',setter('write')+'setDefaults: ({ caller,',
  'setDefaults:({caller,',setter('write2')+'setDefaults:({caller,');

// On the first upgrade copy the installation's Global Session defaults once.
// A concurrent Admin write wins, even if it lands while reading the seed.
rule('plugins/coding/starter.ts','import { Things }', 'import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";\nimport { Things }');
rule('plugins/coding/starter.ts','const pi = await things.pi({}, ctx);',`const pi = await things.pi({}, ctx);
  const root = await ctx.get(Workspace, {workspace:pi});
  try {
    if (!withTicks(root, "present")!.projectDefaults.value.local) {
      const { shared } = await nearestDefaults(pi, ctx);
      await withTicks(root, "share")!.setProjectDefaults({shared}, ctx);
    }
  } finally { root.release(); }`);

// Choose the private bit before staging the tree and maker rows. Recheck
// both roles and policy at commit, just as Roam rechecks machine and model.
function puiProjectAccess(asks, made) {
  const at = made.workspace;
  const role = who => asks.roleAt(asks.who(who),at).role;
  const agent = made.by.kind === "agent";
  const person = agent ? made.puiInitiator : made.by.kind === "person" ? made.by.person : undefined;
  const human = person ? role({kind:"person",person}) : undefined;
  const acting = agent ? role({kind:"agent",session:made.by.session}) : human;
  const policy = !puiDefaults(asks.reads,at,true).shared;
  const closed = made.input.private ?? policy;
  if (closed !== policy && (agent || person) && (human !== "admin" || acting !== "admin"))
    throw forbidden("Only an Admin can override Project defaults. Omit private to follow the setting.", {message: {namespace: "pi.things.page", key: "projectOverride", params: []}});
  if (closed && agent && (!["editor","admin"].includes(human) || !["editor","admin"].includes(acting)))
    throw forbidden("Private project creation requires a verified Editor or Admin. Ask for a fresh instruction.", {message: {namespace: "pi.things.page", key: "projectVerified", params: []}});
  return { private:closed, puiEditor:closed && agent && human==="editor" ? person : undefined };
}
rule('make','import { pluginOfName }','import { puiDefaults } from "./caches.js";\nimport { pluginOfName }');
both('store','makeRefusal: async (workspace,','puiRules:()=>world.rules,makeRefusal: async (workspace,',
  'makeRefusal:async(workspace,','puiRules:()=>world.rules,makeRefusal:async(workspace,');
both('make','const id = await write.commit(tx, made, target);',
  'if(made.kind==="pi.coding.project") Object.assign(made,puiProjectAccess(store.puiRules(),made)); const id = await write.commit(tx, made, target);',
  'let id2=await write2.commit(tx,made2,target);',
  'if(made2.kind==="pi.coding.project") Object.assign(made2,puiProjectAccess(store.puiRules(),made2)); let id2=await write2.commit(tx,made2,target);');
const refusal = puiProjectAccess+`
function privateRefusal(asks,made){
  if(made.kind==="pi.coding.project"){
    const expected=puiProjectAccess(asks,made);
    if(made.private!==expected.private || made.puiEditor!==expected.puiEditor)
      throw forbidden("Project access changed. Check the current defaults and try again.", {message: {namespace: "pi.things.page", key: "projectChanged", params: []}});
    return;
  }`;
both('make','function privateRefusal(asks, made) {',refusal,
  'function privateRefusal(asks,made2){',refusal+' const made2=made;');
const admit = 'await this.#roles.put(tx,{at:workspace,party:{kind:"person",person:made.puiEditor},role:"editor",extras:[],source:{kind:"manual"},by:made.by})';
both('tree','if (data.agent === true)', 'if(made.puiEditor) '+admit+'; if (data.agent === true)',
  'data2.agent===!0&&await this.#roles.systemRow', 'made2.puiEditor&&'+admit.replaceAll('made.','made2.')+',data2.agent===!0&&await this.#roles.systemRow');

export const projectPolicyTargets = [...targets.values()];
