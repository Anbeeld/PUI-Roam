// Pi Roam 1.12.0. A transfer changes the app step, not the physical
// parent. Ordinary Move keeps its subtree and group cleanup semantics.
import { join } from 'node:path';

const targets = new Map();
function before(file, anchor, code, count = 1) {
  const rel = join('dist', file.endsWith('.js') ? file : 'src/things/' + file + (file.endsWith('.ts') ? '' : '.js'));
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from: anchor, to: code + anchor, count });
}

// Expose the methods on the parent Move capability. Internal arguments
// always come from the authenticated link, never from method input.
const methodNames = ['appTransferOptions', 'previewAppTransfer', 'transferToApp'];
const ticks = methodNames.map(name => JSON.stringify(name) + ',').join('');
const counts = ['affected','gained','lost','changed','providersGained','providersLost'];
const selection = 'workspaces:arr(WorkspaceId),app:str()';
const options = 'obj({source:str(),destinations:arr(str()),siblings:arr(obj({workspace:WorkspaceId,name:str()}))})';
const report = 'obj({revision:str(),archivedLeftOut:bool(),' + counts.map(key => key + ':int()').join(',') + '})';
function methods(prefix) {
  return `appTransferOptions:method(obj({${prefix}workspace:WorkspaceId}),${options}),
    previewAppTransfer:method(obj({${prefix}${selection}}),${report}),
    transferToApp:method(obj({${prefix}${selection},revision:str()})),`;
}
function declarations(prefix) {
  const types = 'import("@earendil-works/pi-roam/v1")';
  const items = 'workspaces:WorkspaceId[];app:string;';
  return `readonly appTransferOptions:${types}.Method<Schema<{${prefix}workspace:WorkspaceId}>,Schema<{
      source:string;destinations:string[];siblings:{workspace:WorkspaceId;name:string}[]}>>;
    readonly previewAppTransfer:${types}.Method<Schema<{${prefix}${items}}>,Schema<{
      revision:string;archivedLeftOut:boolean;${counts.map(k=>k+':number;').join('')}}>>;
    readonly transferToApp:${types}.Method<Schema<{${prefix}${items}revision:string}>,${types}.NullSchema>;
    `;
}
const packed = text => text.replace(/\b(arr|int|str|bool)(?=\()/g, name => name + '2');
before('workspace','import { bool,','import { arr } from "@earendil-works/pi-roam/v1";\n');
before('workspace','moveWorkspace: method(obj({ workspace: WorkspaceId, to:',methods(''));
before('workspace','"moveWorkspace"]',ticks);
before('workspace.d.ts','readonly moveWorkspace: import(',declarations(''),2);
before('workspace.d.ts','"moveWorkspace"];',ticks,2);
for (const file of ['main.js','worker.js']) {
  before(file,'moveWorkspace:method(obj({workspace:WorkspaceId,to:',packed(methods('')));
  before(file,'"moveWorkspace"]',ticks);
}
const internal = methods('parent:WorkspaceId,caller:Caller,page:str(),');
before('contract.server','moveWorkspace: method(obj({ parent:',internal);
before('main.js','moveWorkspace:method(obj({parent:WorkspaceId,workspace:',packed(internal));
before('contract.server.d.ts','readonly moveWorkspace: import(',
  declarations('parent:WorkspaceId;caller:Static<typeof Caller>;page:string;'));

const forward = methodNames.map(name=>`${name}:(input,ctx)=>{
    const who=ctx.principal;
    if(who?.kind!=="person" || !who.signIn || caller.kind!=="person" || caller.person!==who.person)
      throw forbidden("App transfers require a signed-in person.", {message: {namespace: "pi.things.page", key: "transferSignIn", params: []}});
    return store.${name}({...input,parent:workspace,caller,page:ctx.incarnation},ctx);
  },`).join('\n');
before('workspace-object','moveWorkspace: ({ workspace: below, to }',forward);
before('main.js','moveWorkspace:({workspace:below,to}',forward);

// Run native agent checks through the prospective assignment. The physical
// tree is unchanged, but the live role memo cannot serve a hypothetical walk.
for (const file of ['access-rules','main.js']) {
  before(file,'puiAssigned(workspace) {',`puiTransferRules(root,app) {
    const next = new AccessRules({...this.#s,memo:undefined});
    next.puiAssigned = id => id === root ? app : this.puiAssigned(id);
    return next;
  }
  `);
}

// The workspace cache has only live rows. Count people (including actual
// group members) once per changed workspace. Never emit names, role rows,
// account IDs, or provider titles in the preview.
function transferService({ store, access, write, forbidden, invalid, tickCheck, shareCheck, revisionId }) {
  const session = 'pi.sessions.session';
  const project = 'pi.coding.project';
  const pending = new Map();
  const denied = () => { throw forbidden('This app transfer is not available.', {message: {namespace: "pi.things.page", key: "transferUnavailable", params: []}}); };
  const stale = () => { throw invalid('args','The transfer changed. Review access again.', {message: {namespace: "pi.things.page", key: "transferStale", params: []}}); };

  function eligible(rules, who, {parent,caller}, line) {
    if (!line || line.parent !== parent || (line.kind !== session && line.kind !== project)) return false;
    return shareCheck({workspace:line.workspace},caller).allowed(rules)
      && store().puiCanWriteApp(who,rules.puiOwner(line.workspace),rules);
  }
  function validate(rules, input, ids) {
    const {parent, caller} = input;
    if (caller.kind !== 'person' || !tickCheck(parent,'move',caller).allowed(rules)) denied();
    if (!ids.length || ids.length > 1000 || new Set(ids).size !== ids.length)
      throw invalid('args','Select between one and 1,000 distinct items.', {message: {namespace: "pi.things.page", key: "transferSelection", params: []}});
    const who = rules.who(caller);
    if (!rules.puiBoundary(who,rules.puiOwner(parent))) denied();
    const lines = ids.map(workspace => rules.reads.workspaces.get({workspace}));
    const source = rules.puiOwner(ids[0]);
    for (const line of lines) {
      if (!eligible(rules,who,input,line) || rules.puiOwner(line.workspace) !== source ||
          (lines.length > 1 && line.kind !== session)) denied();
    }
    if (input.app !== undefined &&
        (input.app === source || !store().puiCanWriteApp(who,input.app,rules))) denied();
    return {source,lines};
  }

  // A session uses its own agent, including explicit denials on a thing.
  // A project offers providers to new sessions, which have no agent row yet.
  function providerUse(rules,kind,workspace,thing) {
    if (kind === project) return rules.newAgentsTicks(workspace,thing).includes('use');
    return kind === session &&
      (rules.answer(workspace,thing,{kind:'agent',session:workspace})?.ticks.includes('use') ?? false);
  }

  function impact(rules,input) {
    const {app,workspaces} = input;
    const {source,lines} = validate(rules,input,workspaces);
    const {persons,workspaces:rows} = rules.reads;
    const users = Array.from(persons.rows(), ({person}) => rules.who({kind:'person',person}));
    const report = {affected:0,gained:0,lost:0,changed:0,providersGained:0,providersLost:0};
    for (const line of lines) {
      const next = rules.puiTransferRules(line.workspace,app);
      for (const {workspace,kind} of rows.index('under').get(line.pathText).values()) {
        const before = rules.walkOf(workspace);
        const after = next.walkOf(workspace);
        if (!before || !after) denied();
        // An explicitly assigned descendant keeps its own app.
        if (before.at(-2)?.at === after.at(-2)?.at) continue;
        report.affected++;
        for (const user of users) {
          const from = rules.puiRoleOnWalk(user,before);
          const to = next.puiRoleOnWalk(user,after);
          if (from.role === to.role && from.extras.length === to.extras.length &&
              from.extras.every(extra => to.extras.includes(extra))) continue;
          if (from.role === 'none') report.gained++;
          else if (to.role === 'none') report.lost++;
          else report.changed++;
        }
        for (const thing of rules.accessOf(workspace).things.keys()) {
          if (!rules.reads.providerLocks.get({thing})) continue;
          const from = providerUse(rules,kind,workspace,thing);
          const to = providerUse(next,kind,workspace,thing);
          if (from !== to) to ? report.providersGained++ : report.providersLost++;
        }
      }
    }
    return {lines,source,report};
  }

  // Tie confirmation to a short-lived, single-use server preview. The
  // access revision covers grants, groups, app assignments, names and
  // provider restrictions, even when the displayed totals are unchanged.
  function scope(input,{source,lines,report},archived) {
    return JSON.stringify([access.value,input.caller.person,input.page,input.parent,input.app,source,
      lines.map(({workspace,name,view,opensApp})=>[workspace,name,view,opensApp]),report,archived]);
  }
  async function hasArchive(tree,tx,lines) {
    for (const line of lines)
      if (line.kind === project && await tree.archivedBelow(tx,line.pathText)) return true;
    return false;
  }
  return {
    options(input,visible) {
      const {rules} = store();
      const who = rules.who(input.caller);
      const {source,lines:[first]} = validate(rules,input,[input.workspace]);
      const destinations = visible(input.caller.person).map(entry => entry.id)
        .filter(app => app !== source && store().puiCanWriteApp(who,app,rules));
      const siblings = [{workspace:first.workspace,name:first.name}];
      if (first.kind === session) {
        for (const line of rules.reads.workspaces.index('childrenOf').get(input.parent,session).values()) {
          if (line.workspace !== first.workspace && rules.puiOwner(line.workspace) === source &&
              eligible(rules,who,input,line))
            siblings.push({workspace:line.workspace,name:line.name});
        }
      }
      return {source,destinations,siblings};
    },
    async preview(input,tx,tree) {
      const result = impact(store().rules,input);
      const archivedLeftOut = await hasArchive(tree,tx,result.lines);
      const revision = revisionId();
      const now = Date.now();
      for (const [key,item] of pending) if (item.expires <= now) pending.delete(key);
      if (pending.size >= 256) pending.delete(pending.keys().next().value);
      pending.set(revision,{expires:now+120000,scope:scope(input,result,archivedLeftOut)});
      return {...result.report,archivedLeftOut,revision};
    },
    confirm(input,ctx,tree,t,checks) {
      const prior = pending.get(input.revision);
      pending.delete(input.revision);
      if (!prior) stale();
      return write(async tx => {
        const {lines} = validate(store().rules,input,input.workspaces);
        const archived = await hasArchive(tree,tx,lines);
        checks.put(tx,{structure:rules=>{
          if (prior.expires <= Date.now() || prior.scope !== scope(input,impact(rules,input),archived)) stale();
        }});
        for (const {workspace} of lines) {
          const app = input.app;
          tx.put(t.workspaceApps,{workspace,app});
          tx.put(t.navigation,{workspace,app});
          await tree.setOpensWith(tx,workspace,{kind:'app',app});
        }
        return null;
      },ctx);
    },
  };
}

const service = `puiTransfers=(${transferService})({store:()=>world,access:requestAccess,write,forbidden,invalid,tickCheck,shareCheck,revisionId:uuidv7})`;
before('store','const writeRequest =','const ' + service + ';\n        ');
before('main.js','writeRequest=(fn,ctx,permission)',service.replace('access:requestAccess,write,','access:requestAccess,write:write2,').replace('revisionId:uuidv7','revisionId:uuidv72')+',');
const handlers = `appTransferOptions:async input=>puiTransfers.options(input,puiVisibleApps),
  previewAppTransfer:(input,ctx)=>self.tx(tx=>puiTransfers.preview(input,tx,tree),ctx),
  transferToApp:(input,ctx)=>puiTransfers.confirm(input,ctx,tree,t,checks),`;
before('store','moveWorkspace: ({ caller, ...args }, ctx)',handlers);
before('main.js','moveWorkspace:({caller,...args},ctx)',handlers);

export const appTransferTargets = [...targets.values()];
